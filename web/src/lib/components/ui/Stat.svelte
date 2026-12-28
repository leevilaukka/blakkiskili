<script lang="ts">
  // A number tile: small label over a big value, with an optional unit and a line under it. With
  // `format`, a number counts to its new value (#lib/components/ui/CountTo.svelte) and screen readers get only
  // the final value. `alert`: what is wrong with it, in red under it.
  import CountTo from "./CountTo.svelte";

  let { label, value, unit, sub, format, alert }: { label: string; value: string | number; unit?: string; sub?: string; format?: (n: number) => string; alert?: string } = $props();
</script>

<div class="card px-4 py-3">
  <span class="block text-sm text-secondary">{label}</span>
  <span class="block text-2xl leading-tight font-bold tabular-nums"
    >{#if format && typeof value === "number"}<span class="sr-only">{format(value)}</span><span aria-hidden="true"><CountTo {value} {format} /></span
      >{:else}{value}{/if}{#if unit}{" "}<small class="text-[0.6em] font-medium text-secondary">{unit}</small>{/if}</span
  >
  {#if sub}<span class="block text-xs text-muted">{sub}</span>{/if}
  {#if alert}<span class="block text-xs font-medium text-danger">⚠ {alert}</span>{/if}
</div>
