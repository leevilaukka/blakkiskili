import { mkdirSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { InputFile, webhookCallback } from "grammy";
import { startPolling } from "./bot/polling.ts";
import type { RunnerHandle } from "@grammyjs/runner";
import { configSecrets, loadConfig } from "./config.ts";
import { openDatabase } from "./db/index.ts";
import { createCrypto } from "./lib/ids.ts";
import { createServices } from "./services/index.ts";
import { ALLOWED_UPDATES, createBot, publishCommandMenus } from "./bot/index.ts";
import { PersonalMenus } from "./bot/personalmenus.ts";
import { runAnnouncementJob } from "./bot/announcements.ts";
import { runGroupYearPosts } from "./bot/groupyearpost.ts";
import { runInactivityJob } from "./bot/inactivity.ts";
import { createAdminAlerts, messageAccount, notifyAdmins } from "./bot/admin.ts";
import { AdminNotices } from "./bot/adminnotice.ts";
import { tellApiToken, tellLoginChange } from "./bot/loginnotice.ts";
import { runTokenExpiryJob } from "./bot/tokenexpiry.ts";
import { SNAPSHOT_NAME, writeSnapshot } from "./ops/backup.ts";
import { JobLog, startJobs, type Job } from "./ops/scheduler.ts";
import { CRASH_FILE, CrashLog } from "./ops/crashes.ts";
import { ErrorReporter } from "./ops/errors.ts";
import { Load } from "./ops/load.ts";
import { LOAD_EVERY_MS, LOAD_FILE, LoadHistory } from "./ops/loadhistory.ts";
import { Machine } from "./ops/machine.ts";
import { Metrics, serveMetrics } from "./ops/metrics.ts";
import { Traffic } from "./ops/traffic.ts";
import { onDrawn } from "./lib/render.ts";
import { Products } from "./services/products.ts";
import { Barcodes } from "./services/barcodes.ts";
import { GuildIcons } from "./server/photos.ts";
import { startWebServer } from "./server/server.ts";
import { WebPush } from "./server/webpush.ts";
import { describeError, installLogRedaction } from "./lib/redact.ts";
import { DiscordApi } from "./discord/api.ts";
import { createDiscordBot } from "./discord/bot.ts";
import { commandPayload } from "./discord/commands.ts";
import { APP_EMOJIS, useAppEmojis } from "./discord/emojis.ts";
import { miniAppLink } from "../shared/startapp.ts";
import { dmAccount, notifyDiscordAdmins } from "./discord/notify.ts";

// Everything this process creates (database, WAL, snapshots) is readable by its owner only.
process.umask(0o077);

const config = loadConfig();
// Bot API URLs contain the token, and network errors carry their URL: never let it reach the logs.
// The same for every other secret in the configuration (redact.ts also masks
// Discord interaction tokens, which change with every interaction).
const secrets = configSecrets(config);
installLogRedaction(secrets);
if (config.dbPath !== ":memory:") mkdirSync(dirname(config.dbPath), { recursive: true, mode: 0o700 });
// Crashes are written next to the database and told to the admins on the next start (ops/crashes.ts).
const crashLog = new CrashLog(config.dbPath === ":memory:" ? undefined : join(dirname(config.dbPath), CRASH_FILE), {
  secrets,
  detectKills: process.env.NODE_ENV === "production",
});
// An error nobody caught would be printed by Bun itself, past the redaction above, URL and all
// (2026-12-10, a deleteWebhook reset at startup). Log it redacted instead and exit, as Bun would.
for (const event of ["uncaughtException", "unhandledRejection"] as const) {
  process.on(event, (e) => {
    console.error(`Fatal (${event}):`, describeError(e));
    crashLog.crashed(event, e);
    process.exit(1);
  });
}
const crypto = createCrypto(config.appSecret);
const db = openDatabase(config.dbPath, crypto);
const products = new Products({
  url: config.productsUrl,
  cachePath: config.dbPath === ":memory:" ? undefined : join(dirname(config.dbPath), "alkometriikka-cache.json"),
});
if (products.enabled && products.loadCache()) console.log(`Alko catalogue: ${products.count} products from cache`);
const barcodes = new Barcodes({ url: config.barcodesUrl, token: config.barcodesToken });
const services = createServices({ db, crypto, now: () => Date.now() }, { products, barcodes, groupEvents: config.groupEvents });

// The Discord bot (optional): answers interactions on the website's server, sends DMs.
const discordApi = config.discord ? new DiscordApi({ applicationId: config.discord.applicationId, botToken: config.discord.botToken }) : undefined;
const toDiscordAdmins = discordApi ? (html: string) => notifyDiscordAdmins(discordApi, config.adminDiscordIds ?? [], html) : undefined;
// Admin messages (new product reports, limits) reach the admins on both platforms. Never throws.
let toTelegramAdmins: (html: string) => Promise<void> = async () => {};
const toAdmins = async (html: string) => {
  await toTelegramAdmins(html);
  await toDiscordAdmins?.(html);
};
// Errors nothing else handled, in the bots and the website, reach the admins too (ops/errors.ts).
const load = new Load();
onDrawn((ms) => load.took("picture", ms));
const errors = new ErrorReporter({ send: (html) => toAdmins(html), counted: () => load.count("errors"), secrets, version: config.version?.commit.slice(0, 7) });
// People's own "/" menus, followed by the bot and by a language chosen on the website.
const menus = new PersonalMenus(() => bot.api, config);
const bot = createBot(config, services, { notifyAdmins: toAdmins, errors, menus, load });
toTelegramAdmins = (html) => notifyAdmins(bot.api, config.adminIds, html);
const discordBot = discordApi ? createDiscordBot(config, services, { api: discordApi, notifyAdmins: toAdmins, errors, load }) : undefined;
const crashNews = crashLog.start();
if (crashNews) void toAdmins(crashNews);
if (discordBot) console.log("Discord bot: enabled (interactions at /api/discord/interactions)");

// Web Push, for warning inactive accounts that only have a website login. Off unless both VAPID
// keys are set; a malformed key stops the start with a clear error (like other bad config).
const webPush = config.web.push ? new WebPush({ ...config.web.push, subject: config.web.origin }) : undefined;
if (webPush) console.log("Web Push: enabled (VAPID keys set)");

// Everything up to the website and jobs runs without Telegram: bot.init() comes last, so a slow or
// unreachable Bot API delays only the bot, not the website or backups.
const alert = createAdminAlerts(bot.api, config, undefined, undefined, toDiscordAdmins);
const jobs: Job[] = [];
const traffic = new Traffic();
const jobLog = new JobLog();
const machine = new Machine(config.dbPath);
const snapshotAt = () => (config.backup.dir ? (statSync(join(config.backup.dir, SNAPSHOT_NAME), { throwIfNoEntry: false })?.mtimeMs ?? null) : null);
const loadHistory = new LoadHistory({
  path: config.dbPath === ":memory:" ? undefined : join(dirname(config.dbPath), LOAD_FILE),
  traffic,
  load,
  machine,
  jobs: jobLog,
  snapshotAt,
});
if (config.backup.dir) {
  const dir = config.backup.dir;
  jobs.push({
    name: "backup snapshot",
    everyMs: config.backup.everyMinutes * 60_000,
    firstDelayMs: 10_000,
    run: () => writeSnapshot(db, dir),
  });
} else {
  console.warn("BACKUP_DIR is not set: database snapshots are disabled.");
}
if (products.enabled) {
  jobs.push({
    name: "Alkometriikka catalogue",
    everyMs: 6 * 3600_000,
    firstDelayMs: 5_000,
    run: async () => {
      const r = await products.refresh();
      if (r === "updated") console.log(`Alko catalogue updated: ${products.count} products`);
      // Alkometriikka syncs daily; data older than 3 days means its sync is broken.
      if (products.updatedAt !== null && Date.now() - products.updatedAt > 3 * 86_400_000) {
        await alert("Alkometriikka catalogue", `Product data is from ${new Date(products.updatedAt).toISOString()}, not updated in 3 days.`);
      }
    },
  });
} else {
  console.log("ALKOMETRIIKKA_URL is empty: product search is disabled.");
}
if (config.web.enabled) {
  load.watchLoop();
  jobs.push({
    name: "web cleanup",
    everyMs: 6 * 3600_000,
    firstDelayMs: 30_000,
    run: () => {
      const n = services.webSessions.prune() + services.apiTokens.prune() + services.screens.prune() + services.groups.prune() + services.drinks.pruneDeletedKeys();
      if (n > 0) console.log(`Web: removed ${n} expired session(s), API token(s), link(s), invite(s) or empty group(s)`);
    },
  });
  jobs.push({
    name: "API token expiry",
    everyMs: 6 * 3600_000,
    firstDelayMs: 120_000,
    run: async () => {
      const r = await runTokenExpiryJob({ api: bot.api, services, push: webPush, discord: discordApi });
      if (r.warned || r.undeliverable || r.failed) console.log("API token expiry:", r);
    },
  });
  jobs.push({
    name: "web traffic",
    everyMs: LOAD_EVERY_MS,
    firstDelayMs: LOAD_EVERY_MS,
    run: async () => {
      services.stats.flushApiUsage();
      const { period, asked, floods } = loadHistory.take(web?.streams() ?? { open: 0, stalled: 0 });
      if (!asked) return;
      const { requests, routes, slow, streams: open, stalled, loopMs, workMs, counts, machine } = period;
      const { rssMb, heapMb, botCpu, cpu, steal } = machine;
      console.log(`[traffic] ${JSON.stringify({ requests, routes, slow, streams: { open, stalled }, loopMs, workMs, counts, rssMb, heapMb, botCpu, cpu, steal })}`);
      for (const f of floods) {
        await alert(`refused requests ${f.route}`, `${f.refused} requests to ${f.route} were refused as too many in ${LOAD_EVERY_MS / 60_000} minutes: a page may be stuck repeating it (RUNBOOK §6).`);
      }
    },
  });
  // Not at once after a start: the TVs reconnect first.
  jobs.push({
    name: "ended casts",
    everyMs: 60_000,
    firstDelayMs: 180_000,
    run: () => {
      const n = services.screens.endIdleCasts();
      if (n > 0) console.log(`Web: ended ${n} screen link(s) of casts that are over`);
    },
  });
}
if (config.inactivity.deleteAfterDays > 0) {
  jobs.push({
    name: "inactivity cleanup",
    everyMs: 6 * 3600_000,
    firstDelayMs: 60_000,
    run: async () => {
      const r = await runInactivityJob(bot.api, services, config, Bun.sleep, webPush, discordApi);
      if (r.warned || r.undeliverable || r.failed || r.deleted) console.log("Inactivity job:", r);
      if (r.failed) await alert("inactivity warnings", `${r.failed} warning(s) could not be sent; retrying next run.`);
    },
  });
}
jobs.push({
  name: "restrictions cleanup",
  everyMs: 6 * 3600_000,
  firstDelayMs: 75_000,
  run: () => {
    const n = services.restrictions.prune();
    if (n > 0) console.log(`Removed ${n} ended account restriction(s)`);
  },
});
jobs.push({
  name: "product report cleanup",
  everyMs: 6 * 3600_000,
  firstDelayMs: 90_000,
  run: () => {
    const n = services.customProducts.pruneReports();
    if (n > 0) console.log(`Removed ${n} product report(s) nobody had handled in time`);
  },
});
jobs.push({
  name: "feedback cleanup",
  everyMs: 6 * 3600_000,
  firstDelayMs: 95_000,
  run: () => {
    const n = services.feedback.prune();
    if (n > 0) console.log(`Removed ${n} feedback message(s) nobody had handled in time`);
  },
});
jobs.push({
  name: "old drinks cleanup",
  everyMs: 6 * 3600_000,
  firstDelayMs: 105_000,
  run: () => {
    const n = services.oldDrinks.purge();
    if (n.accounts > 0) console.log("Old drinks deleted, as their owners chose:", n);
  },
});
// Hourly, so that what someone typed before giving up on registering is gone about a day later, as
// the privacy text says.
jobs.push({
  name: "unfinished input cleanup",
  everyMs: 3600_000,
  firstDelayMs: 45_000,
  run: () => {
    const n = services.pending.prune() + services.identities.pruneLinkCodes();
    if (n > 0) console.log(`Removed ${n} unfinished input(s) and expired link code(s)`);
  },
});
const appLink = (path: string) => (bot.isInited() && bot.botInfo.has_main_web_app ? miniAppLink(bot.botInfo.username ?? "", path) : null);
jobs.push({
  name: "announcements",
  everyMs: 5 * 60_000,
  firstDelayMs: 45_000,
  run: async () => {
    const r = await runAnnouncementJob(
      {
        api: bot.api,
        services,
        push: webPush,
        discord: discordApi,
        appLink,
        webOrigin: config.web.origin,
      },
      Bun.sleep,
    );
    if (r.sent || r.undeliverable || r.failed) console.log("Announcements:", r);
  },
});
// The link leads to the website, so without it there is nothing to tell the groups.
if (config.web.enabled) {
  const webOrigin = config.web.origin;
  jobs.push({
    name: "group year posts",
    everyMs: 5 * 60_000,
    firstDelayMs: 90_000,
    run: async () => {
      if (!bot.isInited()) return; // whether there is a Mini App isn't known yet
      const r = await runGroupYearPosts({ api: bot.api, services, appLink, webOrigin });
      if (r.sent || r.undeliverable || r.failed) console.log("Group year posts:", r);
    },
  });
}
const stopJobs = startJobs(jobs, (job, err) => {
  void alert(job, describeError(err));
}, jobLog);

// Owners hear of every login added to or removed from their account, on the site and in the bots.
services.apiTokens.onCreate = (created) => void tellApiToken({ api: bot.api, services, push: webPush, discord: discordApi }, created);
services.identities.onLoginChange = (change) => void tellLoginChange({ api: bot.api, services, push: webPush, discord: discordApi }, change);

// Admins hear of what any of them does with their rights, on the site and in the bots.
const adminNotices = new AdminNotices(services, toAdmins);
services.adminActions.on = (adminId, action) => adminNotices.tell(adminId, action);

// Many people downloading all their data at once is rare, and may be someone else doing it for them.
services.exports.onMany = (accounts) =>
  void alert("data downloads", `${accounts} accounts have downloaded all their data within an hour. If nothing explains it (an announcement?), see RUNBOOK §6.`);

// The website must never take the bot down: if it can't start, say so and carry on without it.
let web: ReturnType<typeof startWebServer> | undefined;
if (config.web.enabled) {
  try {
    web = startWebServer({
      config,
      services,
      botUsername: () => (bot.isInited() ? (bot.botInfo.username ?? "") : ""), // "" until Telegram answers getMe
      botMiniApp: () => bot.isInited() && bot.botInfo.has_main_web_app,
      prepareMessage: (userId, result) =>
        bot.api
          .savePreparedInlineMessage(userId, result, { allow_user_chats: true, allow_group_chats: true })
          .then((m) => m.id)
          .catch((e) => {
            console.error("Could not prepare a message to share:", describeError(e));
            return null;
          }),
      // A photo must be on Telegram before it can be prepared: sent silently to the person's own
      // chat with the bot and deleted at once, keeping its file id (api/telegramshare.ts).
      uploadPhoto: async (userId, png) => {
        try {
          const sent = await bot.api.sendPhoto(userId, new InputFile(png, "kuvaaja.png"), { disable_notification: true });
          void bot.api.deleteMessage(userId, sent.message_id).catch((e) => console.error("Could not delete an uploaded picture:", describeError(e)));
          return sent.photo.at(-1)?.file_id ?? null;
        } catch (e) {
          console.error("Could not upload a picture to share:", describeError(e));
          return null;
        }
      },
      telegramMenu: (userId, locale) => menus.chosen(userId, locale),
      notifyAdmins: toAdmins,
      errors,
      traffic,
      load,
      loadHistory,
      // Telegram first, then a Discord DM.
      messageAccount: async (accountId, html) =>
        (await messageAccount(bot.api, services, accountId, html)) || (discordApi ? (await dmAccount(discordApi, services, accountId, html)) === "ok" : false),
      discordBot,
      discordMember: discordApi ? (guildId, userId) => discordApi.guildMember(guildId, userId) : undefined,
      guildIcons: discordApi ? new GuildIcons({ icon: (id) => discordApi.guildIcon(id) }) : undefined,
      discordActivity:
        discordApi && config.discord?.activity ? { applicationId: config.discord.applicationId, instance: (id) => discordApi.activityInstance(id) } : undefined,
      pushPublicKey: config.web.push?.publicKey,
    });
  } catch (e) {
    console.error("Web: could not start, continuing without the website:", describeError(e));
    await alert("website", `Could not start: ${describeError(e)}`);
  }
}

// The numbers for Prometheus (RUNBOOK §14). Like the website, never worth stopping the bot for.
let metrics: ReturnType<typeof serveMetrics> | undefined;
if (config.metricsPort) {
  try {
    metrics = serveMetrics(new Metrics({ traffic, load, machine, jobs: jobLog, streams: () => web?.streamTotals() ?? null, usage: () => services.stats.usage(), snapshotAt, version: config.version?.commit.slice(0, 7) }), config.metricsPort);
  } catch (e) {
    console.error("Metrics: could not start, continuing without them:", describeError(e));
    await alert("metrics", `Could not start: ${describeError(e)}`);
  }
}

// Discord's slash commands: registered (replaced) on every start, so a deploy brings them up to date.
if (discordApi) {
  void discordApi.putCommands(commandPayload(config)).then(
    () => console.log("Discord: commands registered"),
    (e) => console.warn("Discord: could not register commands:", describeError(e)),
  );
  // The application's own emojis (src/discord/emojis.ts): uploaded once, then used in messages.
  void (async () => {
    const wanted = [];
    for (const def of APP_EMOJIS) {
      const file = Bun.file(`${config.web.distDir}/${def.file}`);
      if (await file.exists()) wanted.push({ name: def.name, data: new Uint8Array(await file.arrayBuffer()), contentType: file.type.split(";")[0]! });
    }
    useAppEmojis(await discordApi.syncEmojis(wanted));
  })().then(
    () => console.log("Discord: emojis ready"),
    (e) => console.warn("Discord: could not set up the emojis:", describeError(e)),
  );
}

let runner: RunnerHandle | undefined;
const shutdown = async () => {
  stopJobs();
  await metrics?.stop();
  await web?.shutdown();
  await Promise.race([adminNotices.flush(), Bun.sleep(3000)]);
  // Lets updates that are being handled finish before the database closes
  await (runner?.isRunning() ? runner.stop() : bot.stop()).catch(() => {});
  services.stats.flushApiUsage();
  db.close();
  crashLog.stopped();
  process.exit(0);
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

// Telegram has hung on every request for a bot for minutes at a time (2026-11-14), and reset
// connections at startup (2026-12-10). grammY's own timeout is 500 s, so give up sooner and keep
// retrying instead of crashing the website with us.
async function untilDone(what: string, call: (signal: AbortSignal) => Promise<unknown>) {
  for (let attempt = 1; ; attempt++) {
    try {
      await call(AbortSignal.timeout(30_000));
      return;
    } catch (e) {
      console.warn(`Telegram ${what} failed (attempt ${attempt}), retrying in 10 s:`, describeError(e));
      await Bun.sleep(10_000);
    }
  }
}
await untilDone("getMe", (signal) => bot.init(signal as Parameters<typeof bot.init>[0]));
void publishCommandMenus(bot, config).catch((e) => console.warn("Could not set command menus:", describeError(e)));

if (config.mode === "webhook") {
  const handle = webhookCallback(bot, "std/http", {
    secretToken: config.webhookSecret,
    // A slow handler (e.g. /data) must not make Telegram resend the update after 10 s: answer 200
    // and let it finish.
    onTimeout: "return",
  });
  const server = Bun.serve({
    port: config.port,
    routes: {
      "/healthz": new Response("ok"),
      "/telegram": { POST: (req) => handle(req) },
    },
    fetch: () => new Response("Not found", { status: 404 }),
  });
  await untilDone("setWebhook", (signal) =>
    bot.api.setWebhook(config.webhookUrl!, { secret_token: config.webhookSecret, allowed_updates: [...ALLOWED_UPDATES] }, signal as Parameters<typeof bot.api.setWebhook>[2]),
  );
  console.log(`@${bot.botInfo.username} listening for webhooks on :${server.port}/telegram`);
} else {
  await untilDone("deleteWebhook", (signal) => bot.api.deleteWebhook(undefined, signal as Parameters<typeof bot.api.deleteWebhook>[1]));
  console.log(`@${bot.botInfo.username} started (long polling)`);
  runner = startPolling(bot, ALLOWED_UPDATES);
  await runner.task();
}
