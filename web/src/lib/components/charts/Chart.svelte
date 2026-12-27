<script lang="ts">
  // Estimated permilles over time, drawn from the API's JSON (the same numbers as the bot's
  // /kuvaaja picture). Past solid, forecast dashed on a light wash, a "nyt" marker, hairline grid
  // and one y axis. Identity is never colour alone: everyone is in the legend with their current
  // value, and when at most four people are still above zero, they also get direct labels at the
  // "now" dot (those back at zero don't, so their names don't crowd the axis). In a big group every
  // line is drawn, but only the first names and one's own are listed (#lib/ui/shortlist.ts).
  //
  // Colours: each line's slot gives a light and a dark colour (shared/colors.ts, the same ones
  // /kuvaaja draws with), set as --c-light and --c-dark from script (CSSOM, which the page's
  // Content-Security-Policy allows; the app renders only in the browser, so there are no inline
  // style attributes), and the `series` class picks one by theme (app.css).
  import { untrack } from "svelte";
  import { fill as fillIn, T } from "#lib/i18n.svelte.ts";
  import { flip } from "svelte/animate";
  import { fade, slide } from "svelte/transition";
  import type { ChartData } from "#shared/api.ts";
  import { seriesColor } from "#shared/colors.ts";
  import { clock, permille } from "#lib/format.ts";
  import { haptic } from "#lib/app/miniapp.ts";
  import { GLIDE_MAX, GLIDE_MS, rankWatcher, REORDER_MS, reducedMotion } from "#lib/ui/motion.ts";
  import { PEOPLE_SHOWN, shortlist } from "#lib/ui/shortlist.ts";

  let {
    data,
    big = false,
    legend = true,
    fill = false,
    scale = 1,
    mouseIdle = false,
    animate = false,
    onCard = false,
    mine,
  }: {
    data: ChartData;
    big?: boolean;
    /** The names-and-values list above the plot. */
    legend?: boolean;
    /** The plot takes the height its container gives it (the event screen's embed view). */
    fill?: boolean;
    /** Text, margins, lines and dots grow by this (the event screen on a big display). */
    scale?: number;
    /** The mouse has stopped and the page hid its pointer: the moment it hovers is hidden too. */
    mouseIdle?: boolean;
    /** New data glides in from what is shown instead of jumping (the event screens, which update live). */
    animate?: boolean;
    /** Drawn on the event screen's or Cast's card: its dark line colours (shared/colors.ts). */
    onCard?: boolean;
    /** The viewer's own line (its id), listed also when it is far from the top of a big group. */
    mine?: string;
  } = $props();

  const HOUR = 3_600_000;
  const EPS = 0.005;

  let width = $state(640);
  let viewportHeight = $state(900);
  let plotHeight = $state(0);
  const W = $derived(Math.max(width, 300));
  // The big (event screen) chart fills what the window leaves below the heading and legend; a
  // filling one is exactly as tall as its box.
  const H = $derived(
    fill
      ? Math.max(Math.floor(plotHeight), 160)
      : big
        ? Math.min(Math.max(viewportHeight - 300, 300), 640)
        : Math.round(Math.min(Math.max(W * 0.5, 280), 460)),
  );
  const k = $derived(scale);
  const M = $derived({ top: 18 * k, right: 16 * k, bottom: 30 * k, left: 44 * k });

  const floorHour = (t: number) => t - (t % HOUR);
  const ceilHour = (t: number) => (t % HOUR === 0 ? t : floorHour(t) + HOUR);

  type View = { start: number; end: number };
  function viewOf(d: ChartData): View {
    const times = d.lines.flatMap((l) => l.points.filter((p) => p[1] > EPS).map((p) => p[0]));
    if (times.length === 0) return { start: d.now - 6 * HOUR, end: d.now + 2 * HOUR };
    let start = Math.max(d.from, floorHour(Math.min(...times) - HOUR));
    const tail = Math.max(...times) + 30 * 60_000;
    let end = Math.min(d.to, ceilHour(d.history ? tail : Math.max(tail, d.now + 2 * HOUR)));
    if (end - start < 6 * HOUR) start = Math.max(d.from, end - 6 * HOUR);
    if (end - start < 6 * HOUR) end = Math.min(d.to, start + 6 * HOUR);
    return { start, end };
  }

  // What the data asks for. The grid step follows it straight away; the rest may be a frame of the
  // glide towards it (below).
  const targetView = $derived(viewOf(data));
  const yStep = $derived.by(() => {
    const raw = Math.max(0.5, ...data.lines.map((l) => l.peak)) * 1.08;
    return [0.1, 0.2, 0.25, 0.5, 1, 2].find((s) => raw / s <= 6) ?? 5;
  });
  const targetYMax = $derived(Math.ceil((Math.max(0.5, ...data.lines.map((l) => l.peak)) * 1.08) / yStep) * yStep);

  // ---------- gliding to new data (animate) ----------
  // Each person's new line is drawn at its own times with values blended from the old line (read
  // between its points), so the curve reshapes in place while the "now" marker, the forecast's wash,
  // the time axis and the top of the scale slide to where they belong. Someone new rises from zero;
  // someone gone just goes. Plain numbers on requestAnimationFrame, so the Chromecast's old Chromium
  // manages it too. Reduced motion, and the first data, are drawn as they are.
  // A big group's new data is drawn at once: with that many lines a frame takes too long to glide.
  // Raw state: a deep $state would wrap every point of every line in a proxy, on every frame.
  type Frame = { data: ChartData; view: View; yMax: number };
  const glides = $derived(animate && data.lines.length <= GLIDE_MAX);
  let frame = $state.raw<Frame | null>(null);
  let settled: Frame | null = null; // what was on screen when no glide was running

  const lerp = (a: number, b: number, e: number) => a + (b - a) * e;
  const ease = (p: number) => (p < 0.5 ? 4 * p * p * p : 1 - (-2 * p + 2) ** 3 / 2);
  /** The line's value at `t`, read between its points (its end values beyond them). */
  function valueBetween(points: [number, number][], t: number): number {
    if (points.length === 0) return 0;
    if (t <= points[0]![0]) return points[0]![1];
    if (t >= points[points.length - 1]![0]) return points[points.length - 1]![1];
    let lo = 0;
    let hi = points.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (points[mid]![0] <= t) lo = mid;
      else hi = mid;
    }
    const [t0, v0] = points[lo]!;
    const [t1, v1] = points[hi]!;
    return t1 === t0 ? v1 : v0 + ((v1 - v0) * (t - t0)) / (t1 - t0);
  }
  function blend(a: Frame, b: Frame, e: number): Frame {
    const old = new Map(a.data.lines.map((l) => [l.id, l]));
    const now = lerp(a.data.now, b.data.now, e);
    const lines = b.data.lines.map((l) => {
      const o = old.get(l.id);
      const points = l.points.map(([t, v]): [number, number] => [t, lerp(o ? valueBetween(o.points, t) : 0, v, e)]);
      // The new data's points are the quarter hours and its own "now", but this frame's "now" is
      // between the old one and that: give the line a point there, on the line, so the past and the
      // forecast meet at it and the dot slides along the line as the chart steps forward (a polyline,
      // so reading between its points is exactly where it is drawn).
      const current = valueBetween(points, now);
      const at = points.findIndex(([t]) => t >= now);
      if (at === -1) points.push([now, current]);
      else if (points[at]![0] === now) points[at] = [now, current];
      else points.splice(at, 0, [now, current]);
      return { ...l, points, current, peak: lerp(o?.peak ?? 0, l.peak, e) };
    });
    return {
      data: { ...b.data, now, lines },
      view: { start: lerp(a.view.start, b.view.start, e), end: lerp(a.view.end, b.view.end, e) },
      yMax: lerp(a.yMax, b.yMax, e),
    };
  }

  $effect(() => {
    const target: Frame = { data, view: targetView, yMax: targetYMax };
    // From wherever the picture is now: mid-glide, from the frame on screen.
    const from = untrack(() => frame) ?? settled;
    settled = target;
    if (!glides || !from || from.data === data || !!data.history !== !!from.data.history || reducedMotion()) {
      frame = null;
      return;
    }
    const t0 = performance.now();
    let raf = 0;
    const step = (t: number) => {
      const p = (t - t0) / GLIDE_MS;
      if (p >= 1) {
        frame = null;
        return;
      }
      frame = blend(from, target, ease(Math.max(0, p)));
      raf = requestAnimationFrame(step);
    };
    frame = blend(from, target, 0);
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  });

  /** What is drawn: the data itself, or a frame of the glide to it. */
  const shown = $derived(frame?.data ?? data);
  const lines = $derived(shown.lines);
  // The legend's entries slide to their new places when the order (by peak) changes, and a new
  // person's fades in; their values count along with the chart, as they come from the frame.
  const reorderMs = $derived(animate && !reducedMotion() ? REORDER_MS : 0);
  // The legend's list follows the data, not each frame of the glide: a list rebuilt every frame
  // would restart (so cancel) the entries' slide. Only the values are read from the frame.
  // A display has no button for the rest, and room for more names.
  const SHOWN_BIG = 30;
  let allNames = $state(false);
  const isMine = (l: { id: string }) => l.id === mine;
  const listed = $derived(allNames ? data.lines : shortlist(data.lines, isMine, big ? SHOWN_BIG : PEOPLE_SHOWN));
  const unlisted = $derived(data.lines.length - listed.length);
  const legendItems = $derived(listed.map((l) => ({ id: l.id, name: l.name, light: seriesColor(l.slot, "light"), dark: seriesColor(l.slot, onCard ? "card" : "dark") })));
  const shownCurrent = $derived(new Map(lines.map((l) => [l.id, l.current])));
  // In one row, an entry moving forward passes through the others: on a live screen it passes over
  // them on the page's colour (none in a transparent embed). Only it gets the colour: on every entry,
  // the others' backgrounds would clip each other's last letters as they shift.
  const watchLegend = rankWatcher();
  const legendRisers = $derived(watchLegend(legendItems.map((l) => l.id)));
  const view = $derived(frame?.view ?? targetView);
  const yMax = $derived(frame?.yMax ?? targetYMax);
  // Mid-glide the top of the scale is between steps: no tick above it.
  const yTicks = $derived(Array.from({ length: Math.floor(yMax / yStep + 1e-6) + 1 }, (_, i) => +(i * yStep).toFixed(2)));

  const x = (t: number) => M.left + ((t - view.start) / (view.end - view.start)) * (W - M.left - M.right);
  const y = (v: number) => H - M.bottom - (v / yMax) * (H - M.top - M.bottom);
  const nowX = $derived(x(shown.now));

  const hourTicks = $derived.by(() => {
    const spanH = (view.end - view.start) / HOUR;
    const step = [1, 2, 3, 4, 6].find((s) => spanH / s <= (W - M.left - M.right) / (44 * k)) ?? 6;
    const out: { t: number; label: string }[] = [];
    for (let t = ceilHour(view.start); t <= view.end; t += HOUR) {
      const h = new Date(t).getHours();
      if (h % step === 0) out.push({ t, label: String(h) });
    }
    return out;
  });

  /** Drops the flat zero runs at both ends (keeping one zero point) so lines don't pile up on the axis. */
  function trimmed(points: [number, number][]): [number, number][] {
    const inView = points.filter((p) => p[0] >= view.start && p[0] <= view.end);
    const first = inView.findIndex((p) => p[1] > EPS);
    if (first === -1) return [];
    let last = inView.length - 1;
    while (inView[last]![1] <= EPS) last -= 1;
    return inView.slice(Math.max(0, first - 1), Math.min(inView.length, last + 2));
  }

  const drawn = $derived.by(() => {
    // The scales once, as plain numbers: x() and y() read the state behind them for every point.
    const x0 = x(view.start);
    const xPerMs = (x(view.end) - x0) / (view.end - view.start);
    const y0 = y(0);
    const yPer = y(1) - y0;
    const tenth = (n: number) => Math.round(n * 10) / 10;
    const path = (pts: [number, number][]) => {
      let d = "";
      for (const [t, v] of pts) d += `${d ? " L" : "M"}${tenth(x0 + (t - view.start) * xPerMs)},${tenth(y0 + v * yPer)}`;
      return d;
    };
    const now = shown.now;
    return lines.map((l) => {
      const pts = trimmed(l.points);
      const past = pts.filter((p) => p[0] <= now);
      const future = pts.filter((p) => p[0] >= now);
      return {
        line: l,
        light: seriesColor(l.slot, "light"),
        dark: seriesColor(l.slot, onCard ? "card" : "dark"),
        past: path(past),
        future: path(future),
        hasPast: past.length > 1,
        hasFuture: future.length > 1,
      };
    });
  });

  // Direct labels at the "now" dot (up to four people above zero), pushed apart with leader lines.
  // Someone back at zero keeps their line, dot and legend entry, but not a label.
  const labelled = $derived(drawn.filter((d) => d.line.current > EPS));
  const labels = $derived.by(() => {
    if (labelled.length === 0 || labelled.length > 4) return [];
    const items = labelled
      .map((d) => ({
        d,
        dotY: y(d.line.current),
        y: y(d.line.current) - 10 * k,
        text: lines.length === 1 ? `${permille(d.line.current)}‰` : `${truncate(d.line.name, 16)} ${permille(d.line.current)}‰`.trim(),
      }))
      .sort((a, b) => a.y - b.y);
    const gap = 17 * k;
    for (let i = 1; i < items.length; i++) items[i]!.y = Math.max(items[i]!.y, items[i - 1]!.y + gap);
    for (const it of items) it.y = Math.min(Math.max(it.y, M.top + 14 * k), H - M.bottom - 4 * k);
    for (let i = items.length - 2; i >= 0; i--) items[i]!.y = Math.min(items[i]!.y, items[i + 1]!.y - gap);
    const chars = Math.max(...items.map((i) => [...i.text].length));
    const toRight = nowX + 10 * k + chars * 7.4 * k <= W - M.right;
    return items.map((it) => ({ ...it, toRight, lx: toRight ? nowX + 10 * k : nowX - 10 * k }));
  });
  const lineClass = "fill-none stroke-(--c) [stroke-width:calc(2.5px*var(--k,1))] [stroke-linecap:round] [stroke-linejoin:round]";
  const dotClass = "fill-(--c) stroke-surface-1 [stroke-width:calc(2px*var(--k,1))]";
  const truncate = (s: string, n: number) => ([...s].length > n ? [...s].slice(0, n - 1).join("") + "…" : s);

  // ---------- hover / touch / keyboard ----------
  // A mouse shows the moment under it while hovering. A finger taps or drags sideways to pick a
  // moment, which stays after lifting (the finger no longer covers it) until a tap elsewhere; a
  // vertical swipe still scrolls the page (touch-action: pan-y), and the browser taking the
  // gesture over (pointercancel) hides it.
  const times = $derived(lines[0]?.points.map((p) => p[0]) ?? []);
  let cursor = $state<number | null>(null); // index into times
  const cursorT = $derived(cursor === null ? null : (times[cursor] ?? null));
  let plot: SVGSVGElement | undefined = $state();
  /** The moment shown was picked by hovering with a mouse (not a finger or the keyboard). */
  let byMouse = false;
  $effect(() => {
    if (mouseIdle && byMouse) cursor = null;
  });

  function nearest(px: number): number | null {
    let best: number | null = null;
    let bestD = Infinity;
    times.forEach((t, i) => {
      const d = Math.abs(x(t) - px);
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    });
    return best;
  }
  /**
   * A finger dragging along the curve feels each full hour and "now" go by, as a phone's own
   * charts tick at their points (the 15-minute points would buzz). Not for a mouse.
   */
  const ticks = (i: number | null) => i !== null && (times[i]! % 3_600_000 === 0 || times[i] === data.now);
  function pick(e: PointerEvent) {
    const r = (e.currentTarget as SVGElement).getBoundingClientRect();
    const was = cursor;
    cursor = nearest(((e.clientX - r.left) / r.width) * W);
    byMouse = e.pointerType === "mouse";
    if (!byMouse && was !== null && cursor !== was && ticks(cursor)) haptic("selection");
  }
  /** A tap: pointerup rather than pointerdown, so a scroll that starts on the chart shows nothing. */
  function onUp(e: PointerEvent) {
    if (e.pointerType !== "mouse") pick(e);
  }
  function onLeave(e: PointerEvent) {
    if (e.pointerType === "mouse") cursor = null;
  }
  /** A tap anywhere else hides a moment picked by touch. */
  function onWindowDown(e: PointerEvent) {
    if (cursor !== null && plot && !plot.contains(e.target as Node)) cursor = null;
  }
  function onKey(e: KeyboardEvent) {
    if (times.length === 0) return;
    byMouse = false;
    const now = times.indexOf(data.now);
    if (e.key === "ArrowLeft") cursor = Math.max(0, (cursor ?? now) - 1);
    else if (e.key === "ArrowRight") cursor = Math.min(times.length - 1, (cursor ?? now) + 1);
    else if (e.key === "Escape") cursor = null;
    else return;
    e.preventDefault();
  }
  const tipLeft = $derived(cursorT === null ? 0 : Math.min(Math.max(x(cursorT), 90), W - 90));
  /** Everyone at the picked moment, in the chart's order (the dots), and the names its box lists, highest first. */
  const picked = $derived.by(() => {
    const t = cursorT;
    return t === null ? [] : drawn.map((d) => ({ ...d, value: d.line.points.find((p) => p[0] === t)?.[1] ?? 0 }));
  });
  const pickedNames = $derived(shortlist([...picked].sort((a, b) => b.value - a.value), (d) => isMine(d.line)));
  /** "+ 988 others", when some aren't listed. */
  const others = (n: number) => fillIn(T.parts.chart.others, { n });
  let tableOpen = $state(false);
  const summary = $derived.by(() => {
    const names = shortlist(data.lines, isMine);
    const said = names.map((l) => (data.history ? fillIn(T.parts.chart.line_peak, { name: l.name, value: permille(l.peak) }) : fillIn(T.parts.chart.line_now, { name: l.name, value: permille(l.current) })));
    if (names.length < data.lines.length) said.push(others(data.lines.length - names.length));
    return said.join(", ");
  });
</script>

<svelte:window bind:innerHeight={viewportHeight} onpointerdown={onWindowDown} />

<!-- --k: the scale prop, for a big display -->
<figure class={["m-0", fill && "flex h-full flex-col"]} style:--k={k}>
  {#if legend && lines.length >= 1}
    <!-- a live screen's legend slides away or back (the event screen's board takes over its job) -->
    <ul
      transition:slide={{ duration: animate && !reducedMotion() ? REORDER_MS : 0 }}
      class={[
        "mb-2 flex flex-wrap",
        big ? "gap-x-[calc(1.6rem*var(--k,1))] gap-y-[calc(0.4rem*var(--k,1))] text-[calc(1.2rem*var(--k,1))]" : "gap-x-[1.1rem] gap-y-1 text-[0.9rem]",
      ]}
    >
      {#each legendItems as d (d.id)}
        <li
          class={[
            "flex items-center",
            big ? "gap-[calc(0.4rem*var(--k,1))]" : "gap-1.5",
            animate && legendRisers.has(d.id) && "relative z-10 bg-surface-1 [:root[data-bg=transparent]_&]:bg-transparent",
          ]}
          animate:flip={{ duration: reorderMs }}
          in:fade={{ duration: reorderMs }}
        >
          <svg
            class={["block flex-none series", big && "h-[calc(10px*var(--k,1))] w-[calc(22px*var(--k,1))]"]}
            style:--c-light={d.light} style:--c-dark={d.dark}
            width="22"
            height="10"
            viewBox="0 0 22 10"
            aria-hidden="true"
          >
            <line class="stroke-(--c) stroke-2 [stroke-linecap:round]" x1="1" x2="21" y1="5" y2="5" /><circle class="fill-(--c)" cx="11" cy="5" r="4" />
          </svg>
          <span>{d.name}</span>
          <span class="text-secondary">{permille(shownCurrent.get(d.id) ?? 0)}‰</span>
        </li>
      {/each}
      {#if !big && !fill && (unlisted > 0 || allNames)}
        <li>
          <button class="btn btn-ghost btn-sm" onclick={() => (allNames = !allNames)} aria-expanded={allNames}>
            {allNames ? T.parts.chart.show_less : fillIn(T.parts.chart.show_all, { n: data.lines.length })}
          </button>
        </li>
      {:else if unlisted > 0}
        <li class="text-secondary">{others(unlisted)}</li>
      {/if}
    </ul>
  {/if}

  <div class={["relative", fill && "min-h-0 flex-1 overflow-hidden"]} bind:clientWidth={width} bind:clientHeight={plotHeight}>
    <!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
    <svg
      bind:this={plot}
      class={["block h-auto w-full touch-pan-y touch-pinch-zoom select-none focus-visible:outline-offset-4 [-webkit-touch-callout:none]", big ? "text-[calc(15px*var(--k,1))]" : "text-[12px]"]}
      viewBox="0 0 {W} {H}"
      width={W}
      height={H}
      role="group"
      aria-label={fillIn(T.parts.chart.label, { summary })}
      tabindex="0"
      onpointermove={pick}
      onpointerup={onUp}
      onpointerleave={onLeave}
      onpointercancel={() => (cursor = null)}
      onkeydown={onKey}
      onblur={() => (cursor = null)}
    >
      {#if !data.history}
        <rect class="fill-surface-2 opacity-70" x={nowX} y={M.top} width={Math.max(0, W - M.right - nowX)} height={H - M.top - M.bottom} />
        <text class="fill-muted" x={W - M.right - 6 * k} y={M.top + 16 * k} text-anchor="end">{T.parts.chart.forecast}</text>
      {/if}

      {#each yTicks as v}
        <line class={["stroke-1", v === 0 ? "stroke-axis" : "stroke-line"]} x1={M.left} x2={W - M.right} y1={y(v)} y2={y(v)} />
        <text class="fill-muted" x={M.left - 8 * k} y={y(v) + 4 * k} text-anchor="end">{permille(v)}</text>
      {/each}
      {#each hourTicks as h}
        <line class="stroke-line stroke-1" x1={x(h.t)} x2={x(h.t)} y1={M.top} y2={H - M.bottom} />
        <text class="fill-muted" x={x(h.t)} y={H - M.bottom + 20 * k} text-anchor="middle">{h.label}</text>
      {/each}

      {#if !data.history}
        <line class="stroke-muted stroke-1" x1={nowX} x2={nowX} y1={M.top} y2={H - M.bottom} />
        <text class="fill-secondary" x={nowX} y={M.top - 5 * k} text-anchor="middle">{T.parts.chart.now}</text>
      {/if}

      {#each drawn as d (d.line.id)}
        {#if d.hasPast}<path class={[lineClass, "series"]} style:--c-light={d.light} style:--c-dark={d.dark} d={d.past} />{/if}
        {#if d.hasFuture}<path class={[lineClass, "series [stroke-dasharray:2_6]"]} style:--c-light={d.light} style:--c-dark={d.dark} d={d.future} />{/if}
      {/each}

      {#if cursorT !== null}
        <line class="stroke-secondary stroke-1" x1={x(cursorT)} x2={x(cursorT)} y1={M.top} y2={H - M.bottom} />
        {#each picked as d (d.line.id)}
          <circle class={[dotClass, "series"]} style:--c-light={d.light} style:--c-dark={d.dark} cx={x(cursorT)} cy={y(d.value)} r={4.5 * k} />
        {/each}
      {:else if !data.history}
        {#each drawn as d (d.line.id)}
          <circle class={[dotClass, "series"]} style:--c-light={d.light} style:--c-dark={d.dark} cx={nowX} cy={y(d.line.current)} r={4.5 * k} />
        {/each}
      {/if}

      {#if cursorT === null && !data.history}
        {#each labels as l (l.d.line.id)}
          {#if Math.abs(l.y - 4 * k - l.dotY) > 12 * k}
            <line class="stroke-muted stroke-1" x1={nowX} y1={l.dotY} x2={l.lx + (l.toRight ? -2 : 2) * k} y2={l.y - 4 * k} />
          {/if}
          <!-- labels are text-token ink with a surface halo, never the series colour -->
          <text
            class={[
              "fill-fg stroke-surface-1 [paint-order:stroke] [stroke-linejoin:round]",
              big ? "text-[calc(17px*var(--k,1))] [stroke-width:calc(4px*var(--k,1))]" : "stroke-4 text-[13px]",
              onCard && "max-[40rem]:text-[13px]", // a phone: the card leaves less room
            ]}
            x={l.lx}
            y={l.y}
            text-anchor={l.toRight ? "start" : "end"}>{l.text}</text
          >
        {/each}
      {/if}
      <!-- the pointer target covers the whole plot, not just the painted pixels -->
      <rect class="fill-transparent" x={M.left} y={M.top} width={W - M.left - M.right} height={H - M.top - M.bottom} />
    </svg>

    {#if cursorT !== null}
      <div
        class="pointer-events-none absolute top-0 max-w-[90vw] -translate-x-1/2 rounded-lg border border-line bg-surface-1 px-2.5 py-1.5 text-[0.85rem] whitespace-nowrap shadow-[0_2px_8px_rgb(0_0_0/12%)]"
        style:left="{tipLeft}px"
        role="status"
      >
        <div class="text-[0.78rem] text-secondary">{clock(cursorT)}{cursorT > data.now ? ` · ${T.parts.chart.forecast}` : ""}</div>
        {#each pickedNames as d (d.line.id)}
          <div class="flex items-center gap-1.5">
            <svg class="block flex-none series" style:--c-light={d.light} style:--c-dark={d.dark} width="14" height="8" viewBox="0 0 14 8" aria-hidden="true"
              ><line class="stroke-(--c) stroke-2 [stroke-linecap:round]" x1="0" x2="14" y1="4" y2="4" /></svg
            >
            <strong>{permille(d.value)}‰</strong>
            {#if lines.length > 1}<span class="text-secondary">{d.line.name}</span>{/if}
          </div>
        {/each}
        {#if picked.length > pickedNames.length}<div class="text-secondary">{others(picked.length - pickedNames.length)}</div>{/if}
      </div>
    {/if}
  </div>

  {#if !big}
    <details class="mt-2 text-[0.9rem] text-secondary" bind:open={tableOpen}>
      <summary>{T.parts.chart.table}</summary>
      <table class="mt-1.5 w-full border-collapse [&_:is(th,td)]:border-b [&_:is(th,td)]:border-line [&_:is(th,td)]:py-1 [&_:is(th,td)]:pr-2 [&_:is(th,td)]:text-left">
        <thead><tr><th>{T.parts.chart.name}</th>{#if !data.history}<th>{T.parts.chart.current}</th>{/if}<th>{T.parts.chart.peak}</th></tr></thead>
        <tbody>
          <!-- its rows only while open: closed, a big group's thousand would be kept up to date unseen -->
          {#each tableOpen ? lines : [] as l (l.id)}
            <tr><td>{l.name}</td>{#if !data.history}<td>{permille(l.current)}‰</td>{/if}<td>{permille(l.peak)}‰</td></tr>
          {/each}
        </tbody>
      </table>
    </details>
  {/if}
</figure>
