<script lang="ts">
  import { backIn, backOut } from "svelte/easing";
  import { fly } from "svelte/transition";
  import { drinkNote, undoLast } from "./drinknote.svelte.ts";
  import Icon from "./Icon.svelte";
  import { reducedMotion } from "./motion.ts";

  /** The way out, the pop played backwards: it shrinks and sinks towards the bar as it fades. */
  function sink(_node: Element, { duration }: { duration: number }) {
    return {
      duration,
      easing: backIn,
      css: (t: number) => `opacity: ${Math.min(1, t * 2)}; transform: translateY(${(1 - t) * 18}px) scale(${0.7 + 0.3 * t})`,
    };
  }
</script>

<!-- Always there (empty), so screen readers hear what was logged. Above the phones' tab bar, at the
     bottom elsewhere; each note pops up anew (keyed), so logging the same drink twice shows twice.
     A grid of one cell: the note going away (Kumoa's, or the next drink's) sinks under the new one
     instead of pushing it aside. -->
<div class="pointer-events-none fixed inset-x-3 bottom-[calc(1rem+var(--inset-bottom))] z-30 grid justify-items-center max-[40rem]:bottom-[calc(5rem+var(--inset-bottom))] navigating:[view-transition-name:drink-note]" role="status">
  {#if drinkNote.current}
    {#key drinkNote.current.id}
      <p
        class={["notice pointer-events-auto col-start-1 row-start-1 m-0 max-w-full self-end shadow-[0_3px_10px_rgb(0_0_0/25%)]", drinkNote.current.error && "border-danger bg-surface-1 text-danger"]}
        in:fly={{ y: 20, duration: reducedMotion() ? 0 : 320, easing: backOut }}
        out:sink|global={{ duration: reducedMotion() ? 0 : 220 }}
      >
        {#if !drinkNote.current.error}<Icon name="check" />{/if}
        <span class="min-w-0 truncate">{drinkNote.current.text}</span>
        {#if drinkNote.current.undo}<button class="btn btn-sm ml-auto shrink-0" disabled={drinkNote.busy || drinkNote.current.pending} onclick={undoLast}><Icon name="undo" /> Kumoa</button>{/if}
      </p>
    {/key}
  {/if}
</div>
