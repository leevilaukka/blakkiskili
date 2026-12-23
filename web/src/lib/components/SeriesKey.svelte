<!--
  A person's line in the chart, as a small key (a line with a dot, like the chart's legend): the
  scoreboard shows it on each row when the board takes the legend's place. Sized by the text.
-->
<script lang="ts" module>
  import type { ChartLine } from "#shared/api.ts";

  /**
   * Each name's colour slot, for the board's keys. A screen's rows carry no member handle (only a
   * name), so a name two people share gets no key: it couldn't say which line is whose.
   */
  export function slotsByName(lines: readonly ChartLine[]): Map<string, number> {
    const seen = new Map<string, number>();
    for (const l of lines) seen.set(l.name, (seen.get(l.name) ?? 0) + 1);
    return new Map(lines.filter((l) => seen.get(l.name) === 1).map((l) => [l.name, l.slot]));
  }
</script>

<script lang="ts">
  import { seriesColor } from "#shared/colors.ts";

  let { slot, onCard = false }: { slot: number; onCard?: boolean } = $props();
</script>

<svg
  class="series block h-[0.5em] w-[1.15em] flex-none self-center"
  style:--c-light={seriesColor(slot, "light")}
  style:--c-dark={seriesColor(slot, onCard ? "card" : "dark")}
  viewBox="0 0 22 10"
  aria-hidden="true"
>
  <line class="stroke-(--c) stroke-2 [stroke-linecap:round]" x1="1" x2="21" y1="5" y2="5" /><circle class="fill-(--c)" cx="11" cy="5" r="4" />
</svg>
