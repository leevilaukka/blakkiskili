<!--
  One row of a settings group (Asetukset): what it is and a line about it on the left, its control
  on the right; on a narrow screen the control goes underneath. `label` makes the whole row the
  label of the control inside it (switches), so tapping the text toggles it too. `stack` puts the
  control under the text on every screen, for several buttons that would squeeze the text.
-->
<script lang="ts">
  import type { Snippet } from "svelte";

  let { title, hint = "", label = false, stack = false, id, children }: { title: string; hint?: string; label?: boolean; stack?: boolean; id?: string; children?: Snippet } = $props();
</script>

<svelte:element this={label ? "label" : "div"} {id} class={["flex gap-x-4 gap-y-2.5 px-4 py-3", stack ? "flex-col items-start" : "flex-wrap items-center justify-between", label && "cursor-pointer"]}>
  <span class="grid min-w-[min(100%,14rem)] flex-1 gap-0.5">
    <span class="font-medium">{title}</span>
    {#if hint}<span class="text-sm text-secondary">{hint}</span>{/if}
  </span>
  {@render children?.()}
</svelte:element>
