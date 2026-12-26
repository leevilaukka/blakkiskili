<!--
  The sheet behind an info icon: a heading, a line under it and what it explains, with links beside
  Close if there are any (GroupsHelp, EstimateHelp).
-->
<script lang="ts">
  import type { Snippet } from "svelte";
  import Sheet from "./Sheet.svelte";
  import { T } from "#lib/i18n.svelte.ts";

  let { open, ondismiss, title, lead, children, links }: { open: boolean; ondismiss: () => void; title: string; lead: string; children: Snippet; links?: Snippet } = $props();
  const id = $props.id();

  // The dialog would focus its first link or button, at the end, and open scrolled down to it on a small phone.
  let heading = $state<HTMLElement>();
  $effect(() => {
    if (!open || !heading) return;
    heading.focus();
    heading.closest("dialog")?.scrollTo(0, 0);
  });
</script>

<Sheet {open} {ondismiss} labelledby={id}>
  <div class="px-5 pt-3 pb-5 min-[40rem]:pt-5">
    <h2 {id} class="mt-0 mb-2 outline-none" tabindex="-1" bind:this={heading}>{title}</h2>
    <p class="mt-0 mb-4 text-secondary">{lead}</p>
    {@render children()}
    <div class="mt-4 flex flex-wrap items-center justify-end gap-3">
      {#if links}<span class="mr-auto flex flex-wrap gap-4">{@render links()}</span>{/if}
      <button class="btn" onclick={ondismiss}>{T.parts.close}</button>
    </div>
  </div>
</Sheet>
