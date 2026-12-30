<!--
  The New Year look's greeting at midnight (#lib/ui/newyearlook.ts): a small card where the drink note
  shows (above it while there is one), so nobody is taken out of what they were doing. Its button opens
  the firework show. It goes by itself; the time doesn't run while a dialog covers it, it is pointed at
  or it has the focus.
-->
<script lang="ts">
  import { backOut } from "svelte/easing";
  import { fade, fly } from "svelte/transition";
  import Icon from "#lib/components/ui/Icon.svelte";
  import { drinkNote } from "#lib/drinks/drinknote.svelte.ts";
  import { fill, T } from "#lib/i18n.svelte.ts";
  import { reducedMotion } from "#lib/ui/motion.ts";

  let { year, onshow, onclose }: { year: number | null; onshow: () => void; onclose: () => void } = $props();

  const SHOWN_S = 20;
  let card = $state<HTMLElement>();

  $effect(() => {
    if (!year) return;
    let left = SHOWN_S;
    const timer = setInterval(() => {
      if (document.querySelector("dialog[open]") || card?.matches(":hover, :focus-within") || document.visibilityState === "hidden") return;
      if (--left <= 0) onclose();
    }, 1000);
    return () => clearInterval(timer);
  });
</script>

<!-- always there (empty), so screen readers hear the greeting -->
<div
  class={[
    "pointer-events-none fixed inset-x-3 z-30 grid justify-items-center transition-[bottom] duration-300 navigating:[view-transition-name:new-year]",
    drinkNote.current ? "bottom-[calc(4.75rem+var(--inset-bottom))] max-[40rem]:bottom-[calc(8.75rem+var(--inset-bottom))]" : "bottom-[calc(1rem+var(--inset-bottom))] max-[40rem]:bottom-[calc(5.25rem+var(--inset-bottom))]",
  ]}
  role="status"
>
  {#if year}
    <div
      bind:this={card}
      class="pointer-events-auto flex w-full max-w-[25rem] items-center gap-3 rounded-(--radius-card) bg-night p-3 text-white shadow-[0_4px_16px_rgb(0_0_0/40%)] ring-1 ring-white/20 forced-colors:border"
      in:fly={{ y: 24, duration: reducedMotion() ? 0 : 420, easing: backOut }}
      out:fade={{ duration: reducedMotion() ? 0 : 200 }}
    >
      <img class="size-14 shrink-0 rounded-(--radius-control)" src="/kili-head-96.jpg" alt="" width="56" height="56" />
      <div class="min-w-0 flex-1">
        <p class="m-0 leading-tight font-bold">{fill(T.party.new_year, { year })}</p>
        <button class="btn btn-sm mt-2 border-transparent bg-white/14 text-white shadow-none hover:bg-white/24 focus-visible:outline-white" onclick={onshow} aria-haspopup="dialog"><span aria-hidden="true">🎆</span> {T.party.new_year_watch}</button>
      </div>
      <button class="btn btn-ghost btn-sm shrink-0 self-start text-white hover:bg-white/14 focus-visible:outline-white" onclick={onclose} aria-label={T.layout.close}><Icon name="x" /></button>
    </div>
  {/if}
</div>
