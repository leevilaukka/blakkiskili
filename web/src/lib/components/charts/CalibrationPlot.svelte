<script lang="ts" module>
  export interface PlotPoint {
    key: number;
    x: number;
    y: number;
    /** The estimate's phase at the measurement; the marker's shape, never its colour alone. */
    phase: "absorption" | "elimination" | null;
    /** What the tooltip says, one line each. */
    lines: string[];
  }
</script>

<script lang="ts">
  // Calibrate's two dot plots: the difference (estimate − measurement) over time around a zero
  // line, or the estimate against the measurement around the line where they would agree. One
  // series in the first validated colour (shared/colors.ts slot 0); the phase is the marker's
  // shape (square: still absorbing, circle: eliminating, ring: estimate 0), with a legend. A dot
  // shows its numbers on hover, tap or the arrow keys; the measurement list on the page is the
  // table view. Above zero on the time chart the estimate was higher (the page's caption says so).
  import { seriesColor } from "#shared/colors.ts";
  import { intlLocale, T } from "#lib/i18n.svelte.ts";
  import { permille } from "#lib/format.ts";
  import { bounceOut, cubicOut } from "svelte/easing";
  import { reducedMotion } from "#lib/ui/motion.ts";

  let { points, kind, label }: { points: PlotPoint[]; kind: "time" | "scatter"; label: string } = $props();

  // A reading just added drops onto the plot with a bounce and sends a ring out where it lands. Only
  // new ones: Svelte plays an item's intro only when the list was already drawn.
  const DROP_MS = 520;
  const drop = (_node: Element, { duration }: { duration: number }) => ({
    duration,
    easing: bounceOut,
    css: (t: number) => `transform: translateY(${((1 - t) * -32).toFixed(2)}px); opacity: ${Math.min(1, t * 3)}`,
  });
  const ripple = (_node: Element, { delay, duration }: { delay: number; duration: number }) => ({
    delay,
    duration,
    easing: cubicOut,
    // from nothing (it waits, held at its start, until the point lands), quickly up, then fading
    css: (t: number) => `opacity: ${(0.8 * (1 - t) * Math.min(1, t * 12)).toFixed(3)}; transform: scale(${1 + 2.4 * t})`,
  });
  const motion = reducedMotion() ? 0 : 1;

  const light = seriesColor(0, "light");
  const dark = seriesColor(0, "dark");
  let width = $state(640);
  const W = $derived(Math.max(width, 300));
  const H = $derived(Math.round(Math.min(Math.max(W * 0.45, 220), 340)));
  const M = { top: 14, right: 16, bottom: 30, left: 48 };

  const niceStep = (span: number) => [0.05, 0.1, 0.2, 0.25, 0.5, 1].find((s) => span / s <= 6) ?? 2;

  // y: symmetric around 0 for differences, from 0 for the scatter (both axes share one scale there).
  const extent = $derived.by(() => {
    if (kind === "time") {
      const m = Math.max(0.2, ...points.map((p) => Math.abs(p.y))) * 1.1;
      const step = niceStep(2 * m);
      const top = Math.ceil(m / step) * step;
      return { y0: -top, y1: top, step };
    }
    const m = Math.max(0.5, ...points.flatMap((p) => [p.x, p.y])) * 1.08;
    const step = niceStep(m);
    return { y0: 0, y1: Math.ceil(m / step) * step, step };
  });
  const xRange = $derived.by(() => {
    if (kind === "scatter") return { x0: 0, x1: extent.y1 };
    const xs = points.map((p) => p.x);
    const lo = Math.min(...xs);
    const hi = Math.max(...xs);
    const pad = Math.max((hi - lo) * 0.05, 12 * 3_600_000);
    return { x0: lo - pad, x1: hi + pad };
  });

  const x = (v: number) => M.left + ((v - xRange.x0) / (xRange.x1 - xRange.x0)) * (W - M.left - M.right);
  const y = (v: number) => H - M.bottom - ((v - extent.y0) / (extent.y1 - extent.y0)) * (H - M.top - M.bottom);
  const yTicks = $derived(
    Array.from({ length: Math.round((extent.y1 - extent.y0) / extent.step) + 1 }, (_, i) => +(extent.y0 + i * extent.step).toFixed(3)),
  );
  const dateLabel = (ms: number) => new Date(ms).toLocaleDateString(intlLocale(), { day: "numeric", month: "numeric", year: "2-digit" });
  const xTicks = $derived.by(() => {
    if (kind === "scatter") return yTicks.map((v) => ({ v, label: permille(v) }));
    const { x0, x1 } = xRange;
    const n = W < 480 ? 2 : 4;
    return Array.from({ length: n + 1 }, (_, i) => x0 + ((x1 - x0) * (i + 0.5)) / (n + 1)).map((v) => ({ v, label: dateLabel(v) }));
  });

  let cursor = $state<number | null>(null); // index into points
  const shown = $derived(cursor === null ? null : (points[cursor] ?? null));

  function pick(e: PointerEvent) {
    const r = (e.currentTarget as SVGElement).getBoundingClientRect();
    const px = ((e.clientX - r.left) / r.width) * W;
    const py = ((e.clientY - r.top) / r.height) * H;
    let best: number | null = null;
    let bestD = 24 * 24; // the hit target is bigger than the mark
    points.forEach((p, i) => {
      const d = (x(p.x) - px) ** 2 + (y(p.y) - py) ** 2;
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    });
    cursor = best;
  }
  function onKey(e: KeyboardEvent) {
    if (points.length === 0) return;
    if (e.key === "ArrowLeft" || e.key === "ArrowDown") cursor = Math.max(0, (cursor ?? points.length) - 1);
    else if (e.key === "ArrowRight" || e.key === "ArrowUp") cursor = Math.min(points.length - 1, (cursor ?? -1) + 1);
    else if (e.key === "Escape") cursor = null;
    else return;
    e.preventDefault();
  }
  const tipLeft = $derived(shown === null ? 0 : Math.min(Math.max(x(shown.x), 110), W - 110));
  const tipTop = $derived(shown === null ? 0 : y(shown.y) > H / 2 ? 0 : H - 70);

  const ring = "stroke-surface-1 stroke-2";
  // A fixed order, so the legend reads the same on both charts.
  const phases = $derived((["absorption", "elimination", null] as const).filter((ph) => points.some((p) => p.phase === ph)));
  const phaseName = $derived({ absorption: T.calibrate.absorbing, elimination: T.calibrate.burning, none: T.calibrate.zero });
</script>

<figure class="m-0 min-w-0 series" style:--c-light={light} style:--c-dark={dark}>
  {#if phases.length > 1}
    <ul class="mb-2 flex flex-wrap gap-x-4 gap-y-1 text-[0.9rem] text-secondary">
      {#each phases as phase (phase)}
        <li class="flex items-center gap-1.5">
          <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
            {#if phase === "absorption"}<rect class="fill-(--c)" x="1" y="1" width="10" height="10" rx="1.5" />
            {:else if phase === "elimination"}<circle class="fill-(--c)" cx="6" cy="6" r="5" />
            {:else}<circle class="fill-none stroke-(--c) stroke-2" cx="6" cy="6" r="4" />{/if}
          </svg>
          {phaseName[phase ?? "none"]}
        </li>
      {/each}
    </ul>
  {/if}
  <div class="relative" bind:clientWidth={width}>
    <!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
    <svg
      class="block h-auto w-full touch-pan-y text-[12px] select-none focus-visible:outline-offset-4"
      viewBox="0 0 {W} {H}"
      width={W}
      height={H}
      role="group"
      aria-label="{label}. {T.calibrate.readings(points.length)}. {T.calibrate.plot_keys}"
      tabindex="0"
      onpointermove={pick}
      onpointerup={pick}
      onpointerleave={(e) => e.pointerType === "mouse" && (cursor = null)}
      onkeydown={onKey}
      onblur={() => (cursor = null)}
    >
      {#each yTicks as v (v)}
        <line class={["stroke-1", Math.abs(v) < 1e-9 ? "stroke-axis" : "stroke-line"]} x1={M.left} x2={W - M.right} y1={y(v)} y2={y(v)} />
        <text class="fill-muted" x={M.left - 8} y={y(v) + 4} text-anchor="end">{v > 0 && kind === "time" ? "+" : ""}{permille(v)}</text>
      {/each}
      {#each xTicks as t (t.v)}
        <text class="fill-muted" x={x(t.v)} y={H - M.bottom + 20} text-anchor="middle">{t.label}</text>
      {/each}
      {#if kind === "scatter"}
        <!-- where the estimate and the measurement would agree -->
        <line class="stroke-secondary stroke-1 [stroke-dasharray:4_4]" x1={x(0)} y1={y(0)} x2={x(extent.y1)} y2={y(extent.y1)} />
        <text class="fill-secondary" x={x(extent.y1) - 4} y={y(extent.y1) + 14} text-anchor="end">{T.calibrate.plot_identity}</text>
        <text class="fill-muted" x={W - M.right} y={H - M.bottom - 6} text-anchor="end">{T.calibrate.plot_x}</text>
        <text class="fill-muted" x={M.left + 6} y={M.top + 10}>{T.calibrate.plot_y}</text>
      {/if}

      {#each points as p, i (p.key)}
        {@const cx = x(p.x)}
        {@const cy = y(p.y)}
        {@const r = cursor === i ? 7 : 5}
        <g in:drop={{ duration: DROP_MS * motion }}>
          <!-- the landing ring: invisible but for its intro -->
          <circle class="origin-center fill-none stroke-(--c) stroke-2 opacity-0 [transform-box:fill-box]" {cx} {cy} r="6" in:ripple={{ delay: DROP_MS * 0.36 * motion, duration: 700 * motion }} />
          {#if p.phase === "absorption"}
            <rect class={["fill-(--c)", ring]} x={cx - r} y={cy - r} width={2 * r} height={2 * r} rx="1.5" />
          {:else if p.phase === "elimination"}
            <circle class={["fill-(--c)", ring]} {cx} {cy} {r} />
          {:else}
            <circle class="fill-surface-1 stroke-(--c) stroke-2" {cx} {cy} r={r - 1} />
          {/if}
        </g>
      {/each}
      <rect class="fill-transparent" x={M.left} y={M.top} width={W - M.left - M.right} height={H - M.top - M.bottom} />
    </svg>

    {#if shown}
      <div
        class="pointer-events-none absolute max-w-[90vw] -translate-x-1/2 rounded-lg border border-line bg-surface-1 px-2.5 py-1.5 text-[0.85rem] whitespace-nowrap shadow-[0_2px_8px_rgb(0_0_0/12%)]"
        style:left="{tipLeft}px"
        style:top="{tipTop}px"
        role="status"
      >
        {#each shown.lines as line, i (i)}
          <div class={i === 0 ? "text-[0.78rem] text-secondary" : ""}>{line}</div>
        {/each}
      </div>
    {/if}
  </div>
</figure>
