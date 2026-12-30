// End-to-end: the real Discord bot + services against a fake Discord. Interactions are signed
// with a key generated here, as Discord signs them; the bot's answers are the HTTP responses, and
// everything it sends afterwards (filled-in answers, follow-ups, DMs) goes through the fake.

import { Load } from "../src/ops/load.ts";
import { describe, expect, test } from "bun:test";
import { createDiscordBot } from "../src/discord/bot.ts";
import { commandPayload } from "../src/discord/commands.ts";
import { DiscordApi } from "../src/discord/api.ts";
import { runAnnouncementJob } from "../src/bot/announcements.ts";
import { notifyAccount } from "../src/bot/notify.ts";
import { RateLimiter } from "../src/bot/ratelimit.ts";
import type { Config } from "../src/config.ts";
import { Products } from "../src/services/products.ts";
import { Barcodes } from "../src/services/barcodes.ts";
import type { Announcement } from "../src/announcements.ts";
import { catalogJson } from "./fixtures.ts";
import { setup, tg, TEST_SECRET } from "./helpers.ts";
import { installLogRedaction } from "../src/lib/redact.ts";
import type { Api } from "grammy";

const BOT_TOKEN = "discord-bot-token-0123456789abcdef";
const APP_ID = "100000000000000001";
const ADMIN = "900000000000000009";
const GUILD = "500000000000000005";
const BEER_EAN = "4006381333931";

const hex = (b: Uint8Array) => Buffer.from(b).toString("hex");

async function keys() {
  const kp = (await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"])) as unknown as CryptoKeyPair;
  const publicKey = hex(new Uint8Array(await crypto.subtle.exportKey("raw", kp.publicKey)));
  return { publicKey, privateKey: kp.privateKey };
}

interface Sent {
  method: string;
  path: string;
  body: any;
  files: string[];
}

/** A Discord that answers what the bot asks; `members` is who is in the test guild. */
function fakeDiscord() {
  const sent: Sent[] = [];
  const members = new Set<string>();
  const closedDms = new Set<string>();
  const instances = new Map<string, unknown>();
  /** The application's emojis. */
  const emojis: { id: string; name: string }[] = [];
  /** The application's registered commands. */
  let commands: any[] = [];
  let webhookDelay = 0;
  /** Webhook calls Discord refuses first, as when the bot's edit beats its acknowledgement there. */
  let unacknowledged = 0;
  /** While set, webhook calls wait for it (Discord being slow, for as long as a test wants). */
  let held: Promise<void> | null = null;
  /** Attachments by file name; any other one's bytes are its name. */
  const attachmentFiles = new Map<string, Uint8Array<ArrayBufferLike>>();
  const fetchFn = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    const method = (init?.method ?? "GET").toUpperCase();
    let body: any = undefined;
    const files: string[] = [];
    if (init?.body instanceof FormData) {
      body = JSON.parse(String(init.body.get("payload_json")));
      for (const [k, v] of init.body.entries()) if (k.startsWith("files[")) files.push((v as unknown as File).name);
    } else if (typeof init?.body === "string") body = JSON.parse(init.body);
    else if (init?.body) body = JSON.parse(new TextDecoder().decode(init.body as Uint8Array));
    if (url.hostname === "cdn.discordapp.com") {
      const name = url.pathname.split("/").pop() ?? "";
      return new Response((attachmentFiles.get(name) as Uint8Array<ArrayBuffer> | undefined) ?? name);
    }
    const path = url.pathname.replace(/^\/api\/v10/, "");
    sent.push({ method, path, body, files });
    const ok = (data: unknown) => new Response(JSON.stringify(data), { status: 200, headers: { "content-type": "application/json" } });
    const notFound = (code: number) => new Response(JSON.stringify({ code, message: "Unknown" }), { status: 404, headers: { "content-type": "application/json" } });
    if (path.startsWith("/webhooks/") && webhookDelay) await Bun.sleep(webhookDelay);
    if (path.startsWith("/webhooks/") && held) await held;
    if (path.startsWith("/webhooks/") && unacknowledged > 0) {
      unacknowledged -= 1;
      return notFound(10015);
    }
    if (path === "/users/@me/channels") return ok({ id: `dm${body.recipient_id}` });
    if (/^\/applications\/\d+\/commands$/.test(path)) {
      if (method === "PUT") {
        // As Discord: a bulk overwrite may not drop the Entry Point command (50240).
        if (commands.some((c) => c.type === 4) && !body.some((c: any) => c.type === 4)) {
          return new Response(JSON.stringify({ code: 50240, message: "You cannot remove this app's Entry Point command" }), { status: 400, headers: { "content-type": "application/json" } });
        }
        commands = body.map((c: any, n: number) => ({ id: c.id ?? `c${n}`, ...c }));
      }
      return ok(commands);
    }
    const dm = /^\/channels\/dm(\d+)\/messages$/.exec(path);
    if (dm) {
      return closedDms.has(dm[1]!)
        ? new Response(JSON.stringify({ code: 50007, message: "Cannot send messages to this user" }), { status: 403, headers: { "content-type": "application/json" } })
        : ok({ id: "1" });
    }
    const member = /^\/guilds\/(\d+)\/members\/(\d+)$/.exec(path);
    if (member) return members.has(member[2]!) ? ok({ user: { id: member[2], username: `user${member[2]}`, global_name: `User ${member[2]}` } }) : notFound(10007);
    if (/^\/guilds\/\d+$/.test(path)) return ok({ id: GUILD, name: "Testipalvelin" });
    if (/^\/applications\/\d+\/emojis$/.test(path)) {
      if (method === "POST") {
        expect(body.image).toMatch(/^data:image\/jpeg;base64,/);
        const made = { id: `7${emojis.length}0000000000000001`, name: body.name };
        emojis.push(made);
        return ok(made);
      }
      return ok({ items: emojis });
    }
    const inst = /^\/applications\/\d+\/activity-instances\/(.+)$/.exec(path);
    if (inst) return instances.has(decodeURIComponent(inst[1]!)) ? ok(instances.get(decodeURIComponent(inst[1]!))) : notFound(10000);
    return ok({});
  }) as typeof fetch;
  return {
    attachmentFiles,
    fetchFn,
    sent,
    members,
    closedDms,
    instances,
    emojis,
    /** Commands Discord has, e.g. the Entry Point it makes when Activities are turned on. */
    setCommands: (list: any[]) => (commands = list),
    commands: () => commands,
    setWebhookDelay: (ms: number) => (webhookDelay = ms),
    refuseWebhooks: (n: number) => (unacknowledged = n),
    /** Holds every webhook call until the returned function is called. */
    holdWebhooks: () => {
      let release = () => {};
      held = new Promise<void>((r) => (release = r));
      return () => {
        held = null;
        release();
      };
    },
  };
}

const baseConfig = (publicKey: string): Config => ({
  botToken: "123:TEST",
  appSecret: TEST_SECRET,
  dbPath: ":memory:",
  adminIds: [1],
  adminDiscordIds: [ADMIN],
  mode: "polling",
  port: 0,
  inactivity: { deleteAfterDays: 730, warnDaysBefore: 30 },
  backup: { everyMinutes: 60 },
  accountLinking: true,
  web: { enabled: true, origin: "https://kili.test", port: 0, distDir: "./web/build" },
  auth: { passkeys: false, local: false, discord: { clientId: APP_ID, clientSecret: "client-secret-0123456789" } },
  discord: { applicationId: APP_ID, clientSecret: "client-secret-0123456789", botToken: BOT_TOKEN, publicKey, activity: false, userInstall: false },
});

/** Every component of a message, nested ones included. */
function allComponents(m: any): any[] {
  const out: any[] = [];
  const walk = (list: any[] | undefined) => {
    for (const c of list ?? []) {
      out.push(c);
      walk(c.components);
      if (c.accessory) out.push(c.accessory);
      if (c.component) out.push(c.component);
    }
  };
  walk(m?.components);
  return out;
}

/** A message's text: its Components V2 text displays, or an old message's embed. */
function textOf(m: any): string {
  if (m?.embeds?.[0]?.description) return m.embeds[0].description;
  return allComponents(m)
    .filter((c) => c.type === 10)
    .map((c) => c.content)
    .join("\n");
}

/** Every message the bot sends: Components V2 (no embeds), and no Telegram HTML left in it. */
function assertMarkdown(m: any, legacy = false) {
  if (!m || (!m.components && !m.embeds)) return;
  // A modal (its data has a title) is no message.
  if (!legacy && m.components && m.title === undefined) {
    expect(m.embeds).toBeUndefined();
    expect(m.flags & 32768).toBe(32768);
  }
  expect(textOf(m)).not.toMatch(/<\/?(b|i|code|a)\b[^>]*>/);
  if (typeof m?.content === "string") expect(m.content).not.toMatch(/<\/?(b|i|code|a)\b[^>]*>/);
}

async function harness(
  opts: { announcements?: Announcement[]; products?: boolean; photos?: Record<string, string | null>; discord?: Partial<NonNullable<Config["discord"]>>; web?: false; load?: Load } = {},
) {
  const { publicKey, privateKey } = await keys();
  const products = opts.products ? new Products() : undefined;
  products?.load(catalogJson());
  // Barcodes on, with a Worker that knows nothing (the catalogue's own EANs are found first).
  const barcodes = opts.products
    ? new Barcodes({ url: "https://api.test", fetch: (async () => new Response('{"error":"not_found"}', { status: 404 })) as unknown as typeof fetch })
    : undefined;
  const env = setup(undefined, opts.announcements ?? [], products, barcodes);
  const discord = fakeDiscord();
  const config = baseConfig(publicKey);
  config.discord = { ...config.discord!, ...opts.discord };
  if (opts.web === false) config.web = { ...config.web, enabled: false };
  const api = new DiscordApi({ applicationId: APP_ID, botToken: BOT_TOKEN, fetch: discord.fetchFn, ackRetryMs: [5, 5, 5, 5] });
  const adminNotes: string[] = [];
  const bot = createDiscordBot(config, env.services, {
    api,
    limiter: new RateLimiter(10_000, 60_000),
    notifyAdmins: async (html) => void adminNotes.push(html),
    load: opts.load,
    barcodeIO: {
      download: async (url) => new TextEncoder().encode(url.split("/").pop()),
      decode: async (bytes) => opts.photos?.[new TextDecoder().decode(bytes)] ?? null,
    },
  });
  let seq = 0;

  async function signed(body: string, timestamp = Math.floor(env.clock.now / 1000)) {
    const sig = new Uint8Array(await crypto.subtle.sign("Ed25519", privateKey, new TextEncoder().encode(`${timestamp}${body}`)));
    return new Request("https://kili.test/api/discord/interactions", {
      method: "POST",
      headers: { "x-signature-ed25519": hex(sig), "x-signature-timestamp": String(timestamp), "content-type": "application/json" },
      body,
    });
  }

  /** Sends an interaction as `user`; returns the immediate answer and what the bot sent after it. */
  async function send(user: string, i: Record<string, unknown>, guild?: { permissions?: string; userInstallOnly?: boolean }) {
    seq += 1;
    const interaction = {
      id: `i${seq}`,
      token: `aW50ZXJhY3Rpb246${seq}token`,
      application_id: APP_ID,
      ...(guild
        ? {
            guild_id: GUILD,
            context: 0,
            // Discord names who installed the app: the server, or only the person (user install).
            authorizing_integration_owners: guild.userInstallOnly ? { "1": user } : { "0": GUILD },
            member: { user: { id: user, username: `user${user}`, global_name: `User ${user}` }, permissions: guild.permissions ?? "0" },
          }
        : { context: 1, user: { id: user, username: `user${user}`, global_name: `User ${user}` } }),
      ...i,
    };
    const before = discord.sent.length;
    const res = await bot.handle(await signed(JSON.stringify(interaction)));
    const answer: any = res.status === 200 ? await res.json() : null;
    await bot.idle();
    const after = discord.sent.slice(before).filter((s) => s.path.includes(`/webhooks/${APP_ID}/aW50ZXJhY3Rpb246${seq}token`));
    const legacy = (i.message as { flags?: number } | undefined)?.flags === 0;
    for (const s of after) assertMarkdown(s.body, legacy);
    if (answer?.data) assertMarkdown(answer.data);
    const edit = after.find((s) => s.method === "PATCH");
    return { res, answer, after, edit, text: textOf(edit?.body) || textOf(answer?.data) };
  }

  type GuildOpts = { permissions?: string; userInstallOnly?: boolean };
  /** A message of the bot's: Components V2 (flag 1 << 15), or an old one with embeds (`legacy`). */
  const message = (legacy = false) => ({ id: "m1", flags: legacy ? 0 : 32768 });
  const command = (user: string, name: string, options: unknown[] = [], guild?: GuildOpts, resolved?: unknown) =>
    send(user, { type: 2, data: { name, type: 1, options, ...(resolved ? { resolved } : {}) } }, guild);
  const press = (user: string, customId: string, guild?: GuildOpts, legacy = false) =>
    send(user, { type: 3, message: message(legacy), data: { custom_id: customId, component_type: 2 } }, guild);
  const select = (user: string, value: string) => send(user, { type: 3, message: message(), data: { custom_id: "sel", component_type: 3, values: [value] } });
  /**
   * A modal's submit, each field in a Label as Discord sends them: a string is typed text, a
   * boolean a checkbox, `{ choice }` a radio group's pick and `{ files }` an upload.
   */
  type FieldValue = string | boolean | { choice: string | null } | { files: { id: string; url: string; filename: string; size: number; content_type: string }[] };
  const submit = (user: string, customId: string, values: Record<string, FieldValue>, fromMessage = true, guild?: GuildOpts) => {
    const attachments: Record<string, unknown> = {};
    const input = (k: string, v: FieldValue) => {
      if (typeof v === "string") return { type: 4, custom_id: k, value: v };
      if (typeof v === "boolean") return { type: 23, custom_id: k, value: v };
      if ("choice" in v) return { type: 21, custom_id: k, value: v.choice };
      for (const f of v.files) attachments[f.id] = f;
      return { type: 19, custom_id: k, values: v.files.map((f) => f.id) };
    };
    return send(
      user,
      {
        type: 5,
        ...(fromMessage ? { message: message() } : {}),
        data: { custom_id: customId, components: Object.entries(values).map(([k, v]) => ({ type: 18, component: input(k, v) })), resolved: { attachments } },
      },
      guild,
    );
  };
  const autocomplete = (user: string, options: unknown[]) => send(user, { type: 4, data: { name: "juoma", options } });

  /** /tunnus, then its "Luo tunnus" button: one form with the body data, gender and the terms. */
  async function register(user: string) {
    await command(user, "tunnus");
    const m = await press(user, "m:r");
    expect(m.answer.type).toBe(9);
    const done = await submit(user, "f:r", { weight: "80", height: "180", gender: { choice: "m" }, terms: true }, false);
    expect(done.text).toContain("luotiin onnistuneesti");
    return env.services.accounts.byIdentity(env.services.identities.key({ platform: "discord", platformUserId: user }))!;
  }

  /** The buttons' data (a select menu's: its options' values) and link buttons' addresses. */
  const buttons = (r: { edit?: Sent }) =>
    allComponents(r.edit?.body).flatMap((c: any) => (c.type === 3 ? c.options.map((o: any) => o.value) : c.type === 2 ? [c.custom_id ?? c.url] : []));

  return { ...env, bot, discord, config, signed, send, command, press, select, submit, autocomplete, register, buttons, adminNotes, api, allComponents, textOf, attachmentFiles: discord.attachmentFiles };
}

describe("Discord: requests", () => {
  test("answers PING, and refuses unsigned, wrongly signed and stale requests", async () => {
    const h = await harness();
    const ping = JSON.stringify({ id: "p", type: 1, token: "t" });
    const ok = await h.bot.handle(await h.signed(ping));
    expect(await ok.json()).toEqual({ type: 1 });

    expect((await h.bot.handle(new Request("https://kili.test/x", { method: "POST", body: ping }))).status).toBe(401);
    const forged = await h.signed(ping);
    const tampered = new Request(forged.url, { method: "POST", headers: forged.headers, body: ping.replace('"p"', '"q"') });
    expect((await h.bot.handle(tampered)).status).toBe(401);
    const stale = await h.signed(ping, Math.floor(h.clock.now / 1000) - 3600);
    expect((await h.bot.handle(stale)).status).toBe(401);
    const big = new Request("https://kili.test/x", {
      method: "POST",
      headers: { "x-signature-ed25519": "a".repeat(128), "x-signature-timestamp": "1" },
      body: new Blob(["x".repeat(256 * 1024 + 1)]).stream(), // no length to go by
    });
    expect((await h.bot.handle(big)).status).toBe(413);
  });

  test("the same interaction twice is a replay and is refused", async () => {
    const h = await harness();
    const body = JSON.stringify({ id: "same", type: 2, token: "aW50ZXJhY3Rpb246x", user: { id: "11", username: "a" }, data: { name: "help" } });
    expect((await h.bot.handle(await h.signed(body))).status).toBe(200);
    expect((await h.bot.handle(await h.signed(body))).status).toBe(409);
    await h.bot.idle();
  });

  test("the site's config has the link for adding the bot, only with the bot on", async () => {
    const { serveTestApp } = await import("./helpers.ts");
    const h = await harness();
    const opts = { services: h.services, botToken: "1:x", botUsername: "kili", origin: "https://kili.test", auth: { passkeys: false, local: false, discord: { clientId: "123", clientSecret: "s" } } };
    for (const discordBot of [h.bot, undefined]) {
      const app = serveTestApp({ ...opts, discordBot });
      try {
        const { discordInvite } = (await (await app(new Request("https://kili.test/api/config"))).json()) as any;
        if (discordBot) expect(discordInvite).toBe("https://discord.com/oauth2/authorize?client_id=123&scope=bot+applications.commands&integration_type=0");
        else expect(discordInvite).toBeNull();
      } finally {
        await app.close();
      }
    }
  });

  test("the interactions route skips the same-origin check but nothing else does", async () => {
    const { serveTestApp } = await import("./helpers.ts");
    const h = await harness();
    const app = serveTestApp({ services: h.services, botToken: "1:x", botUsername: "kili", origin: "https://kili.test", discordBot: h.bot });
    try {
      const ping = await h.signed(JSON.stringify({ id: "p2", type: 1, token: "t" }));
      const res = await app(new Request("https://kili.test/api/discord/interactions", { method: "POST", headers: ping.headers, body: await ping.text() }));
      expect(await res.json()).toEqual({ type: 1 });
      const bad = await app(new Request("https://kili.test/api/discord/interactions", { method: "POST", body: "{}" }));
      expect(bad.status).toBe(401);
      // Another POST without our origin is still refused.
      expect((await app(new Request("https://kili.test/api/groups", { method: "POST", body: "{}" }))).status).toBe(403);
    } finally {
      app.close();
    }
  });
});

describe("Discord: accounts", () => {
  test("/tunnus offers the language, then opens one form: body data, gender, and the terms; it creates the account", async () => {
    const h = await harness();
    const start = await h.command("21", "tunnus");
    expect(h.buttons(start)).toEqual(expect.arrayContaining(["m:r:l:fi", "m:r:l:en", "m:r:l:sv", "m:r"]));
    const form = await h.press("21", "m:r");
    expect(form.answer.type).toBe(9);
    const parts = form.answer.data.components as any[];
    expect(parts.map((c) => (c.type === 18 ? c.component.type : c.type))).toEqual([4, 4, 21, 10, 23]);
    expect(parts[2].component.options.map((o: any) => o.value)).toEqual(["m", "f"]);
    expect(parts[3].content).toContain("**Käyttöehdot**"); // the whole terms, above the checkbox
    expect(parts[4].component.default).toBeUndefined(); // never ticked for someone new
    const p = await h.register("21");
    expect(p.weight).toBe(80);
    expect(p.name).toBe("user21");
    expect(p.fullName).toBe("User 21");
    // The contact is stored for DMs.
    expect(h.services.identities.contacts(p.id)).toEqual([{ platform: "discord", address: "21" }]);
  });

  test("a wrong value in the form says what is wrong and offers the form again", async () => {
    const h = await harness();
    await h.command("22", "tunnus");
    const r = await h.submit("22", "f:r", { weight: "abc", height: "180" }, false);
    expect(r.answer.type).toBe(5);
    expect(r.answer.data.flags & 64).toBe(0); // a DM: an ordinary message
    expect(r.text).toContain("Paino");
    expect(h.buttons(r)).toContain("m:r");
    expect(h.services.accounts.byIdentity(h.services.identities.key({ platform: "discord", platformUserId: "22" }))).toBeNull();
  });

  test("terms not ticked: no account, and the form can be opened again", async () => {
    const h = await harness();
    const r = await h.submit("24", "f:r", { weight: "80", height: "180", gender: { choice: "f" }, terms: false }, false);
    expect(r.text).toContain("hyväksy ne");
    expect(h.buttons(r)).toContain("m:r");
    expect(h.services.accounts.byIdentity(h.services.identities.key({ platform: "discord", platformUserId: "24" }))).toBeNull();
    // Updating the body data later: the form has the account's values, the terms already ticked.
    const p = await h.register("24");
    const again = await h.command("24", "tunnus");
    const parts = again.answer.data.components as any[];
    expect(parts[0].component.value).toBe("80");
    expect(parts[2].component.options.find((o: any) => o.value === "m").default).toBe(true);
    expect(parts[4].component.default).toBe(true);
    expect(p.gender).toBe("mies");
  });

  test("commands that need an account say how to make one, privately", async () => {
    const h = await harness();
    const r = await h.command("23", "kalja033", [], {});
    expect(r.answer.type).toBe(4);
    expect(r.answer.data.flags & 64).toBe(64);
    expect(r.text).toContain("/tunnus");
    expect((await h.command("23", "kalja033")).answer.data.flags & 64).toBe(0); // in a DM nobody else sees it anyway
  });

  test("/yhdista links this Discord login to an existing Telegram account", async () => {
    const h = await harness();
    const { profile } = h.services.accounts.register(tg(77), { name: "tgname", weight: 70, height: 170, gender: "nainen" });
    const { code } = h.services.identities.createLinkCode(profile.id);
    const r = await h.command("24", "yhdista", [{ name: "koodi", type: 3, value: code }]);
    expect(r.text).toContain("tgname");
    expect(h.services.identities.accountOf(h.services.identities.key({ platform: "discord", platformUserId: "24" }))).toBe(profile.id);
    // Used once.
    const again = await h.command("25", "yhdista", [{ name: "koodi", type: 3, value: code }]);
    expect(again.text).toContain("vanhentunut");
  });

  test("/tiedot and /data answer a link to the website's downloads, not a file, and only to the person", async () => {
    const h = await harness();
    expect((await h.command("29", "tiedot")).text).toContain("ei ole tallennettu"); // no account
    const { profile } = h.services.accounts.register(tg(79), { name: "tgname", weight: 70, height: 170, gender: "nainen" });
    await h.command("29", "yhdista", [{ name: "koodi", type: 3, value: h.services.identities.createLinkCode(profile.id).code }]);
    const link = /\(<https:\/\/kili\.test\/login#t=([\w-]+)&to=data>\)/;
    for (const [name, where] of [["tiedot", "Täydellinen tietovienti"], ["data", "CSV-tiedostot"]] as const) {
      const r = await h.command("29", name);
      expect(r.edit!.files).toEqual([]);
      expect(r.text).toContain(where);
      expect(h.services.webSessions.loginLinkAccount(link.exec(r.text)![1]!)).toBe(profile.id);
      const onServer = await h.command("29", name, [], {});
      expect(onServer.answer.data.flags & 64).toBe(64); // ephemeral
      expect(onServer.text).toMatch(link);
    }
    // Asetukset → Lataa tiedot sends it after the menu
    const { after } = await h.press("29", "m:ax");
    expect(after.flatMap((x) => x.files)).toEqual([]);
    expect(after.map((x) => h.textOf(x.body)).join("\n")).toMatch(link);
  });

  test("/whoami, and without the website /tiedot and /data (which needs a Telegram login)", async () => {
    const h = await harness({ web: false });
    await h.register("26");
    expect((await h.command("26", "whoami")).text).toContain("Paino: 80kg");
    const gdpr = await h.command("26", "tiedot");
    expect(gdpr.edit!.files).toEqual(["blakkiskili-tiedot.zip"]);
    const data = await h.command("26", "data");
    expect(data.text).toContain("Telegram-tilin");
    expect(data.edit!.files).toEqual([]);
  });

  test("/data without the website sends a zip, which /tuo takes back", async () => {
    const h = await harness({ web: false });
    const { profile } = h.services.accounts.register(tg(78), { name: "tgname", weight: 70, height: 170, gender: "nainen" });
    const { code } = h.services.identities.createLinkCode(profile.id);
    await h.command("28", "yhdista", [{ name: "koodi", type: 3, value: code }]);
    const data = await h.command("28", "data");
    expect(data.edit!.files).toEqual([expect.stringMatching(/^blakkiskili-\d{4}-\d\d-\d\d\.zip$/)]);

    h.attachmentFiles.set("export.zip", (await h.services.accounts.exportCsvZip(profile.id, 78))!.data);
    const file = { id: "a1", url: "https://cdn.discordapp.com/attachments/1/2/export.zip", filename: "export.zip", size: 1000 };
    const imported = await h.command("28", "tuo", [{ name: "tiedosto", type: 11, value: "a1" }], undefined, { attachments: { a1: file } });
    expect(imported.text).toContain("päivitetty");
  });

  test("deleting the account from settings", async () => {
    const h = await harness();
    const p = await h.register("27");
    await h.press("27", "m:ad");
    await h.press("27", "m:ad1");
    const r = await h.press("27", "m:ad2");
    expect(r.text).toContain("poistettu");
    expect(h.services.accounts.get(p.id)).toBeNull();
  });
});

describe("Discord: drinks", () => {
  test("/kalja033 logs a beer and answers only to the person: ephemeral on a server, an ordinary message in a DM", async () => {
    const h = await harness();
    const p = await h.register("31");
    expect((await h.command("31", "kalja033", [], {})).answer).toEqual({ type: 5, data: { flags: 64 } });
    const r = await h.command("31", "kalja033");
    expect(r.answer).toEqual({ type: 5, data: { flags: 0 } });
    expect(r.text).toContain("‰");
    expect(h.services.drinks.last(p.id)?.description).toContain("kalja033");
  });

  test("the menu: buttons run the same nodes, forms replace typed input", async () => {
    const h = await harness();
    const p = await h.register("32");
    const start = await h.command("32", "start");
    expect(h.buttons(start)).toContain("m:j");
    const juo = await h.press("32", "m:j");
    expect(h.buttons(juo)).toContain("m:jo");
    const form = await h.press("32", "m:jo");
    expect(form.answer.type).toBe(9);
    expect(form.answer.data.custom_id).toBe("f:jo");
    const r = await h.submit("32", "f:jo", { drink: "4 40" });
    expect(r.answer.type).toBe(6);
    expect(r.text).toContain("4cl 40%");
    expect(h.services.drinks.last(p.id)?.description).toContain("4cl 40%");
    // Undo with the same confirmation.
    const undo = await h.command("32", "laatta");
    const yes = h.buttons(undo).find((b) => b.startsWith("m:juy:"))!;
    await h.press("32", yes);
    expect(h.services.drinks.last(p.id)).toBeNull();
  });

  test("backdated drinks: one form, then the same Tallenna button", async () => {
    const h = await harness();
    const p = await h.register("33");
    const form = await h.command("33", "jalkikellotus");
    expect(form.answer.type).toBe(9);
    const r = await h.submit("33", "f:jk", { hours: "2", drinks: "33 4.7 4 40" }, false);
    expect(h.buttons(r)).toContain("m:jks");
    await h.press("33", "m:jks");
    expect(h.services.drinks.since(p.id, 0)).toHaveLength(2);
  });

  test("a long menu folds its one-button rows into a select menu within Discord's limits", async () => {
    const h = await harness();
    const p = await h.register("34");
    for (const amount of ["4 40", "33 4.7", "50 5", "16 12"]) {
      await h.submit("34", "f:jo", { drink: amount });
      await h.press("34", "m:jfa");
    }
    const juo = await h.press("34", "m:j");
    const rows = juo.edit!.body.components as any[];
    expect(rows.length).toBeLessThanOrEqual(5);
    for (const row of rows) expect(row.components.length).toBeLessThanOrEqual(5);
    const fav = h.services.favorites.list(p.id)[0]!;
    expect(h.buttons(juo)).toContain(`m:jfl:${fav.id}`);
    const before = h.services.drinks.since(p.id, 0).length;
    await h.select("34", `m:jfl:${fav.id}`);
    expect(h.services.drinks.since(p.id, 0).length).toBe(before + 1);
  });

  test("autocomplete searches the catalogue as inline mode does, and the choice logs the drink", async () => {
    const h = await harness({ products: true });
    const p = await h.register("35");
    const ac = await h.autocomplete("35", [{ name: "tuote", type: 3, value: "jallu 4 cl", focused: true }]);
    expect(ac.answer.type).toBe(8);
    const choice = ac.answer.data.choices[0];
    expect(choice.name).toContain("Jaloviina");
    expect(choice.value).toMatch(/^\d+:/);
    const r = await h.command("35", "juoma", [{ name: "tuote", type: 3, value: choice.value }]);
    expect(r.text).toContain("Jaloviina");
    expect(h.services.drinks.last(p.id)?.productId).toBeTruthy();
    // Free text searches; servings of a product autocomplete the amount.
    const search = await h.command("35", "juoma", [{ name: "tuote", type: 3, value: "karhu" }]);
    expect(h.buttons(search).some((b) => b.startsWith("m:p:7000"))).toBe(true);
    const amounts = await h.autocomplete("35", [{ name: "tuote", type: 3, value: "700004" }, { name: "maara", type: 3, value: "", focused: true }]);
    expect(amounts.answer.data.choices.length).toBeGreaterThan(0);
  });

  test("a picked product's embed shows its Alko photo; a user-added product has none", async () => {
    const h = await harness({ products: true });
    const p = await h.register("39");
    const picked = await h.command("39", "juoma", [{ name: "tuote", type: 3, value: "700004" }]);
    expect(picked.text).toContain("Karjala");
    // Beside the text: a section with the photo as its thumbnail.
    const thumbnail = (r: any) => h.allComponents(r.edit!.body).find((c: any) => c.type === 11)?.media;
    expect(thumbnail(picked)).toEqual({ url: "https://images.alko.fi/images/cs_srgb,f_auto,t_products/cdn/700004/kuva.jpg" });
    // Pressed from the search results, the same view.
    const pressed = await h.press("39", "m:p:700004");
    expect(thumbnail(pressed)?.url).toContain("/700004/");
    // Other views have no picture.
    expect(thumbnail(await h.press("39", "m:j"))).toBeUndefined();
    h.services.customProducts.save({ ean: "4006381333948", kind: "olut", name: "Pienpanimo IPA", sizeL: 0.33, abv: 6, kcal100: null }, p.id, false);
    const custom = await h.command("39", "juoma", [{ name: "tuote", type: 3, value: "e4006381333948" }]);
    expect(custom.text).toContain("Pienpanimo IPA");
    expect(thumbnail(custom)).toBeUndefined();
  });

  test("/viivakoodi: a photo attachment is decoded and looked up like a typed number", async () => {
    const h = await harness({ products: true, photos: { "beer.jpg": BEER_EAN } });
    await h.register("36");
    const photo = { id: "a1", url: "https://cdn.discordapp.com/attachments/1/2/beer.jpg", filename: "beer.jpg", size: 1000, content_type: "image/jpeg" };
    const r = await h.command("36", "viivakoodi", [{ name: "kuva", type: 11, value: "a1" }], undefined, { attachments: { a1: photo } });
    expect(r.text).toContain("Karjala");
    expect(h.buttons(r).some((b) => b.startsWith("m:ps:700004"))).toBe(true);
    const typed = await h.command("36", "viivakoodi", [{ name: "numero", type: 3, value: BEER_EAN }]);
    expect(typed.text).toContain("Karjala");
    const none = await h.command("36", "viivakoodi", [{ name: "kuva", type: 11, value: "a2" }], undefined, {
      attachments: { a2: { ...photo, id: "a2", url: "https://cdn.discordapp.com/attachments/1/2/cat.jpg" } },
    });
    expect(none.text).toContain("viivakoodia");

    // Without options: a form for the number or a photo upload.
    const form = await h.command("36", "viivakoodi");
    expect(form.answer.type).toBe(9);
    expect(form.answer.data.components.map((c: any) => c.component.type)).toEqual([4, 19]);
    expect(form.answer.data.components[1].component).toMatchObject({ required: false, file_types: ["image"] });
    const uploaded = await h.submit("36", "f:vk", { numero: "", kuva: { files: [{ ...photo, id: "a3" }] } }, false);
    expect(uploaded.text).toContain("Karjala");
    const numbered = await h.submit("36", "f:vk", { numero: BEER_EAN, kuva: { files: [] } }, false);
    expect(numbered.text).toContain("Karjala");
    expect((await h.submit("36", "f:vk", { numero: "", kuva: { files: [] } }, false)).text).toContain("/viivakoodi");
  });

  test("/kuvaaja sends the chart as an attachment in the embed", async () => {
    const h = await harness();
    await h.register("37");
    await h.command("37", "kalja05");
    const r = await h.command("37", "kuvaaja");
    expect(r.edit!.files).toEqual(["kuvaaja.png"]);
    expect(h.allComponents(r.edit!.body).find((c: any) => c.type === 12).items[0].media.url).toBe("attachment://kuvaaja.png");
  });
});

describe("Discord: a server is a group", () => {
  test("the first /moro makes the server's group; listings are public; people who left the server are taken out", async () => {
    const h = await harness();
    await h.register("41");
    const member = await h.register("43");
    h.discord.members.add("43");
    const groupId = h.services.groups.discordGroupId(GUILD);
    const moro = await h.command("43", "moro", [], {});
    expect(moro.text).toContain("Testipalvelin");
    expect(moro.answer).toEqual({ type: 5, data: { flags: 0 } });
    expect(h.services.groups.get(groupId)).toMatchObject({ kind: "discord", name: "Testipalvelin", memberCount: 1 });
    const again = await h.command("43", "moro", [], {});
    expect(again.text).toContain("Olet jo");
    expect(again.answer.data.flags & 64).toBe(64);
    await h.command("43", "kalja05");
    h.clock.now += 30 * 60_000;
    const listing = await h.command("41", "promillet", [], {});
    expect(listing.answer).toEqual({ type: 5, data: { flags: 0 } });
    expect(listing.text).toContain("user43");

    // They leave the server: the next listing (after the cache) asks Discord and drops them.
    h.discord.members.delete("43");
    h.clock.now += 10 * 60_000;
    const later = await h.command("41", "promillet", [], {});
    expect(later.text).not.toContain("user43");
    expect(h.services.groups.isMemberOf(member.id, groupId)).toBe(false);
  });

  test("only Discord not knowing the member means they left; a server the bot can't see says nothing", async () => {
    const answer = async (status: number, code: number) => {
      const fetchFn = (async () => Response.json({ code, message: "" }, { status })) as unknown as typeof fetch;
      return (await new DiscordApi({ applicationId: "1", botToken: "t", fetch: fetchFn }).guildMember(GUILD, "43")).where;
    };
    expect(await answer(404, 10007)).toBe("out");
    expect(await answer(404, 10013)).toBe("out"); // the Discord account is gone
    expect(await answer(404, 10004)).toBe("unknown");
    expect(await answer(403, 50001)).toBe("unknown");
  });

  test("/yhteenveto posts the server's night publicly, the chart in the embed; only on a server", async () => {
    const h = await harness();
    await h.register("45");
    h.discord.members.add("45");
    await h.command("45", "moro", [], {});
    await h.command("45", "kalja05");
    h.clock.now += 20 * 60_000;
    await h.command("45", "kalja05");
    const r = await h.command("45", "yhteenveto", [], {});
    expect(r.answer).toEqual({ type: 5, data: { flags: 0 } });
    expect(r.text).toContain("Perjantai-illan yhteenveto");
    expect(r.text).toContain("Testipalvelin");
    expect(r.text).toContain("2 juomaa");
    expect(r.edit!.files).toEqual(["yhteenveto.png"]);
    expect(h.allComponents(r.edit!.body).find((c: any) => c.type === 12).items[0].media.url).toBe("attachment://yhteenveto.png");
    expect((await h.command("45", "yhteenveto")).text).not.toContain("yhteenveto");
  });

  test("a server shows an account with a Telegram login by its Discord names; Telegram and web groups keep the Telegram ones", async () => {
    const h = await harness();
    const { profile } = h.services.accounts.register(tg(77), { name: "tgname", fullName: "Tessa Telegram", weight: 70, height: 170, gender: "nainen" });
    await h.command("24", "yhdista", [{ name: "koodi", type: 3, value: h.services.identities.createLinkCode(profile.id).code }]);
    h.discord.members.add("24");
    await h.command("24", "moro", [], {});
    await h.command("24", "kalja05");
    h.clock.now += 30 * 60_000;
    const server = h.services.groups.discordGroupId(GUILD);
    const shown = (groupId: string) => h.services.groups.members(groupId).map((m) => [m.name, m.fullName]);
    expect(shown(server)).toEqual([["user24", "User 24"]]);
    for (const [name, args] of [["promillet", []], ["stats", []]] as const) {
      const text = (await h.command("24", name, [...args], {})).text;
      expect(text).toContain("user24");
      expect(text).not.toContain("tgname");
    }
    // Elsewhere the account's own names, which follow Telegram.
    h.services.groups.join(profile.id, -100123, "Telegram-ryhmä");
    expect(shown(h.services.deps.crypto.groupKey(-100123))).toEqual([["tgname", "Tessa Telegram"]]);
    const web = h.services.groups.createWeb(profile.id, "Verkko");
    if (web === "limit") throw new Error("limit");
    expect(shown(web.id)).toEqual([["tgname", "Tessa Telegram"]]);
    // Opening the name settings changes nothing; both logins' names are offered.
    const chooser = await h.press("24", "m:amn");
    for (const name of ["Telegram: tgname", "Discord: user24"]) expect(JSON.stringify(h.allComponents(chooser.edit!.body))).toContain(name);
    expect(h.services.accounts.get(profile.id)!.name).toBe("tgname");
    // A new Discord name reaches the server's group with the next interaction.
    await h.send("24", { type: 2, data: { name: "help", options: [] }, user: { id: "24", username: "uusi", global_name: "Uusi Nimi" } });
    expect(shown(server)).toEqual([["uusi", "Uusi Nimi"]]);
    expect((h.services.accounts.exportGdpr(profile.id)!["logins.json"] as any).identities.find((i: any) => i.platform === "discord").names).toEqual({ name: "uusi", fullName: "Uusi Nimi" });
  });

  test("Ryhmät shows the account's web groups, not the server's", async () => {
    const h = await harness();
    const p = await h.register("28");
    h.discord.members.add("28");
    await h.command("28", "moro", [], {});
    expect(h.buttons(await h.press("28", "m:w"))).toEqual(["https://kili.test", "m:g", "m:s"]);
    expect((await h.press("28", "m:g")).text).toContain("Et ole missään verkkoryhmässä");
    const web = h.services.groups.createWeb(p.id, "Verkko");
    if (web === "limit") throw new Error("limit");
    await h.command("28", "kalja05");
    h.clock.now += 30 * 60_000;
    const shown = await h.press("28", "m:g");
    expect(shown.text).toContain("Verkko");
    expect(shown.text).toContain("user28");
    expect(h.buttons(shown)).toEqual([`https://kili.test/groups/${web.id}`, "m:w"]);
  });

  test("an own name is typed in a form; the server still shows the Discord names", async () => {
    const h = await harness();
    await h.register("27");
    h.discord.members.add("27");
    await h.command("27", "moro", [], {});
    const own = () => h.services.accounts.byIdentity(h.services.identities.key({ platform: "discord", platformUserId: "27" }))!;
    expect(own()).toMatchObject({ name: "user27", nameFollows: "discord" });
    expect((await h.submit("27", "f:amo", { name: "@x" })).text).toContain("2–32");
    expect((await h.submit("27", "f:amo", { name: "Oma Nimi" })).text).toContain("Oma Nimi");
    await h.command("27", "help");
    expect(own()).toMatchObject({ name: "Oma Nimi", fullName: null, nameFollows: null });
    expect(h.services.groups.members(h.services.groups.discordGroupId(GUILD))[0]).toMatchObject({ name: "user27", fullName: "User 27" });
    await h.press("27", "m:amn:discord");
    expect(own()).toMatchObject({ name: "user27", fullName: "User 27", nameFollows: "discord" });
  });

  test("a member whose Discord login never used the bot is nameless on the server until the membership check names them", async () => {
    const h = await harness();
    await h.register("25");
    h.discord.members.add("25");
    h.discord.members.add("26");
    await h.command("25", "moro", [], {});
    // Linked and joined on the website.
    const { profile } = h.services.accounts.register(tg(78), { name: "tgname", fullName: "Tessa Telegram", weight: 70, height: 170, gender: "nainen" });
    h.services.identities.link(profile.id, { platform: "discord", platformUserId: "26" });
    h.services.groups.joinDiscord(profile.id, GUILD, null);
    const shown = () => h.services.groups.members(h.services.groups.discordGroupId(GUILD)).find((m) => m.userId === profile.id)!;
    expect(shown()).toMatchObject({ name: "Discord-käyttäjä", fullName: null });
    await h.command("25", "promillet", [], {});
    expect(shown()).toMatchObject({ name: "user26", fullName: "User 26" });
  });

  test("the server's own commands count as using the group that night, a drink logged there doesn't", async () => {
    const h = await harness();
    await h.register("45");
    h.discord.members.add("45");
    const nights = () => (h.services.deps.db.query("SELECT count(*) AS n FROM group_use_nights").get() as { n: number }).n;
    await h.command("45", "promillet", [], {});
    expect(nights()).toBe(0); // no group yet
    await h.command("45", "moro", [], {});
    expect(nights()).toBe(1);
    h.clock.now += 24 * 60 * 60_000;
    await h.command("45", "kalja05", [], {});
    expect(nights()).toBe(1);
    await h.command("45", "promillet", [], {});
    expect(nights()).toBe(2);
  });

  test("before anyone says /moro nothing is stored and the lists are empty; group commands need a server", async () => {
    const h = await harness();
    await h.register("44");
    const listing = await h.command("44", "promillet", [], {});
    expect(listing.answer).toEqual({ type: 5, data: { flags: 0 } });
    expect(h.services.groups.get(h.services.groups.discordGroupId(GUILD))).toBeNull();
    expect((await h.command("44", "poistu", [], {})).text).toContain("Et ole");
    const dm = await h.command("44", "moro");
    expect(dm.text).toContain("palvelimella");
    // No commands to link servers to web groups any more
    expect(commandPayload(h.config).map((c) => c.name)).not.toContain("yhdista-ryhma");
  });

  test("/poistu leaves; on the website members see the server's group, can leave it, and nobody owns it", async () => {
    const h = await harness();
    const a = await h.register("61");
    const b = await h.register("62");
    h.discord.members.add("61");
    h.discord.members.add("62");
    await h.command("61", "moro", [], {});
    await h.command("62", "moro", [], {});
    const groupId = h.services.groups.discordGroupId(GUILD);
    expect((await h.command("62", "poistu", [], {})).text).toContain("Testipalvelin");
    expect(h.services.groups.isMemberOf(b.id, groupId)).toBe(false);
    await h.command("62", "moro", [], {});

    const { serveTestApp } = await import("./helpers.ts");
    const origin = "https://kili.test";
    const app = serveTestApp({ services: h.services, botToken: "1:x", botUsername: "kili", origin, discordBot: h.bot });
    const call = async (method: string, path: string, who: { id: string }, body?: unknown) => {
      const cookie = `__Host-kili=${h.services.webSessions.createSession(who.id, null).sessionToken}`;
      const headers: Record<string, string> = { cookie, ...(method === "GET" ? {} : { origin, "x-kili": "1", "content-type": "application/json" }) };
      const res = await app(new Request(`${origin}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }));
      return { status: res.status, body: (await res.json()) as any };
    };
    try {
      expect((await call("GET", "/api/groups", a)).body.groups).toEqual([expect.objectContaining({ id: groupId, kind: "discord", name: "Testipalvelin", isOwner: false })]);
      const page = await call("GET", `/api/groups/${groupId}`, a);
      expect(page.body.group).toMatchObject({ kind: "discord", memberCount: 2 });
      expect((await call("PATCH", `/api/groups/${groupId}`, a, { name: "Muu" })).status).toBe(403);
      expect((await call("POST", `/api/groups/${groupId}/invite`, a)).status).toBe(409);
      expect((await call("POST", `/api/groups/${groupId}/leave`, a)).status).toBe(200);
      expect(h.services.groups.memberIds(groupId)).toEqual([b.id]);
    } finally {
      app.close();
    }
  });
});

describe("Discord: command registration", () => {
  test("keeps the Entry Point command Discord made, which a bulk overwrite may not remove", async () => {
    const h = await harness();
    const entry = { id: "900", name: "launch", description: "", type: 4, handler: 2, integration_types: [0], contexts: [0], version: "1", application_id: APP_ID };
    h.discord.setCommands([entry]);
    await h.api.putCommands(commandPayload(h.config));
    const names = h.discord.commands().map((c) => c.name);
    expect(names).toContain("promillet");
    expect(h.discord.commands().find((c) => c.type === 4)).toEqual({ id: "900", name: "launch", description: "", type: 4, handler: 2, integration_types: [0], contexts: [0] });
    // Without one, the list is sent as it is.
    h.discord.setCommands([]);
    await h.api.putCommands(commandPayload(h.config));
    expect(h.discord.commands().some((c) => c.type === 4)).toBe(false);
  });
});

describe("Discord: admins and notifications", () => {
  test("admin commands: discord:<id> in ADMIN_IDS, or an account with an admin Telegram login", async () => {
    const h = await harness();
    expect((await h.command("51", "admin", [{ name: "stats", type: 1, options: [] }])).text).toContain("Ei käyttöoikeutta");
    expect((await h.command(ADMIN, "admin", [{ name: "stats", type: 1, options: [] }])).text).toContain("Tilastoja");
    // Telegram admin 1 links Discord 52.
    const { profile } = h.services.accounts.register(tg(1), { name: "admin", weight: 70, height: 170, gender: "mies" });
    h.services.identities.link(profile.id, { platform: "discord", platformUserId: "52" });
    expect((await h.command("52", "admin", [{ name: "stats", type: 1, options: [] }])).text).toContain("Tilastoja");
  });

  test("a report of a user-added product reaches the admins", async () => {
    const h = await harness({ products: true });
    const adder = await h.register("53");
    h.services.customProducts.save({ ean: "4006381333948", kind: "olut", name: "Pienpanimo IPA", sizeL: 0.33, abv: 6, kcal100: null }, adder.id, false);
    await h.register("54");
    await h.submit("54", "f:br:4006381333948", { message: "Väärä vahvuus" });
    expect(h.adminNotes.join("\n")).toContain("Pienpanimo IPA");
    expect(h.adminNotes.join("\n")).toContain("https://kili.test/admin");
    expect(h.adminNotes.join("\n")).not.toContain("Väärä vahvuus");
  });

  test("warnings reach a Discord-only account by DM; closed DMs are undeliverable", async () => {
    const h = await harness();
    const p = await h.register("55");
    const deps = { api: {} as Api, services: h.services, discord: h.api };
    expect((await notifyAccount(deps, p.id, { telegram: "<b>Hei</b>" })).channel).toBe("discord");
    const dm = h.discord.sent.find((s) => s.path === "/channels/dm55/messages")!;
    expect(h.textOf(dm.body)).toBe("**Hei**");
    expect(dm.body.flags).toBe(32768);
    h.discord.closedDms.add("55");
    expect((await notifyAccount(deps, p.id, { telegram: "Hei" })).status).toBe("undeliverable");
  });

  test("unseen announcements: once after an answer, and not again by the job", async () => {
    const t = Date.parse("2026-11-06T20:00:00Z");
    const later = new Date(t + 3_600_000).toISOString();
    const h = await harness({ announcements: [{ publishedAt: later, text: "Uutta!", push: true }] });
    const p = await h.register("56");
    h.clock.now = t + 2 * 3_600_000;
    const r = await h.command("56", "help");
    expect(r.after.some((s) => s.method === "POST" && JSON.stringify(s.body).includes("Uutta!"))).toBe(true);
    expect((await h.command("56", "help")).after.some((s) => JSON.stringify(s.body).includes("Uutta!"))).toBe(false);

    const other = await h.register("57");
    expect(h.services.announcements.unseen(other)).toHaveLength(0); // new accounts get no backlog
    const result = await runAnnouncementJob({ api: {} as never, services: h.services, discord: h.api }, async () => {});
    expect(result.sent).toBe(0); // 56 saw it already; 57 joined after it
    expect(h.services.announcements.unseen(p)).toHaveLength(0);
  });
});

describe("Discord: secrets and order", () => {
  test("no token reaches the logs when Discord fails", async () => {
    const h = await harness();
    const lines: string[] = [];
    const target = { log: (...a: unknown[]) => lines.push(a.join(" ")), info: () => {}, warn: () => {}, debug: () => {}, error: (...a: unknown[]) => lines.push(a.map(String).join(" ")) };
    const restore = installLogRedaction([BOT_TOKEN], target);
    const saved = console.error;
    console.error = target.error;
    try {
      const failing = new DiscordApi({ applicationId: APP_ID, botToken: BOT_TOKEN, fetch: (async () => new Response('{"code":0,"message":"boom"}', { status: 400 })) as unknown as typeof fetch });
      const bot = createDiscordBot(h.config, h.services, { api: failing, limiter: new RateLimiter(10_000, 60_000) });
      const body = JSON.stringify({ id: "x1", type: 2, token: "aW50ZXJhY3Rpb246c2VjcmV0", user: { id: "61", username: "a" }, data: { name: "help" } });
      await bot.handle(await h.signed(body));
      await bot.idle();
    } finally {
      console.error = saved;
      restore();
    }
    expect(lines.length).toBeGreaterThan(0);
    for (const l of lines) {
      expect(l).not.toContain(BOT_TOKEN);
      expect(l).not.toContain("aW50ZXJhY3Rpb246c2VjcmV0");
    }
  });

  test("an answer that reaches Discord before the acknowledgement is tried again, for a while", async () => {
    const h = await harness();
    // Instant answers (/help): Discord doesn't know the interaction yet.
    h.discord.refuseWebhooks(2);
    const r = await h.command("71", "help", [], {});
    expect(r.text).toContain("/tunnus");
    expect(r.after.filter((s) => s.method === "PATCH")).toHaveLength(3);

    // Never acknowledged (Discord gave up on it): it stops trying, and the failure is logged without the token.
    h.discord.refuseWebhooks(100);
    const logged: string[] = [];
    const original = console.error;
    console.error = (...a: unknown[]) => void logged.push(a.map(String).join(" "));
    try {
      const gone = await h.command("72", "help");
      expect(gone.after.filter((s) => s.method === "PATCH").length).toBeLessThanOrEqual(10);
    } finally {
      console.error = original;
      h.discord.refuseWebhooks(0);
    }
    expect(logged.join("\n")).toContain("(10015)");
    expect(logged.join("\n")).not.toContain("aW50ZXJhY3Rpb246");
  });

  test("one user's interactions are handled in order, and others don't wait for them", async () => {
    const h = await harness();
    const p = await h.register("62");
    await h.register("63");
    // Discord's side doesn't answer at all until released: every acknowledgement must still come
    // back (if one waited for Discord, this would hang), and the answers follow afterwards.
    const release = h.discord.holdWebhooks();
    const request = (user: string, id: string, name: string) =>
      h.signed(JSON.stringify({ id, type: 2, token: `aW50ZXJhY3Rpb246${id}`, user: { id: user, username: `u${user}` }, data: { name } }));
    // Signed first, then delivered in this order (as Discord would send them).
    const requests = await Promise.all([request("62", "o1", "kalja033"), request("62", "o2", "kalja05"), request("63", "o3", "help")]);
    const acks: Response[] = [];
    for (const r of requests) acks.push(await h.bot.handle(r));
    expect(await Promise.all(acks.map((r) => r.json()))).toEqual([
      { type: 5, data: { flags: 0 } },
      { type: 5, data: { flags: 0 } },
      { type: 5, data: { flags: 0 } },
    ]);
    // While Discord holds the first person's first answer, the other person's answer is on its way,
    // and the first person's second command waits its turn.
    const sentFor = (id: string) => h.discord.sent.some((x) => x.path.includes(`aW50ZXJhY3Rpb246${id}`));
    for (let i = 0; i < 200 && !(sentFor("o1") && sentFor("o3")); i += 1) await Bun.sleep(10);
    expect(sentFor("o1")).toBe(true);
    expect(sentFor("o3")).toBe(true);
    expect(sentFor("o2")).toBe(false);
    release();
    await h.bot.idle();
    const descriptions = h.services.drinks.since(p.id, 0).map((d) => d.description);
    expect(descriptions[0]).toContain("kalja033");
    expect(descriptions[1]).toContain("kalja05");
  });
});

describe("Discord: command registration", () => {
  test("within Discord's limits; the Activity's Entry Point only with DISCORD_ACTIVITY", async () => {
    const { commandPayload } = await import("../src/discord/commands.ts");
    const h = await harness();
    const plain = commandPayload(h.config);
    expect(plain.length).toBeLessThanOrEqual(100);
    for (const c of plain.filter((c) => c.type === 1) as any[]) {
      expect(c.name).toMatch(/^[-_\p{Ll}\p{N}]{1,32}$/u);
      expect(c.description.length).toBeLessThanOrEqual(100);
      // Finnish by default, English for English clients, for the options too.
      expect(c.description_localizations["en-US"].length).toBeLessThanOrEqual(100);
      expect(c.description_localizations["en-GB"]).toBe(c.description_localizations["en-US"]);
      expect(c.description).not.toBe(c.description_localizations["en-US"]);
      for (const o of c.options ?? []) expect(o).toMatchObject({ description: expect.any(String), description_localizations: { "en-US": expect.any(String) } });
      expect((c.options ?? []).length).toBeLessThanOrEqual(25);
      // Without DISCORD_USER_INSTALL: servers that have the app, and its DM.
      expect(c.integration_types).toEqual([0]);
    }
    expect(new Set(plain.map((c) => c.name)).size).toBe(plain.length);
    expect(plain.some((c) => c.type === 4)).toBe(false);
    // The member's apps menu item: a user command, servers with the app only, no description.
    const member = plain.filter((c) => c.type === 2) as any[];
    expect(member).toEqual([
      { name: "Promillet", name_localizations: { "en-US": "Permilles", "en-GB": "Permilles", "sv-SE": "Promille" }, type: 2, integration_types: [0], contexts: [0] },
    ]);

    // Installed to an account too: everything but the server's group commands, also in group DMs.
    const user = commandPayload({ ...h.config, discord: { ...h.config.discord!, userInstall: true } }) as any[];
    for (const name of ["juoma", "promillet", "kuvaaja", "start", "tiedot"]) {
      expect(user.find((c) => c.name === name)).toMatchObject({ integration_types: [0, 1], contexts: [0, 1, 2] });
    }
    for (const name of ["moro", "poistu", "yhteenveto", "Promillet"]) {
      expect(user.find((c) => c.name === name)).toMatchObject({ integration_types: [0], contexts: [0] });
    }

    const withActivity = commandPayload({ ...h.config, discord: { ...h.config.discord!, activity: true } });
    const entry = withActivity.filter((c) => c.type === 4) as any[];
    expect(entry).toHaveLength(1);
    expect(entry[0]).toMatchObject({ handler: 2, contexts: [0], integration_types: [0] });
    expect(entry[0].name).toMatch(/^[-_\p{Ll}\p{N}]{1,32}$/u);
  });
});

describe("restrictions", () => {
  test("a suspended account gets only its data, the texts and deletion", async () => {
    const h = await harness({ products: true });
    const p = await h.register("41");
    h.services.restrictions.set(p.id, "all", null);

    for (const r of [await h.command("41", "start"), await h.command("41", "kalja05"), await h.press("41", "m:j"), await h.submit("41", "f:jo", { drink: "33 4.7" })]) {
      expect(r.answer.type).toBe(4); // answered at once, nothing deferred
      expect(r.text).toContain("estänyt tunnuksesi käytön toistaiseksi");
      expect(h.allComponents(r.answer.data).filter((c: any) => c.type === 2).map((c: any) => c.custom_id)).toEqual(["m:h", "m:ad"]);
    }
    expect(h.services.drinks.last(p.id)).toBeNull();
    expect((await h.autocomplete("41", [{ name: "tuote", type: 3, value: "karhu", focused: true }])).answer.data.choices).toEqual([]);

    expect((await h.command("41", "tiedot")).text).toContain("/login#t=");
    expect((await h.press("41", "m:hp")).text).toContain("Rekisterinpitäjä");
    expect((await h.press("41", "m:hu")).text).toContain("Mitä uutta");
    await h.press("41", "m:ad");
    await h.press("41", "m:ad1");
    await h.press("41", "m:ad2");
    expect(h.services.accounts.get(p.id)).toBeNull();
  });
});

describe("Discord: installs, the Activity button, the apps menu", () => {
  test("installed only to the person's account: personal answers only for them, no group on that server or in a group DM", async () => {
    const h = await harness();
    await h.register("81");
    await h.command("81", "kalja05");
    const elsewhere = { userInstallOnly: true };
    const listing = await h.command("81", "promillet", [], elsewhere);
    expect(listing.answer).toEqual({ type: 5, data: { flags: 64 } });
    expect(listing.text).not.toContain("rippitaso"); // the personal summary, not a server's listing
    expect(h.services.groups.get(h.services.groups.discordGroupId(GUILD))).toBeNull();
    expect((await h.command("81", "moro", [], elsewhere)).text).toContain("palvelimella");
    // A group DM: no server, but others read along, so only for the person.
    const groupDm = await h.send("81", { type: 2, context: 2, data: { name: "kalja033", type: 1, options: [] } });
    expect(groupDm.answer.data.flags).toBe(64);
    expect(groupDm.text).toContain("kcal");
  });

  test("the server's listings launch the Activity with DISCORD_ACTIVITY, once the server has a group", async () => {
    const h = await harness({ discord: { activity: true } });
    await h.register("82");
    h.discord.members.add("82");
    expect(h.buttons(await h.command("82", "promillet", [], {}))).not.toContain("act"); // nobody has said /moro
    await h.command("82", "moro", [], {});
    for (const name of ["promillet", "annokset", "kuvaaja", "yhteenveto"]) expect(h.buttons(await h.command("82", name, [], {}))).toContain("act");
    const launched = await h.press("82", "act", {});
    expect(launched.answer).toEqual({ type: 12 });
    // In a DM there is no server's screen.
    expect((await h.press("82", "act")).answer.type).toBe(4);

    const off = await harness();
    await off.register("83");
    off.discord.members.add("83");
    await off.command("83", "moro", [], {});
    expect(off.buttons(await off.command("83", "promillet", [], {}))).not.toContain("act");
    expect((await off.press("83", "act", {})).answer.type).toBe(4);
  });

  test("Promillet in a member's apps menu: their line of the listing, only for the person asking", async () => {
    const h = await harness();
    const target = await h.register("84");
    await h.register("85");
    h.discord.members.add("84");
    h.discord.members.add("85");
    await h.command("84", "moro", [], {});
    await h.command("84", "kalja05");
    const ask = (asker: string, id: string) =>
      h.send(asker, { type: 2, data: { name: "Promillet", type: 2, target_id: id, resolved: { users: { [id]: { id, username: `user${id}`, global_name: `User ${id}` } } } } }, {});
    const r = await ask("85", "84");
    expect(r.answer).toEqual({ type: 5, data: { flags: 64 } });
    expect(r.text).toContain("Testipalvelin");
    expect(r.text).toContain("user84"); // the server's name for them
    expect(r.text).toContain("‰");
    expect(h.services.groups.statusesOf(h.services.groups.discordGroupId(GUILD)).some((s) => s.userId === target.id)).toBe(true);
    // Someone not in the group (no /moro): nothing about them.
    const outside = await ask("84", "85");
    expect(outside.text).toContain("ei ole ryhmän");
    expect(outside.text).not.toContain("‰");
    // Not in a DM.
    expect((await h.send("85", { type: 2, data: { name: "Promillet", type: 2, target_id: "84" } })).text).toContain("palvelimella");
  });

  test("a message sent before Components V2 keeps its embed when its buttons update it", async () => {
    const h = await harness();
    await h.register("86");
    const old = await h.press("86", "m:j", undefined, true);
    expect(old.edit!.body.embeds[0].description).toContain("Juo");
    expect(old.edit!.body.flags).toBeUndefined();
    const fresh = await h.press("86", "m:j");
    expect(fresh.edit!.body.embeds).toBeUndefined();
    expect(fresh.edit!.body.flags).toBe(32768);
  });

  test("files are shown in the message: the chart as a picture, other files as files", async () => {
    const h = await harness({ web: false });
    await h.register("87");
    const r = await h.command("87", "tiedot");
    expect(r.edit!.files).toEqual(["blakkiskili-tiedot.zip"]);
    expect(h.allComponents(r.edit!.body).find((c: any) => c.type === 13).file.url).toBe("attachment://blakkiskili-tiedot.zip");
  });
});

describe("Discord: webhook events", () => {
  test("PING, an install counted, and removing the app ends the website sessions signed in with that Discord login", async () => {
    const h = await harness();
    const p = await h.register("91");
    const event = (type: string, data: unknown) => JSON.stringify({ version: 1, application_id: APP_ID, type: 1, event: { type, timestamp: "2026-12-15T12:00:00Z", data } });

    const ping = await h.bot.handleEvent(await h.signed(JSON.stringify({ version: 1, application_id: APP_ID, type: 0 })));
    expect(ping.status).toBe(204);
    expect(await ping.text()).toBe("");
    expect((await h.bot.handleEvent(new Request("https://kili.test/api/discord/events", { method: "POST", body: "{}" }))).status).toBe(401);

    const installed = await h.bot.handleEvent(await h.signed(event("APPLICATION_AUTHORIZED", { integration_type: 1, scopes: ["applications.commands"], user: { id: "91" } })));
    expect(installed.status).toBe(204);
    expect(JSON.stringify(h.services.stats.commandUsage())).toContain("discord_asennus_kayttaja");

    const discordLogin = h.services.identities.key({ platform: "discord", platformUserId: "91" });
    const viaDiscord = h.services.webSessions.createSession(p.id, discordLogin);
    const otherLogin = h.services.webSessions.createSession(p.id, null);
    const removed = await h.bot.handleEvent(await h.signed(event("APPLICATION_DEAUTHORIZED", { user: { id: "91" } })));
    expect(removed.status).toBe(204);
    expect(h.services.webSessions.authenticate(viaDiscord.sessionToken)).toBeNull();
    expect(h.services.webSessions.authenticate(otherLogin.sessionToken)).not.toBeNull();
  });

  test("the route skips the same-origin check, as the interactions route does", async () => {
    const { serveTestApp } = await import("./helpers.ts");
    const h = await harness();
    const app = serveTestApp({ services: h.services, botToken: "1:x", botUsername: "kili", origin: "https://kili.test", discordBot: h.bot });
    try {
      const ping = await h.signed(JSON.stringify({ version: 1, application_id: APP_ID, type: 0 }));
      const res = await app(new Request("https://kili.test/api/discord/events", { method: "POST", headers: ping.headers, body: await ping.text() }));
      expect(res.status).toBe(204);
    } finally {
      app.close();
    }
  });
});

describe("Discord: the application's emojis", () => {
  test("uploaded when missing, then the goat in texts and button labels becomes the kili", async () => {
    const { useAppEmojis } = await import("../src/discord/emojis.ts");
    const h = await harness();
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff]);
    const first = await h.api.syncEmojis([{ name: "kili", data: jpeg, contentType: "image/jpeg" }]);
    expect(first).toEqual([{ id: "700000000000000001", name: "kili" }]);
    // Already there: not uploaded again.
    expect(await h.api.syncEmojis([{ name: "kili", data: jpeg, contentType: "image/jpeg" }])).toEqual(first);
    expect(h.discord.sent.filter((s) => s.method === "POST" && s.path.endsWith("/emojis"))).toHaveLength(1);

    useAppEmojis(first);
    try {
      const h2 = await harness({ discord: { activity: true } });
      await h2.register("92");
      h2.discord.members.add("92");
      await h2.command("92", "moro", [], {});
      const start = await h2.command("92", "start");
      expect(start.text).toContain("<:kili:700000000000000001> **Bäää");
      expect(start.text).not.toContain("🐐");
      const listing = await h2.command("92", "promillet", [], {});
      const button = h2.allComponents(listing.edit!.body).find((c: any) => c.custom_id === "act");
      expect(button).toMatchObject({ label: "Avaa näyttö", emoji: { id: "700000000000000001", name: "kili" } });
    } finally {
      useAppEmojis([]);
    }
  });
});

describe("Discord: English", () => {
  test("a person who picks English gets English, privately; public answers on a server stay Finnish", async () => {
    const h = await harness();
    const en = { locale: "en-US" };
    // Discord's language doesn't decide: Finnish until picked.
    const start = await h.send("91", { type: 2, ...en, data: { name: "tunnus", type: 1, options: [] } });
    expect(start.text).toContain("Valitse kieli");
    expect((await h.press("91", "m:r:l:en")).text).toContain("Choose your language");
    const form = await h.press("91", "m:r");
    expect(form.answer.type).toBe(9);
    expect(JSON.stringify(form.answer.data)).toContain("Terms of use");
    const done = await h.send("91", {
      type: 5,
      ...en,
      data: {
        custom_id: "f:r",
        components: [
          { type: 18, component: { type: 4, custom_id: "weight", value: "80" } },
          { type: 18, component: { type: 4, custom_id: "height", value: "180" } },
          { type: 18, component: { type: 21, custom_id: "gender", value: "m" } },
          { type: 18, component: { type: 23, custom_id: "terms", value: true } },
        ],
        resolved: { attachments: {} },
      },
    });
    expect(done.text).toContain("Your account was created");
    const p = h.services.accounts.byIdentity(h.services.identities.key({ platform: "discord", platformUserId: "91" }))!;
    expect(p.locale).toBe("en");

    // The account's language holds even when Discord says nothing about it.
    expect((await h.command("91", "kalja033")).text).toContain("Tonight's drinks have about");
    expect((await h.command("91", "promillet")).text).toContain("You'll be sober in");
    // Ephemeral on a server: still the person's own language.
    const privately = await h.command("91", "kalja033", [], {});
    expect(privately.answer).toEqual({ type: 5, data: { flags: 64 } });
    expect(privately.text).toContain("Tonight's drinks have about");
    expect((await h.command("91", "moro", [], {})).text).toContain("Testipalvelin");
    const listing = await h.command("91", "promillet", [], {});
    expect(listing.answer).toEqual({ type: 5, data: { flags: 0 } });
    expect(listing.text).toContain("rippitaso");
    expect((await h.command("91", "komennot")).text).toContain("Commands");
  });
});

test("how long Discord waits for its answer is measured, and how long the result takes", async () => {
  const load = new Load();
  const h = await harness({ load });
  h.services.accounts.register({ platform: "discord", platformUserId: "77" }, { name: "x", weight: 80, height: 180, gender: "mies" });
  await h.command("77", "kalja033");
  const { workMs } = load.take();
  expect(workMs.discord!.n).toBe(1);
  expect(workMs.discordWork!.n).toBe(1);
});
