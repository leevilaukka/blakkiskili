// The person's data: download everything, import the original bot's export, delete the account.

import { importResultText } from "../../bot/context.ts";
import { checkMix, MAX_MIXES } from "../../lib/mix.ts";
import type { ImportOutcome, ImportZipOutcome, LocalDrink, LocalImportResult, OldDrinksResult, OldDrinksView } from "../../../shared/api.ts";
import { isAlkoProductId } from "../../lib/servings.ts";
import { readBytes, readText } from "../../lib/readbody.ts";
import { S } from "../../strings.ts";
import { isAlcoholAmountOutOfLimits, MINUTE_MS } from "../../lib/units.ts";
import { fail, json } from "../http.ts";
import type { Api, Handler, Routes, UserCtx } from "./context.ts";
import { asDownloadLink } from "./downloads.ts";
import { confirmed, confirmedIfPossible, limitByAccount, user, whileSuspended } from "./guards.ts";
import { OLD_DRINKS_MONTHS } from "../../../shared/olddrinks.ts";
import { confirmRequest, oldDrinksRequest } from "../schemas.ts";

/** Telegram's import limit in the bot; the same here. */
const MAX_IMPORT_BYTES = 10 * 1024 * 1024;

/** A local account's drinks go up in batches of at most this many (the browser splits them). */
export const LOCAL_IMPORT_BATCH = 500;
const LOCAL_IMPORT_BYTES = 256 * 1024;
/** Nothing from before the original bot existed. */
const OLDEST_DRINK = Date.parse("2015-01-01T00:00:00Z");

/** One drink from a local account, checked like the bot checks what it logs; null if it isn't acceptable. */
function localDrink(raw: unknown, now: number, withTime: boolean): LocalDrink | null {
  if (!raw || typeof raw !== "object") return null;
  const d = raw as Record<string, unknown>;
  const { alcoholMg, description, createdAt, productId, kcal } = d;
  if (!(typeof alcoholMg === "number" && Number.isSafeInteger(alcoholMg) && alcoholMg > 0 && !isAlcoholAmountOutOfLimits(alcoholMg))) return null;
  if (typeof description !== "string" || !description.trim() || description.length > 200 || /[\p{Cc}]/u.test(description)) return null;
  if (withTime && !(typeof createdAt === "number" && Number.isSafeInteger(createdAt) && createdAt >= OLDEST_DRINK && createdAt <= now + MINUTE_MS)) return null;
  if (!(productId === null || productId === undefined || (typeof productId === "string" && isAlkoProductId(productId)))) return null;
  if (!(kcal === null || kcal === undefined || (typeof kcal === "number" && Number.isFinite(kcal) && kcal >= 0 && kcal <= 10_000))) return null;
  return {
    alcoholMg,
    description: description.trim(),
    createdAt: withTime ? Math.min(createdAt as number, now) : 0,
    productId: (productId as string | null | undefined) ?? null,
    kcal: kcal === null || kcal === undefined ? null : Math.round(kcal as number),
  };
}

export function accountRoutes({ services, cookies, now, downloads }: Api): Routes {
  /**
   * The Telegram id behind the account's login, which the export format needs (`userid` is
   * the original bot's sha256 of it, so the files can be imported again). The server holds it
   * only encrypted, for the inactivity warning.
   */
  const telegramId = (accountId: string): number | null => {
    const contact = services.identities.contacts(accountId).find((x) => x.platform === "telegram");
    const id = Number(contact?.address);
    return Number.isSafeInteger(id) ? id : null;
  };

  const gdprExport: Handler<UserCtx> = async (c) => {
    const archive = await services.exports.gdprZip(c.user.id);
    if (archive === "too_many") return fail(429, "too_many_exports");
    if (!archive) return fail(409, "no_account");
    const day = new Date(now()).toISOString().slice(0, 10);
    return new Response(archive, {
      headers: {
        "content-type": "application/zip",
        "content-disposition": `attachment; filename="blakkiskili-gdpr-${day}.zip"`,
        "cache-control": "no-store",
      },
    });
  };

  const csvExport: Handler<UserCtx> = async (c) => {
    const id = telegramId(c.user.id);
    const archive = id === null ? null : await services.exports.csvZip(c.user.id, id);
    if (archive === "too_many") return fail(429, "too_many_exports");
    if (!archive) return fail(409, "no_telegram");
    return new Response(archive.data, {
      headers: {
        "content-type": "application/zip",
        "content-disposition": `attachment; filename="${archive.filename}"`,
        "cache-control": "no-store",
      },
    });
  };

  return {
    // Complete personal-data export (GDPR-style). It does not require a Telegram login. A POST
    // answers a link to the same file for Telegram's downloader (the Mini App, api/downloads.ts).
    "/api/account/gdpr-export": {
      GET: user(whileSuspended(confirmedIfPossible(gdprExport))),
      POST: user(whileSuspended(confirmedIfPossible(asDownloadLink(gdprExport)))),
    },
    // All the account's data as CSV files in a zip, like /data in the bot.
    "/api/account/export": {
      GET: user(whileSuspended(confirmedIfPossible(csvExport))),
      POST: user(whileSuspended(confirmedIfPossible(asDownloadLink(csvExport)))),
    },

    // One CSV file per request (user.csv, drinks.csv or groups.csv), as the raw text.
    "/api/account/import": {
      POST: user(limitByAccount("dataImport")(async (c) => {
        const text = await readText(c.req, MAX_IMPORT_BYTES);
        if (text === null) return fail(413, "too_big");
        const id = telegramId(c.user.id);
        if (id === null) return fail(409, "no_telegram");
        const result = await services.importer.import(text, id, c.user.name);
        // Importing user.csv may change the name or body data; the open pages follow.
        return json({ ok: result.ok, message: importResultText(result) } satisfies ImportOutcome);
      })),
    },

    // The CSV export's zip (or any zip of those files), as the raw bytes. Its declared sizes are
    // checked before it is unpacked (importer.ts, IMPORT_ZIP_LIMITS).
    "/api/account/import-zip": {
      POST: user(limitByAccount("dataImport")(async (c) => {
        const bytes = await readBytes(c.req, MAX_IMPORT_BYTES);
        if (!bytes) return fail(413, "too_big");
        const id = telegramId(c.user.id);
        if (id === null) return fail(409, "no_telegram");
        const result = await services.importer.importZip(bytes, id, c.user.name);
        if (!result.ok) return json({ ok: false, message: S.import[result.reason], files: [] } satisfies ImportZipOutcome);
        const files = result.files.map((f) => ({ name: f.name, ok: f.result.ok, message: importResultText(f.result) }));
        return json({ ok: files.every((f) => f.ok), files } satisfies ImportZipOutcome);
      })),
    },

    // A local account (the website without an account, data in the browser) moving online: its
    // drinks and favourites join the signed-in account. Drinks already there are skipped, so a
    // batch sent twice (a dropped connection) adds nothing twice.
    "/api/account/local-import": {
      POST: user(async (c) => {
        const data = await c.body(LOCAL_IMPORT_BYTES);
        if (!data || !Array.isArray(data.drinks) || data.drinks.length > LOCAL_IMPORT_BATCH) return fail(400, "bad_request");
        const favs = data.favorites === undefined ? [] : data.favorites;
        if (!Array.isArray(favs) || favs.length > 50) return fail(400, "bad_request");
        const mixList = data.mixes === undefined ? [] : data.mixes;
        if (!Array.isArray(mixList) || mixList.length > MAX_MIXES) return fail(400, "bad_request");
        const t = now();
        // What the account doesn't take is named, so the browser keeps it.
        const refused: LocalImportResult["refused"] = { drinks: [], favorites: [], mixes: [] };
        const checked = data.drinks.map((d) => localDrink(d, t, true));
        checked.forEach((d, i) => d ?? refused.drinks.push(i));
        const valid = checked.filter((d): d is LocalDrink => d !== null);
        const inserted = services.drinks.addMany(c.user.id, valid);
        let favorites = 0;
        for (const [i, f] of favs.entries()) {
          const fav = localDrink(f, t, false);
          const result = fav ? services.favorites.add(c.user.id, fav) : "full";
          if (result === "added") favorites += 1;
          else if (result === "full") refused.favorites.push(i);
        }
        // Mixed drinks: a recipe already saved under the same name and parts isn't saved again.
        const have = new Set(services.mixes.list(c.user.id).map((m) => JSON.stringify([m.name, m.parts])));
        let mixes = 0;
        for (const [i, raw] of mixList.entries()) {
          const recipe = checkMix(raw);
          if (typeof recipe !== "string" && have.has(JSON.stringify([recipe.name, recipe.parts]))) continue;
          if (typeof recipe === "string" || services.mixes.save(c.user.id, recipe).result !== "saved") {
            refused.mixes.push(i);
            continue;
          }
          mixes += 1;
          have.add(JSON.stringify([recipe.name, recipe.parts]));
        }
        // Counted when something new came: a batch sent again after a lost answer brings nothing.
        if (data.first === true && inserted + favorites + mixes > 0) services.stats.recordLocalAccount("moved");
        return json({
          inserted,
          duplicates: valid.length - inserted,
          invalid: data.drinks.length - valid.length,
          favorites,
          mixes,
          refused,
        } satisfies LocalImportResult);
      }),
    },

    // Old drinks deleted automatically (services/olddrinks.ts). Choosing an age deletes at once what
    // is older, so it needs a confirmation as the other deletions do; turning it off doesn't.
    "/api/account/old-drinks": {
      GET: user((c) => {
        const due = OLD_DRINKS_MONTHS.map((months) => ({ months, ...services.oldDrinks.due(c.user.id, months) }));
        return json({ months: services.oldDrinks.get(c.user.id), due } satisfies OldDrinksView);
      }),
      PUT: user(async (c) => {
        const data = await c.parse(oldDrinksRequest);
        if (!data) return fail(400, "bad_request");
        const { months } = data;
        const set: Handler<UserCtx> = () => json({ months, deleted: services.oldDrinks.set(c.user.id, months) } satisfies OldDrinksResult);
        return (months === null ? set : confirmed(set))(c);
      }),
    },

    // Deletes the account and everything with it, for good. The body must confirm.
    "/api/account": {
      DELETE: user(whileSuspended(confirmedIfPossible(async (c) => {
        if (!(await c.parse(confirmRequest))) return fail(400, "bad_request");
        services.accounts.delete(c.user.id);
        downloads.drop(c.user.id);
        return json({ ok: true }, 200, { "set-cookie": cookies.clear(cookies.session) });
      }))),
    },
  };
}
