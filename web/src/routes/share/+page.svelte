<script lang="ts">
  // The manifest's share target: an invite link, an Alko or Alkometriikka product link, a barcode
  // number, some words or a photo of a barcode shared to the installed app (Android's share sheet).
  // The service worker turns the post into ?title=&text=&url= here, and a photo into kuva=1 with the
  // photo waiting on this phone (#lib/sharedphoto.ts); kuva=lost: it reached the server, which
  // doesn't read photos (src/web/sharepost.ts). They are read here (src/lib/sharetarget.ts, the
  // photo's barcode with #lib/barcode.ts): an invite opens its page (signed out too: the page offers
  // signing in or up), anything else Lisää juoma with the product, the barcode or the search; only
  // those go to the server, never the photo. A drink needs an account, so signed out this address
  // is kept for after the sign-in (a photo's barcode as its number: the photo is gone by then).
  import { goto } from "$app/navigation";
  import { page } from "$app/state";
  import { onMount } from "svelte";
  import { readPhoto } from "#lib/barcode.ts";
  import Icon from "#lib/Icon.svelte";
  import { rememberReturn, session } from "#lib/session.svelte.ts";
  import { takeSharedPhoto } from "#lib/sharedphoto.ts";
  import { parseShared, type Shared } from "../../../../src/lib/sharetarget.ts";

  const params = page.url.searchParams;
  const photo = params.get("kuva"); // "1" waiting on this phone, "lost" never arrived
  const fromText = parseShared({ title: params.get("title"), text: params.get("text"), url: params.get("url"), origin: location.origin });

  /** The photo's barcode: undefined while it is being read, null if there was none (or no photo). */
  let photoEan = $state<string | null | undefined>(photo === "1" ? undefined : null);
  const shared = $derived<Shared | null>(photoEan ? { kind: "ean", ean: photoEan } : fromText);

  onMount(async () => {
    if (photo !== "1") return;
    const blob = await takeSharedPhoto();
    photoEan = blob ? await readPhoto(blob).catch(() => null) : null;
  });

  $effect(() => {
    if (photoEan === undefined || !shared) return;
    if (shared.kind === "page") {
      void goto(shared.path, { replaceState: true });
      return;
    }
    if (!session.ready) return;
    if (!session.me) {
      rememberReturn(photoEan ? `/share?text=${photoEan}` : page.url.pathname + page.url.search);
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
  {#if photoEan === undefined}
    <p class="text-secondary animate-fade-in-late">Luetaan viivakoodia…</p>
  {:else if shared}
    <p class="text-secondary animate-fade-in-late">Avataan…</p>
  {:else if photo === "1"}
    <h1>Kuvasta ei löytynyt viivakoodia</h1>
    <p class="text-secondary">Ota kuva niin, että viivakoodi on terävänä ja kokonaan kuvassa, tai hae juoma itse.</p>
    <a class="btn btn-primary" href="/log"><Icon name="plus" /> Lisää juoma</a>
  {:else if photo === "lost"}
    <h1>Kuva ei tullut perille</h1>
    <p class="text-secondary">Sovellus ei ollut vielä valmis ottamaan kuvaa vastaan. Jaa kuva uudelleen tai hae juoma itse.</p>
    <a class="btn btn-primary" href="/log"><Icon name="plus" /> Lisää juoma</a>
  {:else}
    <h1>Ei tunnistettu</h1>
    <p class="text-secondary">
      Jaetussa ei ollut Bläkkiskilin kutsulinkkiä, Alkon tai Alkometriikan tuotesivun linkkiä, viivakoodin numeroa eikä tuotteen nimeä. Voit hakea juoman itse.
    </p>
    <a class="btn btn-primary" href="/log"><Icon name="plus" /> Lisää juoma</a>
  {/if}
</main>
