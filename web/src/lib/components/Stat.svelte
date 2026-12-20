<script lang="ts">
  // A number tile: small label over a big value, with an optional unit and a line under it. With
  // `format`, a number counts to its new value (#lib/components/CountTo.svelte) and screen readers get only
  // the final value.
  import CountTo from "./CountTo.svelte";

  let { label, value, unit, sub, format }: { label: string; value: string | number; unit?: string; sub?: string; format?: (n: number) => string } = $props();
</script>

<div class="rounded-sm border border-line bg-surface-1 px-4 py-3">
  <span class="block text-sm text-secondary">{label}</span>
  <span class="block text-2xl leading-tight font-bold tabular-nums"
    >{#if format && typeof value === "number"}<span class="sr-only">{format(value)}</span><span aria-hidden="true"><CountTo {value} {format} /></span
      >{:else}{value}{/if}{#if unit}{" "}<small class="text-[0.6em] font-medium text-secondary">{unit}</small>{/if}</span
  >
  {#if sub}<span class="block text-xs text-muted">{sub}</span>{/if}
</div>
