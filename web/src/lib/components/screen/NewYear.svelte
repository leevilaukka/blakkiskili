<!--
  Midnight on New Year's Eve over an event screen or a cast: the last ten seconds, then the greeting
  for a minute (#lib/screen/newyear.ts). Never over a transparent overlay.
-->
<script lang="ts">
  import { fade } from "svelte/transition";
  import { fill, T } from "#lib/i18n.svelte.ts";
  import { reducedMotion } from "#lib/ui/motion.ts";
  import type { NewYear } from "#lib/screen/newyear.ts";

  let { now }: { now: NewYear | null } = $props();
  const SPARKS = ["🎆", "✨", "🥂", "🎇", "✨", "🍾", "🎆", "✨", "🎇", "🥂"];
</script>

{#if now && now.phase !== "soon"}
  <div class="fixed inset-0 z-30 grid place-content-center justify-items-center overflow-hidden bg-brand-4 px-8 text-center text-white" transition:fade={{ duration: reducedMotion() ? 0 : 400 }} role="status">
    {#if now.phase === "final"}
      {#key now.left}
        <p class="m-0 animate-story-zoom text-[min(60vh,40vw)] leading-none font-bold tabular-nums">{now.left}</p>
      {/key}
    {:else if now.phase === "new"}
      <img class="size-[min(30vh,30vw)] animate-story-zoom rounded-[12%] shadow-lg" src="/kili-256.jpg" alt="" width="256" height="256" />
      <p class="mt-[4vh] mb-0 animate-story-in text-[min(6vh,6vw)] leading-tight font-bold opacity-85 [animation-delay:300ms]">{T.party.new_year_kicker}</p>
      <h1 class="m-0 animate-story-in text-[min(12vh,8vw)] leading-tight font-bold [animation-delay:500ms]">{fill(T.party.new_year, { year: now.year })}</h1>
      <p class="mt-[3vh] mb-0 flex justify-center gap-[2vw] text-[min(8vh,6vw)] leading-none" aria-hidden="true">
        {#each SPARKS as spark, i (i)}
          <span class="animate-day-in [animation-delay:calc(900ms_+_var(--i)*140ms)]" style:--i={i}>{spark}</span>
        {/each}
      </p>
    {/if}
  </div>
{/if}
