// Tells an account's owner that a way to sign in was added or removed, on the site or in the bots
// (Identities.onLoginChange), or that an API token was made (ApiTokens.onCreate). Someone else's hand
// in it would otherwise go unseen.
//
// Sent everywhere the owner can be reached, not to the first that works as other notices are
// (notify.ts): the login just added may be the intruder's own, and one just removed the owner's.

import { withLocale } from "../i18n.ts";
import { fmt, raw } from "../lib/format.ts";
import { describeError } from "../lib/redact.ts";
import { htmlMessage } from "../discord/components.ts";
import type { ApiTokenCreated } from "../services/apitokens.ts";
import type { Contact, LoginChange } from "../services/identities.ts";
import { PLATFORM_NAMES, S } from "../strings.ts";
import { pushToAccount, type NotifyDeps } from "./notify.ts";

/** Never throws. Returns how many places took it. */
export function tellLoginChange(deps: NotifyDeps, change: LoginChange): Promise<number> {
  const { accountId, kind, platform, contacts } = change;
  const text = withLocale(deps.services.accounts.localeOf(accountId), () => {
    const name = PLATFORM_NAMES[platform];
    return {
      html: fmt(S.login_change[kind], { login: name, help: raw(S.login_change.help) }),
      title: S.login_change.push_title,
      body: fmt(S.login_change.push_body[kind], { login: name }),
    };
  });
  return tellOwner(deps, accountId, contacts, text, "login-change");
}

/** A personal API token was made (ApiTokens.onCreate): it opens the account's data without a login. Never throws. */
export function tellApiToken(deps: NotifyDeps, { accountId, name, canReadDrinks, canLog, canEditFavorites, canAddProducts }: ApiTokenCreated): Promise<number> {
  const text = withLocale(deps.services.accounts.localeOf(accountId), () => ({
    html: fmt(S.api_token_created.message, {
      name,
      can: [
        canReadDrinks ? S.api_token_created.can_read : S.api_token_created.can_read_estimate,
        canLog && S.api_token_created.can_log,
        canEditFavorites && S.api_token_created.can_edit_favorites,
        canAddProducts && S.api_token_created.can_add_products,
      ]
        .filter(Boolean)
        .join(" "),
    }),
    title: S.api_token_created.push_title,
    body: fmt(S.api_token_created.push_body, { name }),
  }));
  return tellOwner(deps, accountId, deps.services.identities.contacts(accountId), text, "api-token");
}

async function tellOwner({ api, services, push, discord }: NotifyDeps, accountId: string, contacts: Contact[], text: { html: string; title: string; body: string }, tag: string): Promise<number> {
  const send = async (to: Contact): Promise<boolean> => {
    if (to.platform === "telegram") {
      await api.sendMessage(Number(to.address), text.html, { parse_mode: "HTML" });
      return true;
    }
    return to.platform === "discord" && discord !== undefined && (await discord.dm(to.address, htmlMessage(text.html, []))) === "ok";
  };
  const sent = await Promise.all([
    ...contacts.map((to) =>
      send(to).catch((e) => {
        console.error("Could not tell the owner of a change:", describeError(e)); // e.g. they blocked the bot
        return false;
      }),
    ),
    push
      ? pushToAccount(services, push, accountId, { title: text.title, body: text.body, url: "/settings", tag }).then(
          (r) => r === "ok",
          () => false,
        )
      : false,
  ]);
  return sent.filter(Boolean).length;
}
