<script lang="ts">
  import { fly } from "svelte/transition";
  import { drinkNote, undoLast } from "./drinknote.svelte.ts";
  import Icon from "./Icon.svelte";
  import { reducedMotion } from "./motion.ts";
</script>

<!-- Always there (empty), so screen readers hear what was logged. Above the phones' tab bar, at the
     bottom elsewhere; each note pops up anew (keyed), so logging the same drink twice shows twice. -->
<div class="pointer-events-none fixed inset-x-3 bottom-[calc(1rem+var(--inset-bottom))] z-30 flex justify-center max-[40rem]:bottom-[calc(5rem+var(--inset-bottom))]" role="status">
  {#if drinkNote.current}
    {#key drinkNote.current.id}
      <p class={["notice pointer-events-auto m-0 max-w-full shadow-[0_3px_10px_rgb(0_0_0/25%)]", drinkNote.current.error && "border-danger bg-surface-1 text-danger"]} in:fly={{ y: 16, duration: reducedMotion() ? 0 : 180 }}>
        {#if !drinkNote.current.error}<Icon name="check" />{/if}
        <span class="min-w-0 truncate">{drinkNote.current.text}</span>
        {#if drinkNote.current.undo}<button class="btn btn-sm ml-auto shrink-0" disabled={drinkNote.busy} onclick={undoLast}><Icon name="undo" /> Kumoa</button>{/if}
      </p>
    {/key}
  {/if}
</div>
