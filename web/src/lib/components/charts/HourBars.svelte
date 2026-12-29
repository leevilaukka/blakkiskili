<!-- An event's drinks over time (EventRecap.bars): on the screens' closing picture and the recap's card. -->
<script lang="ts">
  import type { EventRecap } from "#shared/api.ts";
  import { clock } from "#lib/format.ts";
  import { intlLocale, T } from "#lib/i18n.svelte.ts";

  let { recap, bar, top, class: className = "" }: { recap: EventRecap; /** The bars' and the busiest one's colour classes. */ bar: string; top: string; class?: string } = $props();
  const HOUR = 3_600_000;
  const most = $derived(Math.max(...recap.bars, 1));
  /** About six labels, whatever the length; days on an event of several. */
  const every = $derived(Math.max(1, Math.ceil(recap.bars.length / 6)));
  const days = $derived(recap.barHours > 2);
  const label = (i: number) => {
    const at = recap.start + i * recap.barHours * HOUR;
    return days ? new Date(at).toLocaleString(intlLocale(), { weekday: "short", hour: "2-digit" }) : clock(at);
  };
</script>

<div class={["flex min-h-0 items-stretch gap-[2px]", className]} role="img" aria-label={T.party.recap_bars}>
  {#each recap.bars as n, i (i)}
    <div class="flex min-w-0 flex-1 flex-col gap-1">
      <div class="flex min-h-0 flex-1 items-end">
        <span
          class={["w-full origin-bottom animate-grow-up forced-color-adjust-none rounded-t-sm [animation-delay:calc(300ms_+_var(--i)*40ms)] h-[calc(max(var(--h),0.02)*100%)]", n === most ? top : bar]}
          style:--h={n / most}
          style:--i={i}
        ></span>
      </div>
      <span class="h-[1.3em] overflow-visible text-[0.85em] leading-tight whitespace-nowrap tabular-nums opacity-80">{i % every === 0 ? label(i) : ""}</span>
    </div>
  {/each}
</div>
