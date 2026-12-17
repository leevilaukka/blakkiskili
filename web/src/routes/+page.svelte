<script lang="ts">
  import FloatChart from "#lib/FloatChart.svelte";
  import { canSendPrepared, haptic } from "#lib/miniapp.ts";
  import { prefetchTabs } from "#lib/prefetch.ts";
  import ErrorToast from "#lib/ErrorToast.svelte";
  import { onRefresh } from "#lib/refresh.svelte.ts";
  import { updateBadge } from "#lib/badge.ts";
  import { onMount } from "svelte";
  import { flip } from "svelte/animate";
  import { slide } from "svelte/transition";
  import type { Dashboard } from "../../../shared/api.ts";
  import { api, ApiError, errorText } from "#lib/api.ts";
  import { cached, keep } from "#lib/cache.ts";
  import { session } from "#lib/session.svelte.ts";
  import ShareChart from "#lib/ShareChart.svelte";
  import Chart from "#lib/Chart.svelte";
  import CountTo from "#lib/CountTo.svelte";
  import Icon from "#lib/Icon.svelte";
  import Stat from "#lib/Stat.svelte";
  import { clock, dayClock, decimal1, permille } from "#lib/format.ts";
  import { REORDER_MS, reducedMotion } from "#lib/motion.ts";

  // A drink added slides into the list and one taken back folds away (only changes: the first
  // list is drawn as it is), the rest sliding to their places.
  const rowMs = $derived(reducedMotion() ? 0 : REORDER_MS);
  const wholeKcal = (n: number) => String(Math.round(n));

  // Back on the page: the last dashboard at once, until the fresh one replaces it.
  const kept = cached<Dashboard>("dashboard");
  let dash = $state<Dashboard | null>(kept ?? null);
  // (A first visit fades the page in when it arrives; a kept one is there from the start.)
  let error = $state("");
  let busy = $state(false);

  async function load() {
    try {
      const fresh = keep("dashboard", await api.dashboard());
      dash = fresh;
      error = "";
      void updateBadge(fresh);
      prefetchTabs();
    } catch (e) {
      error = errorText(e);
    }
  }
  // pulled down in the app (#lib/PullToRefresh.svelte)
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
    // another tab) and every 15 s as the estimate falls with the clock. If nothing arrives for a
    // while (a proxy buffering the stream, an old browser), fall back to asking.
    let lastUpdate = Date.now();
    const source = new EventSource("/api/events");
    source.addEventListener("update", (e) => {
      const fresh = keep<Dashboard>("dashboard", JSON.parse((e as MessageEvent).data));
      dash = fresh;
      void updateBadge(fresh); // the icon's drink count (#lib/badge.ts), when on
      error = "";
      lastUpdate = Date.now();
    });
    // The account signed out everywhere (or was deleted): find out which and leave.
    source.addEventListener("end", async () => {
      source.close();
      await api.me().catch((e) => {
        if (e instanceof ApiError && e.status === 401) session.me = null;
      });
    });
    source.onerror = async () => {
      // The browser reconnects by itself; only check whether the session is the reason.
      try {
        await api.me();
      } catch (e) {
        if (e instanceof ApiError && e.status === 401) {
          source.close();
          session.me = null;
        }
      }
    };
    const fallback = setInterval(() => {
      if (Date.now() - lastUpdate > 45_000) load();
    }, 15_000);
    return () => {
      source.close();
      clearInterval(fallback);
    };
  });

  // The row folds away at once, as a phone's own lists do; the estimate follows the server's
  // answer, and the drink comes back if it couldn't be deleted.
  async function remove(id: number) {
    if (!dash) return;
    const before = dash;
    haptic("light");
    const without = (dash = { ...dash, session: { ...dash.session, drinks: dash.session.drinks.filter((d) => d.id !== id) } });
    busy = true;
    try {
      await api.remove(id);
      await load();
    } catch (e) {
      if (dash === without) dash = before; // unless a fresher dashboard arrived meanwhile
      error = errorText(e);
    } finally {
      busy = false;
    }
  }
</script>

<svelte:head><title>Etusivu · Bläkkiskili</title></svelte:head>

<main class="page">
  {#if error}<ErrorToast message={error} />{/if}

  {#if dash}
    <div class={["grid items-start gap-4 min-[62rem]:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] min-[62rem]:gap-6", !kept && "animate-fade-in"]}>
      <div class="grid min-w-0 gap-4">
        <!-- Alkometriikka's highlight card: brand-4 with white text, the same in light and dark -->
        <section class="flex flex-wrap items-end justify-between gap-x-6 gap-y-4 rounded-sm border border-brand-2 bg-brand-4 px-6 pt-5 pb-6 text-white" aria-live="polite">
          <div>
            <h1 class="m-0 text-lg font-medium tracking-normal text-white/80">Promilleja arviolta</h1>
            <p class="mt-0.5 mb-0 text-[clamp(3.6rem,16vw,5.5rem)] leading-none font-bold tracking-tighter tabular-nums">
              <!-- counts to each new estimate in step with the chart; screen readers get the value once -->
              <span class="sr-only">{permille(dash.permille)}</span><span aria-hidden="true"><CountTo value={dash.permille} format={permille} /></span><span class="ml-[0.12em] text-[0.42em] tracking-normal text-white/80">‰</span>
            </p>
            <p class="mt-2 mb-0 text-lg text-white/85">
              {#if dash.soberAt}Selvä {dayClock(dash.soberAt, dash.now)}{:else}Ei alkoholia veressä{/if}
            </p>
            {#if dash.calibration}
              <p class="mt-1 mb-0 text-sm text-white/80">
                <a class="text-inherit" href="/calibrate">Oma kalibroitu malli</a>: alkoholi ×{dash.calibration.doseFactor.toLocaleString("fi-FI", { maximumFractionDigits: 3 })},
                palaminen {dash.calibration.eliminationRate.toLocaleString("fi-FI", { minimumFractionDigits: 2, maximumFractionDigits: 3 })} ‰/h
              </p>
            {/if}
          </div>
          <a class="btn border-white bg-white px-4.5 py-2.5 text-lg font-bold text-brand-4 hover:bg-[#f3f4f6] max-[30rem]:flex-[1_1_100%]" href="/log"
            ><Icon name="plus" /> Lisää juoma</a
          >
        </section>

        <section class="card" aria-label="Promillekuvaaja">
          {#if dash.chart.lines.length}
            <Chart data={dash.chart} animate />
            <!-- sharing: not a local account (the server has none of its drinks); in the Mini App through Telegram (8.0+), and no floating window there -->
            {#if !session.miniApp || canSendPrepared()}
              <div class="mt-1 flex flex-wrap justify-end gap-1">
                {#if !session.miniApp}<FloatChart data={dash.chart} title="Promillet arviolta" />{/if}
                {#if !session.local}<ShareChart url="/api/chart.png" title="Promillekuvaaja" />{/if}
              </div>
            {/if}
          {:else}
            <p class="text-secondary">Ei juomia viimeisen vuorokauden ajalta. Kuvaaja ilmestyy, kun lisäät juoman.</p>
          {/if}
        </section>
      </div>

      <section class="grid min-w-0 gap-2.5" aria-labelledby="tonight">
        <h2 id="tonight">Tämä ilta</h2>
        <div class="grid grid-cols-[repeat(auto-fit,minmax(8.5rem,1fr))] gap-2.5">
          <Stat label="Annoksia" value={dash.session.standardDrinks} format={decimal1} />
          <Stat label="Energia" value={dash.session.kcal} format={wholeKcal} unit="kcal" sub={dash.session.unknownKcal ? `+ ${dash.session.unknownKcal} ilman tietoa` : undefined} />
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
                  <span class="whitespace-nowrap text-secondary tabular-nums">{decimal1(d.standardDrinks)} ann.</span>
                  <button class="btn btn-ghost btn-sm btn-icon" disabled={busy} onclick={() => remove(d.id)} aria-label="Poista {d.description}" title="Poista">
                    <Icon name="trash" />
                  </button>
                </li>
              {/each}
            </ul>
          {:else}
            <p class="my-3 text-secondary">Ei juomia tänä iltana.</p>
          {/if}
        </div>
        <a class="inline-flex items-center gap-0.75 justify-self-end" href="/logbook">Kaikki juomat päiväkirjassa <Icon name="chevron-right" /></a>
      </section>
    </div>
  {:else if !error}
    <p class="animate-fade-in-late text-secondary">Ladataan…</p>
  {/if}
</main>
