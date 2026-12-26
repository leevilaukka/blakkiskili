<!--
  The picture an event ends with on the group's screens and casts, in the chart's place for a while
  (ScreenView.closing): the event together, without names. Sizes follow the page's --k.
-->
<script lang="ts">
  import type { EventRecap } from "#shared/api.ts";
  import HourBars from "#lib/components/charts/HourBars.svelte";
  import { clock } from "#lib/format.ts";
  import { fill, intlLocale, T } from "#lib/i18n.svelte.ts";

  let { recap }: { recap: EventRecap } = $props();
  const whole = (n: number) => Math.round(n).toLocaleString(intlLocale());
  const stats = $derived([
    { label: T.party.stats.people, value: whole(recap.people) },
    { label: T.party.stats.drinks, value: whole(recap.drinks) },
    { label: T.party.stats.std, value: whole(recap.standardDrinks) },
    { label: T.party.stats.distinct, value: whole(recap.distinct) },
  ]);
</script>

<div class="flex h-full min-h-0 flex-col gap-[calc(1rem*var(--k,1))] text-[calc(1.15rem*var(--k,1))]">
  <h2 class="m-0 text-[calc(2rem*var(--k,1))] leading-tight">{T.party.recap_kicker}. {T.party.recap_thanks}</h2>
  <dl class="m-0 grid grid-cols-4 gap-[calc(0.8rem*var(--k,1))] max-[40rem]:grid-cols-2">
    {#each stats as s (s.label)}
      <div class="flex flex-col-reverse rounded-md bg-surface-2 px-[calc(1rem*var(--k,1))] py-[calc(0.6rem*var(--k,1))]">
        <dt class="text-secondary">{s.label}</dt>
        <dd class="m-0 text-[calc(2.8rem*var(--k,1))] leading-tight font-bold tabular-nums">{s.value}</dd>
      </div>
    {/each}
  </dl>
  <div class="flex min-h-[10rem] flex-1 gap-[calc(2rem*var(--k,1))] max-[40rem]:flex-col">
    <div class="flex min-h-[10rem] min-w-0 flex-[3] flex-col gap-2">
      <p class="m-0 font-bold">
        {recap.busiestHour ? fill(T.party.recap_busiest, { from: clock(recap.busiestHour.start), to: clock(recap.busiestHour.start + 3_600_000) }) : T.party.recap_hours}
      </p>
      <HourBars {recap} bar="bg-axis" top="bg-brand-1" class="flex-1" />
    </div>
    {#if recap.top.length}
      <div class="min-w-0 flex-[2]">
        <p class="m-0 font-bold">{T.party.recap_top}</p>
        <ol class="mt-1">
          {#each recap.top.slice(0, 4) as t (t.name)}
            <li class="flex items-baseline justify-between gap-3 border-b border-line-soft py-[calc(0.35rem*var(--k,1))] last:border-transparent">
              <span class="min-w-0 truncate">{t.name}</span>
              <span class="shrink-0 text-secondary">{T.party.recap_top_people(t.people)}</span>
            </li>
          {/each}
        </ol>
      </div>
    {/if}
  </div>
</div>
