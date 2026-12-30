<script lang="ts">
  import { largeTitle } from "#lib/ui/pagetitle.svelte.ts";
  import { fill, intlLocale, presetLabel, T } from "#lib/i18n.svelte.ts";
  import ErrorToast from "#lib/components/ui/ErrorToast.svelte";
  import { onMount, tick, untrack } from "svelte";
  import { flip } from "svelte/animate";
  import { scale } from "svelte/transition";
  import { backOut } from "svelte/easing";
  import type { Config, DrinkItem, FavoriteItem, Favorites, LogDrinkRequest, MixItem, Mixes, PresetItem, ProductItem } from "#shared/api.ts";
  import { api, errorText, unreachable } from "#lib/api.ts";
  import { cached, keep } from "#lib/cache.ts";
  import { drinkNote, pendingNote, settleNote, showNote, undoLast } from "#lib/drinks/drinknote.svelte.ts";
  import { logDrink } from "#lib/drinks/outbox.svelte.ts";
  import { decimal1 } from "#lib/format.ts";
  import { favoriteOf } from "#lib/drinks/favorites.ts";
  import { REORDER_MS, reducedMotion } from "#lib/ui/motion.ts";
  import { replay, sparkle } from "#lib/ui/sparkle.ts";
  import BarcodePanel from "#lib/components/drinks/BarcodePanel.svelte";
  import FavoriteLinks from "#lib/components/drinks/FavoriteLinks.svelte";
  import MixBuilder from "#lib/components/drinks/MixBuilder.svelte";
  import { dayAndTime } from "#lib/ui/fidate.ts";
  import Icon from "#lib/components/ui/Icon.svelte";
  import { ask } from "#lib/ui/confirm.svelte.ts";
  import { hold } from "#lib/ui/hold.ts";
  import { haptic } from "#lib/app/miniapp.ts";
  import ProductCard from "#lib/components/drinks/ProductCard.svelte";
  import TextField from "#lib/components/ui/TextField.svelte";
  import { session } from "#lib/session.svelte.ts";
  import { blurOnEnter } from "#lib/ui/keyboard.ts";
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
  const AGO = $derived([
    { minutes: 0, label: T.log.ago.now },
    { minutes: 30, label: T.log.ago.min30 },
    { minutes: 60, label: T.log.ago.h1 },
    { minutes: 120, label: T.log.ago.h2 },
    { minutes: 180, label: T.log.ago.h3 },
    { minutes: 360, label: T.log.ago.h6 },
    { minutes: 720, label: T.log.ago.h12 },
    { minutes: 1440, label: T.log.ago.yesterday },
  ]);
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
  /** The favourites have come (or were kept), so an empty list means there are none. */
  let favoritesKnown = $state(!!cached("favorites"));
  /** Phones: the favourites' ✕ shown (Muokkaa); a tap then doesn't log. */
  let editingFavorites = $state(false);
  const takeFavorites = (f: Favorites) => {
    favorites = keep("favorites", f.favorites);
    favoritesKnown = true;
    if (!favorites.length) editingFavorites = false;
    maxFavorites = f.max;
  };
  /** The latest drink's favourite, when it is pinned already: its star is filled and takes it off. */
  const lastFavorite = $derived(last ? favoriteOf(last, favorites) : null);
  // Mixed drinks (#lib/components/drinks/MixBuilder.svelte): a section of their own once there is one; the builder
  // opens from it, from Oma juoma, or by holding a mix (to edit it).
  let mixes = $state<MixItem[]>(cached("mixes") ?? []);
  let maxMixes = $state(20);
  let builder = $state<{ mix: MixItem | null } | null>(null);
  function mixesSaved(list: Mixes, saved: MixItem | null, logIt: boolean) {
    const before = builder?.mix ?? null;
    mixes = keep("mixes", list.mixes);
    builder = null;
    if (saved && logIt) void log({ kind: "mix", id: saved.id }, saved.name, saved.standardDrinks);
    else showNote(saved ? fill(T.mixes.saved, { name: saved.name }) : fill(T.mixes.deleted, { name: before?.name ?? "" }));
  }
  function newMix() {
    if (mixes.length >= maxMixes) return void showNote(fill(T.mixes.full, { max: maxMixes }), { error: true });
    builder = { mix: null };
  }

  // A favourite pinned pops into the list, one taken off shrinks away, the rest slide over.
  const favMs = $derived(reducedMotion() ? 0 : REORDER_MS);

  // Ready drinks and Oma juoma: on phones one tab at a time, side by side in a row a finger can
  // swipe; wider screens show them all.
  const TABS = $derived((["miedot", "viinit", "shotit", "oma"] as const).map((id) => ({ id, title: T.log.tabs[id] })));
  let tab = $state(0);
  /** A preset's name in the site's language (the few named in words have an English one). */
  /** The tab bar's breakpoint (max-[40rem]): only there are the panels a row of tabs. */
  const narrow = () => matchMedia("(width < 40rem)").matches;
  /** The space (px) between the panels in the row, wider than the frame's padding so a neighbour never peeks in. */
  const GAP_PX = 32;
  /** True while the row glides to a tab: the panels beside it stay drawn until it has. */
  let gliding = $state(false);
  let glideTimer: ReturnType<typeof setTimeout> | undefined;
  function selectTab(i: number) {
    if (i === tab) return;
    tab = i;
    gliding = true;
    clearTimeout(glideTimer);
    glideTimer = setTimeout(() => (gliding = false), 500);
  }
  function moveTab(e: KeyboardEvent) {
    const next = e.key === "ArrowRight" ? (tab + 1) % TABS.length : e.key === "ArrowLeft" ? (tab + TABS.length - 1) % TABS.length : e.key === "Home" ? 0 : e.key === "End" ? TABS.length - 1 : -1;
    if (next < 0) return;
    e.preventDefault();
    selectTab(next);
    document.getElementById(`juoma-tab-${TABS[next]!.id}`)?.focus();
  }

  // Swiping the panels sideways (touch and pen): the row follows the finger, and let go past a
  // quarter of the width, or flicked, it moves on to the next tab; a vertical move is left to the
  // page's scroll (touch-pan-y), and the tap that ends a swipe presses nothing.
  let panelsWidth = $state(0);
  const heights = $state<number[]>([]);
  let swipeX = $state(0);
  let swiping = $state(false);
  let swipe: { x: number; y: number; id: number; lastX: number; lastT: number; speed: number } | null = null;
  let swallowClick = false;
  /** How far along (in panels) the row is, the finger's pull included: the tab underline follows it. */
  const position = $derived(tab - (panelsWidth ? swipeX / (panelsWidth + GAP_PX) : 0));

  function swipeDown(e: PointerEvent) {
    swallowClick = false;
    if (e.pointerType === "mouse" || !e.isPrimary || !narrow()) return;
    swipe = { x: e.clientX, y: e.clientY, id: e.pointerId, lastX: e.clientX, lastT: e.timeStamp, speed: 0 };
  }
  function swipeMove(e: PointerEvent) {
    if (!swipe || e.pointerId !== swipe.id) return;
    const mx = e.clientX - swipe.x;
    const my = e.clientY - swipe.y;
    if (!swiping) {
      if (Math.abs(my) > 10 && Math.abs(my) >= Math.abs(mx)) return void (swipe = null); // a scroll
      if (Math.abs(mx) < 10) return;
      (e.currentTarget as Element).setPointerCapture(e.pointerId);
      swipe.x += Math.sign(mx) * 10; // no jump as the row starts to follow
      swiping = true;
    }
    const x = e.clientX - swipe.x;
    // past the first and the last tab the row follows at a third of the finger's pace
    swipeX = (tab === 0 && x > 0) || (tab === TABS.length - 1 && x < 0) ? x / 3 : x;
    swipe.speed = (e.clientX - swipe.lastX) / Math.max(1, e.timeStamp - swipe.lastT);
    swipe.lastX = e.clientX;
    swipe.lastT = e.timeStamp;
  }
  function swipeUp(e: PointerEvent) {
    if (!swipe || e.pointerId !== swipe.id) return;
    const { speed } = swipe;
    swipe = null;
    if (!swiping) return;
    swiping = false;
    swallowClick = true;
    const flick = Math.abs(speed) > 0.4 && Math.sign(speed) === Math.sign(swipeX);
    const next = tab - Math.sign(swipeX);
    if (e.type === "pointerup" && (Math.abs(swipeX) > panelsWidth / 4 || flick) && next >= 0 && next < TABS.length) {
      haptic("selection");
      selectTab(next);
    }
    swipeX = 0;
  }
  function swipeClick(e: MouseEvent) {
    if (!swallowClick) return;
    swallowClick = false;
    e.preventDefault();
    e.stopPropagation();
  }

  // The barcode reader opens under the search from its camera button (or a barcode shared here).
  let scanning = $state(!!sharedEan);
  async function toggleScan() {
    scanning = !scanning;
    if (scanning) {
      await tick();
      document.getElementById("viivakoodi")?.scrollIntoView({ block: "nearest", behavior: reducedMotion() ? "instant" : "smooth" });
    }
  }
  /** Phones show three of the recent products until asked for all (a search shows all it found). */
  const RECENT_ON_PHONE = 3;
  let allRecent = $state(false);

  async function search() {
    try {
      const q = query.trim();
      const found = (await api.products(q)).products;
      if (!q) keep("products", found); // what the page opens with; searches aren't kept
      products = found;
    } catch (e) {
      // The recent products the page opens with: without a connection the header's cloud says it.
      if (query.trim() || !unreachable(e)) error = errorText(e);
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
    if (last === null) return void showNote(T.log.nothing_to_repeat, { error: true });
    await log(repeatLast(), last?.description ?? "Toista", last?.standardDrinks);
  }

  // A favourite's own link (/log?suosikki=<id>, FavoriteLinks.svelte), from an NFC tag or a QR code.
  // Unlike the shortcut above it asks first: anyone may have made the link, or a phone brushed the tag.
  let linksOpen = $state(false);
  $effect(() => {
    const id = page.url.searchParams.get("suosikki");
    if (id !== null) untrack(() => void logFromLink(Number(id)));
  });
  async function logFromLink(id: number) {
    replaceState("/log", page.state);
    const known = () => favorites.find((f) => f.id === id);
    try {
      takeFavorites(await api.favorites());
    } catch (e) {
      if (!known()) return void (error = errorText(e)); // one seen before can still wait in the outbox
    }
    const f = known();
    if (!f) return void showNote(T.log.link_unknown, { error: true });
    if (!(await ask({ text: fill(T.log.link_ask, { drink: f.description }), ok: T.log.link_ok }))) return;
    when = "0"; // the tag was tapped now, whatever was chosen here before
    await log({ kind: "favorite", id: f.id }, f.description, f.standardDrinks);
  }

  /** The drink "Toista" names; "repeat" (the server's latest when it gets there) only while none is known. */
  const repeatLast = (): LogDrinkRequest => (last ? { kind: "again", drinkId: last.id } : { kind: "repeat" });

  async function loadLast() {
    try {
      last = keep("lastDrink", (await api.lastDrink()).drink);
    } catch {
      last = undefined; // the button still works; it just doesn't say what
    }
  }

  async function loadLists() {
    await Promise.all([
      api.favorites().then(takeFavorites, () => {}),
      api.mixes().then((m) => {
        mixes = keep("mixes", m.mixes);
        maxMixes = m.max;
      }, () => {}),
    ]);
  }

  // A drink logged or taken back elsewhere (the tab bar's quick drinks, the note's Kumoa) changes
  // what "Toista" repeats; another tab of a local account may have changed the lists too.
  onMount(() => {
    const changed = (e: Event) => {
      const from = (e as CustomEvent).detail;
      if (from !== "log") void loadLast();
      if (from === "other-tab") void loadLists();
    };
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
    void loadLists();
    try {
      config = keep("config", await api.config());
      if (sharedEan && (session.local || !config.barcodes)) error = T.log.barcode_needs_account;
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

  const servingSize = (p: ProductItem, serving: string) => p.servings.find((s) => s.key === serving)?.standardDrinks;

  /** `label`: the drink's name for the note if it has to wait for a connection (#lib/drinks/outbox.svelte.ts). */
  async function log(drink: LogDrinkRequest, label: string, standardDrinks?: number) {
    const at = chosenTime();
    if (at === null) {
      error = T.log.bad_time;
      return;
    }
    busy = true;
    error = "";
    // In the note above the tab bar, not at the top of the page: the drink was likely tapped
    // further down, and without a sign people tapped it again. Shown on the tap, as a phone's own
    // apps do; the answer then settles it.
    const when = at === undefined ? "" : ` (${new Date(at).toLocaleString(intlLocale(), { weekday: "short", hour: "2-digit", minute: "2-digit" })})`;
    const note = pendingNote(fill(T.parts.note.added, { drink: label + when }));
    haptic("success");
    try {
      const result = await logDrink(at === undefined ? drink : { ...drink, at }, label, standardDrinks);
      if (result.queued) {
        settleNote(note, fill(T.parts.note.queued, { drink: label + when }), { undo: true, queued: { key: result.queued.key, label } });
        return;
      }
      const added = result.drink;
      settleNote(note, fill(T.parts.note.added, { drink: added.description + when }), { undo: true, drink: added });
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

  // Phones have no room for the favourites' card before there is one, so what the star does is told
  // on one line, on one visit only: when the page opens with a drink to pin, never right after a
  // tap, as the drinks would move from under the finger.
  const STAR_HINT = "kili-star-hint";
  let starHint = $state<boolean>();
  $effect(() => {
    if (starHint !== undefined || last === undefined || !favoritesKnown) return;
    starHint = false;
    if (!last || favorites.length || !matchMedia("(width < 40rem)").matches) return;
    try {
      if (localStorage.getItem(STAR_HINT)) return;
      localStorage.setItem(STAR_HINT, "1");
      starHint = true;
    } catch {} // no storage: it would come every time
  });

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
      showNote(r.result === "added" ? fill(T.log.pin_added, { drink: last.description }) : r.result === "exists" ? T.log.pin_exists : fill(T.log.favorites_full, { max: r.max }), {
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
    if (await ask({ text: fill(T.log.unpin_ask, { drink: f.description }), ok: T.log.unpin_ok, danger: true })) await unpin(f);
  }

  async function unpin(f: FavoriteItem) {
    busy = true;
    error = "";
    try {
      takeFavorites(await api.unpinFavorite(f.id));
      haptic("light");
      showNote(fill(T.log.unpinned, { drink: f.description }));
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
      error = T.log.bad_amount;
      return;
    }
    log({ kind: "custom", cl: c, percent: p }, fill(T.log.custom_label, { cl: c, percent: p }));
  }
</script>

<svelte:head><title>{T.log.title} · Bläkkiskili</title></svelte:head>


<main class="page">
<div class="mx-auto max-w-[46rem]">
  <div class="page-top"><span class="page-red" aria-hidden="true"></span>
  <div class="mb-5 max-[40rem]:mb-3">
    <h1 use:largeTitle={T.log.heading}>{T.log.heading}</h1>
    <!-- Phones: hidden, so the first screen holds drinks, not instructions. -->
    <p class="mt-1.5 mb-0 text-lg text-on-header/80 max-[40rem]:hidden">{T.log.intro}</p>
  </div>

  <!-- Phones: one row (narrower select, Toista takes what is left, the star and Kumoa as icons), unless the date fields are open. -->
  <div class={["flex items-end gap-2", when === "custom" ? "flex-wrap" : "flex-wrap max-[40rem]:flex-nowrap"]}>
    <label class="grid w-[12.5rem] shrink-0 gap-1.25 max-[40rem]:w-[7.5rem]">{T.log.when}
      <select class={[when !== "0" && "font-bold ring-2 ring-star"]} bind:value={when} onchange={startCustom}>
        {#each AGO as a (a.minutes)}<option value={String(a.minutes)}>{a.label}</option>{/each}
        <option value="custom">{T.log.pick_time}</option>
      </select>
    </label>
    {#if when === "custom"}
      <div class="grid w-[17rem] gap-1.25">
        <span>{T.log.day_and_time}</span>
        <div class="grid grid-cols-[1fr_5.5rem] gap-1.5">
          <TextField kind="date" bind:value={customDay} min={weekAgo} max={today} label={T.log.day_label} />
          <TextField kind="time" bind:value={customClock} label={T.log.time_label} />
        </div>
      </div>
    {/if}
    <!-- Nothing to repeat, pin or undo before the first drink. -->
    {#if last !== null}
    <!-- A long drink name is cut short rather than widening the page (the title has it in full). -->
    <button class="btn max-w-full min-w-0 max-[40rem]:flex-1 max-[40rem]:basis-[7rem]" disabled={busy} onclick={() => log(repeatLast(), last?.description ?? T.log.repeat, last?.standardDrinks)} title={last ? fill(T.log.repeat_drink, { drink: last.description }) : undefined}>
      <Icon name="repeat" /> <span class="truncate">{last ? fill(T.log.repeat_drink, { drink: last.description }) : T.log.repeat_last}</span>
    </button>
    <!-- The latest drink to the favourites, or off them when it is there already. -->
    <button
      class="btn btn-icon shrink-0"
      disabled={busy || !last || (!lastFavorite && favorites.length >= maxFavorites)}
      onclick={toggleLast}
      aria-pressed={last ? !!lastFavorite : undefined}
      aria-label={lastFavorite ? fill(T.log.unpin_drink, { drink: lastFavorite.description }) : last ? fill(T.log.pin_drink, { drink: last.description }) : T.log.pin_last}
      title={lastFavorite ? T.log.pinned : favorites.length >= maxFavorites ? fill(T.log.max_favorites, { max: maxFavorites }) : T.log.pin_last}
    >
      {#if lastFavorite}<Icon name="star-filled" class="text-star" />{:else}<Icon name="star" />{/if}
    </button>
    <button class="btn shrink-0" disabled={busy || drinkNote.busy} onclick={undo} aria-label={T.log.undo_last} title={T.log.undo_last}><Icon name="undo" /> <span class="max-[40rem]:hidden">{T.log.undo_last}</span></button>
    {/if}
  </div>
  {#if starHint && last && !favorites.length}<p class="mt-2 mb-0 text-sm text-on-header/80 min-[40rem]:hidden">{T.log.star_hint}</p>{/if}
  <!-- The time stays for the next drinks too (several forgotten ones): said, so it isn't left on by accident. -->
  <div role="status">{#if when !== "0"}<p class="mt-2 mb-0 animate-fade-in text-sm font-bold">{T.log.when_stays}</p>{/if}</div>
  </div>

  <!-- What was logged shows in the note above the tab bar (#lib/components/layout/DrinkNote.svelte, in the layout). -->
  {#if error}<ErrorToast message={error} />{/if}

  {#if shared}
    <!-- a product shared to the app: first, ready to log -->
    <section class="card card-panel mt-4" aria-labelledby="shared-heading">
      <div class="flex items-center justify-between gap-2">
        <h2 id="shared-heading" class="m-0">{T.log.shared}</h2>
        <button class="btn btn-ghost btn-sm btn-icon" onclick={() => (shared = null)} aria-label={T.parts.close} title={T.parts.close}><Icon name="x" /></button>
      </div>
      <div class="mt-3"><ProductCard product={shared} {busy} onLog={(serving) => log({ kind: "product", productId: shared!.id, serving }, productLabel(shared!, serving), servingSize(shared!, serving))} /></div>
    </section>
  {/if}

  <!-- Phones leave it out until there is one: the star above is how they start. -->
  <section class={["card card-panel mt-4", !favorites.length && "max-[40rem]:hidden"]}>
    <div class="mb-2 flex items-center justify-between gap-2">
      <h2 class="m-0">{T.log.favorites}</h2>
      <!-- a local account's favourites are in this browser only -->
      <div class="flex gap-1">
        {#if favorites.length && !session.local}<button class="btn btn-ghost btn-sm" onclick={() => (linksOpen = true)}><Icon name="qr" /> {T.log.links}</button>{/if}
        {#if favorites.length}<button class="btn btn-ghost btn-sm min-[40rem]:hidden" aria-pressed={editingFavorites} onclick={() => (editingFavorites = !editingFavorites)}><Icon name={editingFavorites ? "check" : "edit"} /> {editingFavorites ? T.log.edit_done : T.log.edit}</button>{/if}
      </div>
    </div>
    {#if favorites.length}
      <!-- Phones: two to a row, the name over its amount; holding one takes it off, or its ✕ once Muokkaa is pressed (always there for screen readers). -->
      <ul class="grid grid-cols-[repeat(auto-fill,minmax(min(100%,19rem),1fr))] gap-2 max-[40rem]:grid-cols-2">
        {#each favorites as f (f.id)}
          <li class="flex min-w-0 items-stretch gap-1 select-none [-webkit-touch-callout:none]" use:hold={busy ? null : () => void askUnpin(f)} animate:flip={{ duration: favMs }} in:scale={{ duration: favMs, start: 0.6, easing: backOut }} out:scale={{ duration: favMs / 2, start: 0.8 }}>
            <!-- Wider screens: one line, a long name cut short (the title has it in full). -->
            <button class="btn min-w-0 flex-1 justify-between text-left max-[40rem]:flex-col max-[40rem]:items-start max-[40rem]:gap-0.5 max-[40rem]:whitespace-normal" disabled={busy || editingFavorites} onclick={() => log({ kind: "favorite", id: f.id }, f.description, f.standardDrinks)} title={f.description}>
              <span class="truncate max-[40rem]:line-clamp-2 max-[40rem]:whitespace-normal">{f.description}</span> <span class="text-sm whitespace-nowrap text-secondary">{fill(T.log.std_short, { n: decimal1(f.standardDrinks) })}</span>
            </button>
            <button class={["btn btn-ghost btn-sm btn-icon", !editingFavorites && "max-[40rem]:sr-only"]} disabled={busy} onclick={() => unpin(f)} aria-label={fill(T.log.unpin_drink, { drink: f.description })} title={T.log.unpin}>
              <Icon name="x" />
            </button>
          </li>
        {/each}
      </ul>
    {:else}
      <p class="mb-0 text-secondary">{fill(T.log.favorites_hint, { max: maxFavorites })}</p>
    {/if}
  </section>
  <FavoriteLinks open={linksOpen} {favorites} ondismiss={() => (linksOpen = false)} />

  {#if mixes.length}
    <section class="card card-panel mt-4" aria-labelledby="mixes-heading">
      <div class="mb-2 flex items-center justify-between gap-2">
        <h2 id="mixes-heading" class="m-0">{T.mixes.section}</h2>
        <button class="btn btn-ghost btn-sm" disabled={busy} onclick={newMix}><Icon name="plus" /> {T.mixes.new_title}</button>
      </div>
      <!-- As the favourites: two to a row on phones; its pencil, or holding it, opens it for editing. -->
      <ul class="grid grid-cols-[repeat(auto-fill,minmax(min(100%,19rem),1fr))] gap-2 max-[40rem]:grid-cols-2">
        {#each mixes as m (m.id)}
          <li class="flex min-w-0 items-stretch gap-1 select-none [-webkit-touch-callout:none]" use:hold={busy ? null : () => (builder = { mix: m })} animate:flip={{ duration: favMs }} in:scale={{ duration: favMs, start: 0.6, easing: backOut }} out:scale={{ duration: favMs / 2, start: 0.8 }}>
            <button class="btn min-w-0 flex-1 justify-between text-left max-[40rem]:flex-col max-[40rem]:items-start max-[40rem]:gap-0.5 max-[40rem]:whitespace-normal" disabled={busy} onclick={() => log({ kind: "mix", id: m.id }, m.name, m.standardDrinks)} title={m.name}>
              <span class="truncate max-[40rem]:line-clamp-2 max-[40rem]:whitespace-normal">🍹 {m.name}</span> <span class="text-sm whitespace-nowrap text-secondary">{fill(T.log.std_short, { n: decimal1(m.standardDrinks) })}</span>
            </button>
            <button class="btn btn-ghost btn-sm btn-icon" disabled={busy} onclick={() => (builder = { mix: m })} aria-label={fill(T.mixes.edit, { name: m.name })} title={fill(T.mixes.edit, { name: m.name })}>
              <Icon name="edit" />
            </button>
          </li>
        {/each}
      </ul>
    </section>
  {/if}

  {#if config?.catalogue}
    <!-- First after favourites: finding a drink by name is the common case. -->
    <section class={["card card-panel mt-4", !kept && "animate-fade-in"]}>
      <h2>{T.log.search_heading}</h2>
      <div class="flex items-center gap-2">
        <div class="relative flex min-w-0 flex-1 items-center">
          <Icon name="search" class="pointer-events-none absolute left-2.75 text-muted" />
          <label class="sr-only" for="q">{T.log.search_label}</label>
          <input id="q" class="pl-8.75" type="search" placeholder={T.log.search_placeholder} bind:value={query} oninput={onInput} autocomplete="off" enterkeyhint="search" autocapitalize="off" autocorrect="off" spellcheck="false" onkeydown={blurOnEnter} />
        </div>
        <!-- Barcodes can add products for everyone and use a shared lookup quota: accounts only. -->
        {#if config.barcodes && !session.local}
          <button class={["btn btn-icon shrink-0", scanning && "btn-primary"]} onclick={toggleScan} aria-expanded={scanning} aria-controls="viivakoodi" aria-label={T.log.scan} title={T.log.scan}><Icon name="camera" /></button>
        {/if}
      </div>
      {#if scanning && config.barcodes && !session.local}
        <div class="mt-3 scroll-mt-4 rounded-(--radius-control) border border-line bg-surface-1 px-3.5 py-3" id="viivakoodi">
          <BarcodePanel {busy} {log} code={sharedEan && /^\d{8,13}$/.test(sharedEan) ? sharedEan : null} />
        </div>
      {/if}
      {#if products.length}
        {@const recentOnly = !query.trim()}
        {#if recentOnly}<p class="mt-3 mb-1.5 text-sm text-secondary">{T.log.recent}</p>{/if}
        <ul class={["rounded-(--radius-control) border border-line bg-surface-1", !recentOnly && "mt-3"]}>
          {#each products as p, i (p.id)}
            <li class={["border-t border-line-soft px-3.5 py-3 first:border-t-0", recentOnly && !allRecent && i >= RECENT_ON_PHONE && "max-[40rem]:hidden"]}>
              <ProductCard product={p} {busy} onLog={(serving) => log({ kind: "product", productId: p.id, serving }, productLabel(p, serving), servingSize(p, serving))} />
            </li>
          {/each}
        </ul>
        {#if recentOnly && !allRecent && products.length > RECENT_ON_PHONE}
          <button class="btn btn-ghost btn-sm mt-1.5 min-[40rem]:hidden" onclick={() => (allRecent = true)}>{fill(T.log.show_all, { n: products.length })}</button>
        {/if}
      {:else if query.trim()}
        <p class="mb-0 text-secondary">{T.log.no_results}</p>
      {/if}
    </section>
  {/if}

  <!-- Oma juoma works without the config; the ready drinks fill in when it comes. -->
  <section class="card card-panel mt-4" aria-labelledby="juomat-heading">
    <h2 id="juomat-heading" class="max-[40rem]:sr-only">{T.log.ready_drinks}</h2>
    <!-- Phones: one kind at a time; the underline slides with the row, and with a finger pulling it. -->
    <div class="relative -mt-1 mb-3 grid grid-cols-4 border-b border-line min-[40rem]:hidden" role="tablist" aria-labelledby="juomat-heading">
      {#each TABS as t, i (t.id)}
        <button
          id="juoma-tab-{t.id}"
          role="tab"
          aria-selected={tab === i}
          aria-controls="juoma-panel-{t.id}"
          tabindex={tab === i ? 0 : -1}
          class={["px-1 py-2 font-medium transition-colors", tab === i ? "text-fg" : "text-secondary"]}
          onclick={() => selectTab(i)}
          onkeydown={moveTab}>{t.title}</button>
      {/each}
      <span
        class={["pointer-events-none absolute -bottom-px left-0 h-0.5 w-1/4 translate-x-(--at) bg-brand-2", !swiping && "transition-[translate] duration-[400ms] ease-spring-soft"]}
        style:--at="{position * 100}%"
        aria-hidden="true"
      ></span>
    </div>
    <!-- Phones: the panels side by side in a frame as tall as the open one (a taller neighbour is cut while pulled in); the padding keeps focus rings in. -->
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div
      class={["max-[40rem]:-m-[6px] max-[40rem]:h-(--h) max-[40rem]:touch-pan-y max-[40rem]:overflow-hidden max-[40rem]:p-[6px]", swiping ? "select-none" : "max-[40rem]:transition-[height] max-[40rem]:duration-300 max-[40rem]:ease-out"]}
      style:--h="{(heights[tab] ?? 0) + 12}px"
      bind:clientWidth={panelsWidth}
      onpointerdown={swipeDown}
      onpointermove={swipeMove}
      onpointerup={swipeUp}
      onpointercancel={swipeUp}
      onclickcapture={swipeClick}
    >
      <div
        class={["max-[40rem]:flex max-[40rem]:items-start max-[40rem]:gap-(--gap) max-[40rem]:translate-x-(--x)", !swiping && "max-[40rem]:transition-[translate] max-[40rem]:duration-[400ms] max-[40rem]:ease-spring-soft"]}
        style:--gap="{GAP_PX}px"
        style:--x="calc({-tab} * (100% + {GAP_PX}px) + {swipeX}px)"
      >
        {#each TABS as t, i (t.id)}
          <!-- Off to the side (phones), a panel is hidden from screen readers and the keyboard, but drawn while the row moves. -->
          <div
            id="juoma-panel-{t.id}"
            class={["max-[40rem]:w-full max-[40rem]:shrink-0", i > 0 && "min-[40rem]:mt-5", tab !== i && !swiping && !gliding && "max-[40rem]:invisible"]}
            bind:offsetHeight={heights[i]}
          >
            <h3 class="mt-0 mb-2 max-[40rem]:hidden">{t.id === "oma" ? T.log.custom : t.title}</h3>
            {#if t.id === "oma"}
              <form class="grid grid-cols-[1fr_1fr_auto] items-end gap-3 max-[30rem]:grid-cols-2" onsubmit={custom}>
                <label class="grid gap-1.25">{T.log.amount}<input type="text" inputmode="decimal" bind:value={cl} placeholder="33" required /></label>
                <label class="grid gap-1.25">{T.log.abv}<input type="text" inputmode="decimal" bind:value={percent} placeholder={T.log.abv_placeholder} required /></label>
                <button class="btn btn-primary max-[30rem]:col-span-full" disabled={busy} type="submit"><Icon name="plus" /> {T.log.add}</button>
              </form>
              <!-- A drink of several parts (gin and tonic) is made here, and then has a section of its own above. -->
              <div class="mt-4 flex flex-wrap items-center gap-x-3 gap-y-1.5 border-t border-line-soft pt-3">
                <button class="btn" disabled={busy} onclick={newMix}>🍹 {T.mixes.make}</button>
                <span class="text-sm text-secondary">{T.mixes.make_hint}</span>
              </div>
            {:else}
              <!-- phones: two columns down to 360px wide; wider screens keep three, so a drink fits on one line -->
              <div class="grid grid-cols-[repeat(auto-fill,minmax(10.5rem,1fr))] gap-2 max-[40rem]:grid-cols-[repeat(auto-fill,minmax(9.5rem,1fr))]">
                {#each config?.presets.filter((p) => p.category === t.id) ?? [] as p (p.id)}
                  <button class="btn justify-between text-left whitespace-normal" disabled={busy} onclick={() => log({ kind: "preset", id: p.id }, presetLabel(p))}>
                    <span>{presetLabel(p)}</span> <span class="text-sm whitespace-nowrap text-secondary">{fill(T.log.std_short, { n: decimal1(p.standardDrinks) })}</span>
                  </button>
                {/each}
              </div>
            {/if}
          </div>
        {/each}
      </div>
    </div>
  </section>
</div>
</main>

<MixBuilder open={builder !== null} mix={builder?.mix ?? null} onclose={() => (builder = null)} onsaved={mixesSaved} />
