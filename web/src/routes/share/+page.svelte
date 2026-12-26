<script lang="ts">
  import Loading from "#lib/components/ui/Loading.svelte";
  import { T } from "#lib/i18n.svelte.ts";
  // The manifest's share target: an invite link, an Alko or Alkometriikka product link, a barcode
  // number, some words or a photo of a barcode shared to the installed app (Android's share sheet).
  // The service worker turns the post into ?title=&text=&url= here, and a photo into kuva=1 with the
  // photo waiting on this phone (#lib/app/sharedphoto.ts); kuva=lost: it reached the server, which
  // doesn't read photos (src/server/sharepost.ts). They are read here (src/lib/sharetarget.ts, the
  // photo's barcode with #lib/drinks/barcode.ts): an invite opens its page (signed out too: the page offers
  // signing in or up), anything else Lisää juoma with the product, the barcode or the search; only
  // those go to the server, never the photo. A drink needs an account, so signed out this address
  // is kept for after the sign-in (a photo's barcode as its number: the photo is gone by then).
  import { goto } from "$app/navigation";
  import { page } from "$app/state";
  import { onMount } from "svelte";
  import { readPhoto } from "#lib/drinks/barcode.ts";
  import Icon from "#lib/components/ui/Icon.svelte";
  import { rememberReturn, session } from "#lib/session.svelte.ts";
  import { takeSharedPhoto } from "#lib/app/sharedphoto.ts";
  import { parseShared, type Shared } from "#core/sharetarget.ts";

  const params = page.url.searchParams;
  const photo = params.get("kuva"); // "1" waiting on this phone, "lost" never arrived
  const fromText = parseShared({ title: params.get("title"), text: params.get("text"), url: params.get("url"), origin: location.origin });

  /** The photo's barcode: undefined while it is being read, null if there was none (or no photo). */
  let photoEan = $state<string | null | undefined>(photo === "1" ? undefined : null);
  const shared = $derived<Shared | null>(photoEan ? { kind: "ean", ean: photoEan } : fromText);

  onMount(async () => {
    if (photo !== "1") return;
    const blob = await takeSharedPhoto();
    photoEan = blob ? await readPhoto(blob, "ean").catch(() => null) : null;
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

<svelte:head><title>{T.pages.share.title} · Bläkkiskili</title></svelte:head>

<main class="page">
  {#if photoEan === undefined}
    <Loading text={T.pages.share.reading} />
  {:else if shared}
    <Loading text={T.loading.shared} />
  {:else if photo === "1"}
    <h1>{T.pages.share.no_barcode}</h1>
    <p class="text-secondary">{T.pages.share.no_barcode_text}</p>
    <a class="btn btn-primary" href="/log"><Icon name="plus" /> {T.pages.share.add}</a>
  {:else if photo === "lost"}
    <h1>{T.pages.share.no_photo}</h1>
    <p class="text-secondary">{T.pages.share.no_photo_text}</p>
    <a class="btn btn-primary" href="/log"><Icon name="plus" /> {T.pages.share.add}</a>
  {:else}
    <h1>{T.pages.share.unknown}</h1>
    <p class="text-secondary">
      {T.pages.share.unknown_text}
    </p>
    <a class="btn btn-primary" href="/log"><Icon name="plus" /> {T.pages.share.add}</a>
  {/if}
</main>
