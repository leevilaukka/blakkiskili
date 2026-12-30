<!-- Asks the person to confirm with one of the account's logins (#lib/auth/stepup.svelte.ts), in the layout once. -->
<script lang="ts">
  import { goto } from "$app/navigation";
  import type { LoginPlatform } from "#shared/api.ts";
  import { api, errorText } from "#lib/api.ts";
  import { postEvent } from "#lib/app/miniapp.ts";
  import { confirmWithPasskey, goToProvider, goToTelegram, LOGIN_ICONS, loginName, passkeysSupported } from "#lib/auth/logins.ts";
  import { closeStepUp, stepUp } from "#lib/auth/stepup.svelte.ts";
  import ErrorToast from "#lib/components/ui/ErrorToast.svelte";
  import Icon from "#lib/components/ui/Icon.svelte";
  import Sheet from "#lib/components/ui/Sheet.svelte";
  import { fill, T } from "#lib/i18n.svelte.ts";
  import { session } from "#lib/session.svelte.ts";

  /** The account's usable logins; null until known. */
  let methods = $state<LoginPlatform[] | null>(null);
  let busy = $state(false);
  let error = $state("");
  // Still as it was while the sheet slides away.
  let last = false;
  const passkeyOnly = $derived(stepUp.current ? (last = stepUp.current.passkeyOnly) : last);
  const hasPasskey = $derived(!!methods?.includes("passkey"));
  /** What can be used here: a provider's page can't be opened from Telegram's webview, where a new launch does it. */
  const offered = $derived((methods ?? []).filter((m) => (m === "passkey" ? passkeysSupported() : !passkeyOnly && !session.miniApp)));

  $effect(() => {
    if (!stepUp.current) return;
    busy = false;
    error = "";
    api.confirmInfo().then(
      // the passkey first: it is the quickest, and what was being done goes on at once
      (r) => (methods = r.methods.toSorted((a, b) => Number(b === "passkey") - Number(a === "passkey"))),
      (e) => (error = errorText(e)),
    );
  });

  async function use(method: LoginPlatform) {
    busy = true;
    error = "";
    try {
      if (method === "passkey") {
        if (await confirmWithPasskey()) closeStepUp(true);
      } else if (method === "telegram") await goToTelegram((await api.config()).botId, "confirm");
      else await goToProvider(method, "confirm");
    } catch (e) {
      error = errorText(e);
    }
    busy = false; // done, failed, or the browser's back button came back from the login's page
  }

  function toSettings() {
    closeStepUp(false);
    void goto("/settings");
  }
</script>

<Sheet open={stepUp.current !== null} ondismiss={() => closeStepUp(false)} labelledby="confirm-login-title">
  <div class="px-5 pt-3 pb-5 min-[40rem]:pt-5">
    <h2 id="confirm-login-title" class="m-0 text-xl">{passkeyOnly ? T.auth.confirm.title_admin : T.auth.confirm.title}</h2>
    <p class="mt-2 mb-0 text-secondary">{passkeyOnly ? T.auth.confirm.text_admin : T.auth.confirm.text}</p>
    {#if methods}
      {#if passkeyOnly && !hasPasskey}
        <p class="notice mt-3 mb-0">{T.auth.confirm.no_passkey}</p>
      {:else if !offered.length && !session.miniApp}
        <p class="notice mt-3 mb-0">{methods.length ? T.auth.confirm.none : T.auth.confirm.none_left}</p>
      {/if}
      {#if session.miniApp && !(passkeyOnly && !hasPasskey)}
        <p class="notice mt-3 mb-0">{passkeyOnly ? T.auth.confirm.miniapp_admin : T.auth.confirm.miniapp}</p>
      {/if}
    {/if}
    <div class="mt-5 grid gap-2">
      {#each offered as m, i (m)}
        <button class={["btn", i === 0 && "btn-primary"]} disabled={busy} onclick={() => use(m)}><Icon name={LOGIN_ICONS[m]} /> {fill(T.auth.confirm.with, { name: loginName(m) })}</button>
      {/each}
      {#if passkeyOnly && methods && !hasPasskey}
        <button class="btn btn-primary" onclick={toSettings}><Icon name="settings" /> {T.auth.confirm.to_settings}</button>
      {:else if session.miniApp && !passkeyOnly}
        <button class="btn" onclick={() => postEvent("web_app_close")}><Icon name="x" /> {T.auth.confirm.close_app}</button>
      {/if}
      <button class="btn btn-ghost" onclick={() => closeStepUp(false)}>{T.parts.cancel}</button>
    </div>
    {#if error}<ErrorToast message={error} />{/if}
  </div>
</Sheet>
