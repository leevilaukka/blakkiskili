<script lang="ts">
  import Loading from "#lib/components/Loading.svelte";
  import { largeTitle } from "#lib/pagetitle.svelte.ts";
  import { fill, intlLocale, T } from "#lib/i18n.svelte.ts";
  import { drinksKey } from "#lib/prefetch.ts";
  import { ask } from "#lib/confirm.svelte.ts";
  import ErrorToast from "#lib/components/ErrorToast.svelte";
  import { goto } from "$app/navigation";
  import { page } from "$app/state";
  import { onRefresh } from "#lib/refresh.svelte.ts";
  import { onMount, tick, untrack } from "svelte";
  import { flip } from "svelte/animate";
  import { slide } from "svelte/transition";
  import type { ChartData, DrinkItem, DrinkLog, FavoriteItem, HangoverRating } from "#shared/api.ts";
  import { ASK_AFTER_MS, nightOf, RECENT_DAYS } from "#core/hangover.ts";
  import { DAY_MS } from "#core/units.ts";
  import { FACES, RATINGS } from "#lib/mornings.ts";
  import { api, errorText } from "#lib/api.ts";
  import { cached, keep } from "#lib/cache.ts";
  import { clock, decimal1 } from "#lib/format.ts";
  import Chart from "#lib/components/Chart.svelte";
  import { favoriteOf } from "#lib/favorites.ts";
  import { haptic } from "#lib/miniapp.ts";
  import { REORDER_MS, reducedMotion } from "#lib/motion.ts";
  import { replay, sparkle } from "#lib/sparkle.ts";
  import Icon from "#lib/components/Icon.svelte";
  import Stat from "#lib/components/Stat.svelte";
  import Sheet from "#lib/components/Sheet.svelte";
  import { pendingNote, settleNote, showNote } from "#lib/drinknote.svelte.ts";
  import { logDrink } from "#lib/outbox.svelte.ts";
  import SwipeRow from "#lib/components/SwipeRow.svelte";
  import TextField from "#lib/components/TextField.svelte";
  import { session } from "#lib/session.svelte.ts";
  import { blurOnEnter } from "#lib/keyboard.ts";

  // The filters live in the address (?range=&from=&to=&q=), so a view can be bookmarked and
  // survives a reload. Days are the browser's: the API takes plain timestamps.

  const RANGE_IDS = ["7", "30", "365", "all", "custom"] as const;
  type Range = (typeof RANGE_IDS)[number];
  const RANGES = $derived(RANGE_IDS.map((id) => ({ id, label: T.logbook.ranges[id] })));
  const DEFAULT_RANGE: Range = "30"; // also logbookDefault in #lib/prefetch.ts
  /** A pause this long starts a new session, as on the front page (SESSION_GAP_MS). */
  const SESSION_GAP_MS = 6 * 3_600_000;
  /** The server's page of drinks (LOG_PAGE in src/server/api/drinks.ts). */
  const PAGE = 100;

  const pad = (n: number) => String(n).padStart(2, "0");
  const midnight = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const isoDay = (ms: number) => {
    const d = new Date(ms);
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  };
  function addDays(ms: number, days: number) {
    const d = new Date(ms);
    d.setDate(d.getDate() + days);
    return midnight(d);
  }
  function parseDay(s: string | null): number | undefined {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s ?? "");
    return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).getTime() : undefined;
  }

  const params = $derived(page.url.searchParams);
  const range = $derived<Range>(RANGES.find((r) => r.id === params.get("range"))?.id ?? DEFAULT_RANGE);
  const fromDay = $derived(params.get("from") ?? "");
  const toDay = $derived(params.get("to") ?? "");
  const q = $derived((params.get("q") ?? "").trim());

  /** What to ask the API for; a string when the chosen dates don't make a range. */
  const filter = $derived.by((): { from?: number; to?: number; q?: string } | string => {
    const today = midnight(new Date());
    const base = { q: q || undefined };
    if (range === "all") return base;
    if (range !== "custom") return { ...base, from: addDays(today, 1 - Number(range)) };
    const from = parseDay(fromDay);
    const to = parseDay(toDay);
    if (from !== undefined && to !== undefined && from > to) return T.logbook.from_after_to;
    return { ...base, from, to: to === undefined ? undefined : addDays(to, 1) };
  });

  let search = $state(page.url.searchParams.get("q") ?? "");
  // What each filter last showed is kept (#lib/cache.ts), older pages loaded with the button too:
  // back on the page, or on a filter seen before, it is drawn at once and the fresh answer replaces
  // it in place. The page starts from it, not an effect later: going back restores the scroll right
  // after the first drawing, which must be as tall as the page that was left.
  // The front page fetches the default view ahead (#lib/prefetch.ts, which has its key).
  const keyOf = drinksKey;
  const start = untrack(() => (typeof filter === "string" ? undefined : cached<DrinkLog>(keyOf(filter))));
  // A first visit fades the page in when it arrives; a kept one is there from the start.
  const kept = start !== undefined;
  let drinks = $state<DrinkItem[]>(start?.drinks ?? []);
  let totals = $state<DrinkLog["totals"] | null>(start?.totals ?? null);
  let next = $state<string | null>(start?.next ?? null);
  // A kept page is laid out whole once, so the sessions above the restored place have their real
  // heights (which the browser then remembers) and not guessed ones; after that those off screen are skipped.
  let skipOffscreen = $state(!kept);
  onMount(() => {
    let frame = requestAnimationFrame(() => (frame = requestAnimationFrame(() => (skipOffscreen = true))));
    return () => cancelAnimationFrame(frame);
  });
  let loading = $state(false);
  let loadingMore = $state(false);
  let busy = $state(false);
  let error = $state("");
  // Answers to an older filter are dropped when they come back late.
  let generation = 0;
  function show(log: DrinkLog) {
    drinks = log.drinks;
    totals = log.totals;
    next = log.next;
  }
  let timer: ReturnType<typeof setTimeout> | undefined;

  function setParams(changes: Record<string, string | undefined>) {
    const url = new URL(page.url.href);
    for (const [k, v] of Object.entries(changes)) {
      if (v) url.searchParams.set(k, v);
      else url.searchParams.delete(k);
    }
    // No scrolling or focus reset: the search box keeps the cursor while typing.
    if (url.search !== page.url.search) goto(url, { replace: true, reset: false });
  }

  function chooseRange(id: Range) {
    if (id === "custom") {
      // Start from what was shown, so switching to "Oma väli" changes nothing until a date does.
      const shown = typeof filter === "string" ? undefined : filter.from;
      const today = midnight(new Date());
      setParams({ range: id, from: fromDay || isoDay(shown ?? addDays(today, -29)), to: toDay || isoDay(today) });
    } else {
      setParams({ range: id === DEFAULT_RANGE ? undefined : id, from: undefined, to: undefined });
    }
  }

  function onSearch() {
    clearTimeout(timer);
    timer = setTimeout(() => setParams({ q: search.trim() || undefined }), 300);
  }

  /** The newest drinks, at least `count` of them: a list grown with the button stays as long. */
  async function newest(f: Exclude<typeof filter, string>, count: number): Promise<DrinkLog> {
    let log = await api.drinks(count > PAGE ? { ...f, limit: count } : f);
    // the server caps the limit
    while (log.next && log.drinks.length < count) {
      const rest = await api.drinks({ ...f, before: log.next, limit: count - log.drinks.length });
      log = { ...rest, drinks: [...log.drinks, ...rest.drinks] };
    }
    return log;
  }

  async function load(f: typeof filter) {
    const mine = ++generation;
    clearTimeout(timer);
    if (typeof f === "string") {
      error = f;
      drinks = [];
      totals = null;
      next = null;
      return;
    }
    const key = keyOf(f);
    const known = cached<DrinkLog>(key);
    if (known) show(known);
    loading = !known; // a kept answer isn't dimmed while it is checked
    try {
      const log = keep(key, await newest(f, known?.drinks.length ?? 0));
      if (mine !== generation) return;
      show(log);
      error = "";
    } catch (e) {
      if (mine === generation) error = errorText(e);
    } finally {
      if (mine === generation) loading = false;
    }
  }

  // pulled down in the app (#lib/components/PullToRefresh.svelte): the same filter again
  $effect(() => onRefresh(() => load(filter)));
  // a drink logged or taken back elsewhere (the tab bar's quick drinks, the note's Kumoa)
  onMount(() => {
    const changed = (e: Event) => (e as CustomEvent).detail !== "logbook" && void load(untrack(() => filter));
    window.addEventListener("kili:drinks", changed);
    return () => window.removeEventListener("kili:drinks", changed);
  });
  $effect(() => {
    void load(filter);
  });

  async function more() {
    if (!next || typeof filter === "string") return;
    const mine = generation;
    const f = filter;
    loadingMore = true;
    try {
      const log = await api.drinks({ ...f, before: next });
      if (mine !== generation) return;
      drinks = [...drinks, ...log.drinks];
      totals = log.totals;
      next = log.next;
      keep(keyOf(f), { drinks: $state.snapshot(drinks), totals: log.totals, next });
    } catch (e) {
      if (mine === generation) error = errorText(e);
    } finally {
      loadingMore = false;
    }
  }

  let notice = $state("");
  const whole = (n: number) => String(Math.round(n));

  /** Drinks pinned already show a filled star, which takes them off. */
  let favorites = $state<FavoriteItem[]>(cached<FavoriteItem[]>("favorites") ?? []);
  onMount(() => void api.favorites().then((f) => (favorites = keep("favorites", f.favorites)), () => {}));

  /** From the row's star button or a swipe on the row: `from` is in the row, to find its star. */
  async function toggleFavorite(d: DrinkItem, from: Element) {
    const row = from.closest("li");
    const pinned = favoriteOf(d, favorites);
    busy = true;
    error = "";
    try {
      if (pinned) {
        favorites = keep("favorites", (await api.unpinFavorite(pinned.id)).favorites);
        haptic("light");
        notice = fill(T.logbook.unpinned, { drink: pinned.description });
        return;
      }
      const r = await api.pinFavorite(d.id);
      favorites = keep("favorites", r.favorites);
      notice =
        r.result === "added" ? fill(T.logbook.pin_added, { drink: d.description }) : r.result === "exists" ? T.logbook.pin_exists : fill(T.logbook.favorites_full, { max: r.max });
      if (r.result === "added") {
        haptic("success");
        await tick(); // its star is the filled one now
        const star = row?.querySelector("[data-star] svg") ?? null;
        replay(star, "animate-pop");
        if (star) sparkle(star);
      }
    } catch (e) {
      error = errorText(e);
      notice = "";
    } finally {
      busy = false;
    }
  }

  // Only a deleted drink's row folds away, the rows under it sliding up: a new filter or page
  // replaces the list at once, however many rows go.
  let removing = $state<number | null>(null);
  const foldMs = (id?: number) => (reducedMotion() || removing === null || (id !== undefined && id !== removing) ? 0 : REORDER_MS);

  // A row's menu (held, or a right click: SwipeRow's onmenu), as in a phone's own lists: the same
  // drink again now, its star, deleting it. Still drawn while the sheet slides away.
  let menu = $state<DrinkItem | null>(null);
  let menuLast: DrinkItem | null = null;
  const menuDrink = $derived(menu ? (menuLast = menu) : menuLast);
  const rowOf = (d: DrinkItem) => document.querySelector(`[data-drink="${d.id}"]`) ?? document.body;

  /** The same drink again, now (LogDrinkRequest "again"); the note above the tab bar has its Kumoa. */
  async function again(d: DrinkItem) {
    menu = null;
    busy = true;
    error = "";
    const note = pendingNote(fill(T.parts.note.added, { drink: d.description }));
    haptic("success");
    try {
      const result = await logDrink({ kind: "again", drinkId: d.id }, d.description);
      if (result.queued) {
        settleNote(note, fill(T.parts.note.queued, { drink: d.description }), { undo: true, queued: { key: result.queued.key, label: d.description } });
        return;
      }
      settleNote(note, fill(T.parts.note.added, { drink: result.drink.description }), { undo: true });
      window.dispatchEvent(new CustomEvent("kili:drinks", { detail: "logbook" }));
      await load(filter);
    } catch (e) {
      haptic("error");
      settleNote(note, null);
      error = errorText(e);
    } finally {
      busy = false;
    }
  }

  /** A swipe's Poista was asked already (the row had to be opened on it first). */
  async function remove(d: DrinkItem, asked = false) {
    if (!asked && !(await ask({ text: fill(T.logbook.delete_ask, { drink: d.description, when: fill(T.logbook.when, { date: dateLabel(d.createdAt), time: clock(d.createdAt) }) }), ok: T.logbook.delete, danger: true }))) return;
    haptic("light");
    busy = true;
    removing = d.id;
    // Folded away at once, as a phone's own lists do; back in its place if it couldn't be deleted.
    const at = drinks.findIndex((x) => x.id === d.id);
    drinks = drinks.filter((x) => x.id !== d.id);
    try {
      await api.remove(d.id);
      // The totals cover more than the loaded pages; ask for them again.
      if (typeof filter !== "string") {
        totals = (await api.drinks({ ...filter, limit: 1 })).totals;
        keep(keyOf(filter), { drinks: $state.snapshot(drinks), totals, next });
      }
    } catch (e) {
      if (at >= 0 && !drinks.some((x) => x.id === d.id)) drinks = [...drinks.slice(0, at), d, ...drinks.slice(at)];
      error = errorText(e);
    } finally {
      busy = false;
      removing = null;
    }
  }

  interface Session {
    key: number;
    start: number;
    end: number;
    drinks: DrinkItem[]; // oldest first
    standardDrinks: number;
    kcal: number;
    unknownKcal: number;
  }

  // Newest session first, each one's drinks in the order they were drunk.
  const sessions = $derived.by(() => {
    const out: Session[] = [];
    let cur: Session | undefined;
    for (const d of drinks) {
      if (!cur || cur.start - d.createdAt > SESSION_GAP_MS) {
        cur = { key: d.id, start: d.createdAt, end: d.createdAt, drinks: [], standardDrinks: 0, kcal: 0, unknownKcal: 0 };
        out.push(cur);
      }
      cur.drinks.unshift(d);
      cur.start = d.createdAt;
      cur.standardDrinks += d.standardDrinks;
      if (d.kcal === null) cur.unknownKcal += 1;
      else cur.kcal += d.kcal;
    }
    return out;
  });

  // The mornings after (/hangovers): a night's latest session says how its morning felt, or asks once
  // its last drink is 6 h old (and the night is within the last 30 days); a tap opens the faces.
  // Accounts only: local accounts have no mornings.
  let ratings = $state<Record<string, HangoverRating>>(cached("hangoverRatings") ?? {});
  onMount(() => {
    if (!session.local) void api.hangoverRatings().then((r) => (ratings = keep("hangoverRatings", r.ratings)), () => {});
  });
  const mornings = $derived.by(() => {
    const out = new Map<number, string>();
    if (session.local) return out;
    const now = Date.now();
    const seen = new Set<string>();
    for (const s of sessions) {
      const night = nightOf(s.start).key;
      if (seen.has(night)) continue; // an earlier session of the same night
      seen.add(night);
      if (night in ratings || (s.end <= now - ASK_AFTER_MS && s.start >= now - RECENT_DAYS * DAY_MS)) out.set(s.key, night);
    }
    return out;
  });
  // The faces' sheet; still drawn while it slides away.
  let morning = $state<{ night: string; s: Session } | null>(null);
  let morningLast: { night: string; s: Session } | null = null;
  const morningShown = $derived(morning ? (morningLast = morning) : morningLast);

  /** The row changes at once; it goes back if the server refuses. */
  async function rateMorning(night: string, r: HangoverRating | null) {
    morning = null;
    const before = ratings;
    const next = { ...ratings };
    if (r === null) delete next[night];
    else next[night] = r;
    ratings = keep("hangoverRatings", next);
    error = "";
    try {
      if (r === null) {
        await api.unrateNight(night);
        haptic("light");
        showNote(T.hangovers.cleared);
      } else {
        await api.rateNight(night, r);
        haptic("selection");
      }
    } catch (e) {
      ratings = keep("hangoverRatings", before);
      error = errorText(e);
    }
  }

  // A session's curve is fetched when its "Promillekäyrä" is opened, and kept while the page lives.
  // `null` is a failed fetch (shown as a message); a drink added or removed elsewhere is not
  // reflected until the page is reloaded.
  let charts = $state<Record<number, ChartData | null | "loading">>({});
  let opened = $state<Record<number, boolean>>({});
  function toggleChart(s: Session) {
    opened[s.key] = !opened[s.key];
    void openChart(s, opened[s.key]!);
  }
  async function openChart(s: Session, open: boolean) {
    if (!open || (charts[s.key] !== undefined && charts[s.key] !== null)) return;
    charts[s.key] = "loading";
    try {
      charts[s.key] = await api.sessionChart(s.start, s.end);
    } catch {
      charts[s.key] = null;
    }
  }

  function dateLabel(ms: number) {
    const d = new Date(ms);
    const sameYear = d.getFullYear() === new Date().getFullYear();
    return d.toLocaleDateString(intlLocale(), { weekday: "short", day: "numeric", month: "numeric", ...(sameYear ? {} : { year: "numeric" }) });
  }
</script>

<svelte:head><title>{T.logbook.title} · Bläkkiskili</title></svelte:head>

<main class="page">
  <div class="mx-auto max-w-[46rem]">
    <div class="page-top"><span class="page-red" aria-hidden="true"></span>
      <h1 use:largeTitle={T.logbook.heading}>{T.logbook.heading}</h1>
      <p class="mt-1.5 mb-0 text-lg text-white/80">{T.logbook.intro}</p>
    </div>

    <section class="card card-panel grid gap-3" aria-label={T.logbook.filters}>
      <div class="flex flex-wrap gap-1.5" role="group" aria-label={T.logbook.range}>
        {#each RANGES as r (r.id)}
          <button
            class="btn btn-sm aria-pressed:border-brand-4 aria-pressed:bg-brand-4 aria-pressed:font-bold aria-pressed:text-white"
            aria-pressed={range === r.id}
            onclick={() => chooseRange(r.id)}>{r.label}</button
          >
        {/each}
      </div>
      {#if range === "custom"}
        <div class="grid grid-cols-2 gap-3">
          <label class="grid gap-1.25">{T.logbook.from}
            <TextField kind="date" value={fromDay} max={toDay || undefined} label={T.logbook.from_label} onchange={(v) => setParams({ from: v || undefined })} />
          </label>
          <label class="grid gap-1.25">{T.logbook.to}
            <TextField kind="date" value={toDay} min={fromDay || undefined} label={T.logbook.to_label} onchange={(v) => setParams({ to: v || undefined })} />
          </label>
        </div>
      {/if}
      <div class="relative flex items-center">
        <Icon name="search" class="pointer-events-none absolute left-2.75 text-muted" />
        <label class="sr-only" for="q">{T.logbook.search_label}</label>
        <input id="q" class="pl-8.75" type="search" placeholder={T.logbook.search_placeholder} bind:value={search} oninput={onSearch} autocomplete="off" maxlength="80" enterkeyhint="search" autocapitalize="off" autocorrect="off" spellcheck="false" onkeydown={blurOnEnter} />
      </div>
    </section>

    {#if error}<ErrorToast message={error} />{/if}
    {#if notice}<p class="notice" role="status"><Icon name="check" /> <span>{notice}</span></p>{/if}

    {#if totals}
      <div class={["my-4 grid grid-cols-[repeat(auto-fit,minmax(8.5rem,1fr))] gap-2.5", !kept && "animate-fade-in"]} aria-live="polite">
        <Stat label={T.logbook.drinks} value={totals.count} format={whole} />
        <Stat label={T.logbook.standard_drinks} value={totals.standardDrinks} format={decimal1} sub={totals.sessions > 1 ? fill(T.logbook.per_session, { n: decimal1(totals.standardDrinks / totals.sessions) }) : undefined} />
        <Stat label={T.logbook.sessions} value={totals.sessions} format={whole} />
        <Stat label={T.logbook.energy} value={totals.kcal} format={whole} unit="kcal" sub={totals.unknownKcal ? fill(T.logbook.unknown_kcal, { n: totals.unknownKcal }) : undefined} />
      </div>
    {/if}

    <div class={["grid gap-3 transition-opacity", loading && totals && "opacity-55"]}>
      {#each sessions as s (s.key)}
        {@const night = mornings.get(s.key)}
        <!-- a session whose only drink was deleted folds away whole -->
        <!-- content-visibility: a session off screen isn't laid out or painted until it nears the
             view, so years of drinks scroll smoothly; its height is guessed until first drawn, then remembered -->
        <section class={["card px-4 pt-3 pb-0 [contain-intrinsic-size:auto_16rem]", skipOffscreen && "[content-visibility:auto]", !kept && "animate-fade-in"]} aria-labelledby="s{s.key}" out:slide={{ duration: foldMs(s.drinks.length === 1 ? s.drinks[0]!.id : -1) }}>
          <header class="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 pb-1.5">
            <h2 class="text-lg first-letter:uppercase" id="s{s.key}">
              {dateLabel(s.start)}
              <span class="ml-1.5 font-medium text-secondary tabular-nums">{fill(T.logbook.at, { time: clock(s.start) + (s.end !== s.start ? `–${clock(s.end)}` : "") })}</span>
            </h2>
            <span class="whitespace-nowrap text-secondary tabular-nums">
              {[T.logbook.count(s.drinks.length), fill(T.logbook.std_short, { n: decimal1(s.standardDrinks) }), s.kcal ? `${s.kcal} kcal` : ""].filter(Boolean).join(" · ")}
            </span>
          </header>
          <ul>
            {#each s.drinks as d (d.id)}
              {@const pinned = favoriteOf(d, favorites)}
              <!-- edge to edge of the card, so what a swipe uncovers fills the width -->
              <li class="-mx-4" animate:flip={{ duration: foldMs() }} out:slide={{ duration: foldMs(d.id) }}>
                <SwipeRow starred={!!pinned} disabled={busy} deleteLabel={fill(T.logbook.delete_drink, { drink: d.description })} onstar={(row) => toggleFavorite(d, row)} ondelete={() => remove(d, true)} onmenu={() => (menu = d)}>
                <div data-drink={d.id} class="grid grid-cols-[3rem_1fr_auto_auto_auto] items-center gap-2.5 border-t border-line-soft py-1.5">
                <span class="whitespace-nowrap text-secondary tabular-nums">{clock(d.createdAt)}</span>
                <span class="wrap-anywhere">{d.description}</span>
                <span class="whitespace-nowrap text-secondary tabular-nums">{fill(T.logbook.std_short, { n: decimal1(d.standardDrinks) })}</span>
                <button
                  class="btn btn-ghost btn-sm btn-icon"
                  data-star
                  disabled={busy}
                  onclick={(e) => toggleFavorite(d, e.currentTarget)}
                  aria-pressed={!!pinned}
                  aria-label={fill(pinned ? T.logbook.unpin_drink : T.logbook.pin_drink, { drink: d.description })}
                  title={pinned ? T.logbook.pinned : T.logbook.pin}
                >
                  {#if pinned}<Icon name="star-filled" class="text-star" />{:else}<Icon name="star" />{/if}
                </button>
                <button class="btn btn-ghost btn-sm btn-icon" disabled={busy} onclick={() => remove(d)} aria-label={fill(T.logbook.delete_drink, { drink: d.description })} title={T.logbook.delete}>
                  <Icon name="trash" />
                </button>
                </div>
                </SwipeRow>
              </li>
            {/each}
          </ul>
          <!-- one row: the night's curve (opens underneath) and, on the right, the morning after it:
               how it felt, or a quiet question (never asked any other way) -->
          <!-- too narrow for both (a small phone and the unrated question): the morning wraps under -->
          <div class="-mx-4 flex flex-wrap items-stretch border-t border-line-soft">
            <button class="press flex shrink-0 items-center gap-1.5 px-4 py-2 font-semibold hover:bg-surface-2" aria-expanded={!!opened[s.key]} aria-controls="chart-{s.key}" onclick={() => toggleChart(s)}>
              <Icon name="chevron-right" class={opened[s.key] ? "rotate-90 transition-transform duration-200" : "transition-transform duration-200"} />
              {T.logbook.chart}
            </button>
            {#if night}
              {@const r = ratings[night]}
              <button class="press ml-auto flex min-w-0 items-center gap-2 py-2 pr-3 pl-4 text-left hover:bg-surface-2" onclick={() => (morning = { night, s })}>
                <span class="text-lg leading-none" aria-hidden="true">{r === undefined ? "🌅" : FACES[r]}</span>
                <span class={["whitespace-nowrap", r === undefined && "text-secondary"]}>{r === undefined ? T.hangovers.diary_ask : fill(T.hangovers.diary_rated, { rating: T.hangovers.ratings[r] ?? "" })}</span>
                <Icon name="chevron-right" class="shrink-0 text-muted" />
              </button>
            {/if}
          </div>
          {#if opened[s.key]}
            <div id="chart-{s.key}" class="pb-3">
              {#if charts[s.key] === "loading" || charts[s.key] === undefined}
                <Loading text={T.loading.curve} bare />
              {:else if charts[s.key] === null}
                <p class="text-danger">{T.logbook.chart_failed}</p>
              {:else if (charts[s.key] as ChartData).lines.length}
                <p class="my-1.5 text-[0.9rem] text-secondary">{T.logbook.chart_note}</p>
                <Chart data={charts[s.key] as ChartData} legend={false} />
              {:else}
                <p class="text-secondary">{T.logbook.chart_flat}</p>
              {/if}
            </div>
          {/if}
        </section>
      {:else}
        {#if totals}
          <p class="my-2 text-secondary">
            {#if q}{fill(T.logbook.none_search, { q })}{:else}{T.logbook.none}{/if}
          </p>
        {:else if loading}
          <Loading text={T.loading.drinks} tall class="mt-4" />
        {/if}
      {/each}

      {#if next}
        <button class="btn justify-self-center" disabled={loadingMore} onclick={more}>{loadingMore ? T.layout.loading : T.logbook.older}</button>
      {/if}
    </div>
  </div>
</main>

<Sheet open={menu !== null} ondismiss={() => (menu = null)} labelledby="drink-menu-title">
  {#if menuDrink}
    {@const d = menuDrink}
    {@const pinned = favoriteOf(d, favorites)}
    <div class="px-5 pt-3 pb-5 min-[40rem]:pt-5">
      <p id="drink-menu-title" class="m-0 text-lg font-bold wrap-anywhere">{d.description}</p>
      <p class="m-0 text-secondary">{fill(T.logbook.when, { date: dateLabel(d.createdAt), time: clock(d.createdAt) })} · {fill(T.logbook.std_long, { n: decimal1(d.standardDrinks) })}</p>
      <!-- full-width rows on phones, as the systems' own action sheets; Peruuta last -->
      <div class="mt-4 grid gap-2">
        <button class="btn btn-primary justify-start" disabled={busy} onclick={() => again(d)}><Icon name="repeat" /> {T.logbook.again}</button>
        <button
          class="btn justify-start"
          disabled={busy}
          onclick={() => {
            menu = null;
            void toggleFavorite(d, rowOf(d));
          }}
        >
          {#if pinned}<Icon name="star-filled" class="text-star" /> {T.logbook.unpin}{:else}<Icon name="star" /> {T.logbook.pin}{/if}
        </button>
        <button
          class="btn btn-danger justify-start"
          disabled={busy}
          onclick={() => {
            menu = null;
            void remove(d);
          }}
        >
          <Icon name="trash" /> {T.logbook.delete}
        </button>
        <button class="btn" onclick={() => (menu = null)}>{T.parts.cancel}</button>
      </div>
    </div>
  {/if}
</Sheet>

<Sheet open={morning !== null} ondismiss={() => (morning = null)} labelledby="morning-title">
  {#if morningShown}
    {@const m = morningShown}
    {@const current = ratings[m.night]}
    <div class="px-5 pt-3 pb-5 min-[40rem]:pt-5">
      <p id="morning-title" class="m-0 text-lg font-bold">{T.hangovers.diary_ask}</p>
      <p class="m-0 text-secondary first-letter:uppercase">{dateLabel(m.s.start)} · {fill(T.logbook.std_long, { n: decimal1(m.s.standardDrinks) })}</p>
      <div class="mt-4 grid grid-cols-5 gap-1.5" role="group" aria-label={T.hangovers.diary_ask}>
        {#each RATINGS as r (r)}
          <button
            class={["btn flex-col gap-0.5 px-1 py-2 whitespace-normal", current === r && "btn-primary"]}
            aria-pressed={current === r}
            aria-label={T.hangovers.ratings[r]}
            onclick={() => rateMorning(m.night, r)}
          >
            <span class="text-2xl leading-none" aria-hidden="true">{FACES[r]}</span>
            <span class="text-sm" aria-hidden="true">{T.hangovers.ratings[r]}</span>
          </button>
        {/each}
      </div>
      <div class="mt-4 grid gap-2">
        <a class="btn justify-start no-underline" href="/hangovers" onclick={() => (morning = null)}>🌅 {T.hangovers.diary_all}</a>
        {#if current !== undefined}
          <button class="btn btn-danger justify-start" onclick={() => rateMorning(m.night, null)}><Icon name="x" /> {T.hangovers.clear}</button>
        {/if}
        <button class="btn" onclick={() => (morning = null)}>{T.parts.cancel}</button>
      </div>
    </div>
  {/if}
</Sheet>
