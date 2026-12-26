<!--
  Last night on a group's page, on the morning after (5-18): the numbers of the bots' /yhteenveto,
  the drinks at least two had and the night's chart, closed to one line. Asked for once when the page opens; nothing shows when nobody drank.
-->
<script lang="ts">
  import { onMount } from "svelte";
  import type { GroupNight } from "#shared/api.ts";
  import { api } from "#lib/api.ts";
  import Chart from "#lib/components/charts/Chart.svelte";
  import FoldRow from "#lib/components/ui/FoldRow.svelte";
  import Icon from "#lib/components/ui/Icon.svelte";
  import { clock, decimal1 } from "#lib/format.ts";
  import { fill, T } from "#lib/i18n.svelte.ts";
  import { onRefresh } from "#lib/ui/refresh.svelte.ts";

  let { group }: { group: string } = $props();
  let night = $state<GroupNight | null>(null);
  let chartOpen = $state(false);
  // An extra on the page: without an answer it just isn't there.
  const load = () => api.groupNight(group).then((r) => void (night = r.night), () => {});
  onMount(() => void load());
  $effect(() => onRefresh(load));
</script>

{#if night}
  <ul class="card animate-fade-in p-0">
    <FoldRow icon="sunrise" title={T.party.night} status={fill(T.party.night_totals, { drinks: T.party.drinks(night.drinks), std: decimal1(night.standardDrinks), people: T.party.people(night.people) })}>
    {#if night.busiestHour}
      <p class="m-0 text-secondary">
        {fill(T.party.busiest, { from: clock(night.busiestHour.start), to: clock(night.busiestHour.start + 3_600_000), drinks: T.party.drinks(night.busiestHour.drinks) })}
      </p>
    {/if}
    {#if night.top.length}
      <h3 class="mt-3 mb-1 text-base">{T.party.recap_top}</h3>
      <ol>
        {#each night.top as d (d.name)}
          <li class="flex justify-between gap-3 border-t border-line-soft py-1.5 first:border-t-0">
            <span class="min-w-0 wrap-anywhere">{d.name}</span><span class="shrink-0 text-secondary tabular-nums">{T.party.recap_top_people(d.people)}</span>
          </li>
        {/each}
      </ol>
    {/if}
    {#if night.chart.lines.length}
      <button class="btn btn-sm mt-3" aria-expanded={chartOpen} onclick={() => (chartOpen = !chartOpen)}>
        <span class={["flex transition-transform", chartOpen ? "rotate-90" : "rotate-0"]}><Icon name="chevron-right" /></span>
        {chartOpen ? T.party.hide_chart : T.party.show_chart}
      </button>
      {#if chartOpen}<div class="mt-3 animate-fade-in"><Chart data={night.chart} /></div>{/if}
    {/if}
    </FoldRow>
  </ul>
{/if}
