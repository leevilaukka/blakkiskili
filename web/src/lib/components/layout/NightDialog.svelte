<!--
  A night sky over the whole window, for the New Year look's firework show: stars, a canvas
  for fireworks, and a button that closes it (Esc does too). A modal <dialog>: it comes over an open
  sheet, and the focus goes back where it was. `start` gets the canvases once it is open and answers how
  to stop. A tap elsewhere is `ontap`'s.
-->
<script lang="ts">
  import type { Snippet } from "svelte";
  import { onMount } from "svelte";
  import Icon from "#lib/components/ui/Icon.svelte";
  import { T } from "#lib/i18n.svelte.ts";
  import { starLayers } from "#lib/ui/fireworks.ts";
  import { reducedMotion } from "#lib/ui/motion.ts";

  let {
    label,
    start,
    ontap,
    onclose,
    children,
  }: { label: string; start: (canvas: HTMLCanvasElement, stars: HTMLCanvasElement[]) => () => void; ontap: (x: number, y: number) => void; onclose: () => void; children?: Snippet } = $props();

  const FADE_MS = 300;
  let dialog: HTMLDialogElement;
  let canvas: HTMLCanvasElement;
  let sky: HTMLElement;
  let leaving = false;

  function leave() {
    if (leaving) return;
    leaving = true;
    if (reducedMotion()) return dialog.close();
    dialog.animate({ opacity: [1, 0] }, { duration: FADE_MS, fill: "forwards" });
    setTimeout(() => dialog?.close(), FADE_MS);
  }

  onMount(() => {
    dialog.showModal();
    if (!reducedMotion()) dialog.animate({ opacity: [0, 1] }, { duration: FADE_MS });
    return start(canvas, starLayers(sky));
  });
</script>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions (Esc and the button close it) -->
<dialog
  bind:this={dialog}
  class="fixed inset-0 m-0 h-dvh max-h-none w-full max-w-none overflow-hidden border-0 bg-night p-0 text-white select-none [-webkit-touch-callout:none]"
  aria-label={label}
  onclick={(e) => ontap(e.clientX, e.clientY)}
  oncancel={(e) => {
    e.preventDefault();
    leave();
  }}
  {onclose}
>
  <span bind:this={sky} class="absolute inset-0" aria-hidden="true"></span>
  <canvas bind:this={canvas} class="absolute inset-0 forced-colors:hidden" aria-hidden="true"></canvas>
  {@render children?.()}
  <button
    class="btn btn-icon absolute top-[calc(0.75rem+var(--inset-top))] right-[calc(0.75rem+var(--inset-right))] border-transparent bg-white/14 text-white shadow-none hover:bg-white/24 focus-visible:outline-white"
    onclick={(e) => {
      e.stopPropagation();
      leave();
    }}
    aria-label={T.layout.close}><Icon name="x" /></button
  >
</dialog>
