/**
 * Confirming again who is using the session: the server asks for it (403 confirm_needed, or
 * passkey_needed on /admin) before exports, deleting the account and changes of logins, when the
 * last sign-in or confirmation is over ten minutes old (src/server/api/confirm.ts). api.ts calls
 * confirmLogin, the sheet (#lib/components/layout/ConfirmLogin.svelte, in the layout) asks, and
 * after a passkey the same call is sent again.
 *
 * Telegram and the other providers confirm on their own pages, so the browser leaves: back here
 * finishConfirm (from the layout) takes the answer, and the person starts again what they were doing.
 */
import { api, ApiError, errorText, onConfirmNeeded } from "../api.ts";
import { T } from "../i18n.svelte.ts";
import { session } from "../session.svelte.ts";
import { showError } from "../ui/toasts.svelte.ts";
import { telegramReturn } from "./logins.ts";

export const stepUp = $state<{ current: { passkeyOnly: boolean; resolve: (confirmed: boolean) => void } | null }>({ current: null });

/** Asks in the sheet; true once confirmed here. A new question answers an open one false. */
export function confirmLogin(passkeyOnly: boolean): Promise<boolean> {
  stepUp.current?.resolve(false);
  return new Promise((resolve) => (stepUp.current = { passkeyOnly, resolve }));
}
onConfirmNeeded(confirmLogin);

export function closeStepUp(confirmed: boolean) {
  const open = stepUp.current;
  stepUp.current = null;
  open?.resolve(confirmed);
}

/** Back from a provider's page: /settings#confirmed or #confirm_error=… (the server's callback), or Telegram's /settings?confirm=1&state=…#tgAuthResult=…. */
export async function finishConfirm(): Promise<void> {
  const { pathname, search, hash } = location;
  if (pathname !== "/settings") return;
  const result = new URLSearchParams(hash.slice(1));
  const failed = result.get("confirm_error");
  const telegram = new URLSearchParams(search).has("confirm");
  if (!result.has("confirmed") && failed === null && !telegram) return;
  history.replaceState(history.state, "", pathname); // off the address bar right away, and from Settings
  try {
    if (failed !== null) throw new ApiError(0, failed);
    if (telegram) {
      let data;
      try {
        data = telegramReturn(result.get("tgAuthResult") ?? "", search);
      } catch {
        throw new ApiError(0, "cancelled");
      }
      await api.confirmTelegram(data);
    }
    session.notice = T.auth.confirm.done;
  } catch (e) {
    showError(errorText(e));
  }
}
