import { goto } from "$app/navigation";
import { api } from "#lib/api.ts";
import { session, takeReturn } from "#lib/session.svelte.ts";

/** Signs this browser out (the header on wide screens, Settings on phones). A local account has nothing to sign out of. */
export async function logout() {
  if (session.local) return;
  await api.logout().catch(() => {});
  session.me = null;
  session.announcements = [];
  await goto("/login");
  takeReturn(); // the redirect above kept the page logged out from; the next sign-in starts at home
}
