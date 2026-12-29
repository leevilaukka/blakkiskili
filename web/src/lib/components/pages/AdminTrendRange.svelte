<script lang="ts">
  // The range of time all the admin page's trend charts show: ready ranges, days of one's own, and zooming
  // and moving for those who can't drag over a chart (a finger, the keyboard).
  import Icon from "#lib/components/ui/Icon.svelte";
  import TextField from "#lib/components/ui/TextField.svelte";
  import { zoneDay } from "#core/format.ts";
  import { TREND_PRESETS, type TrendPreset, type TrendView } from "#lib/admin-trends.svelte.ts";
  import { T } from "#lib/i18n.svelte.ts";

  let { trends }: { trends: TrendView } = $props();

  const t = $derived(T.admin.trend);
  const chosen = $derived("preset" in trends.range ? trends.range.preset : null);
  const pad = (n: number) => String(n).padStart(2, "0");
  const iso = (ms: number) => {
    const { year, month, day } = zoneDay(ms);
    return `${year}-${pad(month + 1)}-${pad(day)}`;
  };
  // Follow the charts, whichever way the range was changed.
  let first = $state("");
  let last = $state("");
  const follow = () => {
    if (!trends.data) return;
    first = iso(trends.data.from);
    last = iso(Math.min(trends.data.now, trends.data.to - 1));
  };
  $effect(follow);
  const today = $derived(iso(trends.data?.now ?? Date.now()));
  function typed() {
    if (first && last) trends.days(first, last);
    else follow();
  }
</script>

<div class="flex flex-wrap items-center gap-x-4 gap-y-2" aria-busy={trends.busy}>
  <div class="flex flex-wrap gap-1" role="group" aria-label={t.range}>
    {#each Object.keys(TREND_PRESETS) as TrendPreset[] as preset (preset)}
      <button class={["btn btn-sm", chosen === preset ? "btn-primary" : "btn-ghost"]} aria-pressed={chosen === preset} onclick={() => trends.pick(preset)}>{t.presets[preset]}</button>
    {/each}
  </div>
  <div class="flex flex-wrap items-center gap-1" role="group" aria-label={t.zoom}>
    <button class="btn btn-sm btn-icon btn-ghost" aria-label={t.earlier} title={t.earlier} disabled={trends.atStart} onclick={() => trends.move(-1)}><Icon name="chevronLeft" /></button>
    <button class="btn btn-sm btn-icon btn-ghost" aria-label={t.later} title={t.later} disabled={trends.atEnd} onclick={() => trends.move(1)}><Icon name="chevronRight" /></button>
    <button class="btn btn-sm btn-icon btn-ghost" aria-label={t.zoom_in} title={t.zoom_in} disabled={!trends.canZoomIn} onclick={() => trends.scale("in")}><Icon name="plus" /></button>
    <button class="btn btn-sm btn-icon btn-ghost" aria-label={t.zoom_out} title={t.zoom_out} disabled={trends.atStart && trends.atEnd} onclick={() => trends.scale("out")}><Icon name="minus" /></button>
    {#if trends.past.length}<button class="btn btn-sm btn-ghost" onclick={() => trends.back()}><Icon name="undo" /> {t.back}</button>{/if}
  </div>
  <div class="flex items-center gap-2 text-sm">
    <div class="w-36"><TextField kind="date" bind:value={first} max={today} label={t.first_day} onchange={typed} /></div>
    <span aria-hidden="true">–</span>
    <div class="w-36"><TextField kind="date" bind:value={last} max={today} label={t.last_day} onchange={typed} /></div>
  </div>
</div>
{#if trends.error}<p class="notice mb-0" role="alert">{trends.error}</p>{/if}
