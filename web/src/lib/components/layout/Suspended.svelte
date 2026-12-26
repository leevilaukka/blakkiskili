<script lang="ts">
  import ErrorToast from "#lib/components/ui/ErrorToast.svelte";
  import { fill, T } from "#lib/i18n.svelte.ts";
  // What a suspended account sees instead of the site (an admin's restriction "all",
  // src/services/restrictions.ts): the API answers it only for its data, signing out and deletion.
  import { goto } from "$app/navigation";
  import type { MeRestriction } from "#shared/api.ts";
  import { api, errorText } from "#lib/api.ts";
  import { saveFile } from "#lib/app/download.ts";
  import { clock, date } from "#lib/format.ts";
  import Icon from "#lib/components/ui/Icon.svelte";
  import { session } from "#lib/session.svelte.ts";

  let { restriction }: { restriction: MeRestriction } = $props();

  let busy = $state(false);
  let error = $state("");
  let deleteText = $state("");

  async function downloadData() {
    busy = true;
    error = "";
    try {
      await saveFile("/api/account/gdpr-export", "blakkiskili-tiedot.zip"); // Telegram's download in the Mini App
    } catch (e) {
      error = errorText(e);
    } finally {
      busy = false;
    }
  }

  async function deleteAccount() {
    busy = true;
    error = "";
    try {
      await api.deleteAccount();
      session.me = null;
      goto("/login");
    } catch (e) {
      error = errorText(e);
      busy = false;
    }
  }
</script>

<main class="page">
  <section class="card card-panel">
    <h1>{T.parts.suspended.title}</h1>
    <p>
      {fill(T.parts.suspended.text, {
        until: restriction.until === null ? T.parts.suspended.for_now : fill(T.parts.suspended.until, { date: date(restriction.until), time: clock(restriction.until) }),
      })}
    </p>
    <p class="text-secondary">
      <a href="/help">{T.parts.suspended.help}</a> · <a href="/terms">{T.parts.suspended.terms}</a> · <a href="/privacy">{T.parts.suspended.privacy}</a>
    </p>
    {#if error}<ErrorToast message={error} />{/if}
    <button class="btn btn-primary" disabled={busy} onclick={downloadData}><Icon name="download" /> {T.parts.suspended.download}</button>
  </section>

  <section class="card card-panel mt-4">
    <h2>{T.parts.delete_account.title}</h2>
    <p class="text-secondary">{T.parts.delete_account.text}</p>
    <details>
      <summary class="cursor-pointer font-semibold">{T.parts.delete_account.open}</summary>
      <form
        class="mt-3 grid max-w-[22rem] gap-3"
        onsubmit={(e) => {
          e.preventDefault();
          void deleteAccount();
        }}
      >
        <label class="grid gap-1.25"><span>{T.parts.delete_account.type_before} <strong>{T.parts.delete_account.word}</strong> {T.parts.delete_account.type_after}</span>
          <input type="text" bind:value={deleteText} autocomplete="off" />
        </label>
        <button class="btn btn-danger" type="submit" disabled={busy || deleteText.trim().toLowerCase() !== T.parts.delete_account.word}>
          <Icon name="trash" /> {T.parts.delete_account.button}
        </button>
      </form>
    </details>
  </section>
</main>
