<script lang="ts">
  // The admin page's growth tab: whether people and groups stay (src/lib/growth.ts has the definitions).
  // Asked only when the tab is opened, and again when the trend charts' range changes, which it shares.
  import type { AdminBringer, AdminGrowth, AdminRate, AdminStaying } from "#shared/api.ts";
  import { GROWTH_DAYS, RATE_MIN } from "#shared/api.ts";
  import { TIME_ZONE } from "#core/format.ts";
  import { percent, PLATFORMS, ROW } from "#lib/admin-parts.ts";
  import type { TrendView } from "#lib/admin-trends.svelte.ts";
  import { api, errorText } from "#lib/api.ts";
  import AdminTrend from "#lib/components/charts/AdminTrend.svelte";
  import Loading from "#lib/components/ui/Loading.svelte";
  import Stat from "#lib/components/ui/Stat.svelte";
  import { clock } from "#lib/format.ts";
  import { fill, intlLocale, T } from "#lib/i18n.svelte.ts";
  import AdminCohorts from "./AdminCohorts.svelte";
  import AdminTrendRange from "./AdminTrendRange.svelte";

  let { trends }: { trends: TrendView } = $props();

  const t = $derived(T.admin.growth);
  let view = $state.raw<AdminGrowth | null>(null);
  let error = $state("");
  let asked = 0;

  async function load(from: number, to: number) {
    const mine = ++asked;
    try {
      const got = await api.adminGrowth({ from, to });
      if (mine !== asked) return;
      view = got;
      error = "";
    } catch (e) {
      if (mine === asked) error = errorText(e);
    }
  }
  // The same time as the other tabs' charts, and anew after Päivitä.
  $effect(() => {
    if (trends.data) void load(trends.data.from, trends.data.to);
  });

  const n = $derived(new Intl.NumberFormat(intlLocale(), { maximumFractionDigits: 1 }));
  const date = $derived(new Intl.DateTimeFormat(intlLocale(), { day: "numeric", month: "numeric", year: "numeric", timeZone: TIME_ZONE }));
  const dayMonth = $derived(new Intl.DateTimeFormat(intlLocale(), { day: "numeric", month: "long", timeZone: TIME_ZONE }));
  const month = $derived(new Intl.DateTimeFormat(intlLocale(), { month: "long", year: "numeric", timeZone: TIME_ZONE }));
  const tiles = "grid grid-cols-2 gap-2.5 md:grid-cols-4";
  const zoom = (from: number, to: number) => trends.zoom(from, to);

  const share = (r: AdminRate) => (r.known === 0 ? t.unknown : r.active === null ? t.few : percent(r.active / r.known));
  const outOf = (r: AdminRate) => (r.active === null ? undefined : fill(t.of, { active: n.format(r.active), known: n.format(r.known) }));
  /** A group's share, or why there is none yet. */
  const stayed = (b: AdminBringer) =>
    b.stayed.active !== null ? share(b.stayed)
    : b.knownFrom === null ? t.bringers.more
    : b.stayed.known ? fill(t.bringers.few, { n: n.format(b.stayed.known), min: n.format(RATE_MIN) })
    : fill(t.bringers.from, { date: dayMonth.format(b.knownFrom) });
  const compared = (days: number, before: number | null | undefined) => (before == null ? t.no_before : fill(t.before, { days, n: n.format(before) }));
  /** Groups active in two calendar months or more. */
  const established = $derived(view ? view.groups.activeMonths[1] + view.groups.activeMonths[2] + view.groups.activeMonths[3] : 0);
  const per = (a: number, b: number) => (b ? n.format(a / b) : "–");
</script>

{#snippet level(label: string, values: number[])}
  {#if view}<AdminTrend {label} step={view.series.step} at={view.series.at} end={view.series.end} parts={[{ values }]} level onzoom={zoom} />{/if}
{/snippet}

{#snippet counts(rows: [string, number][])}
  <ul>
    {#each rows as [label, value] (label)}
      <li class={ROW}><span>{label}</span><strong class="tabular-nums">{n.format(value)}</strong></li>
    {/each}
  </ul>
{/snippet}

{#snippet staying(s: AdminStaying, w: typeof t.people)}
  <div class="mt-4 grid gap-5 md:grid-cols-2">
    <div>
      <h3>{w.states}</h3>
      {@render counts([[t.state_active, s.active], [t.state_quiet, s.quiet], [w.never, s.never], [w.returned, s.returned]])}
    </div>
    <div>
      <h3>{w.months}</h3>
      {@render counts(s.activeMonths.map((count, i) => [i === 3 ? t.months4 : String(i + 1), count]))}
    </div>
  </div>
  <div class="mt-4 max-w-160">
    <AdminTrend
      label={w.split}
      step="month"
      level
      at={s.split.at}
      end={s.split.end}
      parts={(["joined", "kept", "returned"] as const).map((part) => ({ name: t.split[part], values: s.split[part] }))}
    />
  </div>
{/snippet}

{#if error}<p class="notice mb-0" role="alert">{error}</p>{/if}
{#if view}
  {@const { people, groups, period, series, active } = view}
  <section>
    <h2>{t.title}</h2>
    <p class="text-secondary">{t.text} {fill(t.as_of, { time: clock(view.asOf) })}</p>
    <div class={tiles}>
      <Stat label={t.established} value={n.format(established)} sub={fill(t.established_sub, { share: groups.total ? percent(established / groups.total) : "–" })} />
      <Stat label={t.later} value={share(people.later)} sub={outOf(people.later)} />
      <Stat label={t.active} value={n.format(active.month)} sub={fill(t.active_sub, { week: n.format(active.week), day: n.format(active.day) })} />
      <Stat label={t.stickiness} value={active.month ? percent(active.week / active.month) : "–"} sub={t.stickiness_sub} />
      <Stat label={t.accounts} value={n.format(view.accounts)} />
      {#each view.rolling as r (r.days)}<Stat label={fill(t.rolling, { days: r.days })} value={n.format(r.n)} sub={compared(r.days, r.before)} />{/each}
      <Stat label={t.drinks} value={n.format(view.drinks)} sub={fill(t.drinks_sub, { n: n.format(view.drinksBefore) })} />
    </div>
  </section>

  <section class="card">
    <h2>{t.period}</h2>
    <AdminTrendRange {trends} />
    <p class="mt-3 text-[0.9rem] text-secondary">{fill(t.period_text, { days: n.format(period.days) })}</p>
    <div class="grid grid-cols-2 gap-2.5 md:grid-cols-5">
      <Stat label={t.period_accounts} value={n.format(period.now.accounts)} sub={compared(period.days, period.before?.accounts)} />
      <Stat label={t.period_active} value={n.format(period.now.active)} sub={compared(period.days, period.before?.active)} />
      <Stat label={t.period_groups} value={n.format(period.now.groups)} sub={compared(period.days, period.before?.groups)} />
      <Stat label={t.period_drinks} value={n.format(period.now.drinks)} sub={compared(period.days, period.before?.drinks)} />
      <Stat label={t.period_evenings} value={per(period.now.evenings, period.now.active)} sub={fill(t.period_evenings_sub, { n: per(period.now.drinks, period.now.evenings) })} />
    </div>
    <div class="mt-4 grid gap-5 md:grid-cols-2">
      {@render level(t.chart.accounts, series.counts.accounts)}
      <AdminTrend label={t.chart.joined} step={series.step} at={series.at} end={series.end} parts={[{ values: series.counts.joined }]} onzoom={zoom} />
      {@render level(t.chart.month, series.counts.month)}
      {@render level(t.chart.week, series.counts.week)}
      <AdminTrend label={t.chart.day} step={series.step} at={series.at} end={series.end} parts={[{ values: series.counts.day }]} average onzoom={zoom} />
      {@render level(t.chart.groups, series.counts.groups)}
      <AdminTrend label={t.chart.drinks} step={series.step} at={series.at} end={series.end} parts={[{ values: series.counts.drinks }]} onzoom={zoom} />
    </div>
  </section>

  <section class="card">
    <h2>{t.groups.title}</h2>
    <p class="text-[0.9rem] text-secondary">{t.groups.text}</p>
    <div class="grid grid-cols-2 gap-2.5 md:grid-cols-3">
      <Stat label={t.groups_active} value={n.format(groups.active)} sub={fill(t.groups_active_sub, { week: n.format(groups.active7), total: n.format(groups.total) })} />
      <Stat label={t.members_per_active} value={groups.membersPerActive === null ? "–" : n.format(groups.membersPerActive)} sub={t.members_per_active_sub} />
      <Stat label={t.used} value={groups.used ? n.format(groups.used.last30) : "–"} sub={groups.used ? fill(t.used_sub, { week: n.format(groups.used.last7), months: n.format(groups.used.months2), since: date.format(groups.used.since) }) : t.used_none} />
    </div>
    {@render staying(groups, t.groups)}
    <div class="mt-5"><AdminCohorts title={t.groups.cohorts} months={groups.months} /></div>
  </section>

  <section class="card">
    <h2>{t.people.title}</h2>
    <p class="text-[0.9rem] text-secondary">{t.people.text}</p>
    <div class={tiles}>
      {#each people.days as r, i (i)}<Stat label={fill(t.back_after, { days: GROWTH_DAYS[i]! })} value={share(r)} sub={outOf(r)} />{/each}
    </div>
    {@render staying(people, t.people)}
    <div class="mt-5"><AdminCohorts title={t.people.cohorts} months={people.months} weeks={people.weeks} /></div>
  </section>

  <section class="card">
    <h2>{t.origins.title}</h2>
    <p class="text-[0.9rem] text-secondary">{t.origins.text}</p>
    <div class="overflow-x-auto overscroll-x-contain">
      <table class="w-full border-collapse text-sm">
        <thead class="text-xs text-secondary">
          <tr>
            <th class="py-1 pr-3 text-left font-medium" scope="col">{t.origins.kind}</th>
            <th class="px-2 text-right font-medium" scope="col">{t.origins.n}</th>
            <th class="px-2 text-right font-medium" scope="col">{t.origins.logged}</th>
            {#each GROWTH_DAYS as days (days)}<th class="px-2 text-right font-medium whitespace-nowrap" scope="col">{fill(t.cohort.after, { days })}</th>{/each}
            <th class="px-2 text-right font-medium" scope="col">{t.origins.later}</th>
          </tr>
        </thead>
        <tbody>
          {#each view.origins as o, i (`${o.by}:${o.key}`)}
            <tr class={["border-t", view.origins[i - 1]?.by === o.by ? "border-line-soft" : "border-line"]}>
              <th class="min-w-44 py-1.5 pr-3 text-left font-normal" scope="row">{o.by === "login" ? fill(t.origins.login, { name: PLATFORMS[o.key] ?? t.origins.none }) : t.origins[o.by][o.key === "yes" ? "yes" : "no"]}</th>
              <td class="px-2 text-right tabular-nums">{n.format(o.n)}</td>
              <td class="px-2 text-right tabular-nums">{n.format(o.logged)}</td>
              {#each [...o.days, o.later] as r, k (k)}<td class={["px-2 text-right tabular-nums", r.active === null && "text-xs text-muted"]} title={outOf(r)}>{share(r)}</td>{/each}
            </tr>
          {/each}
        </tbody>
      </table>
    </div>
  </section>

  <div class="grid gap-4 md:grid-cols-2">
    <section class="card">
      <h2>{t.bringers.title}</h2>
      <p class="text-[0.9rem] text-secondary">{t.bringers.text}</p>
      {#if view.bringers.length}
        <ol>
          {#each view.bringers as b, i (i)}
            <li class={[ROW, "items-center"]}>
              <span>{T.admin.trends.group_kinds[b.kind]}<span class="block text-xs text-muted">{fill(t.bringers.members, { n: n.format(b.members), month: month.format(b.created) })}</span></span>
              <span class="text-right"><strong>{fill(t.bringers.brought, { n: n.format(b.brought) })}</strong><span class="block text-xs text-muted">{fill(t.bringers.stayed, { rate: stayed(b) })}</span></span>
            </li>
          {/each}
        </ol>
      {:else}
        <p class="text-secondary">{t.bringers.none}</p>
      {/if}
    </section>
    <section class="card card-panel">
      <h2>{t.how.title}</h2>
      <ul class="list-disc pl-5 text-[0.9rem] text-secondary">
        {#each t.how.rows as row, i (i)}<li class="mb-1.5">{row}</li>{/each}
      </ul>
    </section>
  </div>
{:else if !error && !trends.error}
  <Loading text={T.loading.admin} tall />
{:else if trends.error}
  <p class="notice mb-0" role="alert">{trends.error}</p>
{/if}
