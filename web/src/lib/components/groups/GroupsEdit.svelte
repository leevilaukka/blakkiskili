<!--
  The groups list while it is edited (routes/groups): each row is ticked to leave the group, several
  at once, and dragged by its handle (or moved with the arrow keys on it) into one's own order.
-->
<script lang="ts">
  import { onDestroy, tick } from "svelte";
  import { flip } from "svelte/animate";
  import type { GroupSummary } from "#shared/api.ts";
  import GroupAvatar from "./GroupAvatar.svelte";
  import Icon from "#lib/components/ui/Icon.svelte";
  import { landing, moved } from "#lib/groups/groupsort.ts";
  import { fill, T } from "#lib/i18n.svelte.ts";
  import { haptic } from "#lib/app/miniapp.ts";
  import { REORDER_MS, reducedMotion } from "#lib/ui/motion.ts";

  let {
    groups,
    movable,
    leaving,
    onmove,
    onleave,
  }: {
    /** As shown: a search's or a filter's groups only, and then not `movable`. */
    groups: GroupSummary[];
    movable: boolean;
    leaving: boolean;
    onmove: (ids: string[]) => void;
    onleave: (groups: GroupSummary[]) => void;
  } = $props();

  let ticked = $state<string[]>([]);
  // Only what is on screen: a group the search hides is never left by surprise.
  const chosen = $derived(groups.filter((g) => ticked.includes(g.id)));
  const all = $derived(chosen.length === groups.length);

  const ids = () => groups.map((g) => g.id);
  let said = $state("");
  function place(from: number, to: number) {
    const g = groups[from];
    if (!g || from === to || to < 0 || to >= groups.length) return;
    said = fill(T.groups.moved, { name: g.name, place: to + 1, count: groups.length });
    onmove(moved(ids(), from, to));
  }

  async function key(e: KeyboardEvent, i: number) {
    const by = e.key === "ArrowUp" ? -1 : e.key === "ArrowDown" ? 1 : 0;
    if (!by || drag) return;
    e.preventDefault();
    const handle = e.currentTarget as HTMLElement;
    place(i, i + by);
    await tick();
    handle.focus(); // moving the row in the page took it
    handle.scrollIntoView({ block: "nearest" });
  }

  // Dragging: the rows stay where they are in the page and are only drawn aside, so nothing is
  // measured again on the way; letting go hands on the new order and `animate:flip` settles them.
  const EDGE = 90; // px from the header or the bar below where the page starts to scroll
  const SPEED = 14; // px a frame at most
  let list = $state<HTMLElement>();
  let bar = $state<HTMLElement>();
  let drag = $state<{ from: number; to: number; dy: number; step: number } | null>(null);
  let grip = { pointer: -1, start: 0, y: 0, middles: [] as number[] };
  let frame = 0;

  function down(e: PointerEvent, from: number) {
    if (e.button !== 0 || drag || !list) return;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    const rows = [...list.children].map((r) => r.getBoundingClientRect());
    const gap = rows.length > 1 ? rows[1]!.top - rows[0]!.bottom : 0;
    grip = { pointer: e.pointerId, start: e.clientY + scrollY, y: e.clientY, middles: rows.map((r) => r.top + r.height / 2 + scrollY) };
    drag = { from, to: from, dy: 0, step: rows[from]!.height + gap };
    haptic("selection");
    frame = requestAnimationFrame(follow);
  }

  function follow() {
    if (!drag) return;
    const top = EDGE + 60 - grip.y; // the header's height and the edge
    const bottom = grip.y - ((bar?.getBoundingClientRect().top ?? innerHeight) - EDGE);
    const pull = top > 0 ? -top : bottom > 0 ? bottom : 0;
    if (pull) window.scrollBy({ top: Math.sign(pull) * Math.min(SPEED, Math.abs(pull) / 5), behavior: "instant" });
    const { middles } = grip;
    const at = middles[drag.from]!;
    // no further than the ends of the list
    const dy = Math.min(Math.max(grip.y + scrollY - grip.start, middles[0]! - at), middles[middles.length - 1]! - at);
    const to = landing(middles, drag.from, at + dy + Math.sign(dy)); // (+1: the end's own middle counts as passed)
    if (to !== drag.to) haptic("selection");
    if (to !== drag.to || dy !== drag.dy) drag = { ...drag, to, dy };
    frame = requestAnimationFrame(follow);
  }

  function drop(e: PointerEvent, keep: boolean) {
    if (!drag || e.pointerId !== grip.pointer) return;
    cancelAnimationFrame(frame);
    const { from, to } = drag;
    drag = null;
    if (keep) place(from, to);
  }
  onDestroy(() => cancelAnimationFrame(frame));

  /** How far aside row `i` is drawn while one is dragged. */
  const aside = (i: number) => {
    if (!drag) return 0;
    const { from, to, dy, step } = drag;
    if (i === from) return dy;
    return i > from && i <= to ? -step : i < from && i >= to ? step : 0;
  };
</script>

<ul class="grid gap-2" bind:this={list} data-no-pull>
  {#each groups as g, i (g.id)}
    <li
      class={["card flex items-stretch p-0", drag?.from === i ? "relative z-1 shadow-[0_8px_24px_rgb(0_0_0/30%)]" : drag && "transition-[translate] duration-200", ticked.includes(g.id) && "bg-surface-2"]}
      style:translate={aside(i) ? `0 ${aside(i)}px` : undefined}
      animate:flip={{ duration: reducedMotion() ? 0 : REORDER_MS }}
    >
      <label class="flex min-w-0 flex-1 cursor-pointer items-center gap-3.5 py-3.25 pl-4 text-secondary select-none">
        <input class="flex-none" type="checkbox" value={g.id} bind:group={ticked} disabled={leaving} onchange={() => haptic("selection")} />
        <GroupAvatar group={g} />
        <span class="grid min-w-0 flex-1 gap-0.5">
          <span class="w-fit text-lg font-bold wrap-anywhere text-fg">{g.name}</span>
          <span>{T.groups.members(g.memberCount)} · {T.groups.kinds[g.kind]}{g.role !== "member" ? ` · ${T.groups.roles[g.role]}` : ""}</span>
        </span>
      </label>
      {#if movable}
        <button
          class="flex w-13 flex-none cursor-grab touch-none items-center justify-center rounded-r-card text-muted select-none [-webkit-touch-callout:none] active:cursor-grabbing"
          aria-label={fill(T.groups.move, { name: g.name })}
          title={fill(T.groups.move, { name: g.name })}
          disabled={leaving}
          onpointerdown={(e) => down(e, i)}
          onpointermove={(e) => e.pointerId === grip.pointer && (grip.y = e.clientY)}
          onpointerup={(e) => drop(e, true)}
          onpointercancel={(e) => drop(e, false)}
          oncontextmenu={(e) => e.preventDefault()}
          onkeydown={(e) => key(e, i)}><Icon name="grip" /></button
        >
      {/if}
    </li>
  {/each}
</ul>
<p class="sr-only" role="status">{said}</p>

<!-- stays in view above the tab bar while the list scrolls -->
<div class="card sticky border-line shadow-[0_2px_24px_rgb(0_0_0/30%)] bottom-[calc(1rem+var(--inset-bottom))] z-10 mt-3 flex items-center justify-between gap-2 p-2.5 max-[40rem]:bottom-[calc(5.75rem+var(--inset-bottom))] keyboard:bottom-2" bind:this={bar}>
  <button class="btn btn-ghost" disabled={leaving || !groups.length} onclick={() => (ticked = all ? [] : ids())}>{all && groups.length ? T.groups.select_none : T.groups.select_all}</button>
  <button class="btn btn-danger" disabled={leaving || !chosen.length} onclick={() => onleave(chosen)}><Icon name="door" /> {leaving ? T.groups.leaving : T.groups.leave(chosen.length)}</button>
</div>
