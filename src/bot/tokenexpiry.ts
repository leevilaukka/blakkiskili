// Periodic job: tells people that a personal API token of theirs expires within a week, so that a
// home dashboard doesn't just go blank. Once for each token, and only for those a script has used.

import { withLocale } from "../i18n.ts";
import { fmt, longDate } from "../lib/format.ts";
import { S } from "../strings.ts";
import { notifyAccount, type NotifyDeps } from "./notify.ts";

const SEND_INTERVAL_MS = 50;

export async function runTokenExpiryJob(deps: NotifyDeps, sleep: (ms: number) => Promise<unknown> = Bun.sleep) {
  const { accounts, apiTokens, restrictions } = deps.services;
  const result = { warned: 0, undeliverable: 0, failed: 0 };
  for (const { hash, accountId, name, expiresAt } of apiTokens.dueForExpiryWarning()) {
    // Neither the token nor making a new one works while suspended: told if it ends in time.
    if (restrictions.blocking(accountId, "all")) continue;
    const message = withLocale(accounts.localeOf(accountId), () => {
      const params = { name, date: longDate(expiresAt) };
      return {
        telegram: fmt(S.api_token_expiring.message, params),
        push: { title: S.api_token_expiring.push_title, body: fmt(S.api_token_expiring.push_body, params), url: "/settings", tag: "api-token-expiry" },
      };
    });
    const { status, telegramAttempted } = await notifyAccount(deps, accountId, message);
    if (status === "failed") result.failed += 1; // stays due: again on the next run
    else {
      apiTokens.markExpiryWarned(hash);
      result[status === "ok" ? "warned" : "undeliverable"] += 1;
    }
    if (telegramAttempted) await sleep(SEND_INTERVAL_MS);
  }
  return result;
}
