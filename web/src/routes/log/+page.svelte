<script lang="ts">
  import { largeTitle } from "#lib/pagetitle.svelte.ts";
  import ErrorToast from "#lib/ErrorToast.svelte";
  import { onMount, tick, untrack } from "svelte";
  import { flip } from "svelte/animate";
  import { scale } from "svelte/transition";
  import { backOut } from "svelte/easing";
  import type { Config, DrinkItem, FavoriteItem, Favorites, LogDrinkRequest, ProductItem } from "../../../../shared/api.ts";
  import { api, errorText } from "#lib/api.ts";
  import { cached, keep } from "#lib/cache.ts";
  import { drinkNote, pendingNote, settleNote, showNote, undoLast } from "#lib/drinknote.svelte.ts";
  import { logDrink } from "#lib/outbox.svelte.ts";
  import { decimal1 } from "#lib/format.ts";
  import { favoriteOf } from "#lib/favorites.ts";
  import { REORDER_MS, reducedMotion } from "#lib/motion.ts";
  import { replay, sparkle } from "#lib/sparkle.ts";
  import BarcodePanel from "#lib/BarcodePanel.svelte";
  import { dayAndTime } from "#lib/fidate.ts";
  import Icon from "#lib/Icon.svelte";
  import { ask } from "#lib/confirm.svelte.ts";
  import { hold } from "#lib/hold.ts";
  import { haptic } from "#lib/miniapp.ts";
  import ProductCard from "#lib/ProductCard.svelte";
  import TextField from "#lib/TextField.svelte";
  import { session } from "#lib/session.svelte.ts";
  import { blurOnEnter } from "#lib/keyboard.ts";
  import { page } from "$app/state";
  import { replaceState } from "$app/navigation";

  // Shared to the app (routes/share): a product to show first, a barcode to look up, or a search.
  const sharedId = page.url.searchParams.get("tuote");
  const sharedEan = page.url.searchParams.get("ean");
  const sharedQuery = page.url.searchParams.get("q");
  let shared = $state<ProductItem | null>(null);

  // Back on the page (#lib/cache.ts): the catalogue's first results, favourites and Toista as last
  // seen at once, until the fresh ones replace them.
  const kept = cached<Config>("config");
  let config = $state<Config | null>(kept ?? null);
  // (A first visit fades the sections that wait for the config in; a kept one has them from the start.)
  let products = $state<ProductItem[]>((!sharedQuery && cached("products")) || []);
  let query = $state("");
  let error = $state("");
  let busy = $state(false);
  /** What "Toista" logs again; null when there is nothing, undefined until known. */
  let last = $state<DrinkItem | null | undefined>(cached("lastDrink"));
  let cl = $state("");
  let percent = $state("");
  let timer: ReturnType<typeof setTimeout> | undefined;

  // When the drink was had: now, some time ago, or a chosen moment (for forgotten drinks).
  let when = $state("0");
  const AGO = [
    { minutes: 0, label: "Nyt" },
    { minutes: 30, label: "30 min sitten" },
    { minutes: 60, label: "1 h sitten" },
    { minutes: 120, label: "2 h sitten" },
    { minutes: 180, label: "3 h sitten" },
    { minutes: 360, label: "6 h sitten" },
    { minutes: 720, label: "12 h sitten" },
    { minutes: 1440, label: "Eilen tähän aikaan" },
  ];
  const WEEK_MS = 7 * 24 * 3_600_000;
  let customDay = $state("");
  let customClock = $state("");
  const today = $derived(dayAndTime(Date.now()).day);
  const weekAgo = $derived(dayAndTime(Date.now() - WEEK_MS).day);

  /** Choosing "Valitse aika…" starts from the present. */
  function startCustom() {
    if (when !== "custom" || customDay) return;
    ({ day: customDay, time: customClock } = dayAndTime(Date.now()));
  }

  /** The time to log at, undefined for now; null if the chosen time is no good. */
  function chosenTime(): number | undefined | null {
    if (when === "custom") {
      const t = customDay && customClock ? new Date(`${customDay}T${customClock}`).getTime() : NaN;
      return Number.isNaN(t) || t > Date.now() + 60_000 || t < Date.now() - WEEK_MS ? null : t;
    }
    const minutes = Number(when);
    return minutes > 0 ? Date.now() - minutes * 60_000 : undefined;
  }

  let favorites = $state<FavoriteItem[]>(cached("favorites") ?? []);
  let maxFavorites = $state(8);
  const takeFavorites = (f: Favorites) => {
    favorites = keep("favorites", f.favorites);
    maxFavorites = f.max;
  };
  /** The latest drink's favourite, when it is pinned already: its star is filled and takes it off. */
  const lastFavorite = $derived(last ? favoriteOf(last, favorites) : null);
  // A favourite pinned pops into the list, one taken off shrinks away, the rest slide over.
  const favMs = $derived(reducedMotion() ? 0 : REORDER_MS);

  const categories = [
    { id: "miedot", title: "Miedot" },
    { id: "viinit", title: "Viinit" },
    { id: "shotit", title: "Shotit" },
  ] as const;

  async function search() {
    try {
      const q = query.trim();
      const found = (await api.products(q)).products;
      if (!q) keep("products", found); // what the page opens with; searches aren't kept
      products = found;
    } catch (e) {
      error = errorText(e);
    }
  }

  // The app icon's "Toista viimeisin" shortcut (the manifest's, /log?toista=1): the last drink again
  // at once, its note's Kumoa there to take it back. The query goes first, so a reload never logs
  // it twice; an effect, not onMount, as the open app may already be on /log when the shortcut
  // navigates it here.
  $effect(() => {
    if (page.url.searchParams.has("toista")) untrack(() => void repeatFromShortcut());
  });
  async function repeatFromShortcut() {
    replaceState("/log", page.state);
    await loadLast();
    if (last === null) return void showNote("Ei vielä toistettavaa juomaa: lisää ensin yksi.", { error: true });
    await log({ kind: "repeat" }, last?.description ?? "Toista");
  }

  async function loadLast() {
    try {
      last = keep("lastDrink", (await api.lastDrink()).drink);
    } catch {
      last = undefined; // the button still works; it just doesn't say what
    }
  }

  // A drink logged or taken back elsewhere (the tab bar's quick drinks, the note's Kumoa) changes
  // what "Toista" repeats.
  onMount(() => {
    const changed = (e: Event) => (e as CustomEvent).detail !== "log" && void loadLast();
    window.addEventListener("kili:drinks", changed);
    return () => window.removeEventListener("kili:drinks", changed);
  });

  onMount(async () => {
    // Read once: a reload or a later visit opens the page as usual.
    if (sharedId || sharedEan || sharedQuery) replaceState("/log", page.state);
    if (sharedQuery) query = sharedQuery.slice(0, 80);
    if (sharedId && /^[0-9A-Za-z]{1,20}$/.test(sharedId)) {
      api.product(sharedId).then(
        (p) => (shared = p),
        (e) => (error = errorText(e)),
      );
    }
    void loadLast();
    void api.favorites().then(takeFavorites, () => {});
    try {
      config = keep("config", await api.config());
      if (sharedEan && (session.local || !config.barcodes)) error = "Viivakoodilla haku toimii vain tunnuksella, kun Alkon tuotteet ovat käytössä.";
      else if (sharedEan) requestAnimationFrame(() => document.getElementById("viivakoodi")?.scrollIntoView({ block: "start" }));
      if (config.catalogue) await search();
    } catch (e) {
      error = errorText(e);
    }
  });

  function onInput() {
    clearTimeout(timer);
    timer = setTimeout(search, 250);
  }

  /** What the note calls a product's drink while it waits to be sent (the server names it once logged). */
  const productLabel = (p: ProductItem, serving: string) => `${p.name} ${p.servings.find((s) => s.key === serving)?.label ?? ""}`.trim();

  /** `label`: the drink's name for the note if it has to wait for a connection (#lib/outbox.svelte.ts). */
  async function log(drink: LogDrinkRequest, label: string) {
    const at = chosenTime();
    if (at === null) {
      error = "Valitse aika, joka on enintään viikon takaa eikä tulevaisuudessa.";
      return;
    }
    busy = true;
    error = "";
    // In the note above the tab bar, not at the top of the page: the drink was likely tapped
    // further down, and without a sign people tapped it again. Shown on the tap, as a phone's own
    // apps do; the answer then settles it.
    const when = at === undefined ? "" : ` (${new Date(at).toLocaleString("fi-FI", { weekday: "short", hour: "2-digit", minute: "2-digit" })})`;
    const note = pendingNote(`Lisätty: ${label}${when}`);
    haptic("success");
    try {
      const result = await logDrink(at === undefined ? drink : { ...drink, at }, label);
      if (result.queued) {
        settleNote(note, `Tallennettu, lähtee kun yhteys palaa: ${label}${when}`, { undo: true, queued: { key: result.queued.key, label } });
        return;
      }
      const added = result.drink;
      settleNote(note, `Lisätty: ${added.description}${when}`, { undo: true });
      last = keep("lastDrink", added);
      window.dispatchEvent(new CustomEvent("kili:drinks", { detail: "log" })); // the tab bar's quick drinks
      if (config?.catalogue && drink.kind === "product") await search(); // recents move to the top
    } catch (e) {
      haptic("error");
      settleNote(note, null);
      error = errorText(e);
    } finally {
      busy = false;
    }
  }

  // The same as the note's Kumoa; "Toista" catches up through its kili:drinks event.
  async function undo() {
    busy = true;
    try {
      await undoLast();
    } finally {
      busy = false;
    }
  }

  /** The star button: pins the latest drink, or takes it off when it is pinned already. */
  async function toggleLast(e: MouseEvent) {
    if (!last) return;
    if (lastFavorite) return unpin(lastFavorite);
    const button = e.currentTarget as HTMLElement;
    busy = true;
    error = "";
    try {
      const r = await api.pinFavorite(last.id);
      takeFavorites(r);
      if (r.result === "added") {
        haptic("success");
        await tick(); // the button has its filled star now
        const star = button.querySelector("svg");
        replay(star, "animate-pop");
        if (star) sparkle(star);
      }
      showNote(r.result === "added" ? `Lisätty suosikkeihin: ${last.description}` : r.result === "exists" ? "Tämä on jo suosikeissa." : `Suosikkeja voi olla enintään ${r.max}. Poista ensin joku.`, {
        error: r.result === "full",
      });
    } catch (e) {
      error = errorText(e);
    } finally {
      busy = false;
    }
  }

  /** A favourite held (or right-clicked): taking it off, as its ✕ does. */
  async function askUnpin(f: FavoriteItem) {
    if (await ask({ text: `Poistetaanko ${f.description} suosikeista?`, ok: "Poista suosikeista", danger: true })) await unpin(f);
  }

  async function unpin(f: FavoriteItem) {
    busy = true;
    error = "";
    try {
      takeFavorites(await api.unpinFavorite(f.id));
      haptic("light");
      showNote(`Poistettu suosikeista: ${f.description}`);
    } catch (e) {
      error = errorText(e);
    } finally {
      busy = false;
    }
  }

  function custom(e: SubmitEvent) {
    e.preventDefault();
    const c = Number(cl.replace(",", "."));
    const p = Number(percent.replace(",", "."));
    if (!(c > 0) || !(p > 0)) {
      error = "Tarkista määrä ja prosentti.";
      return;
    }
    log({ kind: "custom", cl: c, percent: p }, `Oma juoma - ${c}cl ${p}%`);
  }
</script>

<svelte:head><title>Juo · Bläkkiskili</title></svelte:head>

<main class="page">
<div class="mx-auto max-w-[46rem]">
  <div class="mb-5 max-[40rem]:mb-3">
    <h1 use:largeTitle>Lisää juoma</h1>
    <!-- Phones: hidden, so the first screen holds drinks, not instructions. -->
    <p class="mt-1.5 mb-0 text-lg text-secondary max-[40rem]:hidden">Hae Alkon valikoimasta nimellä tai viivakoodilla, valitse valmis juoma tai kirjoita oma. Juoma merkitään valitsemaasi aikaan, oletuksena tähän hetkeen.</p>
  </div>

  <!-- Phones: one row (narrower select, Toista takes what is left, Kumoa as an icon), unless the date fields are open. -->
  <div class={["flex items-end gap-2", when === "custom" ? "flex-wrap" : "flex-wrap max-[40rem]:flex-nowrap"]}>
    <label class="grid w-[12.5rem] shrink-0 gap-1.25 max-[40rem]:w-[9.5rem]">Milloin
      <select bind:value={when} onchange={startCustom}>
        {#each AGO as a (a.minutes)}<option value={String(a.minutes)}>{a.label}</option>{/each}
        <option value="custom">Valitse aika…</option>
      </select>
    </label>
    {#if when === "custom"}
      <div class="grid w-[17rem] gap-1.25">
        <span>Päivä ja aika</span>
        <div class="grid grid-cols-[1fr_5.5rem] gap-1.5">
          <TextField kind="date" bind:value={customDay} min={weekAgo} max={today} label="Päivä (pp.kk.vvvv)" />
          <TextField kind="time" bind:value={customClock} label="Kellonaika (tt.mm)" />
        </div>
      </div>
    {/if}
    <!-- A long drink name is cut short rather than widening the page (the title has it in full). -->
    <button class="btn max-w-full min-w-0 max-[40rem]:flex-1 max-[40rem]:basis-[9rem]" disabled={busy || last === null} onclick={() => log({ kind: "repeat" }, last?.description ?? "Toista")} title={last ? `Toista: ${last.description}` : undefined}>
      <Icon name="repeat" /> <span class="truncate">{last ? `Toista: ${last.description}` : "Toista viimeisin"}</span>
    </button>
    <button class="btn shrink-0" disabled={busy || drinkNote.busy} onclick={undo} aria-label="Kumoa viimeisin" title="Kumoa viimeisin"><Icon name="undo" /> <span class="max-[40rem]:hidden">Kumoa viimeisin</span></button>
  </div>

  <!-- What was logged shows in the note above the tab bar (#lib/DrinkNote.svelte, in the layout). -->
  {#if error}<ErrorToast message={error} />{/if}

  {#if shared}
    <!-- a product shared to the app: first, ready to log -->
    <section class="card card-panel mt-4" aria-labelledby="shared-heading">
      <div class="flex items-center justify-between gap-2">
        <h2 id="shared-heading" class="m-0">Jaettu tuote</h2>
        <button class="btn btn-ghost btn-sm btn-icon" onclick={() => (shared = null)} aria-label="Sulje" title="Sulje"><Icon name="x" /></button>
      </div>
      <div class="mt-3"><ProductCard product={shared} {busy} onLog={(serving) => log({ kind: "product", productId: shared!.id, serving }, productLabel(shared!, serving))} /></div>
    </section>
  {/if}

  <section class="card card-panel mt-4">
    <h2>Suosikit</h2>
    {#if favorites.length}
      <ul class="mb-3 grid grid-cols-[repeat(auto-fill,minmax(min(100%,19rem),1fr))] gap-2">
        {#each favorites as f (f.id)}
          <li class="flex items-stretch gap-1 select-none [-webkit-touch-callout:none]" use:hold={busy ? null : () => void askUnpin(f)} animate:flip={{ duration: favMs }} in:scale={{ duration: favMs, start: 0.6, easing: backOut }} out:scale={{ duration: favMs / 2, start: 0.8 }}>
            <!-- One line: a long name is cut short (the title has it in full). -->
            <button class="btn min-w-0 flex-1 justify-between text-left" disabled={busy} onclick={() => log({ kind: "favorite", id: f.id }, f.description)} title={f.description}>
              <span class="truncate">{f.description}</span> <span class="text-sm whitespace-nowrap text-secondary">{decimal1(f.standardDrinks)} ann.</span>
            </button>
            <button class="btn btn-ghost btn-sm btn-icon" disabled={busy} onclick={() => unpin(f)} aria-label="Poista suosikeista: {f.description}" title="Poista suosikeista">
              <Icon name="x" />
            </button>
          </li>
        {/each}
      </ul>
    {:else}
      <p class="text-secondary max-[40rem]:hidden">Pikavalintoja: yksi napautus kirjaa saman juoman uudestaan (enintään {maxFavorites}). Lisää suosikki alta tai päiväkirjasta.</p>
      <p class="text-secondary min-[40rem]:hidden">Yhden napautuksen pikavalinnat.</p>
    {/if}
    <button class="btn btn-sm" disabled={busy || !last || (!lastFavorite && favorites.length >= maxFavorites)} onclick={toggleLast} aria-pressed={last ? !!lastFavorite : undefined}>
      {#if lastFavorite}
        <Icon name="star-filled" class="text-star" /> Suosikeissa: {lastFavorite.description}
      {:else}
        <Icon name="star" /> {last ? `Lisää suosikiksi: ${last.description}` : "Lisää viimeisin suosikiksi"}
      {/if}
    </button>
  </section>

  {#if config?.catalogue}
    <!-- First: finding a drink by name is the common case besides favourites. -->
    <section class={["card card-panel mt-4", !kept && "animate-fade-in"]}>
      <h2>Hae Alkon tuotteista</h2>
      <div class="flex items-center gap-2">
        <div class="relative flex min-w-0 flex-1 items-center">
          <Icon name="search" class="pointer-events-none absolute left-2.75 text-muted" />
          <label class="sr-only" for="q">Hae juomaa</label>
          <input id="q" class="pl-8.75" type="search" placeholder="Esim. karhu, jaloviina, prosecco" bind:value={query} oninput={onInput} autocomplete="off" enterkeyhint="search" autocapitalize="off" autocorrect="off" spellcheck="false" onkeydown={blurOnEnter} />
        </div>
        <!-- The reader stays in its own card below; this only jumps there. -->
        {#if config.barcodes && !session.local}
          <a class="btn btn-icon shrink-0" href="#viivakoodi" aria-label="Lue viivakoodi" title="Lue viivakoodi"><Icon name="camera" /></a>
        {/if}
      </div>
      {#if products.length}
        <ul class="mt-3 rounded-sm border border-line bg-surface-1">
          {#each products as p (p.id)}
            <li class="border-t border-line-soft px-3.5 py-3 first:border-t-0">
              <ProductCard product={p} {busy} onLog={(serving) => log({ kind: "product", productId: p.id, serving }, productLabel(p, serving))} />
            </li>
          {/each}
        </ul>
      {:else if query.trim()}
        <p class="text-secondary">Ei tuloksia.</p>
      {/if}
    </section>
  {/if}

  {#if config}
    {#each categories as cat}
      <section class={["card card-panel mt-4", !kept && "animate-fade-in"]}>
        <h2>{cat.title}</h2>
        <!-- phones: two columns down to 360px wide; wider screens keep three, so a drink fits on one line -->
        <div class="grid grid-cols-[repeat(auto-fill,minmax(10.5rem,1fr))] gap-2 max-[40rem]:grid-cols-[repeat(auto-fill,minmax(9.5rem,1fr))]">
          {#each config.presets.filter((p) => p.category === cat.id) as p (p.id)}
            <button class="btn justify-between text-left whitespace-normal" disabled={busy} onclick={() => log({ kind: "preset", id: p.id }, p.name)}>
              <span>{p.name}</span> <span class="text-sm whitespace-nowrap text-secondary">{decimal1(p.standardDrinks)} ann.</span>
            </button>
          {/each}
        </div>
      </section>
    {/each}
  {/if}

  <!-- Barcodes can add products for everyone and use a shared lookup quota: accounts only. -->
  {#if config?.barcodes && !session.local}
    <section class={["card card-panel mt-4 scroll-mt-4", !kept && "animate-fade-in"]} id="viivakoodi">
      <h2>Viivakoodi</h2>
      <BarcodePanel {busy} {log} code={sharedEan && /^\d{8,13}$/.test(sharedEan) ? sharedEan : null} />
    </section>
  {/if}

  <section class="card card-panel mt-4">
    <h2>Oma juoma</h2>
    <form class="grid grid-cols-[1fr_1fr_auto] items-end gap-3 max-[30rem]:grid-cols-2" onsubmit={custom}>
      <label class="grid gap-1.25">Määrä (cl)<input type="text" inputmode="decimal" bind:value={cl} placeholder="33" required /></label>
      <label class="grid gap-1.25">Alkoholia (%)<input type="text" inputmode="decimal" bind:value={percent} placeholder="5,1" required /></label>
      <button class="btn btn-primary max-[30rem]:col-span-full" disabled={busy} type="submit"><Icon name="plus" /> Lisää</button>
    </form>
  </section>
</div>
</main>
