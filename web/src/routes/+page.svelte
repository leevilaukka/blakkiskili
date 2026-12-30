<script lang="ts">
  import EstimateHelp from "#lib/components/pages/EstimateHelp.svelte";
  import Loading from "#lib/components/ui/Loading.svelte";
  import FloatChart from "#lib/components/charts/FloatChart.svelte";
  import { canSendPrepared, haptic } from "#lib/app/miniapp.ts";
  import { prefetchTabs } from "#lib/app/prefetch.ts";
  import ErrorToast from "#lib/components/ui/ErrorToast.svelte";
  import { onRefresh } from "#lib/ui/refresh.svelte.ts";
  import { updateBadge } from "#lib/app/badge.ts";
  import { onMount } from "svelte";
  import { flip } from "svelte/animate";
  import { slide } from "svelte/transition";
  import type { Dashboard, DrinkItem } from "#shared/api.ts";
  import { ask } from "#lib/ui/confirm.svelte.ts";
  import { api, ApiError, errorText } from "#lib/api.ts";
  import { cached, keep } from "#lib/cache.ts";
  import { follow } from "#lib/live.ts";
  import { homeEstimate, noteEstimate } from "#lib/ui/headerestimate.svelte.ts";
  import { session } from "#lib/session.svelte.ts";
  import ShareChart from "#lib/components/charts/ShareChart.svelte";
  import Chart from "#lib/components/charts/Chart.svelte";
  import CountTo from "#lib/components/ui/CountTo.svelte";
  import Icon from "#lib/components/ui/Icon.svelte";
  import MorningCard from "#lib/components/pages/MorningCard.svelte";
  import Stat from "#lib/components/ui/Stat.svelte";
  import { clock, dayClock, decimal1, permille } from "#lib/format.ts";
  import { fill, intlLocale, T } from "#lib/i18n.svelte.ts";
  import { stillRising } from "#lib/drinks/rising.ts";
  import { REORDER_MS, reducedMotion } from "#lib/ui/motion.ts";
  import { cancel, outbox } from "#lib/drinks/outbox.svelte.ts";
  import { withWaiting } from "#lib/offline/offline.ts";
  import { homeCardYear, wasSeen } from "#lib/year/year.ts";

  // A drink added slides into the list and one taken back folds away (only changes: the first
  // list is drawn as it is), the rest sliding to their places.
  const rowMs = $derived(reducedMotion() ? 0 : REORDER_MS);
  const wholeKcal = (n: number) => String(Math.round(n));

  // Back on the page: the last dashboard at once, until the fresh one replaces it.
  const kept = cached<Dashboard>("dashboard");
  let dash = $state.raw<Dashboard | null>(kept ?? null);
  // (A first visit fades the page in when it arrives; a kept one is there from the start.)
  let error = $state("");
  let busy = $state(false);
  /** No drinks tonight or in the chart's day: a new account, or a quiet week. */
  const quiet = $derived(!!dash && !dash.session.drinks.length && !dash.chart.lines.length);
  /** The page has been quiet on this visit: the chart and the evening then come in gently with the first drink, not when a page opens with them. */
  let wasQuiet = $state(false);
  $effect(() => {
    if (quiet) wasQuiet = true;
  });
  /** Where a drink not yet absorbed takes the estimate: without it a drink just logged seems not to count. */
  const rising = $derived(dash && stillRising(dash.chart, dash.permille));

  async function load() {
    try {
      const answer = await api.dashboard();
      const fresh = keep("dashboard", outbox.waiting.length ? await withWaiting(answer) : answer);
      dash = fresh;
      noteEstimate(fresh.permille);
      error = "";
      void updateBadge(fresh);
      prefetchTabs();
    } catch (e) {
      error = errorText(e);
    }
  }
  // pulled down in the app (#lib/components/layout/PullToRefresh.svelte)
  $effect(() => onRefresh(load));

  onMount(() => {
    load();
    // A local account: nothing to stream; the estimate is worked out here as the clock moves.
    if (session.local) {
      const tick = setInterval(load, 15_000);
      // nor anything to push a drink from the tab bar's quick drinks (accounts get it in the stream)
      window.addEventListener("kili:drinks", load);
      return () => {
        clearInterval(tick);
        window.removeEventListener("kili:drinks", load);
      };
    }
    // The server pushes a fresh dashboard whenever something changes (a drink from the bot or
    // another tab) and every 15 s as the estimate falls with the clock.
    // Without a connection the stream is silent: this device works the estimate out meanwhile (#lib/offline/).
    let heard = Date.now();
    const quietly = setInterval(() => document.visibilityState === "visible" && Date.now() - heard > 20_000 && void load(), 15_000);
    const queued = (e: Event) => ["queued", "note"].includes((e as CustomEvent).detail) && void load();
    window.addEventListener("kili:drinks", queued);
    const live = follow<Dashboard>("/api/events?chart=packed", {
      ask: api.dashboard,
      async update(view) {
        heard = Date.now();
        const fresh = keep<Dashboard>("dashboard", outbox.waiting.length ? await withWaiting(view) : view);
        dash = fresh;
        noteEstimate(fresh.permille); // the header's, once this page's has scrolled away
        void updateBadge(fresh); // the icon's drink count (#lib/app/badge.ts), when on
        error = "";
      },
      // The account signed out everywhere, was deleted or was suspended: find out which and leave.
      async end() {
        try {
          session.me = await api.me();
        } catch (e) {
          if (e instanceof ApiError && e.status === 401) session.me = null;
        }
      },
      gone(e) {
        if (e instanceof ApiError && e.status === 401) session.me = null;
      },
    });
    return () => {
      clearInterval(quietly);
      window.removeEventListener("kili:drinks", queued);
      live.stop();
    };
  });

  // The row folds away at once, as a phone's own lists do; the estimate follows the server's
  // answer, and the drink comes back if it couldn't be deleted.
  async function remove(d: DrinkItem) {
    // The logbook's question (T.logbook.delete_ask): asked here too, as there is no undo.
    if (!dash || !(await ask({ text: fill(T.home.delete_ask, { drink: d.description, when: dayClock(d.createdAt, dash.now) }), ok: T.home.delete, danger: true }))) return;
    const { id } = d;
    const before = dash;
    haptic("light");
    const without = (dash = { ...dash, session: { ...dash.session, drinks: dash.session.drinks.filter((d) => d.id !== id) } });
    busy = true;
    try {
      const queued = id < 0 && outbox.waiting.find((w) => w.request.at === d.createdAt); // not sent yet
      if (queued) await cancel(queued);
      else await api.remove(id);
      await load();
    } catch (e) {
      if (dash === without) dash = before; // unless a fresher dashboard arrived meanwhile
      error = errorText(e);
    } finally {
      busy = false;
    }
  }

  // The year review's card: the first two weeks of January, for the year that just ended, until
  // this browser has shown it. Asetukset links to it all year.
  const reviewYear = (() => {
    const year = homeCardYear(new Date());
    return year !== null && !wasSeen(year) ? year : null;
  })();

  let helping = $state(false); // the sheet about the estimate
</script>

<svelte:head><title>{T.home.title} · Bläkkiskili</title></svelte:head>

<main class="page">
  {#if error}<ErrorToast message={error} />{/if}

  {#if dash}
    <div class={["grid items-start gap-4 min-[62rem]:gap-6", quiet ? "grid-cols-[minmax(0,1fr)]" : "min-[62rem]:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]", !kept && "animate-fade-in"]}>
      <div class="grid min-w-0 gap-4">
        <!-- the page's red top: the same in light and dark -->
        <section class="page-top mb-1 flex flex-wrap items-end justify-between gap-x-6 gap-y-4" aria-live="polite"><span class="page-red" aria-hidden="true"></span>
          <div>
            <!-- the icon is out of the flow, so its touch target takes no room -->
            <div class="relative w-fit">
              <h1 class="m-0 text-lg font-medium tracking-normal text-on-header/80">{T.home.estimate}</h1>
              <button class="btn btn-ghost btn-icon absolute top-1/2 left-full -translate-y-1/2 text-on-header/80 hover:bg-on-header/15 hover:text-on-header" onclick={() => (helping = true)} aria-haspopup="dialog" aria-label={T.home.how.title} title={T.home.how.title}><Icon name="info" /></button>
            </div>
            <p use:homeEstimate class="mt-0.5 mb-0 text-[clamp(3.6rem,16vw,5.5rem)] leading-none font-bold tracking-tighter tabular-nums">
              <!-- counts to each new estimate in step with the chart; screen readers get the value once -->
              <span class="sr-only">{permille(dash.permille)}</span><span aria-hidden="true"><CountTo value={dash.permille} format={permille} /></span><span class="ml-[0.12em] text-[0.42em] tracking-normal text-on-header/80">‰</span>
            </p>
            {#if rising}
              <p class="mt-2 mb-0 text-lg font-bold">{fill(T.home.rising, { peak: permille(rising.peak), time: clock(rising.at) })}</p>
            {/if}
            <!-- of the estimate only, never that someone is sober: it knows just the drinks logged -->
            <p class={["mb-0 text-lg text-on-header/85", rising ? "mt-0.5" : "mt-2"]}>
              {#if dash.soberAt}{fill(T.home.sober_at, { when: dayClock(dash.soberAt, dash.now) })}{:else if dash.session.drinks.length || dash.chart.lines.length}{T.home.at_zero}{:else}{T.home.nothing_logged}{/if}
            </p>
            {#if dash.calibration}
              <p class="mt-1 mb-0 text-sm text-on-header/80">
                <a class="text-inherit" href="/calibrate">{T.home.model}</a>{fill(T.home.model_rest, {
                  dose: dash.calibration.doseFactor.toLocaleString(intlLocale(), { maximumFractionDigits: 3 }),
                  rate: dash.calibration.eliminationRate.toLocaleString(intlLocale(), { minimumFractionDigits: 2, maximumFractionDigits: 3 }),
                })}
              </p>
            {/if}
          </div>
          <a class="btn border-cta bg-cta px-4.5 py-2.5 text-lg font-bold text-cta-fg hover:bg-cta-hover max-[30rem]:flex-[1_1_100%]" href="/log"
            ><Icon name="plus" /> {T.home.add_drink}</a
          >
        </section>

        <!-- the morning after a night with drinks: how does it feel? (accounts only; asked only here) -->
        {#if !session.local}<MorningCard />{/if}

        <!-- the year review, in December for this year and in January for the last -->
        {#if reviewYear}
          <a class="press flex items-center gap-4 rounded-(--radius-card) bg-linear-to-br from-[#e51b15] via-[#960f0f] to-[#3b0008] px-5 py-4 text-white no-underline" href="/year?y={reviewYear}">
            <span class="text-3xl leading-none" aria-hidden="true">🎉</span>
            <span class="min-w-0 flex-1">
              <span class="block text-lg font-bold">{fill(T.home.year_title, { year: reviewYear })}</span>
              <span class="block text-sm text-on-header/85">{T.home.year_text}</span>
            </span>
            <Icon name="chevron-right" />
          </a>
        {/if}

        <section class="card" aria-label={T.home.chart}>
          {#if dash.chart.lines.length}
            <div class={[wasQuiet && "animate-fade-in"]}>
            <Chart data={dash.chart} animate />
            <!-- sharing: not a local account (the server has none of its drinks); in the Mini App through Telegram (8.0+), and no floating window there -->
            {#if !session.miniApp || canSendPrepared()}
              <div class="mt-1 flex flex-wrap justify-end gap-1">
                {#if !session.miniApp}<FloatChart data={dash.chart} title={T.home.chart_float} />{/if}
                {#if !session.local}<ShareChart url="/api/chart.png" title={T.home.chart} />{/if}
              </div>
            {/if}
            </div>
          {:else}
            <p class="text-secondary">{T.home.chart_empty}</p>
          {/if}
        </section>
      </div>

      <!-- nothing to tell before a drink: the chart's card says what to do -->
      {#if !quiet}
      <section class={["grid min-w-0 gap-2.5", wasQuiet && "animate-rise-in"]} aria-labelledby="tonight">
        <h2 id="tonight" class="min-[62rem]:text-on-header">{T.home.tonight}</h2>
        <div class="grid grid-cols-[repeat(auto-fit,minmax(8.5rem,1fr))] gap-2.5">
          <Stat label={T.home.standard_drinks} value={dash.session.standardDrinks} format={decimal1} />
          <Stat label={T.home.energy} value={dash.session.kcal} format={wholeKcal} unit="kcal" sub={dash.session.unknownKcal ? fill(T.home.unknown_kcal, { n: dash.session.unknownKcal }) : undefined} />
        </div>

        <div class="card px-4 py-1">
          {#if dash.session.drinks.length}
            <ul>
              {#each [...dash.session.drinks].reverse() as d (d.id)}
                <li
                  class="grid grid-cols-[3rem_1fr_auto_auto] items-center gap-2.5 border-t border-line-soft py-1.5 first:border-t-0"
                  animate:flip={{ duration: rowMs }}
                  in:slide={{ duration: rowMs }}
                  out:slide={{ duration: rowMs }}
                >
                  <span class="whitespace-nowrap text-secondary tabular-nums">{clock(d.createdAt)}</span>
                  <span class="wrap-anywhere">{d.description}</span>
                  <span class="whitespace-nowrap text-secondary tabular-nums">{fill(T.home.std_short, { n: decimal1(d.standardDrinks) })}</span>
                  <button class="btn btn-ghost btn-sm btn-icon" disabled={busy} onclick={() => remove(d)} aria-label={fill(T.home.delete_drink, { drink: d.description })} title={T.home.delete}>
                    <Icon name="trash" />
                  </button>
                </li>
              {/each}
            </ul>
          {:else}
            <p class="my-3 text-secondary">{T.home.no_drinks_tonight}</p>
          {/if}
          <!-- in the card: below it the link lay on the red or off it on wide screens, by how many drinks there were -->
          <p class="m-0 border-t border-line-soft py-2 text-right"><a class="inline-flex items-center gap-0.75" href="/logbook">{T.home.all_drinks} <Icon name="chevron-right" /></a></p>
        </div>
      </section>
      {/if}
    </div>
  {:else if !error}
    <!-- the red top is there at once, as high as the estimate it waits for -->
    <div class="page-top min-h-48 min-[30rem]:min-h-31"><span class="page-red" aria-hidden="true"></span></div>
    <Loading text={T.loading.estimate} tall />
  {/if}
</main>

<EstimateHelp open={helping} ondismiss={() => (helping = false)} calibrated={!!dash?.calibration} />
