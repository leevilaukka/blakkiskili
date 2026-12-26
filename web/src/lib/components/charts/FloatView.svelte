<script lang="ts">
  // What the floating window shows (#lib/components/charts/FloatChart.svelte): the chart's name and the chart,
  // filling the window. No gliding: while the app's own tab is in the background its animation
  // frames stop, and the window must still follow the live data.
  import type { ChartData } from "#shared/api.ts";
  import Chart from "./Chart.svelte";

  let { data, title }: { data: ChartData; title: string } = $props();
</script>

<div class="flex h-full min-h-0 flex-col gap-1.5 p-3">
  <p class="m-0 truncate text-sm font-bold text-secondary">{title}</p>
  <div class="flex min-h-0 flex-1 flex-col"><Chart {data} fill /></div>
</div>
