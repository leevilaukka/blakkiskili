<script lang="ts">
  // The admin page's features tab: searches, the installed app, the API, loading times, where people came from,
  // accounts kept in the browser, the year review and announcements.
  import type { AdminDailyTrend, AdminView } from "#shared/api.ts";
  import { SPEED_DEVICES, SPEED_METRICS, SPEED_PAGES, SPEED_STEPS, type AdminPageSpeed } from "#shared/pagespeed.ts";
  import { percent, PLATFORMS, ROW } from "#lib/admin-parts.ts";
  import type { TrendView } from "#lib/admin-trends.svelte.ts";
  import AdminTrend from "#lib/components/charts/AdminTrend.svelte";
  import Stat from "#lib/components/ui/Stat.svelte";
  import { clock, date } from "#lib/format.ts";
  import { fill, intlLocale, T } from "#lib/i18n.svelte.ts";
  import AdminTrendRange from "./AdminTrendRange.svelte";

  let { view, trends }: { view: AdminView; trends: TrendView } = $props();

  const n = $derived(new Intl.NumberFormat(intlLocale()));
  const zoom = (from: number, to: number) => trends.zoom(from, to);

  const featureRows = (feature: "search" | "barcode") => view.alkometriikka.rows.filter((r) => r.feature === feature);
  const featureTotal = (feature: "search" | "barcode", key: "last7" | "last30" | "total") => featureRows(feature).reduce((sum, r) => sum + r[key], 0);
  // The installed app (PWA): the install prompt's events, summed over where and how.
  const appTotal = (event: string, key: "last7" | "last30" | "total", source?: string) =>
    view.app.rows.filter((r) => r.event === event && (!source || r.source === source)).reduce((sum, r) => sum + r[key], 0);

  // Loading times: a row for each page and window, its metrics side by side (null: not measured).
  const speedRows = $derived(
    SPEED_PAGES.flatMap((page) =>
      SPEED_DEVICES.flatMap((device) => {
        const metrics = SPEED_METRICS.map((metric) => view.pageSpeed.find((r) => r.page === page && r.device === device && r.metric === metric) ?? null);
        const uses = Math.max(...metrics.map((m) => m?.uses ?? 0));
        return uses ? [{ page, device, metrics, uses }] : [];
      }),
    ),
  );
  /** "2,5 s", "200 ms" or "0,1"; over the last step "yli 10 s". */
  const speedValue = ({ metric, p75 }: AdminPageSpeed) => {
    const at = p75 ?? SPEED_STEPS[metric].edges.at(-1)!;
    const text = metric === "cls" ? n.format(at / 1000) : metric === "lcp" ? `${n.format(at / 1000)} s` : `${n.format(at)} ms`;
    return p75 === null ? fill(T.admin.page_speed.over, { x: text }) : text;
  };

  /** "4 % käynneistä", or nothing when there were no visits to compare with. */
  const conversion = (made: number, visits: number) =>
    visits ? fill(T.admin.sources.conversion, { pct: percent(made / visits) }) : "";
</script>

{#snippet yearCounts(rows: AdminView["yearReview"], none: string)}
  {#each rows as y (y.year)}
    <h4 class="mt-3 mb-1.5 font-bold">{fill(T.admin.year_review.year, { year: y.year })}</h4>
    <div class="grid grid-cols-[repeat(auto-fit,minmax(11rem,1fr))] gap-2.5">
      <Stat label={T.admin.year_review.opened} value={n.format(y.opened)} />
      <Stat
        label={T.admin.year_review.finished}
        value={n.format(y.finished)}
        sub={y.opened ? fill(T.admin.year_review.finished_sub, { pct: (y.finished / y.opened).toLocaleString(intlLocale(), { style: "percent", maximumFractionDigits: 0 }) }) : undefined}
      />
      <Stat label={T.admin.year_review.shared} value={n.format(y.shared)} />
    </div>
  {:else}
    <p class="text-secondary">{none}</p>
  {/each}
{/snippet}

{#snippet daily(label: string, key: AdminDailyTrend)}
  {#if trends.data}
    {@const { step, at, end, counts } = trends.data.daily}
    <AdminTrend {label} {step} {at} {end} parts={[{ values: counts[key] }]} average={key === "localUsed"} onzoom={zoom} />
  {/if}
{/snippet}

<section class="card">
  <h2 class="flex items-center gap-2">{T.admin.trends.features}</h2>
  <AdminTrendRange {trends} />
</section>

<section class="card">
  <h2 class="flex items-center gap-2">{T.admin.searches.title}</h2>
  <p class="text-[0.9rem] text-secondary">{T.admin.searches.text}</p>
  <div class="grid gap-5 md:grid-cols-2">
    {@render daily(T.admin.searches.searches_trend, "search")}
    {@render daily(T.admin.searches.barcodes_trend, "barcode")}
  </div>
  <div class="grid gap-x-6 gap-y-4 md:grid-cols-2">
    {#each ["search", "barcode"] as const as feature (feature)}
      <div>
        <h3 class="flex justify-between gap-3">
          <span>{T.admin.searches[feature]}</span>
          <span class="text-sm font-normal text-secondary tabular-nums">
            {fill(T.admin.searches.totals, { a: n.format(featureTotal(feature, "last7")), b: n.format(featureTotal(feature, "last30")), c: n.format(featureTotal(feature, "total")) })}
          </span>
        </h3>
        {#each featureRows(feature) as r (`${r.surface}:${r.outcome}`)}
          <div class={[ROW, "items-center"]}>
            <span>{T.admin.searches.surfaces[r.surface] ?? r.surface} · {T.admin.searches.outcomes[r.outcome] ?? r.outcome}</span>
            <span class="tabular-nums"><strong>{n.format(r.last30)}</strong> <span class="text-secondary">{T.admin.per30}</span></span>
          </div>
        {:else}
          <p class="text-secondary">{T.admin.searches.none}</p>
        {/each}
      </div>
    {/each}
  </div>
</section>

<section class="card">
  <h2 class="flex items-center gap-2">{T.admin.app.title}</h2>
  <p class="text-[0.9rem] text-secondary">{T.admin.app.text}</p>
  <div class="grid grid-cols-[repeat(auto-fit,minmax(11rem,1fr))] gap-2.5">
    <Stat label={T.admin.app.users} value={n.format(view.app.accounts)} sub={fill(T.admin.h24_d7_d30, { a: n.format(view.app.active1), b: n.format(view.app.active7), c: n.format(view.app.active30) })} />
    <Stat label={T.admin.app.installs30} value={n.format(appTotal("installed", "last30"))} sub={fill(T.admin.app.installs30_sub, { a: n.format(appTotal("installed", "last30", "popup")), b: n.format(appTotal("installed", "total")) })} />
    <Stat label={T.admin.app.shown30} value={n.format(appTotal("shown", "last30", "popup"))} sub={fill(T.admin.app.shown30_sub, { a: n.format(appTotal("later", "last30", "popup")), b: n.format(appTotal("shown", "last30", "settings")) })} />
  </div>
  <div class="mt-4 grid gap-5 md:grid-cols-2">
    {@render daily(T.admin.app.prompts_trend, "installShown")}
    {@render daily(T.admin.app.installs_trend, "installed")}
  </div>
  {#each view.app.rows as r (`${r.event}:${r.source}:${r.method}`)}
    <div class={[ROW, "items-center"]}>
      <span>{T.admin.app.events[r.event] ?? r.event} · {T.admin.app.sources[r.source] ?? r.source} · {T.admin.app.methods[r.method] ?? r.method}</span>
      <span class="tabular-nums"><strong>{n.format(r.last30)}</strong> <span class="text-secondary">{fill(T.admin.per30_total, { n: n.format(r.total) })}</span></span>
    </div>
  {:else}
    <p class="text-secondary">{T.admin.app.none}</p>
  {/each}
</section>

<section class="card">
  <h2 class="flex items-center gap-2">{T.admin.api.title}</h2>
  <p class="text-[0.9rem] text-secondary">{T.admin.api.text}</p>
  <div class="grid grid-cols-[repeat(auto-fit,minmax(11rem,1fr))] gap-2.5">
    <Stat label={T.admin.api.users} value={n.format(view.api.active30)} sub={fill(T.admin.h24_d7_d30, { a: n.format(view.api.active1), b: n.format(view.api.active7), c: n.format(view.api.active30) })} />
    <Stat label={T.admin.api.tokens} value={n.format(view.api.tokens)} />
  </div>
  <div class="mt-4">{@render daily(T.admin.api.trend, "api")}</div>
  {#each view.api.rows as r (r.route)}
    <div class={[ROW, "items-center"]}>
      <span class="break-all">{r.route}{r.refused30 ? ` · ${fill(T.admin.api.refused, { n: n.format(r.refused30) })}` : ""}</span>
      <span class="tabular-nums"><strong>{n.format(r.last30)}</strong> <span class="text-secondary">{fill(T.admin.per30_total, { n: n.format(r.total) })}</span></span>
    </div>
  {:else}
    <p class="text-secondary">{T.admin.api.none}</p>
  {/each}
</section>

<section class="card">
  <h2 class="flex items-center gap-2">{T.admin.page_speed.title}</h2>
  <p class="text-[0.9rem] text-secondary">{T.admin.page_speed.text}</p>
  {#if speedRows.length}
    <table class="w-full border-collapse text-sm [&_:is(th,td)]:border-t [&_:is(th,td)]:border-line-soft [&_:is(th,td)]:py-2 [&_:is(th,td)]:pr-2 [&_:is(th,td)]:text-left [&_:is(th,td)]:align-top [&_thead_th]:border-0 [&_thead_th]:text-secondary">
      <thead>
        <tr>
          <th scope="col">{T.admin.page_speed.page}</th>
          {#each SPEED_METRICS as m (m)}<th scope="col">{T.admin.page_speed.metrics[m]}</th>{/each}
        </tr>
      </thead>
      <tbody>
        {#each speedRows as r (r.page + r.device)}
          <tr>
            <th scope="row" class="font-medium">
              {T.admin.page_speed.pages[r.page]}
              <span class="block font-normal text-secondary">{T.admin.page_speed.devices[r.device]} · {n.format(r.uses)}</span>
            </th>
            {#each r.metrics as m, i (i)}
              <td class="tabular-nums">
                {#if m}
                  <strong class={m.p75 === null || m.p75 > SPEED_STEPS[m.metric].good ? "text-danger" : ""}>{speedValue(m)}</strong>
                  <span class="block text-secondary">{fill(T.admin.page_speed.good, { pct: m.good.toLocaleString(intlLocale(), { style: "percent" }) })}</span>
                {:else}–{/if}
              </td>
            {/each}
          </tr>
        {/each}
      </tbody>
    </table>
    <p class="mt-2 text-[0.9rem] text-secondary">{T.admin.page_speed.metrics_text}</p>
  {:else}
    <p class="text-secondary">{T.admin.page_speed.none}</p>
  {/if}
</section>

<section class="card">
  <h2 class="flex items-center gap-2">{T.admin.sources.title}</h2>
  <p class="text-[0.9rem] text-secondary">{T.admin.sources.text}</p>
  {#each view.signupSources as s (s.source)}
    <h3 class="mt-3 mb-1.5 text-base font-bold">{T.admin.sources.names[s.source] ?? s.source}</h3>
    <div class="grid grid-cols-[repeat(auto-fit,minmax(11rem,1fr))] gap-2.5">
      <Stat label={T.admin.sources.visits30} value={n.format(s.visits.last30)} sub={fill(T.admin.sources.in_all, { n: n.format(s.visits.total) })} />
      <Stat label={T.admin.sources.accounts30} value={n.format(s.accounts.last30)} sub={[conversion(s.accounts.last30, s.visits.last30), fill(T.admin.sources.in_all, { n: n.format(s.accounts.total) })].filter(Boolean).join(" · ")} />
      <Stat label={T.admin.sources.local30} value={n.format(s.local.last30)} sub={[conversion(s.local.last30, s.visits.last30), fill(T.admin.sources.in_all, { n: n.format(s.local.total) })].filter(Boolean).join(" · ")} />
    </div>
    {#each s.methods as m (m.method)}
      <div class={[ROW, "items-center"]}>
        <span>{m.method === "bot" ? T.admin.sources.in_bot : (PLATFORMS[m.method] ?? m.method)}</span>
        <span class="tabular-nums"><strong>{n.format(m.last30)}</strong> <span class="text-secondary">{fill(T.admin.per30_total, { n: n.format(m.total) })}</span></span>
      </div>
    {/each}
  {:else}
    <p class="text-secondary">{T.admin.sources.none}</p>
  {/each}
</section>

<section class="card">
  <h2 class="flex items-center gap-2">{T.admin.local.title}</h2>
  <p class="text-[0.9rem] text-secondary">{T.admin.local.text}</p>
  <div class="grid grid-cols-[repeat(auto-fit,minmax(11rem,1fr))] gap-2.5">
    <Stat label={T.admin.local.started30} value={n.format(view.localAccounts.started.last30)} sub={fill(T.admin.sources.in_all, { n: n.format(view.localAccounts.started.total) })} />
    <Stat label={T.admin.local.used_today} value={n.format(view.localAccounts.daily.at(-1)?.used ?? 0)} sub={fill(T.admin.local.yesterday, { n: n.format(view.localAccounts.daily.at(-2)?.used ?? 0) })} />
    <Stat label={T.admin.local.moved30} value={n.format(view.localAccounts.moved.last30)} sub={fill(T.admin.sources.in_all, { n: n.format(view.localAccounts.moved.total) })} />
  </div>
  <div class="mt-4 grid gap-5 md:grid-cols-2">
    {@render daily(T.admin.local.used_trend, "localUsed")}
    {@render daily(T.admin.local.started_trend, "localStarted")}
  </div>
</section>

<section class="card">
  <h2 class="flex items-center gap-2">{T.admin.year_review.title}</h2>
  <p class="text-[0.9rem] text-secondary">{T.admin.year_review.text}</p>
  <h3 class="mt-3 text-base font-bold">{T.admin.year_review.own}</h3>
  {@render yearCounts(view.yearReview, T.admin.year_review.none)}
  <h3 class="mt-5 text-base font-bold">{T.admin.year_review.groups}</h3>
  <p class="text-[0.9rem] text-secondary">{T.admin.year_review.groups_text}</p>
  {@render yearCounts(view.groupYearReview, T.admin.year_review.groups_none)}
</section>

<section class="card">
  <h2 class="flex items-center gap-2">{T.admin.announcements.title}</h2>
  <p class="text-[0.9rem] text-secondary">{T.admin.announcements.text}</p>
  {#if view.announcements.length}
    <ul>
      {#each view.announcements as a (a.publishedAt)}
        <li class={[ROW, "items-center"]}>
          <span class="grid min-w-0 gap-0.5 wrap-anywhere">
            <strong>{a.title}</strong>
            <span class="text-[0.9rem] text-secondary">{date(a.publishedAt)} {clock(a.publishedAt)}{a.push ? ` · ${T.admin.announcements.push}` : ""}</span>
          </span>
          <span class="grid flex-none justify-items-end tabular-nums">
            <strong>{n.format(a.seen)} / {n.format(a.eligible)}</strong>
            <span class="text-[0.9rem] text-secondary">{a.eligible ? Math.round((a.seen / a.eligible) * 100) : 0} %</span>
          </span>
        </li>
      {/each}
    </ul>
  {:else}
    <p class="text-secondary">{T.admin.announcements.none}</p>
  {/if}
</section>
