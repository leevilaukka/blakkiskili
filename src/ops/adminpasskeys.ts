// Which passkeys open the website's admin page. An admin (ADMIN_IDS) needs one approved here, on
// the server, so that getting into their account, or into BotFather, isn't enough:
//
//   docker compose exec kili bun src/ops/adminpasskeys.ts                 list the admins' passkeys
//   docker compose exec kili bun src/ops/adminpasskeys.ts approve <code>
//   docker compose exec kili bun src/ops/adminpasskeys.ts revoke <code>
//
// <code> is the start of the passkey's id, which /admin shows when it isn't approved. A passkey
// added while using an approved one is approved by itself (api/passkeys.ts).

import type { Config } from "../config.ts";
import type { Services } from "../services/index.ts";
import type { Passkey } from "../services/passkeys.ts";

/** What a passkey is called here and on /admin (web/src/routes/admin). */
export const passkeyCode = (id: string) => id.slice(0, 8);

function adminPasskeys(services: Services, config: Pick<Config, "adminIds" | "adminDiscordIds">): Passkey[] {
  const { identities } = services;
  const logins = [
    ...config.adminIds.map((id) => identities.key({ platform: "telegram", platformUserId: id })),
    ...(config.adminDiscordIds ?? []).map((id) => identities.key({ platform: "discord", platformUserId: id })),
  ];
  const accounts = new Set(logins.map((id) => identities.accountOf(id)).filter((id): id is string => id !== null));
  return [...accounts].flatMap((id) => services.passkeys.list(id));
}

/** Runs one command; the text to print and whether it did what was asked. */
export function run(services: Services, config: Pick<Config, "adminIds" | "adminDiscordIds">, args: string[]): { ok: boolean; text: string } {
  const [command = "list", code = ""] = args;
  const all = adminPasskeys(services, config);
  const day = (t: number | null) => (t === null ? "never" : new Date(t).toISOString().slice(0, 16).replace("T", " "));
  if (command === "list") {
    if (all.length === 0) return { ok: true, text: "The admins have no passkeys. Add one on the site first: Asetukset → Kirjautumistavat." };
    const lines = all.map((p) => `${passkeyCode(p.id)}  added ${day(p.createdAt)}  last used ${day(p.lastUsedAt)}  ${p.adminSince === null ? "not approved" : `approved ${day(p.adminSince)}`}`);
    return { ok: true, text: `${lines.join("\n")}\n(times in UTC)` };
  }
  if (command !== "approve" && command !== "revoke") return { ok: false, text: "Usage: adminpasskeys.ts [list | approve <code> | revoke <code>]" };
  const found = code.length >= 8 ? all.filter((p) => p.id.startsWith(code)) : [];
  if (found.length !== 1) return { ok: false, text: `No single passkey of an admin has the code "${code}". Run without arguments to list them.` };
  services.passkeys.setAdmin(found[0]!.id, command === "approve");
  return { ok: true, text: `${passkeyCode(found[0]!.id)} ${command === "approve" ? "now opens" : "no longer opens"} /admin.` };
}

if (import.meta.main) {
  const { loadConfig } = await import("../config.ts");
  const { openDatabase } = await import("../db/index.ts");
  const { createCrypto } = await import("../lib/ids.ts");
  const { createServices } = await import("../services/index.ts");
  const config = loadConfig();
  const crypto = createCrypto(config.appSecret);
  const db = openDatabase(config.dbPath, crypto);
  const result = run(createServices({ db, crypto, now: () => Date.now() }), config, process.argv.slice(2));
  console.log(result.text);
  db.close();
  process.exit(result.ok ? 0 : 1);
}
