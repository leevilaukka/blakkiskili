<script lang="ts">
  // The manifest's share target: an invite link, an Alko or Alkometriikka product link, a barcode
  // number or some words shared to the installed app (Android's share sheet) land here as
  // ?title=&text=&url=. They are read here (src/lib/sharetarget.ts): an invite opens its page
  // (signed out too: the page offers signing in or up), anything else Lisää juoma with the product,
  // the barcode or the search; only those go to the server. A drink needs an account, so signed
  // out this address is kept for after the sign-in.
  import { goto } from "$app/navigation";
  import { page } from "$app/state";
  import Icon from "#lib/Icon.svelte";
  import { rememberReturn, session } from "#lib/session.svelte.ts";
  import { parseShared } from "../../../../src/lib/sharetarget.ts";

  const params = page.url.searchParams;
  const shared = parseShared({ title: params.get("title"), text: params.get("text"), url: params.get("url"), origin: location.origin });

  $effect(() => {
    if (!shared) return;
    if (shared.kind === "page") {
      void goto(shared.path, { replaceState: true });
      return;
    }
    if (!session.ready) return;
    if (!session.me) {
      rememberReturn(page.url.pathname + page.url.search);
      void goto("/login", { replaceState: true });
      return;
    }
    const next =
      shared.kind === "product" ? `/log?tuote=${encodeURIComponent(shared.id)}` : shared.kind === "ean" ? `/log?ean=${shared.ean}` : `/log?q=${encodeURIComponent(shared.query)}`;
    void goto(next, { replaceState: true });
  });
</script>

<svelte:head><title>Jaettu · Bläkkiskili</title></svelte:head>

<main class="page">
  {#if shared}
    <p class="text-secondary">Avataan…</p>
  {:else}
    <h1>Ei tunnistettu</h1>
    <p class="text-secondary">
      Jaetussa ei ollut Bläkkiskilin kutsulinkkiä, Alkon tai Alkometriikan tuotesivun linkkiä, viivakoodin numeroa eikä tuotteen nimeä. Voit hakea juoman itse.
    </p>
    <a class="btn btn-primary" href="/log"><Icon name="plus" /> Lisää juoma</a>
  {/if}
</main>
