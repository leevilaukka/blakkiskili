// Tells an account's owner that a way to sign in was added or removed, on the site or in the bots
// (Identities.onLoginChange). Someone else's hand in it would otherwise go unseen.
//
// Sent everywhere the owner can be reached, not to the first that works as other notices are
// (notify.ts): the login just added may be the intruder's own, and one just removed the owner's.

import { withLocale } from "../i18n.ts";
import { fmt, raw } from "../lib/format.ts";
import { describeError } from "../lib/redact.ts";
import { htmlMessage } from "../discord/components.ts";
import type { Contact, LoginChange } from "../services/identities.ts";
import { PLATFORM_NAMES, S } from "../strings.ts";
import { pushToAccount, type NotifyDeps } from "./notify.ts";

/** Never throws. Returns how many places took it. */
export async function tellLoginChange({ api, services, push, discord }: NotifyDeps, change: LoginChange): Promise<number> {
  const { accountId, kind, platform, contacts } = change;
  const text = withLocale(services.accounts.localeOf(accountId), () => {
    const name = PLATFORM_NAMES[platform];
    return {
      html: fmt(S.login_change[kind], { login: name, help: raw(S.login_change.help) }),
      title: S.login_change.push_title,
      body: fmt(S.login_change.push_body[kind], { login: name }),
    };
  });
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
        console.error("Could not tell of a login change:", describeError(e)); // e.g. they blocked the bot
        return false;
      }),
    ),
    push
      ? pushToAccount(services, push, accountId, { title: text.title, body: text.body, url: "/settings", tag: "login-change" }).then(
          (r) => r === "ok",
          () => false,
        )
      : false,
  ]);
  return sent.filter(Boolean).length;
}
