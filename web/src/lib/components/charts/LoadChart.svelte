<script lang="ts" module>
  export interface LoadPoint {
    at: number;
    /** null: nothing to measure then, or the bot was down. */
    value: number | null;
  }
</script>

<script lang="ts">
  // One of the server's numbers over the last hours or days (the admin page's Palvelin tab): one line on
  // a time axis, broken where there was nothing to measure, with the limit it shouldn't pass and the
  // restarts. Drawn as AdminTrend.svelte, whose points are whole days or hours.
  import { seriesColor } from "#shared/colors.ts";
  import { clock } from "#lib/format.ts";
  import { fill, intlLocale, T } from "#lib/i18n.svelte.ts";

  let {
    label,
    points,
    from,
    to,
    everyMs,
    unit = "",
    limit,
    restarts = [],
  }: { label: string; points: LoadPoint[]; from: number; to: number; everyMs: number; unit?: string; limit?: number; restarts?: number[] } = $props();

  const W = 640;
  const H = 200;
  const M = { top: 14, right: 12, bottom: 30, left: 52 };
  const n = $derived(new Intl.NumberFormat(intlLocale(), { maximumFractionDigits: 1 }));
  const withUnit = (value: number) => `${n.format(value)}${unit ? ` ${unit}` : ""}`;
  const light = seriesColor(0, "light");
  const dark = seriesColor(0, "dark");

  const measured = $derived(points.filter((p): p is { at: number; value: number } => p.value !== null));
  const maximum = $derived(Math.max(0, ...measured.map((p) => p.value)));
  /** Round steps, two of them; the limit is in the picture once the line gets near it. */
  const top = $derived.by(() => {
    // counts (no unit) never get half steps
    const highest = Math.max(unit ? 1 : 2, maximum, limit !== undefined && maximum > limit / 2 ? limit : 0);
    const size = 10 ** Math.floor(Math.log10(highest / 2));
    return 2 * size * ([1, 2, 2.5, 5, 10].find((step) => 2 * step * size >= highest) ?? 10);
  });
  const x = (at: number) => M.left + ((at - from) / Math.max(1, to - from)) * (W - M.left - M.right);
  const y = (value: number) => H - M.bottom - (value / top) * (H - M.top - M.bottom);
  const path = $derived.by(() => {
    let d = "";
    let before: number | null = null;
    for (const p of points) {
      if (p.value === null) {
        before = null;
        continue;
      }
      const spot = `${x(p.at).toFixed(1)},${y(p.value).toFixed(1)}`;
      d += before !== null && p.at - before < 2 * everyMs ? `L${spot}` : `M${spot}`;
      before = p.at;
    }
    return d;
  });

  /** Measured, but with nothing to draw a line to. */
  const alone = $derived(measured.filter((p, i) => !(p.at - (measured[i - 1]?.at ?? -Infinity) < 2 * everyMs) && !((measured[i + 1]?.at ?? Infinity) - p.at < 2 * everyMs)));

  let plot: SVGSVGElement | undefined = $state();
  let picked = $state<number | null>(null);
  const shown = $derived(picked === null ? null : (measured[picked] ?? null));
  function hover(event: PointerEvent & { currentTarget: SVGSVGElement }) {
    if (!measured.length) return;
    const box = event.currentTarget.getBoundingClientRect();
    const at = from + ((((event.clientX - box.left) / box.width) * W - M.left) / (W - M.left - M.right)) * (to - from);
    let nearest = 0;
    for (let i = 1; i < measured.length; i += 1) if (Math.abs(measured[i]!.at - at) < Math.abs(measured[nearest]!.at - at)) nearest = i;
    picked = nearest;
  }
  function onWindowDown(event: PointerEvent) {
    if (!plot?.contains(event.target as Node)) picked = null;
  }
  const moment = (at: number) => `${new Date(at).toLocaleDateString(intlLocale(), { day: "numeric", month: "numeric" })} ${clock(at)}`;
  let listed = $state(false);
</script>

<svelte:window onpointerdown={onWindowDown} />

<figure class="m-0 min-w-0" style:--c-light={light} style:--c-dark={dark}>
  <figcaption class="mb-1.5 flex flex-wrap items-baseline justify-between gap-x-3 text-sm font-medium">
    {label}
    {#if limit !== undefined}<span class="text-xs font-normal text-muted">{fill(T.admin.server.limit, { limit: withUnit(limit) })}</span>{/if}
  </figcaption>
  {#if measured.length === 0}
    <p class="m-0 grid h-24 place-items-center rounded-sm bg-surface-2 text-sm text-muted">{T.admin.server.none}</p>
  {:else}
    <div class="relative">
      <svg
        bind:this={plot}
        class="block h-auto w-full touch-pan-y text-xs"
        viewBox="0 0 {W} {H}"
        role="img"
        aria-label={fill(T.admin.server.summary, { label, max: withUnit(maximum) })}
        onpointermove={hover}
        onpointerup={hover}
        onpointerleave={(event) => event.pointerType === "mouse" && (picked = null)}
        onpointercancel={() => (picked = null)}
      >
        {#each [0, top / 2, top] as value (value)}
          <line class={["stroke-1", value === 0 ? "stroke-axis" : "stroke-line"]} x1={M.left} x2={W - M.right} y1={y(value)} y2={y(value)} />
          <text class="fill-muted" x={M.left - 7} y={y(value) + 4} text-anchor="end">{n.format(value)}</text>
        {/each}
        {#each restarts as at (at)}
          <line class="stroke-muted stroke-1 [stroke-dasharray:2_4]" x1={x(at)} x2={x(at)} y1={M.top} y2={H - M.bottom} />
        {/each}
        {#if limit !== undefined && limit <= top}
          <line class="stroke-danger stroke-1 [stroke-dasharray:6_4]" x1={M.left} x2={W - M.right} y1={y(limit)} y2={y(limit)} />
        {/if}
        <path d={path} class="series fill-none stroke-(--c) stroke-2 [stroke-linecap:round] [stroke-linejoin:round]" />
        {#each alone as p (p.at)}
          <circle class="series fill-(--c)" cx={x(p.at)} cy={y(p.value)} r="3" />
        {/each}
        {#if shown}
          <line class="stroke-secondary stroke-1" x1={x(shown.at)} x2={x(shown.at)} y1={M.top} y2={H - M.bottom} />
          <circle class="series fill-surface-1 stroke-(--c) stroke-2" cx={x(shown.at)} cy={y(shown.value)} r="4" />
        {/if}
        <rect class="fill-transparent" x={M.left} y={M.top} width={W - M.left - M.right} height={H - M.top - M.bottom} />
        <text class="fill-muted" x={M.left} y={H - 8}>{moment(from)}</text>
        <text class="fill-muted" x={(M.left + W - M.right) / 2} y={H - 8} text-anchor="middle">{moment((from + to) / 2)}</text>
        <text class="fill-muted" x={W - M.right} y={H - 8} text-anchor="end">{moment(to)}</text>
      </svg>
      {#if shown}
        <div
          class="pointer-events-none absolute top-0 z-10 -translate-x-1/2 rounded-sm border border-line bg-surface-1 px-2 py-1 text-xs whitespace-nowrap shadow-[0_2px_8px_rgb(0_0_0/12%)]"
          style:left={`clamp(5.5rem, ${(x(shown.at) / W) * 100}%, calc(100% - 5.5rem))`}
          aria-hidden="true"
        >
          {moment(shown.at)} <strong class="ml-2 tabular-nums">{withUnit(shown.value)}</strong>
        </div>
      {/if}
    </div>
    <!-- the list is made only when opened: there are over 400 values in three days, and many charts -->
    <details class="mt-1 text-xs text-secondary" bind:open={listed}>
      <summary>{T.admin.server.values}</summary>
      {#if listed}
        <ul class="mt-1 grid max-h-60 grid-cols-2 gap-x-4 overflow-y-auto sm:grid-cols-3">
          {#each measured as p (p.at)}
            <li class="flex justify-between gap-2"><time datetime={new Date(p.at).toISOString()}>{moment(p.at)}</time><span class="tabular-nums">{withUnit(p.value)}</span></li>
          {/each}
        </ul>
      {/if}
    </details>
  {/if}
</figure>
