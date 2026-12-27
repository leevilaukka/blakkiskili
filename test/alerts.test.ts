import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AdminNotices } from "../src/bot/adminnotice.ts";
import { addressKey } from "../src/lib/addresskey.ts";
import { HOUR_MS } from "../src/lib/units.ts";
import { UsedLogins } from "../src/server/usedlogins.ts";
import type { AdminAction } from "../src/services/adminactions.ts";
import { EXPORT_ALERT_ACCOUNTS, EXPORTS_PER_HOUR } from "../src/services/exports.ts";
import type { AdminView, GroupView } from "../shared/api.ts";
import { serveTestApp, setup, tg } from "./helpers.ts";

const ORIGIN = "https://kili.test";
const BODY = { weight: 80, height: 180, gender: "mies" as const };
const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const c of cleanups.splice(0)) c();
});

function world(adminIds = [1]) {
  const w = setup();
  const [admin, bob] = [1, 2].map((n) => w.services.accounts.register(tg(n), { name: n === 1 ? "Ada <3" : "bob", ...BODY }).profile) as [any, any];
  const app = serveTestApp({ services: w.services, botToken: "123:T", botUsername: "kili_bot", origin: ORIGIN, adminIds });
  cleanups.push(app.close);
  const cookie = (id: string, n: number) => `__Host-kili=${w.services.webSessions.createSession(id, w.services.identities.key(tg(n))).sessionToken}`;
  const call = (method: string, path: string, c: string, body?: unknown, ip?: string) =>
    app(new Request(`${ORIGIN}${path}`, { method, headers: { cookie: c, origin: ORIGIN, "x-kili": "1" }, body: body === undefined ? undefined : JSON.stringify(body) }), ip);
  return { ...w, admin, bob, app, call, cookie };
}

describe("a client's address, as the limits count it", () => {
  test("IPv4 whole, IPv6 by its /64 network however it is written", () => {
    expect(addressKey("1.2.3.4")).toBe("1.2.3.4");
    expect(addressKey("unknown")).toBe("unknown");
    const net = addressKey("2001:db8:1:2:3:4:5:6");
    expect(net).toBe("2001:db8:1:2::/64");
    for (const same of ["2001:db8:1:2::", "2001:0DB8:0001:0002:ffff:ffff:ffff:ffff", "2001:db8:1:2::1%eth0", "2001:db8:1:2::1.2.3.4"]) expect(addressKey(same)).toBe(net);
    expect(addressKey("2001:db8:1:3::1")).not.toBe(net);
    expect(addressKey("2001:db8::1")).toBe("2001:db8:0:0::/64");
    expect(addressKey("::1")).toBe("0:0:0:0::/64");
    // IPv4 inside IPv6: the IPv4 address, or every such client would be one.
    expect(addressKey("::ffff:1.2.3.4")).toBe("1.2.3.4");
    expect(addressKey("::ffff:102:304")).toBe("1.2.3.4");
    expect(addressKey("1:2:3:4:5:6:1.2.3.4")).toBe("1:2:3:4::/64");
    for (const odd of ["", "::", ":::", "1::2::3", "[::1]", "::ffff:1.2.3"]) expect(typeof addressKey(odd)).toBe("string"); // never throws
  });

  test("changing address within one's network gives no new sign-in budget", async () => {
    const w = world();
    const tryLink = (ip: string) => w.call("POST", "/api/auth/link", "", { token: "x".repeat(43) }, ip).then((r) => r.status);
    const got = await Promise.all(Array.from({ length: 61 }, (_, i) => tryLink(`2001:db8:1:2::${(i + 1).toString(16)}`)));
    expect(got.filter((s) => s === 429)).toHaveLength(1);
    expect(await tryLink("2001:db8:1:2:ffff::9")).toBe(429);
    expect(await tryLink("2001:db8:1:3::1")).toBe(401);
  });
});

describe("Telegram sign-ins already used", () => {
  test("once, or by the same browser until it would expire anyway", () => {
    let now = 0;
    const used = new UsedLogins(() => now, 3);
    expect(used.use("a", 10)).toBe(true);
    expect(used.use("a", 10)).toBe(false);
    expect(used.use("b", 10, "phone")).toBe(true);
    expect(used.use("b", 10, "phone")).toBe(true);
    expect(used.use("b", 10, "thief")).toBe(false);
    expect(used.use("b", 10)).toBe(false);
    now = 9;
    expect(used.use("c", 20)).toBe(true);
    now = 11;
    expect(used.use("d", 20)).toBe(true); // full: the expired ones went
    expect(used.use("c", 20)).toBe(false);
  });
});

describe("downloads of all of one's data", () => {
  test("a few an hour for an account, the site's and the bots' together", async () => {
    const w = world();
    const c = w.cookie(w.bob.id, 2);
    expect((await w.call("GET", "/api/account/gdpr-export", c)).status).toBe(200);
    expect((await w.call("POST", "/api/account/export", c)).status).toBe(200);
    for (let i = 2; i < EXPORTS_PER_HOUR; i += 1) expect(await w.services.exports.gdprZip(w.bob.id)).toBeInstanceOf(Uint8Array);
    const refused = await w.call("GET", "/api/account/export", c);
    expect([refused.status, await refused.json()]).toEqual([429, { error: "too_many_exports" }]);
    expect(await w.services.exports.gdprZip(w.bob.id)).toBe("too_many");
    // Nobody else's, and never deleting the account.
    expect((await w.call("GET", "/api/account/gdpr-export", w.cookie(w.admin.id, 1))).status).toBe(200);
    w.clock.now += HOUR_MS;
    expect(await w.services.exports.gdprZip(w.bob.id)).toBeInstanceOf(Uint8Array);
    for (let i = 0; i < EXPORTS_PER_HOUR; i += 1) await w.services.exports.gdprZip(w.bob.id);
    expect((await w.call("DELETE", "/api/account", w.cookie(w.bob.id, 2), { confirm: true })).status).toBe(200);
  });

  test("asked for without a recent sign-in, it isn't counted", async () => {
    const w = world();
    const c = w.cookie(w.bob.id, 2);
    w.clock.now += 11 * 60_000;
    for (let i = 0; i < EXPORTS_PER_HOUR + 1; i += 1) expect((await w.call("GET", "/api/account/gdpr-export", c)).status).toBe(403);
    expect(await w.services.exports.gdprZip(w.bob.id)).toBeInstanceOf(Uint8Array);
  });

  test("many accounts within an hour are told of, one asking many times isn't", async () => {
    const w = world();
    const told: number[] = [];
    w.services.exports.onMany = (n) => void told.push(n);
    const ids = Array.from({ length: EXPORT_ALERT_ACCOUNTS + 1 }, (_, i) => w.services.accounts.register(tg(100 + i), { name: `n${i}`, ...BODY }).profile.id);
    for (let i = 0; i < 3; i += 1) for (const id of ids.slice(0, EXPORT_ALERT_ACCOUNTS - 1)) await w.services.exports.gdprZip(id);
    expect(await w.services.exports.gdprZip("nobody")).toBeNull();
    expect(told).toEqual([]);
    w.clock.now += HOUR_MS; // spread out, it is people being people
    await w.services.exports.gdprZip(ids[0]!);
    expect(told).toEqual([]);
    for (const id of ids.slice(1)) await w.services.exports.gdprZip(id);
    expect(told).toEqual([EXPORT_ALERT_ACCOUNTS, EXPORT_ALERT_ACCOUNTS + 1]);
  });
});

describe("what admins do is told to the admins", () => {
  const beer = { kind: "olut", name: "Kaupan Olut", sizeL: 0.33, abv: 5, kcal100: null };
  const EAN = "4006381333931";

  test("lookups, restrictions, verifying and others' products, on /admin and the barcode pages", async () => {
    const w = world();
    const seen: [string, AdminAction][] = [];
    w.services.adminActions.on = (who, a) => void seen.push([who, a]);
    const [admin, bob] = [w.cookie(w.admin.id, 1), w.cookie(w.bob.id, 2)];
    const said = () => seen.splice(0).map(([who, a]) => (expect(who).toBe(w.admin.id), a));

    // Reading statistics, refused requests, and what anyone may do with their own aren't admin actions.
    await w.call("GET", "/api/admin", admin);
    await w.call("POST", "/api/admin/accounts/find", bob, { login: "1" });
    await w.call("POST", "/api/admin/accounts/find", admin, { login: "?" });
    expect(w.services.customProducts.save({ ean: EAN, ...beer } as never, w.bob.id, false).ok).toBe(true);
    expect(said()).toEqual([]);

    const { ref } = (await (await w.call("POST", "/api/admin/accounts/find", admin, { login: "2" })).json()) as { ref: string };
    await w.call("POST", "/api/admin/accounts/find", admin, { login: "999" });
    expect(said()).toEqual([{ kind: "find", found: true }, { kind: "find", found: false }]);

    await w.call("PUT", `/api/admin/accounts/${ref}/restrictions`, admin, { scope: "reports", hours: 1 });
    await w.call("DELETE", `/api/admin/accounts/${ref}/restrictions/reports`, admin);
    await w.call("DELETE", `/api/admin/accounts/${ref}/restrictions/reports`, admin); // nothing to lift
    expect(said()).toEqual([{ kind: "restrict", scope: "reports", until: w.clock.now + HOUR_MS }, { kind: "lift", scope: "reports" }]);

    for (const trusted of [true, true, false]) await w.call("PUT", `/api/admin/adders/${ref}`, admin, { trusted });
    expect(said()).toEqual([{ kind: "verify" }, { kind: "unverify" }]);

    expect(w.services.customProducts.report(EAN, w.bob.id, "väärin").ok).toBe(true);
    await w.call("DELETE", `/api/admin/products/${EAN}/reports`, admin);
    await w.call("PUT", `/api/admin/products/${EAN}`, admin, { ...beer, name: "Olut 2" });
    w.services.customProducts.delete(EAN, w.admin.id, true); // as the bots and the barcode page do
    expect(said()).toEqual([
      { kind: "reports_cleared", name: "Kaupan Olut", ean: EAN },
      { kind: "product_edit", name: "Olut 2", ean: EAN },
      { kind: "product_delete", name: "Olut 2", ean: EAN },
    ]);
    // An admin's own product needs no rights.
    w.services.customProducts.save({ ean: EAN, ...beer } as never, w.admin.id, true);
    w.services.customProducts.save({ ean: EAN, ...beer, abv: 6 } as never, w.admin.id, true);
    w.services.customProducts.delete(EAN, w.admin.id, true);
    expect(said()).toEqual([]);
  });

  test("a web group's member limit, by a link from its people", async () => {
    const w = world();
    const seen: AdminAction[] = [];
    w.services.adminActions.on = (_, a) => void seen.push(a);
    const [admin, bob] = [w.cookie(w.admin.id, 1), w.cookie(w.bob.id, 2)];
    const group = w.services.groups.createWeb(w.bob.id, "Appro 2027");
    if (group === "limit") throw new Error("limit");
    const jam = w.services.groups.startJam(group.id, w.bob.id, null);
    if (jam === "limit") throw new Error("limit");
    w.services.groups.join(w.bob.id, -100, "Chatti");
    const chat = w.services.groups.listFor(w.bob.id).find((g) => g.kind === "telegram")!;
    const find = async (link: string, cookie = admin) => {
      const res = await w.call("POST", "/api/admin/groups/find", cookie, { link });
      return [res.status, await res.json()];
    };
    const found = { id: group.id, name: "Appro 2027", memberCount: 1, limit: 250 };

    expect((await find(`${ORIGIN}/groups/${group.id}`, bob))[0]).toBe(404); // its owner isn't a site admin
    for (const link of ["Appro", "https://example.com/groups/" + group.id, `${ORIGIN}/settings`, `${ORIGIN}/join#c=${"x".repeat(22)}`])
      expect(await find(link)).toEqual([422, { error: "invalid_group_link" }]);
    expect(seen).toEqual([]);
    expect(await find(` ${ORIGIN}/groups/${group.id} `)).toEqual([200, found]); // the admin isn't a member
    expect(await find(`${ORIGIN}/liity/${jam.code}`)).toEqual([200, found]);
    expect(await find(`${ORIGIN}/groups/${chat.id}`)).toEqual([422, { error: "no_group_limit" }]);
    expect(await find(`${ORIGIN}/groups/${"0".repeat(32)}`)).toEqual([404, { error: "not_found" }]);
    expect(await find(`${ORIGIN}/liity/${"x".repeat(22)}`)).toEqual([404, { error: "not_found" }]);
    expect(seen.splice(0)).toEqual([true, true, true, false, false].map((f) => ({ kind: "find_group", found: f })));

    const set = async (limit: unknown, id = group.id, cookie = admin) => (await w.call("PUT", `/api/admin/groups/${id}/limit`, cookie, { limit })).status;
    expect(await set(1000, group.id, bob)).toBe(404);
    for (const limit of [0, -1, 999, 250, 1_000_000]) expect(await set(limit)).toBe(422);
    for (const limit of ["500", undefined]) expect(await set(limit)).toBe(400);
    expect(await set(500, chat.id)).toBe(404);
    expect(seen).toEqual([]);
    const big = async () => ((await (await w.call("GET", "/api/admin", admin)).json()) as AdminView).bigGroups;
    expect(await big()).toEqual({ ordinary: 250, limits: [500, 1000], items: [] });
    for (const limit of [1000, 1000]) expect(await set(limit)).toBe(200); // the second changes nothing
    expect((await big()).items).toEqual([{ ...found, limit: 1000 }]);
    // Its own people see the new size.
    expect(((await (await w.call("GET", `/api/groups/${group.id}`, bob)).json()) as GroupView).memberLimit).toBe(1000);
    expect(await set(null)).toBe(200);
    expect((await big()).items).toEqual([]);
    expect(seen).toEqual([{ kind: "group_limit", limit: 1000 }, { kind: "group_limit", limit: 250 }]);
  });

  test("only so many lookups an hour", async () => {
    const w = world();
    const admin = w.cookie(w.admin.id, 1);
    let told = 0;
    w.services.adminActions.on = () => void (told += 1);
    const got = [];
    for (let i = 0; i < 31; i += 1) got.push((await w.call("POST", "/api/admin/accounts/find", admin, { login: String(500 + i) })).status);
    expect(got.filter((s) => s === 429)).toHaveLength(1);
    expect(told).toBe(30);
  });

  test("the message: who and what, the first at once and a busy minute's together, never whose account", async () => {
    const { services, admin } = world();
    const sent: string[] = [];
    const log = spyOn(console, "log").mockImplementation(() => {});
    try {
      const notices = new AdminNotices(services, async (html) => void sent.push(html), 30);
      notices.tell(admin.id, { kind: "find", found: true });
      expect(sent).toHaveLength(1);
      expect(sent[0]).toContain("<b>Ylläpitäjä Ada &lt;3</b>\n\n- haki käyttäjän tunnuksen ylläpitosivulla\n\n");
      for (let i = 0; i < 30; i += 1) notices.tell(admin.id, { kind: "product_delete", name: `<b>${i}`, ean: "4006381333931" });
      notices.tell(admin.id, { kind: "restrict", scope: "all", until: null });
      expect(sent).toHaveLength(1);
      await Bun.sleep(45);
      expect(sent).toHaveLength(2);
      expect(sent[1]!.match(/^- /gm)).toHaveLength(26);
      expect(sent[1]).toContain("- poisti käyttäjän lisäämän tuotteen <b>&lt;b&gt;0</b> (<code>4006381333931</code>)");
      expect(sent[1]).toContain("- ja 6 muuta");
      expect(sent[1]!.length).toBeLessThan(4096);
      await Bun.sleep(45); // a quiet minute sends nothing
      expect(sent).toHaveLength(2);
      notices.tell(admin.id, { kind: "lift", scope: "products" });
      notices.tell(admin.id, { kind: "restrict", scope: "all", until: Date.parse("2026-12-15T16:00:00Z") });
      await notices.flush(); // stopping: nothing is lost
      expect(sent).toHaveLength(4);
      expect(sent[3]).toContain("- rajoitti käyttäjän tunnusta: koko palvelu, 15.12.2026");
      expect(log.mock.calls.flat().join()).not.toMatch(/Ada|4006381333931/);
    } finally {
      log.mockRestore();
    }
  });
});

describe("deploy/sshalert.sh", () => {
  /** Runs the script with `journal` as the journal and a curl that notes what it was given. */
  function run(journal: string[], env = 'BOT_TOKEN="123:SECRET"\nADMIN_IDS=11,discord:22,33\n', args: string[] = []) {
    const dir = mkdtempSync(join(tmpdir(), "kili-test-"));
    cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
    writeFileSync(join(dir, ".env"), env);
    writeFileSync(join(dir, "journal"), `${journal.join("\n")}\n`);
    writeFileSync(join(dir, "journalctl"), `#!/bin/sh\ncat "${dir}/journal"\n`);
    writeFileSync(join(dir, "curl"), `#!/bin/sh\n{ echo "ARGS $*"; echo "CONFIG $(cat)"; } >> "${dir}/calls"\n`);
    writeFileSync(join(dir, "hostname"), "#!/bin/sh\necho kili\n");
    for (const f of ["journalctl", "curl", "hostname"]) chmodSync(join(dir, f), 0o755);
    writeFileSync(join(dir, "calls"), "");
    const r = Bun.spawnSync([join(import.meta.dir, "../deploy/sshalert.sh"), ...args], { env: { PATH: `${dir}:${process.env.PATH}`, ENV_FILE: join(dir, ".env") } });
    return { code: r.exitCode, out: r.stdout.toString() + r.stderr.toString(), calls: readFileSync(join(dir, "calls"), "utf8") };
  }

  test("tells every Telegram admin of sshd's and Tailscale's logins, once per person and address", () => {
    const sshd = "Accepted publickey for kili from 203.0.113.9 port 50123 ssh2: ED25519 SHA256:abc/d+e";
    const { calls, out } = run([
      "Server listening on 0.0.0.0 port 22.",
      "Invalid user Accepted publickey for x from 1.1.1.1 port 1 ssh2: x from 198.51.100.7 port 4",
      "Connection closed by authenticating user kili 198.51.100.7 port 4 [preauth]",
      sshd,
      sshd.replace("50123", "50999"),
      'ssh-session(sess-1): handling new SSH connection from ada@example.com (100.64.0.1) to ssh-user "kili"',
      'ssh-session(sess-1): access granted to ada@example.com as ssh-user "kili"',
    ]);
    const args = calls.split("ARGS ").slice(1);
    expect(args).toHaveLength(4); // two logins, two admins
    expect(args.map((a) => /chat_id=(\d+)/.exec(a)![1])).toEqual(["11", "33", "11", "33"]);
    expect(args[0]).toContain("Käyttäjä: kili\nOsoite: 203.0.113.9\nTapa: ED25519 SHA256:abc/d+e");
    expect(args[2]).toContain("Käyttäjä: kili\nOsoite: 100.64.0.1\nTapa: Tailscale, ada@example.com");
    for (const a of args) {
      const [given, config] = a.split("CONFIG ");
      expect(given).not.toContain("SECRET"); // not where every process can read it
      expect(config).toContain('url = "https://api.telegram.org/bot123:SECRET/sendMessage"');
    }
    expect(out).toBe("");
  });

  test("--test sends one, and without settings it says what is missing", () => {
    expect(run([], undefined, ["--test"]).calls.match(/ilmoitukset toimivat/g)).toHaveLength(2);
    const none = run([], "ADMIN_IDS=discord:22\nBOT_TOKEN=x\n");
    expect(none.code).toBe(1);
    expect(none.out).toContain("ADMIN_IDS");
    expect(none.out).not.toContain("BOT_TOKEN=x");
  });
});
