/**
 * Signing out when the server can't be reached. The session's cookie is HttpOnly, so only the server
 * can end it: a sign-out that didn't get through is kept in this browser and finished later. Until
 * then the page shows nobody signed in and never asks whose session it is, which would sign the
 * person back in on a device they meant to leave.
 *
 * `finish` runs at the start before GET /api/me and when the connection is back (+layout.svelte),
 * and before every call that signs in (api.ts): sent after one, it would end the new session.
 */

/** localStorage: a sign-out waits for the server. */
const KEY = "kili-signout";

/** `send`: POST /api/auth/logout. `unreachable`: whether its error is no answer about the session (no network, 5xx, 429). */
export function createSignOut(send: () => Promise<unknown>, unreachable: (e: unknown) => boolean) {
  /** For a browser whose storage is off: at least until the page is closed. */
  let here = false;
  let going: Promise<boolean> | null = null;

  const pending = (): boolean => {
    try {
      return localStorage.getItem(KEY) !== null;
    } catch {
      return here;
    }
  };
  const note = (waits: boolean) => {
    here = waits;
    try {
      if (waits) localStorage.setItem(KEY, "1");
      else localStorage.removeItem(KEY);
    } catch {}
  };

  async function run(): Promise<boolean> {
    try {
      await send();
    } catch (e) {
      if (unreachable(e)) return false;
      // any other answer: there is no session left to end (401)
    }
    note(false);
    return true;
  }

  /** Ends the session of a sign-out that waits; true when none waits any more. Called again meanwhile, it is the same attempt. */
  const finish = (): Promise<boolean> => (going ??= pending() ? run().finally(() => (going = null)) : null) ?? Promise.resolve(true);

  return {
    pending,
    finish,
    /** Signs out: true when the server has ended the session, false when that waits for a connection. */
    start: () => {
      note(true); // first: the page may be closed before the answer
      return finish();
    },
  };
}
