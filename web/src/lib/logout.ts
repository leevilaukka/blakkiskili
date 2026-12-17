import { goto } from "$app/navigation";
import { api } from "#lib/api.ts";
import { session, takeReturn } from "#lib/session.svelte.ts";
import { clearBadge } from "#lib/badge.ts";
import { ask } from "#lib/confirm.svelte.ts";
import { flush, forgetOutbox, outbox } from "#lib/outbox.svelte.ts";

/**
 * Signs this browser out (the header on wide screens, Settings on phones). A local account has
 * nothing to sign out of. Drinks still waiting for a connection are sent first if they can be;
 * what can't is deleted from the device with the sign-out, once the person agrees.
 */
export async function logout() {
  if (session.local) return;
  if (outbox.waiting.length) await flush("manual");
  const left = outbox.waiting.length;
  if (left) {
    const text = `${left === 1 ? "Yksi juoma odottaa" : `${left} juomaa odottaa`} vielä yhteyttä. Jos kirjaudut ulos nyt, ${left === 1 ? "se poistetaan" : "ne poistetaan"} tältä laitteelta eikä ${left === 1 ? "sitä" : "niitä"} kirjata.`;
    if (!(await ask({ text, ok: "Kirjaudu ulos", danger: true }))) return;
  }
  await forgetOutbox();
  clearBadge();
  await api.logout().catch(() => {});
  session.me = null;
  session.announcements = [];
  await goto("/login");
  takeReturn(); // the redirect above kept the page logged out from; the next sign-in starts at home
}
