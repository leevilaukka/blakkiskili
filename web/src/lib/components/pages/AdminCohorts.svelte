<script lang="ts">
  // Those who joined at the same time, a row for each week or month, and how many of them came back:
  // the darker the cell, the larger the share.
  import { GROWTH_DAYS, type AdminCohort, type AdminRate } from "#shared/api.ts";
  import { seriesColor } from "#shared/colors.ts";
  import { TIME_ZONE } from "#core/format.ts";
  import { fill, intlLocale, T } from "#lib/i18n.svelte.ts";

  /** `weeks` left out: only months. */
  let { title, months, weeks }: { title: string; months: AdminCohort[]; weeks?: AdminCohort[] } = $props();

  const t = $derived(T.admin.growth.cohort);
  let by = $state<"months" | "weeks">("months");
  const rows = $derived((by === "weeks" && weeks ? weeks : months).toReversed());
  const later = $derived(by === "months" ? Math.max(0, ...months.map((c) => c.months.length)) : 0);
  const n = $derived(new Intl.NumberFormat(intlLocale()));
  const share = $derived(new Intl.NumberFormat(intlLocale(), { style: "percent", maximumFractionDigits: 0 }));
  const date = $derived(new Intl.DateTimeFormat(intlLocale(), { ...(by === "weeks" ? { day: "numeric", month: "numeric", year: "numeric" } : { month: "short", year: "numeric" }), timeZone: TIME_ZONE } as Intl.DateTimeFormatOptions));
  const cell = "h-9 min-w-14 border border-surface-1 px-1.5 text-center tabular-nums";
</script>

{#snippet shown(rate: AdminRate, partial: boolean, note: string)}
  {#if rate.known === 0}
    <td class={[cell, "text-muted"]}><span aria-hidden="true">–</span><span class="sr-only">{T.admin.growth.unknown}</span></td>
  {:else if rate.active === null}
    <td class={[cell, "text-muted"]}><span aria-hidden="true">·</span><span class="sr-only">{T.admin.growth.few}</span></td>
  {:else}
    <td
      class={[cell, "series bg-[color-mix(in_srgb,var(--c)_calc(var(--share)*45%),var(--color-surface-1))]"]}
      style:--c-light={seriesColor(0, "light")}
      style:--c-dark={seriesColor(0, "dark")}
      style:--share={rate.active / rate.known}
      title={`${fill(T.admin.growth.of, { active: n.format(rate.active), known: n.format(rate.known) })}${partial ? ` · ${note}` : ""}`}>{share.format(rate.active / rate.known)}{#if partial}<span aria-hidden="true">*</span><span class="sr-only">{note}</span>{/if}</td
    >
  {/if}
{/snippet}

<div class="flex flex-wrap items-center justify-between gap-2">
  <h3 class="m-0">{title}</h3>
  {#if weeks}
    <div class="flex gap-1" role="group" aria-label={t.by}>
      {#each ["months", "weeks"] as const as way (way)}
        <button class={["btn btn-sm", by === way ? "btn-primary" : "btn-ghost"]} aria-pressed={by === way} onclick={() => (by = way)}>{t[way]}</button>
      {/each}
    </div>
  {/if}
</div>
{#if rows.length}
  <!-- relative: the sr-only texts would otherwise widen the page past the table's own scrolling -->
  <div class="relative mt-2 overflow-x-auto overscroll-x-contain">
    <table class="border-collapse text-sm">
      <thead class="text-xs text-secondary">
        <tr>
          <th class="pr-3 text-left font-medium" scope="col">{by === "weeks" ? t.week : t.month}</th>
          <th class="px-2 text-right font-medium" scope="col">{t.n}</th>
          {#each GROWTH_DAYS as days (days)}<th class="px-1 font-medium whitespace-nowrap" scope="col">{fill(t.after, { days })}</th>{/each}
          {#each { length: later }, i (i)}<th class={["px-1 font-medium whitespace-nowrap", i === 0 && "pl-4"]} scope="col">{fill(t.later, { n: i + 1 })}</th>{/each}
        </tr>
      </thead>
      <tbody>
        {#each rows as row (row.at)}
          <tr>
            <th class="pr-3 text-left font-medium whitespace-nowrap" scope="row">{date.format(row.at)}</th>
            <td class="px-2 text-right whitespace-nowrap tabular-nums">{n.format(row.n)}{#if row.deleted}<span class="block text-xs text-muted">{fill(t.deleted, { n: n.format(row.deleted) })}</span>{/if}</td>
            {#each row.days as rate, i (i)}{@render shown(rate, rate.known < row.n, fill(t.partial, { known: n.format(rate.known), n: n.format(row.n) }))}{/each}
            {#each row.months as active, i (i)}{@render shown({ known: row.n, active }, i === row.months.length - 1, fill(t.partial, { known: 0, n: n.format(row.n) }))}{/each}
          </tr>
        {/each}
      </tbody>
    </table>
  </div>
  <p class="mt-2 mb-0 text-xs text-muted">{t.note}</p>
{:else}
  <p class="text-secondary">{t.none}</p>
{/if}
