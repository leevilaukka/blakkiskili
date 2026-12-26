<!--
  A modal sheet: a <dialog> that rises from the bottom on phones and pops in the middle elsewhere
  (`.sheet` in app.css). It dims the page and the browser's bars (theme.ts dimBars), and a tap beside
  it, Esc or, on a touch screen, pulling it down asks to close it (`ondismiss`); the owner then sets
  `open` false and the sheet plays its way out before the dialog closes.
-->
<script lang="ts">
  import type { Snippet } from "svelte";
  import { onDestroy } from "svelte";
  import { reducedMotion } from "#lib/ui/motion.ts";
  import { dimBars } from "#lib/ui/theme.ts";

  let { open, ondismiss, labelledby, children }: { open: boolean; ondismiss: () => void; labelledby: string; children: Snippet } = $props();

  const PULL_CLOSE = 90; // px pulled down that closes it on release
  const FLING = 0.5; // px/ms downwards that closes it from a shorter pull
  const SLOP = 6; // px before a touch counts as a pull

  let dialog = $state<HTMLDialogElement>();
  let closing = $state(false); // playing the way out (data-closing)
  let pull = $state(0); // px the finger has pulled it down
  let pulling = $state(false);
  let scrolls = $state(false); // its content scrolls: only the handle pulls it
  let dimmed = false;
  let shutting = false;
  let shutTimer: ReturnType<typeof setTimeout> | undefined;

  $effect(() => {
    if (!dialog) return;
    if (open) {
      clearTimeout(shutTimer);
      shutting = false;
      closing = false;
      if (!dialog.open) {
        dialog.showModal();
        scrolls = dialog.scrollHeight > dialog.clientHeight;
      }
      if (!dimmed) {
        dimmed = true;
        dimBars(true);
      }
    } else if (dialog.open && !shutting) {
      // CSS plays the way out; its transitionend closes the dialog (the timer in case none comes).
      shutting = true;
      closing = true;
      pulling = false;
      pull = 0;
      if (reducedMotion()) shut();
      else shutTimer = setTimeout(shut, 400);
    }
  });

  // Content that grows in an open sheet (a camera's picture, search results) may start to scroll. The
  // sheet itself grows until then, so watching its own size is enough.
  $effect(() => {
    if (!open || !dialog) return;
    const el = dialog;
    const watch = new ResizeObserver(() => (scrolls = el.scrollHeight > el.clientHeight));
    watch.observe(el);
    return () => watch.disconnect();
  });

  function shut() {
    clearTimeout(shutTimer);
    if (open || !shutting) return;
    dialog?.close(); // its close event tidies up
  }

  function closed() {
    if (open) ondismiss(); // closed by the browser itself (a second Esc on Chromium)
    shutting = false;
    closing = false;
    pull = 0;
    if (dimmed) {
      dimmed = false;
      dimBars(false);
    }
  }

  onDestroy(() => {
    clearTimeout(shutTimer);
    if (dimmed) dimBars(false);
  });

  // Pulling it down (touch and pen): it follows the finger, and upwards only a little, with resistance.
  let start: { y: number; id: number } | null = null;
  let last = { y: 0, t: 0, v: 0 };
  let swallowUntil = 0; // the click a pull's release makes (over a button) mustn't press it

  function down(e: PointerEvent) {
    if (e.pointerType === "mouse" || !open || shutting) return;
    if (scrolls && !(e.target as Element).closest("[data-sheet-handle]")) return;
    start = { y: e.clientY, id: e.pointerId };
    last = { y: e.clientY, t: e.timeStamp, v: 0 };
  }

  function move(e: PointerEvent) {
    if (!start || e.pointerId !== start.id) return;
    const dy = e.clientY - start.y;
    if (!pulling) {
      if (Math.abs(dy) < SLOP) return;
      pulling = true;
      dialog?.setPointerCapture(e.pointerId);
    }
    pull = dy >= 0 ? dy : -Math.sqrt(-dy) * 2;
    const dt = e.timeStamp - last.t;
    if (dt > 0) last = { y: e.clientY, t: e.timeStamp, v: (e.clientY - last.y) / dt };
  }

  function up(e: PointerEvent) {
    if (!start || e.pointerId !== start.id) return;
    start = null;
    if (!pulling) return;
    pulling = false;
    swallowUntil = performance.now() + 400;
    if (pull > PULL_CLOSE || (pull > 20 && last.v > FLING)) ondismiss();
    else pull = 0; // springs back (the transition)
  }

  function cancelPull() {
    start = null;
    pulling = false;
    pull = 0;
  }
</script>

<dialog
  bind:this={dialog}
  class={["sheet", !scrolls && "touch-none"]}
  aria-labelledby={labelledby}
  data-closing={closing || undefined}
  data-pulling={pulling || undefined}
  style:translate={pull ? `0 ${pull}px` : undefined}
  oncancel={(e) => {
    e.preventDefault();
    ondismiss();
  }}
  onclose={closed}
  onclick={(e) => {
    // the backdrop's clicks reach the dialog itself; its content fills the box
    if (e.target === dialog) ondismiss();
  }}
  onclickcapture={(e) => {
    if (performance.now() > swallowUntil) return;
    swallowUntil = 0;
    e.preventDefault();
    e.stopPropagation();
  }}
  ontransitionend={(e) => {
    if (e.target === dialog && closing) shut();
  }}
  onpointerdown={down}
  onpointermove={move}
  onpointerup={up}
  onpointercancel={cancelPull}
>
  <!-- phones: the grabber, which also pulls a sheet whose content scrolls -->
  <div class="flex touch-none justify-center pt-2 pb-1 min-[40rem]:hidden" data-sheet-handle aria-hidden="true">
    <span class="h-1 w-9 rounded-full bg-line"></span>
  </div>
  {@render children()}
</dialog>
