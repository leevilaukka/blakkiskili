<!--
  A person's line in the chart, as a small key (a line with a dot, like the chart's legend): the
  scoreboard shows it on each row when the board takes the legend's place. Sized by the text.
-->
<script lang="ts">
  import { seriesColor } from "../../../shared/colors.ts";

  let { slot }: { slot: number } = $props();
</script>

<svg
  class="series block h-[0.5em] w-[1.15em] flex-none self-center"
  style:--c-light={seriesColor(slot, "light")}
  style:--c-dark={seriesColor(slot, "dark")}
  viewBox="0 0 22 10"
  aria-hidden="true"
>
  <line class="stroke-(--c) stroke-2 [stroke-linecap:round]" x1="1" x2="21" y1="5" y2="5" /><circle class="fill-(--c)" cx="11" cy="5" r="4" />
</svg>
