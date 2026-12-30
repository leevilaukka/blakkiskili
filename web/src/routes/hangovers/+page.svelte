<!--
  Aamut: how the mornings after felt, rated by the person, next to what each night was (drinks,
  the estimate's peak), and once there are enough what kind of nights the bad mornings followed
  (src/lib/hangover.ts, worked out by the server on every visit). The last 30 days' nights can be
  rated here; older rated ones stay listed. A rated night is one row, which opens to change the
  rating, and only the latest nights show until "Näytä vanhemmat", so the page stays short as the
  mornings add up. Only the person sees any of it.
-->
<script lang="ts">
  import Loading from "#lib/components/ui/Loading.svelte";
  import { onMount } from "svelte";
  import type { HangoverNight, HangoverRating, HangoverView } from "#shared/api.ts";
  import { api, errorText } from "#lib/api.ts";
  import { cached, keep } from "#lib/cache.ts";
  import ErrorToast from "#lib/components/ui/ErrorToast.svelte";
  import { decimal1, permille } from "#lib/format.ts";
  import { fill, intlLocale, T } from "#lib/i18n.svelte.ts";
  import Icon from "#lib/components/ui/Icon.svelte";
  import { haptic } from "#lib/app/miniapp.ts";
  import { FACES, nightName, RATINGS } from "#lib/drinks/mornings.ts";
  import { largeTitle } from "#lib/ui/pagetitle.svelte.ts";
  import { showNote } from "#lib/drinks/drinknote.svelte.ts";

  const kept = cached<HangoverView>("hangovers");
  let view = $state<HangoverView | null>(kept ?? null);
  let error = $state("");
  let busy = $state<string | null>(null);

  // How many nights are listed: the latest ones first, more with the button. Kept with the answer,
  // so that coming back finds the page as long as it was left.
  const FIRST = 10;
  const MORE = 30;
  let shown = $state(cached<number>("hangoversShown") ?? FIRST);
  const showMore = () => (shown = keep("hangoversShown", shown + MORE));

  /** Rated nights whose faces show. One just rated stays open, so nothing moves under the finger. */
  let open = $state<string[]>([]);
  const toggle = (night: string) => (open = open.includes(night) ? open.filter((k) => k !== night) : [...open, night]);

  const monthLabel = (ms: number) => new Date(ms).toLocaleDateString(intlLocale(), { month: "long", year: "numeric" });
  /** The listed nights by the month they began in, newest first. */
  const months = $derived.by(() => {
    const groups: { label: string; nights: HangoverNight[] }[] = [];
    for (const n of view?.nights.slice(0, shown) ?? []) {
      const label = monthLabel(n.from);
      if (groups.at(-1)?.label === label) groups.at(-1)!.nights.push(n);
      else groups.push({ label, nights: [n] });
    }
    return groups;
  });

  async function load() {
    try {
      view = keep("hangovers", await api.hangovers());
      error = "";
    } catch (e) {
      error = errorText(e);
    }
  }
  onMount(load);

  /** The tapped face at once; the insight follows the server's answer. */
  async function rate(n: HangoverNight, r: HangoverRating | null) {
    if (!view) return;
    const before = view;
    if (r !== null && !open.includes(n.night)) open = [...open, n.night];
    view = { ...view, nights: view.nights.map((x) => (x.night === n.night ? { ...x, rating: r } : x)) };
    busy = n.night;
    try {
      if (r === null) {
        await api.unrateNight(n.night);
        haptic("light");
        showNote(T.hangovers.cleared);
      } else {
        await api.rateNight(n.night, r);
        haptic("selection");
      }
      await load();
    } catch (e) {
      view = before;
      error = errorText(e);
    } finally {
      busy = null;
    }
  }
</script>

{#snippet heading(n: HangoverNight, name: string)}
  <span class="flex min-w-0 flex-1 items-baseline gap-x-3 max-[40rem]:flex-col">
    <span class="font-medium">{name}</span>
    <span class="text-sm text-secondary tabular-nums">{fill(T.hangovers.night_numbers, { std: decimal1(n.standardDrinks), peak: permille(n.peak) })}</span>
  </span>
{/snippet}

<svelte:head><title>{T.layout.nav.hangovers} · Bläkkiskili</title></svelte:head>

<main class="page">
  <div class="mx-auto max-w-[46rem]">
    <div class="page-top"><span class="page-red" aria-hidden="true"></span>
      <h1 use:largeTitle={T.hangovers.heading}>{T.hangovers.heading}</h1>
      <p class="mt-1.5 mb-0 text-lg text-on-header/80">{T.hangovers.intro}</p>
    </div>

    {#if error}<ErrorToast message={error} />{/if}

    {#if view}
      <section class={["card card-panel", !kept && "animate-fade-in"]} aria-labelledby="insight-heading">
        <h2 id="insight-heading">{T.hangovers.insight}</h2>
        {#if view.rated < view.needed || (!view.limits.standardDrinks && !view.limits.peak && view.averages.length < 2)}
          <p class="mb-0 text-secondary">{fill(T.hangovers.insight_waiting, { n: view.rated, needed: view.needed })}</p>
        {:else}
          {#if view.limits.standardDrinks || view.limits.peak}
            {@const fit = view.limits.standardDrinks ?? view.limits.peak!}
            <p class="mb-1 text-lg">
              {#if view.limits.standardDrinks}{fill(T.hangovers.limit_std, { value: view.limits.standardDrinks.value })}{/if}
              {#if view.limits.peak}{fill(T.hangovers.limit_peak, { value: decimal1(view.limits.peak.value) })}{/if}
            </p>
            <p class="mt-0 text-sm text-secondary">{fill(T.hangovers.limit_fit, { right: fit.right, total: fit.total })}</p>
          {:else}
            <p class="text-secondary">{T.hangovers.no_limit}</p>
          {/if}
          <h3 class="mt-4 mb-1.5 text-lg">{T.hangovers.averages}</h3>
          <ul class="grid gap-1">
            {#each view.averages as a (a.rating)}
              <li class="flex flex-wrap items-baseline gap-x-2">
                <span class="font-medium"><span aria-hidden="true">{FACES[a.rating]}</span> {T.hangovers.ratings[a.rating]}</span>
                <span class="text-secondary tabular-nums">{fill(T.hangovers.average_row, { nights: T.hangovers.nights_n(a.nights), std: decimal1(a.standardDrinks), peak: permille(a.peak) })}</span>
              </li>
            {/each}
          </ul>
        {/if}
        <p class="mt-3 mb-0 text-sm text-secondary">{T.hangovers.disclaimer}</p>
      </section>

      <section class="card card-panel mt-4" aria-labelledby="nights-heading">
        <h2 id="nights-heading">{T.hangovers.nights}</h2>
        {#if view.nights.length}
          {#each months as m, i (m.label)}
            {#if months.length > 1}
              <h3 class={["mb-1 text-base text-secondary first-letter:uppercase", i > 0 && "mt-4"]}>{m.label}</h3>
            {/if}
            <ul>
              {#each m.nights as n (n.night)}
                {@const name = nightName(n.from)}
                {@const isOpen = n.rating === null || open.includes(n.night)}
                <li class="border-t border-line-soft first:border-t-0">
                  {#if n.rating === null}
                    <div class="flex items-center gap-3 py-2.5">{@render heading(n, name)}</div>
                  {:else}
                    <button class="press flex w-full items-center gap-3 rounded-sm py-2.5 text-left" aria-expanded={isOpen} onclick={() => toggle(n.night)}>
                      {@render heading(n, name)}
                      <span class="flex shrink-0 items-center gap-1.5">
                        <span class="text-xl leading-none" aria-hidden="true">{FACES[n.rating]}</span>
                        <span class="text-sm">{T.hangovers.ratings[n.rating]}</span>
                        <span class={["flex text-secondary transition-transform", isOpen ? "rotate-90" : "rotate-0"]}><Icon name="chevron-right" /></span>
                      </span>
                    </button>
                  {/if}
                  {#if isOpen}
                    <div class="flex items-center gap-1.5 pb-3">
                      <div class="grid flex-1 grid-cols-5 gap-1.5" role="group" aria-label={name}>
                        {#each RATINGS as r (r)}
                          <button
                            class={["btn flex-col gap-0.5 px-1 py-1.5 whitespace-normal", n.rating === r && "btn-primary"]}
                            aria-pressed={n.rating === r}
                            aria-label={fill(T.hangovers.rating_aria, { night: name, rating: T.hangovers.ratings[r] ?? "" })}
                            disabled={busy === n.night}
                            onclick={() => rate(n, r)}
                          >
                            <span class="text-xl leading-none" aria-hidden="true">{FACES[r]}</span>
                            <span class="text-sm max-[30rem]:sr-only" aria-hidden="true">{T.hangovers.ratings[r]}</span>
                          </button>
                        {/each}
                      </div>
                      <button class={["btn btn-ghost btn-sm btn-icon", n.rating === null && "invisible"]} disabled={busy === n.night || n.rating === null} onclick={() => rate(n, null)} aria-label={T.hangovers.clear} title={T.hangovers.clear}>
                        <Icon name="x" />
                      </button>
                    </div>
                  {/if}
                </li>
              {/each}
            </ul>
          {/each}
          {#if view.nights.length > shown}
            <div class="mt-3 flex justify-center"><button class="btn" onclick={showMore}>{T.logbook.older}</button></div>
          {/if}
        {:else}
          <p class="mb-0 text-secondary">{T.hangovers.no_nights}</p>
        {/if}
      </section>
    {:else if !error}
      <Loading text={T.loading.mornings} tall />
    {/if}
  </div>
</main>
