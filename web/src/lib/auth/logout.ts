import { goto } from "$app/navigation";
import { T } from "../i18n.svelte.ts";
import { signOut } from "#lib/api.ts";
import { session, takeReturn } from "#lib/session.svelte.ts";
import { clearBadge } from "#lib/app/badge.ts";
import { ask } from "#lib/ui/confirm.svelte.ts";
import { forgetOutbox, outbox, sendBeforeLeaving } from "#lib/drinks/outbox.svelte.ts";

/**
 * Signs this browser out (the header on wide screens, Settings on phones). A local account has
 * nothing to sign out of. Drinks still waiting for a connection are sent first if they can be;
 * what can't is deleted from the device with the sign-out, once the person agrees. When the server
 * can't be reached the sign-out waits for it (signout-core.ts), and the layout says so.
 */
export async function logout() {
  if (session.local) return;
  await sendBeforeLeaving();
  const left = outbox.waiting.length;
  if (left) {
    if (!(await ask({ text: T.parts.logout.waiting(left), ok: T.parts.logout.ok, danger: true }))) return;
  }
  await forgetOutbox();
  clearBadge();
  await signOut.start();
  session.me = null;
  session.offline = session.unconfirmed = false; // or the layout would go on asking whose session it is
  session.announcements = [];
  await goto("/login");
  takeReturn(); // the redirect above kept the page logged out from; the next sign-in starts at home
}
