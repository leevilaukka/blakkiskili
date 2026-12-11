// End-to-end: the real Discord bot + services against a fake Discord. Interactions are signed
// with a key generated here, as Discord signs them; the bot's answers are the HTTP responses, and
// everything it sends afterwards (filled-in answers, follow-ups, DMs) goes through the fake.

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
  /** The application's registered commands. */
  let commands: any[] = [];
  let webhookDelay = 0;
  /** Webhook calls Discord refuses first, as when the bot's edit beats its acknowledgement there. */
  let unacknowledged = 0;
  /** While set, webhook calls wait for it (Discord being slow, for as long as a test wants). */
  let held: Promise<void> | null = null;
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
    if (url.hostname === "cdn.discordapp.com") return new Response(url.pathname.split("/").pop() ?? "");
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
    if (member) return members.has(member[2]!) ? ok({ user: { id: member[2] } }) : notFound(10007);
    if (/^\/guilds\/\d+$/.test(path)) return ok({ id: GUILD, name: "Testipalvelin" });
    const inst = /^\/applications\/\d+\/activity-instances\/(.+)$/.exec(path);
    if (inst) return instances.has(decodeURIComponent(inst[1]!)) ? ok(instances.get(decodeURIComponent(inst[1]!))) : notFound(10000);
    return ok({});
  }) as typeof fetch;
  return {
    fetchFn,
    sent,
    members,
    closedDms,
    instances,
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
  discord: { applicationId: APP_ID, clientSecret: "client-secret-0123456789", botToken: BOT_TOKEN, publicKey, activity: false },
});

/** Every message the bot sends: no Telegram HTML may be left in it. */
function assertMarkdown(m: any) {
  for (const e of m?.embeds ?? []) expect(e.description).not.toMatch(/<\/?(b|i|code|a)\b[^>]*>/);
  if (typeof m?.content === "string") expect(m.content).not.toMatch(/<\/?(b|i|code|a)\b[^>]*>/);
}

async function harness(opts: { announcements?: Announcement[]; products?: boolean; photos?: Record<string, string | null> } = {}) {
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
  const api = new DiscordApi({ applicationId: APP_ID, botToken: BOT_TOKEN, fetch: discord.fetchFn, ackRetryMs: [5, 5, 5, 5] });
  const adminNotes: string[] = [];
  const bot = createDiscordBot(config, env.services, {
    api,
    limiter: new RateLimiter(10_000, 60_000),
    notifyAdmins: async (html) => void adminNotes.push(html),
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
  async function send(user: string, i: Record<string, unknown>, guild?: { permissions?: string }) {
    seq += 1;
    const interaction = {
      id: `i${seq}`,
      token: `aW50ZXJhY3Rpb246${seq}token`,
      application_id: APP_ID,
      ...(guild
        ? { guild_id: GUILD, member: { user: { id: user, username: `user${user}`, global_name: `User ${user}` }, permissions: guild.permissions ?? "0" } }
        : { user: { id: user, username: `user${user}`, global_name: `User ${user}` } }),
      ...i,
    };
    const before = discord.sent.length;
    const res = await bot.handle(await signed(JSON.stringify(interaction)));
    const answer: any = res.status === 200 ? await res.json() : null;
    await bot.idle();
    const after = discord.sent.slice(before).filter((s) => s.path.includes(`/webhooks/${APP_ID}/aW50ZXJhY3Rpb246${seq}token`));
    for (const s of after) assertMarkdown(s.body);
    if (answer?.data) assertMarkdown(answer.data);
    const edit = after.find((s) => s.method === "PATCH");
    return { res, answer, after, edit, text: (edit?.body?.embeds?.[0]?.description ?? answer?.data?.embeds?.[0]?.description ?? "") as string };
  }

  const command = (user: string, name: string, options: unknown[] = [], guild?: { permissions?: string }, resolved?: unknown) =>
    send(user, { type: 2, data: { name, options, ...(resolved ? { resolved } : {}) } }, guild);
  const press = (user: string, customId: string, guild?: { permissions?: string }) =>
    send(user, { type: 3, message: { id: "m1" }, data: { custom_id: customId, component_type: 2 } }, guild);
  const select = (user: string, value: string) => send(user, { type: 3, message: { id: "m1" }, data: { custom_id: "sel", component_type: 3, values: [value] } });
  const submit = (user: string, customId: string, values: Record<string, string>, fromMessage = true) =>
    send(user, {
      type: 5,
      ...(fromMessage ? { message: { id: "m1" } } : {}),
      data: { custom_id: customId, components: Object.entries(values).map(([k, v]) => ({ type: 1, components: [{ type: 4, custom_id: k, value: v }] })) },
    });
  const autocomplete = (user: string, options: unknown[]) => send(user, { type: 4, data: { name: "juoma", options } });

  async function register(user: string) {
    const m = await command(user, "tunnus");
    expect(m.answer.type).toBe(9);
    await submit(user, "f:r", { weight: "80", height: "180" }, false);
    await press(user, "m:r:g:m");
    const done = await press(user, "m:r:t:y");
    expect(done.text).toContain("luotiin onnistuneesti");
    return env.services.accounts.byIdentity(env.services.identities.key({ platform: "discord", platformUserId: user }))!;
  }

  const buttons = (r: { edit?: Sent }) =>
    ((r.edit?.body?.components ?? []) as any[]).flatMap((row) => row.components).flatMap((c: any) => (c.type === 3 ? c.options.map((o: any) => o.value) : [c.custom_id ?? c.url]));

  return { ...env, bot, discord, config, signed, send, command, press, select, submit, autocomplete, register, buttons, adminNotes, api };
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
  test("/tunnus opens a form, and the same gender and terms buttons as Telegram create the account", async () => {
    const h = await harness();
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
    expect(r.answer.data.flags).toBe(0); // a DM: an ordinary message
    expect(r.text).toContain("Paino");
    expect(h.buttons(r)).toContain("m:r");
    expect(h.services.accounts.byIdentity(h.services.identities.key({ platform: "discord", platformUserId: "22" }))).toBeNull();
  });

  test("commands that need an account say how to make one, privately", async () => {
    const h = await harness();
    const r = await h.command("23", "kalja033", [], {});
    expect(r.answer.type).toBe(4);
    expect(r.answer.data.flags).toBe(64);
    expect(r.answer.data.embeds[0].description).toContain("/tunnus");
    expect((await h.command("23", "kalja033")).answer.data.flags).toBe(0); // in a DM nobody else sees it anyway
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

  test("/whoami, /tiedot and /data (which needs a Telegram login)", async () => {
    const h = await harness();
    await h.register("26");
    expect((await h.command("26", "whoami")).text).toContain("Paino: 80kg");
    const gdpr = await h.command("26", "tiedot");
    expect(gdpr.edit!.files).toEqual(["blakkiskili-tiedot.zip"]);
    const data = await h.command("26", "data");
    expect(data.text).toContain("Telegram-tilin");
    expect(data.edit!.files).toEqual([]);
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
    expect(picked.edit!.body.embeds[0].thumbnail).toEqual({ url: "https://images.alko.fi/images/cs_srgb,f_auto,t_products/cdn/700004/kuva.jpg" });
    // Pressed from the search results, the same view.
    const pressed = await h.press("39", "m:p:700004");
    expect(pressed.edit!.body.embeds[0].thumbnail?.url).toContain("/700004/");
    // Other views have no picture.
    expect((await h.press("39", "m:j")).edit!.body.embeds[0].thumbnail).toBeUndefined();
    h.services.customProducts.save({ ean: "4006381333948", kind: "olut", name: "Pienpanimo IPA", sizeL: 0.33, abv: 6, kcal100: null }, p.id, false);
    const custom = await h.command("39", "juoma", [{ name: "tuote", type: 3, value: "e4006381333948" }]);
    expect(custom.text).toContain("Pienpanimo IPA");
    expect(custom.edit!.body.embeds[0].thumbnail).toBeUndefined();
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
  });

  test("/kuvaaja sends the chart as an attachment in the embed", async () => {
    const h = await harness();
    await h.register("37");
    await h.command("37", "kalja05");
    const r = await h.command("37", "kuvaaja");
    expect(r.edit!.files).toEqual(["kuvaaja.png"]);
    expect(r.edit!.body.embeds[0].image.url).toBe("attachment://kuvaaja.png");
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
    expect(again.answer.data.flags).toBe(64);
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
    expect(r.edit!.body.embeds[0].image.url).toBe("attachment://yhteenveto.png");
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
    // "Päivitä nimi" on Discord doesn't take the Telegram name away.
    expect((await h.press("24", "m:amn")).text).toContain("Telegramista");
    expect(h.services.accounts.get(profile.id)!.name).toBe("tgname");
    // A new Discord name reaches the server's group with the next interaction.
    await h.send("24", { type: 2, data: { name: "help", options: [] }, user: { id: "24", username: "uusi", global_name: "Uusi Nimi" } });
    expect(shown(server)).toEqual([["uusi", "Uusi Nimi"]]);
    expect(JSON.parse(h.services.accounts.exportGdpr(profile.id)!.json).identities.find((i: any) => i.platform === "discord").names).toEqual({ name: "uusi", fullName: "Uusi Nimi" });
  });

  test("before anyone says /moro nothing is stored and the lists are empty; group commands need a server", async () => {
    const h = await harness();
    await h.register("44");
    const listing = await h.command("44", "promillet", [], {});
    expect(listing.answer).toEqual({ type: 5, data: { flags: 0 } });
    expect(h.services.groups.get(h.services.groups.discordGroupId(GUILD))).toBeNull();
    expect((await h.command("44", "poistu", [], {})).text).toContain("Et ole");
    const dm = await h.command("44", "moro");
    expect(dm.answer.data.embeds[0].description).toContain("palvelimella");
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
  });

  test("warnings reach a Discord-only account by DM; closed DMs are undeliverable", async () => {
    const h = await harness();
    const p = await h.register("55");
    const deps = { api: {} as Api, services: h.services, discord: h.api };
    expect((await notifyAccount(deps, p.id, { telegram: "<b>Hei</b>" })).channel).toBe("discord");
    const dm = h.discord.sent.find((s) => s.path === "/channels/dm55/messages")!;
    expect(dm.body.embeds[0].description).toBe("**Hei**");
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
    expect(r.edit?.body?.embeds?.[0]?.description).toContain("/tunnus");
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
    for (const c of plain as any[]) {
      expect(c.name).toMatch(/^[-_\p{Ll}\p{N}]{1,32}$/u);
      expect(c.description.length).toBeLessThanOrEqual(100);
      expect((c.options ?? []).length).toBeLessThanOrEqual(25);
    }
    expect(new Set(plain.map((c) => c.name)).size).toBe(plain.length);
    expect(plain.some((c) => c.type === 4)).toBe(false);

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
      expect(r.answer.data.components.flatMap((row: any) => row.components).map((c: any) => c.custom_id)).toEqual(["m:h", "m:ad"]);
    }
    expect(h.services.drinks.last(p.id)).toBeNull();
    expect((await h.autocomplete("41", [{ name: "tuote", type: 3, value: "karhu", focused: true }])).answer.data.choices).toEqual([]);

    expect((await h.command("41", "tiedot")).edit!.files).toEqual(["blakkiskili-tiedot.zip"]);
    expect((await h.press("41", "m:hp")).text).toContain("Rekisterinpitäjä");
    await h.press("41", "m:ad");
    await h.press("41", "m:ad1");
    await h.press("41", "m:ad2");
    expect(h.services.accounts.get(p.id)).toBeNull();
  });
});
