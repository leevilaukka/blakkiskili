<script module lang="ts">
  /** One row is open at a time: swiping another, or touching anywhere else, closes it. */
  const rows = $state<{ open: symbol | null }>({ open: null });
</script>

<script lang="ts">
  // A list row a finger can swipe: right past STAR_AT and let go toggles the star; left opens it
  // on a red Poista, which a tap then deletes (two steps, as there is no undo for an older drink).
  // Only touch and pen swipe: a mouse has the row's own buttons, which stay for everyone (and for
  // screen readers, so the panes under the row are hidden from them). A vertical move is left to
  // the page's scroll (touch-action: pan-y), and a tap after a swipe presses nothing.
  // Holding the row still (HOLD_MS, or the browser's own long press) opens its menu (`onmenu`), as a
  // phone's own lists do; the row then shows no text selection or callout. A right click or the menu
  // key opens it too, with the place for a ContextMenu.
  import type { Snippet } from "svelte";
  import { T } from "#lib/i18n.svelte.ts";
  import Icon from "./Icon.svelte";
  import type { MenuPoint } from "./ContextMenu.svelte";
  import { haptic } from "#lib/app/miniapp.ts";

  interface Props {
    children: Snippet;
    /** A favourite already: the swipe right takes it off. */
    starred: boolean;
    disabled?: boolean;
    /** The revealed button's label for a screen reader, e.g. "Poista Karhu". */
    deleteLabel: string;
    /** Gets the row, to find what to animate in it. */
    onstar: (row: HTMLElement) => void;
    ondelete: () => void;
    /** Opens the row's menu: held by a finger, or at a point (a right click, the menu key). */
    onmenu?: (at?: MenuPoint) => void;
    /** Its menu is open at the cursor: the row stays lit, to show whose it is. */
    lit?: boolean;
  }
  let { children, starred, disabled = false, deleteLabel, onstar, ondelete, onmenu, lit = false }: Props = $props();

  /** How far right (px) a swipe must go to toggle the star when let go. */
  const STAR_AT = 80;
  /** The width (px) of the Poista the row opens on. */
  const REVEAL = 84;
  /** A move this long (px) decides between a swipe and a scroll. */
  const SLOP = 10;
  /** How long (ms) a finger held still opens the menu. */
  const HOLD_MS = 480;

  const me = Symbol();
  const open = $derived(rows.open === me);
  let dx = $state(0);
  let dragging = $state(false);
  const offset = $derived(dragging ? dx : open ? -REVEAL : 0);
  const armed = $derived(dragging && dx >= STAR_AT);

  let root: HTMLElement;
  let start: { x: number; y: number; from: number; id: number } | null = null;
  let swallowClick = false;
  let holdTimer: ReturnType<typeof setTimeout> | undefined;
  let menuShown = false; // by this touch: the browser's own long press (contextmenu) mustn't open it again
  let pressedWith = ""; // the pointer now or last down on the row; "" once its click or menu came

  function stopHold() {
    clearTimeout(holdTimer);
    holdTimer = undefined;
  }

  function openMenu() {
    stopHold();
    if (!onmenu || disabled || menuShown) return;
    menuShown = true;
    start = null; // the finger lifting now is not a tap or a swipe
    dragging = false;
    swallowClick = true;
    if (open) rows.open = null;
    haptic("light");
    onmenu();
  }

  /** Past these the row follows the finger at a third of its pace. */
  function resist(v: number) {
    const max = STAR_AT * 1.3;
    const min = -REVEAL * 1.4;
    if (v > max) return max + (v - max) / 3;
    if (v < min) return min + (v - min) / 3;
    return v;
  }

  function down(e: PointerEvent) {
    pressedWith = e.pointerType;
    swallowClick = false;
    menuShown = false;
    stopHold();
    if (e.pointerType === "mouse" || !e.isPrimary || disabled) return;
    if ((e.target as Element).closest("[data-swipe-action]")) return; // Poista itself
    if (rows.open !== me) rows.open = null;
    start = { x: e.clientX, y: e.clientY, from: open ? -REVEAL : 0, id: e.pointerId };
    // held on a button of the row too: the menu has what they do
    if (onmenu && !open) holdTimer = setTimeout(openMenu, HOLD_MS);
  }

  function onContextMenu(e: MouseEvent) {
    if (!onmenu) return;
    e.preventDefault(); // Android's long press and a right click: ours instead of the browser's
    if (dragging) return;
    // The press before it says what made it: not every browser's contextmenu does, and Chromium calls
    // the menu key a mouse.
    const by = pressedWith || ((e as Partial<PointerEvent>).pointerType ?? "");
    if (by === "touch" || by === "pen") return openMenu();
    const keyboard = pressedWith === "";
    pressedWith = "";
    if (disabled) return;
    if (open) rows.open = null;
    onmenu({ x: e.clientX, y: e.clientY, keyboard });
  }

  function move(e: PointerEvent) {
    if (!start || e.pointerId !== start.id) return;
    const mx = e.clientX - start.x;
    const my = e.clientY - start.y;
    if (!dragging) {
      if (Math.abs(mx) >= SLOP || Math.abs(my) > SLOP) stopHold(); // moving: not a hold
      if (Math.abs(my) > SLOP && Math.abs(my) >= Math.abs(mx)) return void (start = null); // a scroll
      if (Math.abs(mx) < SLOP) return;
      root.setPointerCapture(e.pointerId);
      start.x += Math.sign(mx) * SLOP; // no jump as the row starts to follow
      dx = start.from;
      dragging = true;
    }
    const was = dx >= STAR_AT;
    dx = resist(start.from + e.clientX - start.x);
    if (dx >= STAR_AT !== was) haptic("selection");
  }

  function up(e: PointerEvent) {
    stopHold();
    if (!start || e.pointerId !== start.id) return;
    const wasOpen = start.from !== 0;
    start = null;
    if (!dragging) {
      // A tap on an open row closes it rather than pressing what is under the finger.
      if (wasOpen) {
        rows.open = null;
        swallowClick = true;
      }
      return;
    }
    dragging = false;
    swallowClick = true;
    if (dx >= STAR_AT) {
      if (open) rows.open = null;
      onstar(root);
    } else if (dx <= -REVEAL / 2) {
      if (!open) haptic("light");
      rows.open = me;
    } else if (open) rows.open = null;
  }

  function cancel(e: PointerEvent) {
    stopHold();
    if (!start || e.pointerId !== start.id) return;
    start = null;
    dragging = false;
  }

  function onClickCapture(e: MouseEvent) {
    pressedWith = "";
    if (!swallowClick) return;
    swallowClick = false;
    e.preventDefault();
    e.stopPropagation();
  }

  function onWindowDown(e: PointerEvent) {
    if (open && !root.contains(e.target as Node)) rows.open = null;
  }
</script>

<svelte:window onpointerdown={onWindowDown} />

<!-- the swipe only speeds up what the row's own buttons do, for touch -->
<!-- svelte-ignore a11y_no_static_element_interactions -->
<div
  bind:this={root}
  class={["relative touch-pan-y overflow-hidden", (dragging || onmenu) && "select-none", onmenu && "[-webkit-touch-callout:none]"]}
  style:--x="{offset}px"
  style:--reveal="{REVEAL}px"
  onpointerdown={down}
  onpointermove={move}
  onpointerup={up}
  onpointercancel={cancel}
  oncontextmenu={onContextMenu}
  onclickcapture={onClickCapture}
>
  <div class={["absolute inset-0 flex", offset > 0 ? "justify-start bg-star text-surface-1" : "justify-end bg-danger-bg text-white"]}>
    {#if offset > 0}
      <span class="flex items-center pl-5 [&_svg]:size-[1.4rem]" aria-hidden="true">
        <span class={["flex transition-transform duration-200 ease-spring", armed && "scale-130"]}><Icon name={starred ? "star" : "star-filled"} /></span>
      </span>
    {:else}
      <button data-swipe-action class="flex w-(--reveal) flex-col items-center justify-center gap-0.5 text-sm font-bold [&_svg]:size-[1.3rem]" inert={!open} aria-label={deleteLabel} onclick={ondelete}>
        <Icon name="trash" /> {T.parts.delete}
      </button>
    {/if}
  </div>
  <!-- a row that has a menu darkens while held (`press`), not while it slides -->
  <div class={["relative translate-x-(--x) px-4", lit ? "bg-surface-2" : "bg-surface-1", !dragging && "transition-[translate] duration-[450ms] ease-spring", onmenu && !dragging && offset === 0 && "press"]}>
    {@render children()}
  </div>
</div>
