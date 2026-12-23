<script lang="ts">
  import { seriesColor } from "#shared/colors.ts";
  import { fill, intlLocale, T } from "#lib/i18n.svelte.ts";

  let {
    label,
    points,
    kind = "day",
  }: {
    label: string;
    points: { day?: string; hour?: string; value: number }[];
    kind?: "day" | "hour";
  } = $props();

  const W = 640;
  const H = 220;
  const M = { top: 16, right: 12, bottom: 34, left: 42 };
  const n = $derived(new Intl.NumberFormat(intlLocale()));
  const light = seriesColor(0, "light");
  const dark = seriesColor(0, "dark");
  let hoveredIndex = $state<number | null>(null);
  const key = (point: { day?: string; hour?: string }) => point.hour ?? point.day ?? "";
  const dateOf = (point: { day?: string; hour?: string }) =>
    new Date(kind === "hour" ? `${point.hour}:00:00Z` : `${point.day}T12:00:00Z`);
  const tickLabel = (point: { day?: string; hour?: string }) =>
    kind === "hour"
      ? dateOf(point).toLocaleString(intlLocale(), { day: "numeric", month: "numeric", hour: "2-digit", timeZone: "UTC" })
      : dateOf(point).toLocaleDateString(intlLocale(), { day: "numeric", month: "numeric", timeZone: "UTC" });
  const fullLabel = (point: { day?: string; hour?: string }) =>
    kind === "hour"
      ? dateOf(point).toLocaleString(intlLocale(), { day: "numeric", month: "numeric", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "UTC" })
      : dateOf(point).toLocaleDateString(intlLocale(), { day: "numeric", month: "numeric", year: "numeric", timeZone: "UTC" });
  const maximum = $derived(Math.max(4, ...points.map((point) => point.value)));
  const yMax = $derived(Math.ceil(maximum / 4) * 4);
  const x = (index: number) => M.left + (index / Math.max(1, points.length - 1)) * (W - M.left - M.right);
  const y = (value: number) => H - M.bottom - (value / yMax) * (H - M.top - M.bottom);
  const hoveredPoint = $derived(hoveredIndex === null ? null : points[hoveredIndex] ?? null);
  const path = $derived(points.map((point, index) => `${index ? "L" : "M"}${x(index).toFixed(1)},${y(point.value).toFixed(1)}`).join(" "));
  // As Chart.svelte (/kuvaaja): a mouse shows the point under it, a finger's pick stays after
  // lifting until a tap elsewhere, and a scroll taking the gesture over hides it.
  let plot: SVGSVGElement | undefined = $state();
  /** The point nearest the pointer, sideways. */
  function hover(event: PointerEvent & { currentTarget: SVGSVGElement }) {
    const box = event.currentTarget.getBoundingClientRect();
    const at = (((event.clientX - box.left) / box.width) * W - M.left) / (W - M.left - M.right);
    hoveredIndex = Math.max(0, Math.min(points.length - 1, Math.round(at * (points.length - 1))));
  }
  function onWindowDown(event: PointerEvent) {
    if (!plot?.contains(event.target as Node)) hoveredIndex = null;
  }
  // Read in $derived, so the ticks follow a change of language.
  const dates = $derived([0, Math.floor((points.length - 1) / 2), points.length - 1].map((index) => ({
    x: x(index),
    label: tickLabel(points[index] ?? {}),
  })));
  const summary = $derived(fill(kind === "hour" ? T.admin.trend.summary_hours : T.admin.trend.summary_days, { label, n: points.length, max: n.format(maximum) }));
</script>

<svelte:window onpointerdown={onWindowDown} />

<figure class="m-0 min-w-0" style:--c-light={light} style:--c-dark={dark}>
  <figcaption class="mb-1.5 text-sm font-medium">{label}</figcaption>
  <div class="relative">
    <!-- one handler for the whole chart, not an element per point: the hourly charts have 72 each -->
    <svg
      bind:this={plot}
      class="block h-auto w-full touch-pan-y text-xs"
      viewBox="0 0 {W} {H}"
      role="img"
      aria-label={summary}
      onpointermove={hover}
      onpointerup={hover}
      onpointerleave={(event) => event.pointerType === "mouse" && (hoveredIndex = null)}
      onpointercancel={() => (hoveredIndex = null)}
    >
      {#each [0, yMax / 2, yMax] as value (value)}
        <line class={["stroke-1", value === 0 ? "stroke-axis" : "stroke-line"]} x1={M.left} x2={W - M.right} y1={y(value)} y2={y(value)} />
        <text class="fill-muted" x={M.left - 7} y={y(value) + 4} text-anchor="end">{n.format(value)}</text>
      {/each}
      <path d={`${path} L${x(points.length - 1)},${H - M.bottom} L${x(0)},${H - M.bottom} Z`} class="fill-(--c) opacity-10" />
      <path d={path} class="series fill-none stroke-(--c) stroke-2 [stroke-linecap:round] [stroke-linejoin:round]" />
      {#if hoveredPoint && hoveredIndex !== null}
        <line class="stroke-secondary stroke-1" x1={x(hoveredIndex)} x2={x(hoveredIndex)} y1={M.top} y2={H - M.bottom} />
        <circle class="series fill-surface-1 stroke-(--c) stroke-2" cx={x(hoveredIndex)} cy={y(hoveredPoint.value)} r="4" />
      {/if}
      <rect class="fill-transparent" x={M.left} y={M.top} width={W - M.left - M.right} height={H - M.top - M.bottom} />
      {#each dates as tick, index (index)}
        <text class="fill-muted" x={tick.x} y={H - 10} text-anchor={index === 0 ? "start" : index === 2 ? "end" : "middle"}>{tick.label}</text>
      {/each}
    </svg>
    {#if hoveredPoint && hoveredIndex !== null}
      <div
        class="pointer-events-none absolute top-0 z-10 -translate-x-1/2 rounded-sm border border-line bg-surface-1 px-2 py-1 text-xs whitespace-nowrap shadow-[0_2px_8px_rgb(0_0_0/12%)]"
        style:left={`clamp(5.5rem, ${(x(hoveredIndex) / W) * 100}%, calc(100% - 5.5rem))`}
        aria-hidden="true"
      >
        <time datetime={key(hoveredPoint)}>{fullLabel(hoveredPoint)}</time>
        <strong class="ml-2 tabular-nums">{n.format(hoveredPoint.value)}</strong>
      </div>
    {/if}
  </div>
  <details class="mt-1 text-xs text-secondary">
    <summary>{kind === "hour" ? T.admin.trend.show_hourly : T.admin.trend.show_daily}</summary>
    <ul class="mt-1 grid grid-cols-2 gap-x-4 sm:grid-cols-3">
      {#each points as point (key(point))}
        <li class="flex justify-between gap-2"><time datetime={key(point)}>{fullLabel(point)}</time><span class="tabular-nums">{n.format(point.value)}</span></li>
      {/each}
    </ul>
  </details>
</figure>