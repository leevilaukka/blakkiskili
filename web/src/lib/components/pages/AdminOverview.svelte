<script lang="ts">
  // The admin page's overview: the bots' and the site's numbers, and their trends.
  import { ADMIN_GROUP_KINDS, type AdminView } from "#shared/api.ts";
  import type { TrendView } from "#lib/admin-trends.svelte.ts";
  import AdminTrend from "#lib/components/charts/AdminTrend.svelte";
  import Stat from "#lib/components/ui/Stat.svelte";
  import { fill, intlLocale, T } from "#lib/i18n.svelte.ts";
  import AdminTrendRange from "./AdminTrendRange.svelte";

  let { view, trends }: { view: AdminView; trends: TrendView } = $props();

  const n = $derived(new Intl.NumberFormat(intlLocale()));
  const b = $derived(T.admin.bot);
  const w = $derived(T.admin.web);
  const stats = "grid grid-cols-2 gap-2.5";
  const zoom = (from: number, to: number) => trends.zoom(from, to);
</script>

{#snippet timed(label: string, parts: { name?: string; values: number[] }[])}
  {#if trends.data}
    {@const { step, at, end } = trends.data.timed}
    <AdminTrend {label} {step} {at} {end} {parts} onzoom={zoom} />
  {/if}
{/snippet}

<div class="grid gap-4 min-[62rem]:grid-cols-2">
  <section class="min-w-0">
    <h2 class="flex items-center gap-2">{b.title}</h2>
    <div class={stats}>
      <Stat label={b.users} value={n.format(view.bot.users)} />
      <Stat label={b.users_by_language} value={n.format(view.bot.usersByLocale.fi)} sub={fill(b.users_by_language_sub, { en: n.format(view.bot.usersByLocale.en), sv: n.format(view.bot.usersByLocale.sv), none: n.format(view.bot.usersByLocale.none) })} />
      <Stat label={b.new_users7} value={n.format(view.bot.newUsers7)} sub={fill(T.admin.d30_n, { n: n.format(view.bot.newUsers30) })} />
      <Stat label={b.active_users7} value={n.format(view.bot.activeUsers7)} sub={fill(b.active_users30, { n: n.format(view.bot.activeUsers30) })} />
      <Stat label={b.groups} value={n.format(view.bot.groups)} sub={fill(b.groups_split, { telegram: n.format(view.bot.telegramGroups), discord: n.format(view.bot.discordGroups), web: n.format(view.web.webGroups) })} />
      <Stat label={b.active_groups7} value={n.format(view.bot.activeGroups7)} sub={fill(T.admin.d30_n, { n: n.format(view.bot.activeGroups30) })} />
      <Stat label={b.memberships} value={n.format(view.bot.groupMembers)} sub={b.memberships_sub} />
      <Stat label={b.drinks} value={n.format(view.bot.drinks)} />
      <Stat label={b.drinks24h} value={n.format(view.bot.drinks24h)} sub={fill(T.admin.d7_d30, { a: n.format(view.bot.drinks7), b: n.format(view.bot.drinks30) })} />
      <Stat label={b.favorites} value={n.format(view.bot.favorites)} sub={b.favorites_sub} />
      <Stat label={b.calibration} value={n.format(view.bot.calibrationReadings)} sub={fill(T.admin.on_accounts, { n: n.format(view.bot.calibrationAccounts) })} />
      <Stat label={b.alcohol} value={`${n.format(Math.round(view.bot.alcoholGrams))} g`} sub={b.alcohol_sub} />
    </div>
  </section>

  <section class="min-w-0">
    <h2 class="flex items-center gap-2">{w.title}</h2>
    <div class={stats}>
      <Stat label={w.sessions} value={n.format(view.web.sessions)} sub={fill(T.admin.on_accounts, { n: n.format(view.web.accounts) })} />
      <Stat label={w.active1} value={n.format(view.web.activeAccounts1)} sub={fill(T.admin.d7_d30, { a: n.format(view.web.activeAccounts7), b: n.format(view.web.activeAccounts30) })} />
      <Stat label={w.sessions7} value={n.format(view.web.sessions7)} sub={fill(T.admin.d30_n, { n: n.format(view.web.sessions30) })} />
      <Stat label={w.live} value={n.format(view.web.liveViewers)} />
      <Stat label={w.groups} value={n.format(view.web.webGroups)} sub={fill(T.admin.created30, { n: n.format(view.web.webGroups30) })} />
      <Stat label={w.jams} value={n.format(view.web.activeJams)} />
      <Stat label={w.screen_links} value={n.format(view.web.screenLinks)} sub={fill(T.admin.created30, { n: n.format(view.web.screenLinks30) })} />
      <Stat label={w.catalogue} value={view.catalogue.ready ? n.format(view.catalogue.drinks) : "–"} sub={view.catalogue.ready ? w.catalogue_ready : w.catalogue_missing} />
    </div>
  </section>
</div>

<section class="card">
  <h2 class="flex items-center gap-2">{T.admin.trends.title}</h2>
  <p class="text-[0.9rem] text-secondary">{T.admin.trends.text}</p>
  <AdminTrendRange {trends} />
  {#if trends.data}
    {@const counts = trends.data.timed.counts}
    <div class="mt-4 grid gap-5 md:grid-cols-2">
      {@render timed(T.admin.trends.drinks, [{ values: counts.drinks }])}
      {@render timed(T.admin.trends.users, [{ values: counts.users }])}
      {@render timed(T.admin.trends.groups, ADMIN_GROUP_KINDS.map((kind) => ({ name: T.admin.trends.group_kinds[kind], values: counts[kind] })))}
    </div>
  {/if}
</section>
