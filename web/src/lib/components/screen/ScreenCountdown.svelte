<!-- The corner of an event screen's or a cast's heading: the year's last ten minutes, otherwise the last day before the group's event. -->
<script lang="ts">
  import { clock } from "#lib/format.ts";
  import { fill, T } from "#lib/i18n.svelte.ts";
  import type { screenCountdown } from "#lib/screen/countdown.ts";
  import { minutesLeft, type NewYear } from "#lib/screen/newyear.ts";

  let { newYear, event, startsAt }: { newYear: NewYear | null; event: ReturnType<typeof screenCountdown>; startsAt: number | null } = $props();
  const BIG = "block leading-none font-bold text-white tabular-nums";
</script>

{#if newYear?.phase === "soon"}
  {T.party.new_year_soon}
  <span class={[BIG, "text-[clamp(1.8rem,calc(4.5vw*var(--size,1)),calc(3.5rem*var(--k,1)))]"]}>{minutesLeft(newYear.left)}</span>
{:else if event && startsAt !== null}
  {fill(T.party.starts_at, { time: clock(startsAt) })}
  <span class={[BIG, "mt-[0.15em] whitespace-nowrap text-[clamp(1.5rem,calc(3.2vw*var(--size,1)),calc(2.5rem*var(--k,1)))]"]}>
    {"seconds" in event ? minutesLeft(event.seconds) : event.h ? fill(T.party.left_hours, event) : fill(T.party.left_minutes, event)}
  </span>
{/if}
