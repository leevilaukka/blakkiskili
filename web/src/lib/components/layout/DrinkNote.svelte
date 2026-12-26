<script lang="ts">
  import { backIn, backOut } from "svelte/easing";
  import { T } from "#lib/i18n.svelte.ts";
  import { fly } from "svelte/transition";
  import { drinkNote, hideNote, undoLast } from "#lib/drinks/drinknote.svelte.ts";
  import Icon from "#lib/components/ui/Icon.svelte";
  import { reducedMotion } from "#lib/ui/motion.ts";

  /**
   * The way out, the pop played backwards: it shrinks and sinks towards the bar as it fades. A note
   * swiped away instead carries on sideways from where the finger let go.
   */
  function sink(_node: Element, { duration }: { duration: number }) {
    if (flung) {
      const from = dx;
      const dir = flung;
      return {
        duration: reducedMotion() ? 0 : 200,
        css: (t: number) => `translate: ${from + dir * (1 - t) * 320}px 0; opacity: ${t * fade(from)}`,
      };
    }
    return {
      duration,
      easing: backIn,
      css: (t: number) => `opacity: ${Math.min(1, t * 2)}; transform: translateY(${(1 - t) * 18}px) scale(${0.7 + 0.3 * t})`,
    };
  }

  // A finger can swipe the note away sideways, as a phone's own notices go (touch and pen; a
  // vertical move is left to the page). Past FLING_PX, or flicked, it goes; else it springs back.
  const FLING_PX = 90;
  const fade = (x: number) => Math.max(0.25, 1 - Math.abs(x) / 260);
  let dx = $state(0);
  let dragging = $state(false);
  let flung = 0; // the side it was swiped off to, for its way out
  let start: { x: number; y: number; id: number } | null = null;
  let last = { x: 0, t: 0 };
  let speed = 0; // px/ms, of the last move

  function down(e: PointerEvent) {
    if (e.pointerType === "mouse" || (e.target as Element).closest("button")) return;
    start = { x: e.clientX, y: e.clientY, id: e.pointerId };
    last = { x: e.clientX, t: e.timeStamp };
    speed = 0;
  }
  function move(e: PointerEvent) {
    if (!start || e.pointerId !== start.id) return;
    const x = e.clientX - start.x;
    if (!dragging) {
      if (Math.abs(e.clientY - start.y) > 10) return void (start = null);
      if (Math.abs(x) < 8) return;
      dragging = true;
      (e.currentTarget as Element).setPointerCapture(e.pointerId);
    }
    dx = x;
    speed = (e.clientX - last.x) / Math.max(1, e.timeStamp - last.t);
    last = { x: e.clientX, t: e.timeStamp };
  }
  function up(e: PointerEvent) {
    if (!start || e.pointerId !== start.id) return;
    start = null;
    if (!dragging) return;
    dragging = false;
    const flick = Math.abs(speed) > 0.5 && Math.sign(speed) === Math.sign(dx);
    if (e.type === "pointerup" && (Math.abs(dx) > FLING_PX || flick)) {
      flung = Math.sign(dx) || 1;
      hideNote();
    } else {
      dx = 0;
    }
  }
  // Ctrl+Z (⌘Z) is Kumoa while the note offers it, as in a desktop app; not while typing (the
  // field's own undo) or over a dialog.
  function onKey(e: KeyboardEvent) {
    if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey || e.repeat || e.key.toLowerCase() !== "z") return;
    const note = drinkNote.current;
    if (!note?.undo || note.pending || drinkNote.busy) return;
    if ((e.target as Element | null)?.closest?.("input, textarea, select, [contenteditable]:not([contenteditable=false])")) return;
    if (document.querySelector("dialog[open]")) return;
    e.preventDefault();
    void undoLast();
  }

  // A new note starts where notes start (the swiped one has begun its way out by now).
  $effect(() => {
    void drinkNote.current?.id;
    dx = 0;
    flung = 0;
  });
</script>

<svelte:window onkeydown={onKey} />

<!-- Always there (empty), so screen readers hear what was logged. Above the phones' tab bar, at the
     bottom elsewhere; each note pops up anew (keyed), so logging the same drink twice shows twice.
     A grid of one cell: the note going away (Kumoa's, or the next drink's) sinks under the new one
     instead of pushing it aside. -->
<div class="pointer-events-none fixed inset-x-3 bottom-[calc(1rem+var(--inset-bottom))] z-30 grid justify-items-center max-[40rem]:bottom-[calc(5rem+var(--inset-bottom))] navigating:[view-transition-name:drink-note]" role="status">
  {#if drinkNote.current}
    {#key drinkNote.current.id}
      <p
        class={[
          "notice pointer-events-auto col-start-1 row-start-1 m-0 max-w-full touch-pan-y self-end shadow-[0_3px_10px_rgb(0_0_0/25%)]",
          drinkNote.current.error && "border-danger bg-surface-1 text-danger",
          dragging ? "select-none" : "transition-[translate,opacity] duration-[450ms] ease-spring",
        ]}
        style:translate={dx ? `${dx}px 0` : undefined}
        style:opacity={dx ? fade(dx) : undefined}
        in:fly={{ y: 20, duration: reducedMotion() ? 0 : 320, easing: backOut }}
        out:sink|global={{ duration: reducedMotion() ? 0 : 220 }}
        onpointerdown={down}
        onpointermove={move}
        onpointerup={up}
        onpointercancel={up}
      >
        {#if !drinkNote.current.error}<Icon name="check" />{/if}
        <span class="min-w-0 truncate">{drinkNote.current.text}</span>
        {#if drinkNote.current.undo}<button class="btn btn-sm ml-auto shrink-0" disabled={drinkNote.busy || drinkNote.current.pending} onclick={undoLast} aria-keyshortcuts="Control+Z Meta+Z" title={T.parts.note.undo_title}><Icon name="undo" /> {T.parts.note.undo}</button>{/if}
      </p>
    {/key}
  {/if}
</div>
