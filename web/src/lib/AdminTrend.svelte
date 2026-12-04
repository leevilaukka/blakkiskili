<script lang="ts">
  import { seriesColor } from "../../../shared/colors.ts";

  let { label, points }: { label: string; points: { day: string; value: number }[] } = $props();

  const W = 640;
  const H = 220;
  const M = { top: 16, right: 12, bottom: 34, left: 42 };
  const n = new Intl.NumberFormat("fi-FI");
  const light = seriesColor(0, "light");
  const dark = seriesColor(0, "dark");
  let hoveredIndex = $state<number | null>(null);
  const maximum = $derived(Math.max(4, ...points.map((point) => point.value)));
  const yMax = $derived(Math.ceil(maximum / 4) * 4);
  const x = (index: number) => M.left + (index / Math.max(1, points.length - 1)) * (W - M.left - M.right);
  const y = (value: number) => H - M.bottom - (value / yMax) * (H - M.top - M.bottom);
  const hoveredPoint = $derived(hoveredIndex === null ? null : points[hoveredIndex] ?? null);
  const path = $derived(points.map((point, index) => `${index ? "L" : "M"}${x(index).toFixed(1)},${y(point.value).toFixed(1)}`).join(" "));
  const dates = $derived([0, Math.floor((points.length - 1) / 2), points.length - 1].map((index) => ({
    x: x(index),
    label: new Date(`${points[index]?.day}T12:00:00Z`).toLocaleDateString("fi-FI", { day: "numeric", month: "numeric", timeZone: "UTC" }),
  })));
  const summary = $derived(`${label}, viimeiset ${points.length} päivää. Suurin päiväarvo ${n.format(maximum)}.`);
</script>

<figure class="m-0 min-w-0" style:--c-light={light} style:--c-dark={dark}>
  <figcaption class="mb-1.5 text-sm font-medium">{label}</figcaption>
  <div class="relative">
    <svg class="block h-auto w-full text-xs" viewBox="0 0 {W} {H}" role="img" aria-label={summary}>
      {#each [0, yMax / 2, yMax] as value (value)}
        <line class={["stroke-1", value === 0 ? "stroke-axis" : "stroke-line"]} x1={M.left} x2={W - M.right} y1={y(value)} y2={y(value)} />
        <text class="fill-muted" x={M.left - 7} y={y(value) + 4} text-anchor="end">{n.format(value)}</text>
      {/each}
      <path d={`${path} L${x(points.length - 1)},${H - M.bottom} L${x(0)},${H - M.bottom} Z`} class="fill-(--c) opacity-10" />
      <path d={path} class="series fill-none stroke-(--c) stroke-2 [stroke-linecap:round] [stroke-linejoin:round]" />
      {#each points as point, index (point.day)}
        <circle
          class="cursor-help fill-transparent"
          cx={x(index)}
          cy={y(point.value)}
          r="10"
          role="img"
          aria-label={`${point.day}: ${n.format(point.value)}`}
          onpointerenter={() => (hoveredIndex = index)}
          onpointerleave={() => (hoveredIndex = null)}
        />
        <circle
          class="series fill-surface-1 stroke-(--c) stroke-2"
          cx={x(index)}
          cy={y(point.value)}
          r={hoveredIndex === index ? "4" : "2.5"}
          pointer-events="none"
        />
      {/each}
      {#each dates as tick, index (index)}
        <text class="fill-muted" x={tick.x} y={H - 10} text-anchor={index === 0 ? "start" : index === 2 ? "end" : "middle"}>{tick.label}</text>
      {/each}
    </svg>
    {#if hoveredPoint && hoveredIndex !== null}
      <div
        class="pointer-events-none absolute z-10 -translate-x-1/2 -translate-y-full rounded-sm border border-line bg-surface-1 px-2 py-1 text-xs whitespace-nowrap shadow-[0_2px_8px_rgb(0_0_0/12%)]"
        style:left={`clamp(4rem, ${(x(hoveredIndex) / W) * 100}%, calc(100% - 4rem))`}
        style:top={`clamp(2.5rem, ${(y(hoveredPoint.value) / H) * 100}%, calc(100% - 2.5rem))`}
        aria-hidden="true"
      >
        <time datetime={hoveredPoint.day}>{new Date(`${hoveredPoint.day}T12:00:00Z`).toLocaleDateString("fi-FI", { day: "numeric", month: "numeric", year: "numeric", timeZone: "UTC" })}</time>
        <strong class="ml-2 tabular-nums">{n.format(hoveredPoint.value)}</strong>
      </div>
    {/if}
  </div>
  <details class="mt-1 text-xs text-secondary">
    <summary>Näytä päiväkohtaiset arvot</summary>
    <ul class="mt-1 grid grid-cols-2 gap-x-4 sm:grid-cols-3">
      {#each points as point (point.day)}
        <li class="flex justify-between gap-2"><time datetime={point.day}>{point.day}</time><span class="tabular-nums">{n.format(point.value)}</span></li>
      {/each}
    </ul>
  </details>
</figure>