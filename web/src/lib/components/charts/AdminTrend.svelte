<script lang="ts">
  // One count over time on the admin page, in steps of an hour, day, week or month (Helsinki time): a
  // line, or stacked columns when it is made of several parts. Dragging over it zooms in.
  import type { AdminTrendStep } from "#shared/api.ts";
  import { seriesColor } from "#shared/colors.ts";
  import { TIME_ZONE } from "#core/format.ts";
  import { fill, intlLocale, T } from "#lib/i18n.svelte.ts";

  let {
    label,
    step,
    at,
    end,
    parts,
    average = false,
    level = false,
    onzoom,
  }: {
    /** What is counted, without the step: "Uusia ryhmiä". */
    label: string;
    step: AdminTrendStep;
    /** When each step starts, and when the last one ends. */
    at: number[];
    end: number;
    /** One value per step. Several parts are stacked, and named in a legend. */
    parts: { name?: string; values: number[] }[];
    /** The values are averages per day, which can't be added up. */
    average?: boolean;
    /** The values are how things stood as each step ended: neither per step nor added up. Also counts of people
        who are in several steps: say the step in `label`. */
    level?: boolean;
    /** The times dragged over, whole steps. */
    onzoom?: (from: number, to: number) => void;
  } = $props();

  const W = 640;
  const H = 220;
  const M = { top: 16, right: 12, bottom: 34, left: 42 };
  /** Less than this (px) is a click, not a drag. */
  const DRAG = 6;
  const n = $derived(new Intl.NumberFormat(intlLocale(), { maximumFractionDigits: 1 }));
  const stacked = $derived(parts.length > 1);
  const values = $derived(at.map((_, i) => parts.reduce((sum, part) => sum + (part.values[i] ?? 0), 0)));
  const total = (list: number[]) => list.reduce((sum, value) => sum + value, 0);
  const title = $derived(level ? label : average ? `${label} ${T.admin.trend.per.day}${step === "week" || step === "month" ? `, ${T.admin.trend.average}` : ""}` : `${label} ${T.admin.trend.per[step]}`);

  const format = (options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(intlLocale(), { ...options, timeZone: TIME_ZONE });
  const DATE = { day: "numeric", month: "numeric", year: "numeric" } as const;
  const tick = $derived(format({ hour: { day: "numeric", month: "numeric", hour: "2-digit" }, day: { day: "numeric", month: "numeric" }, week: DATE, month: { month: "numeric", year: "numeric" } }[step] as Intl.DateTimeFormatOptions));
  const full = $derived(format({ hour: { ...DATE, hour: "2-digit", minute: "2-digit" }, day: { ...DATE, weekday: "short" }, week: DATE, month: { month: "long", year: "numeric" } }[step] as Intl.DateTimeFormatOptions));
  const endOf = (i: number) => at[i + 1] ?? end;
  const name = (i: number) => (step === "week" ? full.formatRange(at[i]!, endOf(i) - 1) : full.format(at[i]!));

  const maximum = $derived(Math.max(4, ...values));
  const yMax = $derived(Math.ceil(maximum / 4) * 4);
  const plotWidth = W - M.left - M.right;
  const slot = $derived(plotWidth / Math.max(1, at.length));
  const barWidth = $derived(slot * 0.7);
  // A column stands in the middle of its slot, a line runs from edge to edge.
  const x = (i: number) => (stacked || at.length === 1 ? M.left + (i + 0.5) * slot : M.left + (i / (at.length - 1)) * plotWidth);
  const y = (value: number) => H - M.bottom - (value / yMax) * (H - M.top - M.bottom);
  const path = $derived(values.map((value, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(value).toFixed(1)}`).join(" "));
  const columns = $derived(
    stacked
      ? at.flatMap((_, i) => {
          let below = 0;
          return parts.flatMap((part, p) => {
            const value = part.values[i] ?? 0;
            if (!value) return [];
            const top = y(below + value);
            const height = y(below) - top;
            below += value;
            return [{ i, p, top, height }];
          });
        })
      : [],
  );
  /** "Telegram 2 · Discord 1": the parts that aren't zero. */
  const made = (i: number) =>
    stacked ? parts.flatMap((part) => (part.values[i] ? [`${part.name} ${n.format(part.values[i])}`] : [])).join(" · ") : "";

  const ticks = $derived([...new Set([0, 0.25, 0.5, 0.75, 1].map((share) => Math.round(share * (at.length - 1))))].map((i, k, all) => ({
    x: x(i),
    label: tick.format(at[i]!),
    anchor: all.length === 1 ? "middle" : k === 0 ? "start" : k === all.length - 1 ? "end" : "middle",
  })));
  const summary = $derived(fill(T.admin.trend.summary, { label: title, from: name(0), to: name(at.length - 1), max: n.format(Math.max(0, ...values)) }));

  // As Chart.svelte (/kuvaaja): a mouse shows the point under it, a finger's pick stays after lifting
  // until a tap elsewhere, and a scroll taking the gesture over hides it. A mouse or pen held down
  // marks a stretch to zoom into; a finger reads the values, and zooms with the range's buttons.
  let plot: SVGSVGElement | undefined = $state();
  let hovered = $state<number | null>(null);
  let drag = $state<{ from: number; x: number; far: boolean } | null>(null);
  const shown = $derived(hovered !== null && hovered < at.length ? hovered : null);
  const marked = $derived(drag?.far && shown !== null ? { first: Math.min(drag.from, shown), last: Math.max(drag.from, shown) } : null);
  const edge = (i: number, side: -1 | 1) => Math.max(M.left, Math.min(W - M.right, x(i) + (side * (stacked || at.length === 1 ? slot : plotWidth / (at.length - 1))) / 2));

  /** The step nearest the pointer, sideways. */
  function nearest(event: PointerEvent & { currentTarget: SVGSVGElement }): number {
    const box = event.currentTarget.getBoundingClientRect();
    const share = (((event.clientX - box.left) / box.width) * W - M.left) / plotWidth;
    return Math.max(0, Math.min(at.length - 1, stacked ? Math.floor(share * at.length) : Math.round(share * (at.length - 1))));
  }
  function onMove(event: PointerEvent & { currentTarget: SVGSVGElement }) {
    hovered = nearest(event);
    if (drag && !drag.far && Math.abs(event.clientX - drag.x) > DRAG) drag = { ...drag, far: true };
  }
  function onDown(event: PointerEvent & { currentTarget: SVGSVGElement }) {
    if (!onzoom || event.pointerType === "touch" || event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    drag = { from: nearest(event), x: event.clientX, far: false };
  }
  function onUp(event: PointerEvent & { currentTarget: SVGSVGElement }) {
    onMove(event);
    const chosen = marked;
    drag = null;
    if (chosen) onzoom?.(at[chosen.first]!, endOf(chosen.last));
  }
  function onWindowDown(event: PointerEvent) {
    if (!plot?.contains(event.target as Node)) hovered = null;
  }
  let listed = $state(false);
</script>

<svelte:window onpointerdown={onWindowDown} onkeydown={(event) => event.key === "Escape" && (drag = null)} />

<figure class="m-0 min-w-0" style:--c-light={seriesColor(0, "light")} style:--c-dark={seriesColor(0, "dark")}>
  <figcaption class="mb-1.5 flex flex-wrap items-baseline justify-between gap-x-3 text-sm font-medium">
    {title}
    {#if !average && !level}<span class="text-xs font-normal text-secondary tabular-nums">{fill(T.admin.trend.total, { n: n.format(total(values)) })}</span>{/if}
  </figcaption>
  {#if stacked}
    <ul class="mb-1.5 flex flex-wrap gap-x-4 gap-y-1 text-xs text-secondary">
      {#each parts as part, p (p)}
        <li class="flex items-center gap-1.5" style:--c-light={seriesColor(p, "light")} style:--c-dark={seriesColor(p, "dark")}>
          <svg class="series size-2.5" viewBox="0 0 10 10" aria-hidden="true"><rect class="fill-(--c)" width="10" height="10" rx="2" /></svg>
          {part.name}{#if !level}{" "}<span class="tabular-nums">{n.format(total(part.values))}</span>{/if}
        </li>
      {/each}
    </ul>
  {/if}
  <div class="relative">
    <!-- one handler for the whole chart, not an element per point: there may be a hundred -->
    <svg
      bind:this={plot}
      class={["block h-auto w-full touch-pan-y text-xs select-none", onzoom && "cursor-crosshair"]}
      viewBox="0 0 {W} {H}"
      role="img"
      aria-label={summary}
      onpointerdown={onDown}
      onpointermove={onMove}
      onpointerup={onUp}
      onpointerleave={(event) => event.pointerType === "mouse" && !drag && (hovered = null)}
      onpointercancel={() => (hovered = drag = null)}
    >
      {#each [0, yMax / 2, yMax] as value (value)}
        <line class={["stroke-1", value === 0 ? "stroke-axis" : "stroke-line"]} x1={M.left} x2={W - M.right} y1={y(value)} y2={y(value)} />
        <text class="fill-muted" x={M.left - 7} y={y(value) + 4} text-anchor="end">{n.format(value)}</text>
      {/each}
      {#if stacked}
        {#each columns as c (`${c.i}:${c.p}`)}
          <rect
            class="series fill-(--c)"
            style:--c-light={seriesColor(c.p, "light")}
            style:--c-dark={seriesColor(c.p, "dark")}
            x={x(c.i) - barWidth / 2}
            y={c.top}
            width={barWidth}
            height={Math.max(1, c.height - 1)}
          />
        {/each}
      {:else}
        <path d={`${path} L${x(at.length - 1)},${H - M.bottom} L${x(0)},${H - M.bottom} Z`} class="series fill-(--c) opacity-10" />
        <path d={path} class="series fill-none stroke-(--c) stroke-2 [stroke-linecap:round] [stroke-linejoin:round]" />
        {#if at.length === 1}<circle class="series fill-(--c)" cx={x(0)} cy={y(values[0]!)} r="3" />{/if}
      {/if}
      {#if marked}
        <rect class="fill-secondary opacity-20" x={edge(marked.first, -1)} y={M.top} width={edge(marked.last, 1) - edge(marked.first, -1)} height={H - M.top - M.bottom} />
      {/if}
      {#if shown !== null}
        <line class="stroke-secondary stroke-1" x1={x(shown)} x2={x(shown)} y1={M.top} y2={H - M.bottom} />
        {#if !stacked}<circle class="series fill-surface-1 stroke-(--c) stroke-2" cx={x(shown)} cy={y(values[shown]!)} r="4" />{/if}
      {/if}
      <rect class="fill-transparent" x={M.left} y={M.top} width={plotWidth} height={H - M.top - M.bottom} />
      {#each ticks as t, k (k)}
        <text class="fill-muted" x={t.x} y={H - 10} text-anchor={t.anchor}>{t.label}</text>
      {/each}
    </svg>
    {#if shown !== null}
      <div
        class="pointer-events-none absolute top-0 z-10 -translate-x-1/2 rounded-sm border border-line bg-surface-1 px-2 py-1 text-xs whitespace-nowrap shadow-[0_2px_8px_rgb(0_0_0/12%)]"
        style:left={`clamp(6.5rem, ${(x(shown) / W) * 100}%, calc(100% - 6.5rem))`}
        aria-hidden="true"
      >
        {#if marked}
          {name(marked.first)} – {name(marked.last)}
        {:else}
          {name(shown)}
          <strong class="ml-2 tabular-nums">{n.format(values[shown]!)}</strong>
          {#if made(shown)}<div>{made(shown)}</div>{/if}
        {/if}
      </div>
    {/if}
  </div>
  <!-- the list is made only when opened -->
  <details class="mt-1 text-xs text-secondary" bind:open={listed}>
    <summary>{T.admin.trend.show_values}</summary>
    {#if listed}
      <ul class="mt-1 grid max-h-60 grid-cols-1 gap-x-4 overflow-y-auto min-[24rem]:grid-cols-2">
        {#each at as start, i (start)}
          <li class="flex justify-between gap-2">
            <time datetime={new Date(start).toISOString()}>{name(i)}</time>
            <span class="text-right tabular-nums">{n.format(values[i]!)}{#if made(i)}<span class="block">{made(i)}</span>{/if}</span>
          </li>
        {/each}
      </ul>
    {/if}
  </details>
</figure>
