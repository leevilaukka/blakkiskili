// Deletes every drink of one account and keeps the account and everything else of it.
// Piped into the running container, as the image has no scripts/ (safe while the bot runs):
//
//   ssh kili@blakkiskili 'cd ~/blakkiskili && docker compose exec -T kili bun run - telegram:<user id>' < scripts/wipe-drinks.ts
//
// telegram:<user id> or discord:<user id>. Only shows what would go; add --yes after the id to
// delete. Linked logins share one account, so either finds it and both lose the drinks.

import type { Drink } from "../src/services/drinks.ts";

const args = process.argv.slice(2).filter((a) => a !== "-");
const yes = args.includes("--yes");
const rest = args.filter((a) => a !== "--yes");
const login = rest.length === 1 ? /^(telegram|discord):([1-9]\d{0,19})$/.exec(rest[0]!) : null;
if (!login) {
  console.error("Usage: telegram:<user id> | discord:<user id> [--yes]");
  process.exit(1);
}

// From the working directory (/app in the container): a script on stdin has no place of its own.
const src = `${process.cwd()}/src`;
const { loadConfig } = await import(`${src}/config.ts`);
const { openDatabase } = await import(`${src}/db/index.ts`);
const { createCrypto } = await import(`${src}/lib/ids.ts`);
const { createServices } = await import(`${src}/services/index.ts`);
const { Drinks } = await import(`${src}/services/drinks.ts`);

const config = loadConfig();
const crypto = createCrypto(config.appSecret);
const db = openDatabase(config.dbPath, crypto);
const services = createServices({ db, crypto, now: () => Date.now() });
const { identities, accounts, bus, deps } = services;

const accountId = identities.accountOf(identities.key({ platform: login[1], platformUserId: login[2] }));
if (!accountId) {
  console.error(`No account has the login ${login[0]}.`);
  process.exit(1);
}
// With a bus of its own: the personal model is refitted once at the end, not after every drink.
const drinks = new Drinks(deps, accounts);
const all = drinks.since(accountId, -1) as Drink[];
const logins = identities.list(accountId).map((i: { platform: string }) => i.platform).join(", ");
const day = (d: Drink) => new Date(d.createdAt).toISOString().slice(0, 10);
console.log(`Account with logins: ${logins}. ${all.length} drinks${all.length ? `, ${day(all[0]!)} to ${day(all.at(-1)!)}` : ""}.`);

if (all.length && !yes) console.log("Nothing deleted. Add --yes to delete them all.");
else if (all.length) {
  // One at a time through the service, which keeps the website's keys so its offline outbox can't log them again.
  db.transaction(() => all.forEach((d) => drinks.delete(accountId, d.id)))();
  bus.emit({ accountId });
  console.log(`Deleted. Drinks left: ${drinks.totals(accountId, {}).count}. Account still there: ${accounts.get(accountId) !== null}.`);
}
db.close();
