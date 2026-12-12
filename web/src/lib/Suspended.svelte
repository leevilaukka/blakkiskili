<script lang="ts">
  import ErrorToast from "#lib/ErrorToast.svelte";
  // What a suspended account sees instead of the site (an admin's restriction "all",
  // src/services/restrictions.ts): the API answers it only for its data, signing out and deletion.
  import { goto } from "$app/navigation";
  import type { MeRestriction } from "../../../shared/api.ts";
  import { api, errorText, responseError } from "#lib/api.ts";
  import { clock, date } from "#lib/format.ts";
  import Icon from "#lib/Icon.svelte";
  import { session } from "#lib/session.svelte.ts";

  let { restriction }: { restriction: MeRestriction } = $props();

  let busy = $state(false);
  let error = $state("");
  let deleteText = $state("");

  async function downloadData() {
    busy = true;
    error = "";
    try {
      const res = await fetch("/api/account/gdpr-export", { credentials: "same-origin" });
      if (!res.ok) throw await responseError(res);
      const url = URL.createObjectURL(await res.blob());
      const a = document.createElement("a");
      a.href = url;
      a.download = /filename="([^"]+)"/.exec(res.headers.get("content-disposition") ?? "")?.[1] ?? "blakkiskili-tiedot.zip";
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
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
    <h1>Tunnuksesi käyttö on estetty</h1>
    <p>
      Ylläpitäjä on estänyt tunnuksesi käytön
      {restriction.until === null ? "toistaiseksi" : `${date(restriction.until)} klo ${clock(restriction.until)} asti`}.
      Voit silti ladata kaikki tietosi ja poistaa tunnuksesi.
    </p>
    <p class="text-secondary">
      <a href="/help">Ohjeet</a> · <a href="/terms">Käyttöehdot</a> · <a href="/privacy">Tietosuojaseloste</a>
    </p>
    {#if error}<ErrorToast message={error} />{/if}
    <button class="btn btn-primary" disabled={busy} onclick={downloadData}><Icon name="download" /> Lataa kaikki tiedot</button>
  </section>

  <section class="card card-panel mt-4">
    <h2>Poista tunnus</h2>
    <p class="text-secondary">Tunnuksen poistaminen poistaa kaiken sinuun liittyvän tiedon heti. Sitä ei voi perua.</p>
    <details>
      <summary class="cursor-pointer font-semibold">Haluan poistaa tunnukseni</summary>
      <form
        class="mt-3 grid max-w-[22rem] gap-3"
        onsubmit={(e) => {
          e.preventDefault();
          void deleteAccount();
        }}
      >
        <label class="grid gap-1.25">Kirjoita <strong>poista</strong> vahvistaaksesi
          <input type="text" bind:value={deleteText} autocomplete="off" />
        </label>
        <button class="btn btn-danger" type="submit" disabled={busy || deleteText.trim().toLowerCase() !== "poista"}>
          <Icon name="trash" /> Poista tunnus ja kaikki tietoni
        </button>
      </form>
    </details>
  </section>
</main>
