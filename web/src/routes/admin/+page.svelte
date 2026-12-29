<script lang="ts">
  import Loading from "#lib/components/ui/Loading.svelte";
  import { ask } from "#lib/ui/confirm.svelte.ts";
  import ErrorToast from "#lib/components/ui/ErrorToast.svelte";
  import { goto } from "$app/navigation";
  import { onMount } from "svelte";
  import { ADMIN_GROUP_KINDS, type AdminAccount, type AdminAdder, type AdminDailyTrend, type AdminGroup, type AdminProduct, type AdminView, type CustomProductRequest, type RestrictionScope } from "#shared/api.ts";
  import { SPEED_DEVICES, SPEED_METRICS, SPEED_PAGES, SPEED_STEPS, type AdminPageSpeed } from "#shared/pagespeed.ts";
  import { api, ApiError, errorText } from "#lib/api.ts";
  import { clock, date } from "#lib/format.ts";
  import { fill, intlLocale, lang, T } from "#lib/i18n.svelte.ts";
  import Icon from "#lib/components/ui/Icon.svelte";
  import AdminTrend from "#lib/components/charts/AdminTrend.svelte";
  import AdminTrendRange from "#lib/components/pages/AdminTrendRange.svelte";
  import AdminServer from "#lib/components/pages/AdminServer.svelte";
  import CustomProductForm from "#lib/components/drinks/CustomProductForm.svelte";
  import Sheet from "#lib/components/ui/Sheet.svelte";
  import Stat from "#lib/components/ui/Stat.svelte";
  import { session } from "#lib/session.svelte.ts";
  import { adminCsv, adminExportSheets, adminMetrics } from "#lib/admin-export.ts";
  import { TrendView } from "#lib/admin-trends.svelte.ts";

  type AdminTab = "overview" | "usage" | "features" | "analytics" | "server" | "products" | "adders" | "groups" | "restrictions";
  const TAB_ORDER: AdminTab[] = ["overview", "usage", "features", "analytics", "server", "products", "adders", "groups", "restrictions"];
  let view = $state<AdminView | null>(null);
  /** The trend charts, on two tabs: one range for them all. */
  const trends = new TrendView();
  const zoom = (from: number, to: number) => trends.zoom(from, to);
  let error = $state("");
  let busy = $state(false);
  let filter = $state("");
  let notice = $state("");
  let activeTab = $state<AdminTab>("overview");
  let exporting = $state<"csv" | "xlsx" | null>(null);
  let hasLoaded = false;

  const PLATFORMS: Record<string, string> = { telegram: "Telegram", discord: "Discord", google: "Google", microsoft: "Microsoft", github: "GitHub", passkey: "Passkey" };
  // The restriction's lengths, labelled by T.admin.restrictions.durations in the same order.
  const DURATION_HOURS: (number | null)[] = [1, 24, 7 * 24, 30 * 24, null];
  const n = $derived(new Intl.NumberFormat(intlLocale()));

  const count = "rounded-sm border border-line px-1.5 text-sm font-medium text-secondary";
  const productRow = "flex justify-between gap-3 border-t border-line-soft py-2.25";
  const stats = "grid grid-cols-2 gap-2.5";

  const featureRows = (feature: "search" | "barcode") => view?.alkometriikka.rows.filter((r) => r.feature === feature) ?? [];
  const featureTotal = (feature: "search" | "barcode", key: "last7" | "last30" | "total") => featureRows(feature).reduce((sum, r) => sum + r[key], 0);
  // The installed app (PWA): the install prompt's events, summed over where and how.
  const appTotal = (event: string, key: "last7" | "last30" | "total", source?: string) =>
    view?.app.rows.filter((r) => r.event === event && (!source || r.source === source)).reduce((sum, r) => sum + r[key], 0) ?? 0;

  // Loading times: a row for each page and window, its metrics side by side (null: not measured).
  const speedRows = $derived(
    SPEED_PAGES.flatMap((page) =>
      SPEED_DEVICES.flatMap((device) => {
        const metrics = SPEED_METRICS.map((metric) => view?.pageSpeed.find((r) => r.page === page && r.device === device && r.metric === metric) ?? null);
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

  const percent = (share: number) => share.toLocaleString(intlLocale(), { style: "percent", maximumFractionDigits: 1 });

  /** "4 % käynneistä", or nothing when there were no visits to compare with. */
  const conversion = (made: number, visits: number) =>
    visits ? fill(T.admin.sources.conversion, { pct: percent(made / visits) }) : "";

  /** A count with its word: `word` is one of the texts' plurals, `(n) => "tuote" | "tuotetta"`. */
  const plural = (x: number, word: (n: number) => string) => `${n.format(x)} ${word(x)}`;
  const adderDetails = (a: AdminAdder) =>
    [
      a.fullName,
      plural(a.products, T.admin.adders.product_word),
      a.openReports ? plural(a.openReports, T.admin.adders.report_word) : null,
      a.lastAddedAt ? fill(T.admin.adders.last_added, { date: date(a.lastAddedAt) }) : null,
    ]
      .filter(Boolean)
      .join(" · ");

  const products = $derived.by(() => {
    const items = view?.customProducts.items ?? [];
    const q = filter.trim().toLowerCase();
    return q ? items.filter((p) => p.name.toLowerCase().includes(q) || p.ean.includes(q) || p.adderName?.toLowerCase().includes(q)) : items;
  });
  const metrics = $derived.by(() => (view ? adminMetrics(view, lang.current) : []));
  let drinksWindow = $state<"last30" | "total">("last30");
  const topDrinks = $derived(view?.bot.topDrinks[drinksWindow] ?? []);

  const formatMetric = (value: number) => n.format(Math.round(value * 100) / 100);

  function saveFile(blob: Blob, filename: string) {
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    document.body.append(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 0);
  }

  function exportCsv() {
    if (!view) return;
    saveFile(new Blob([adminCsv(view, lang.current)], { type: "text/csv;charset=utf-8" }), `${T.admin.analytics.file}.csv`);
  }

  async function exportExcel() {
    if (!view) return;
    exporting = "xlsx";
    error = "";
    try {
      const { default: ExcelJS } = await import("exceljs");
      const workbook = new ExcelJS.Workbook();
      workbook.creator = "Bläkkiskili";
      for (const table of adminExportSheets(view, lang.current)) {
        const sheet = workbook.addWorksheet(table.name);
        sheet.columns = table.columns.map((column) => ({ width: Math.min(40, Math.max(14, column.length + 4)) }));
        sheet.addRow(table.columns);
        sheet.getRow(1).font = { bold: true };
        for (const row of table.rows) sheet.addRow(row);
        sheet.views = [{ state: "frozen", ySplit: 1 }];
      }
      const content = await workbook.xlsx.writeBuffer();
      saveFile(
        new Blob([new Uint8Array(content)], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }),
        `${T.admin.analytics.file}.xlsx`,
      );
    } catch (e) {
      error = errorText(e);
    } finally {
      exporting = null;
    }
  }

  /** No passkey yet; `code`: the one used isn't approved for this page, and this is what the server calls it. */
  let locked = $state<{ code: string | null } | null>(null);

  /** The passkey used last, as src/ops/adminpasskeys.ts names it. */
  async function lastPasskeyCode(): Promise<string | null> {
    const used = (await api.logins().catch(() => null))?.passkeys.toSorted((a, b) => (b.lastUsedAt ?? 0) - (a.lastUsedAt ?? 0))[0];
    return used ? used.id.slice(0, 8) : null;
  }

  async function load() {
    try {
      view = await api.admin();
      void trends.load();
      if (!hasLoaded) {
        activeTab = view.reported.length ? "products" : "overview";
        hasLoaded = true;
      }
      error = "";
      locked = null;
    } catch (e) {
      // The page needs a passkey used lately (src/server/api/guards.ts `admin`): asked for in the
      // layout's sheet and not given, or one that isn't approved for this page yet.
      if (e instanceof ApiError && e.status === 403) {
        view = null;
        locked = { code: e.code === "passkey_not_approved" ? await lastPasskeyCode() : null };
        return;
      }
      // 404: not an admin (the API hides the page from everyone else).
      if (e instanceof ApiError && e.status === 404) return goto("/", { replaceState: true });
      error = errorText(e);
    }
  }

  function moveTab(event: KeyboardEvent, current: AdminTab) {
    const index = TAB_ORDER.indexOf(current);
    const next = event.key === "ArrowRight" ? (index + 1) % TAB_ORDER.length
      : event.key === "ArrowLeft" ? (index + TAB_ORDER.length - 1) % TAB_ORDER.length
        : event.key === "Home" ? 0
          : event.key === "End" ? TAB_ORDER.length - 1
            : -1;
    if (next < 0) return;
    event.preventDefault();
    activeTab = TAB_ORDER[next]!;
    document.getElementById(`admin-tab-${activeTab}`)?.focus();
  }

  onMount(() => {
    if (!session.me?.admin) {
      goto("/", { replaceState: true });
      return;
    }
    load();
  });

  /** The reports are handled: the product was fixed, or nothing was wrong. */
  async function clearReports(p: AdminProduct) {
    busy = true;
    try {
      await api.adminClearReports(p.ean);
      await load();
    } catch (e) {
      error = errorText(e);
    } finally {
      busy = false;
    }
  }

  /** Verified adders have no limit on adding products. */
  async function setTrusted(a: AdminAdder, trusted: boolean) {
    if (!trusted && !(await ask({ text: fill(T.admin.adders.unverify_ask, { name: a.name, limit: view?.adders.limit ?? "" }), ok: T.admin.adders.unverify, danger: true }))) return;
    busy = true;
    try {
      const r = await api.adminTrustAdder(a.ref, trusted);
      notice = fill(!trusted ? T.admin.adders.unverified : r.notified ? T.admin.adders.verified_told : T.admin.adders.verified_not_told, { name: a.name });
      await load();
    } catch (e) {
      error = errorText(e);
    } finally {
      busy = false;
    }
  }

  // ---------- restrictions ----------

  let login = $state("");
  /** The account the restriction form is for: found by a login, or picked from a list. */
  let target = $state<Pick<AdminAccount, "ref" | "name" | "fullName"> & Partial<AdminAccount> | null>(null);
  let scope = $state<RestrictionScope>("products");
  let hours = $state<number | null>(24);

  const until = (ms: number | null) => (ms === null ? T.admin.restrictions.until_lifted : fill(T.admin.restrictions.until, { date: date(ms), time: clock(ms) }));

  async function findAccount(e: SubmitEvent) {
    e.preventDefault();
    busy = true;
    error = "";
    try {
      target = await api.adminFindAccount(login.trim());
    } catch (err) {
      target = null;
      error = errorText(err);
    } finally {
      busy = false;
    }
  }

  /** Opens the restriction form for someone in the lists (an adder of products). */
  function restrictFromList(account: { ref: string; name: string; fullName: string | null }, preset: RestrictionScope) {
    target = account;
    scope = preset;
    activeTab = "restrictions";
  }

  async function restrict() {
    if (!target) return;
    if (scope === "all" && !(await ask({ text: fill(T.admin.restrictions.suspend_ask, { name: target.name, until: until(hours === null ? null : Date.now() + hours * 3600_000) }), ok: T.admin.restrictions.suspend_ok, danger: true }))) return;
    busy = true;
    error = "";
    try {
      const r = await api.adminRestrict(target.ref, scope, hours);
      notice = fill(r.notified ? T.admin.restrictions.restricted_told : T.admin.restrictions.restricted_not_told, { name: target.name });
      target = null;
      login = "";
      await load();
    } catch (err) {
      error = errorText(err);
    } finally {
      busy = false;
    }
  }

  async function lift(a: AdminAccount, s: RestrictionScope) {
    if (!(await ask({ text: fill(T.admin.restrictions.lift_ask, { name: a.name, scope: T.admin.restrictions.scopes[s].toLowerCase() }), ok: T.admin.restrictions.lift }))) return;
    busy = true;
    error = "";
    try {
      await api.adminLift(a.ref, s);
      notice = fill(T.admin.restrictions.lifted, { name: a.name });
      await load();
    } catch (err) {
      error = errorText(err);
    } finally {
      busy = false;
    }
  }

  // ---------- big groups ----------

  let groupLink = $state("");
  /** The group the limit form is for: found by a link, or picked from the list. */
  let group = $state<AdminGroup | null>(null);
  /** What is chosen in the form; null: the ordinary limit. */
  let groupLimit = $state<number | null>(null);

  function pickGroup(g: AdminGroup) {
    group = g;
    groupLimit = g.limit === view?.bigGroups.ordinary ? null : g.limit;
  }

  async function findGroup(e: SubmitEvent) {
    e.preventDefault();
    busy = true;
    error = notice = "";
    try {
      pickGroup(await api.adminFindGroup(groupLink.trim()));
    } catch (err) {
      group = null;
      error = errorText(err);
    } finally {
      busy = false;
    }
  }

  async function saveGroupLimit(g: AdminGroup) {
    busy = true;
    error = "";
    try {
      const saved = await api.adminGroupLimit(g.id, groupLimit);
      notice = fill(T.admin.big_groups.saved, { name: saved.name, limit: n.format(saved.limit) });
      group = null;
      groupLink = "";
      await load();
    } catch (err) {
      error = errorText(err);
    } finally {
      busy = false;
    }
  }

  /** The product open in the edit sheet. */
  let editing = $state<AdminProduct | null>(null);
  // Kept while the sheet plays its way out, so its content doesn't vanish first.
  let editShown = $state<AdminProduct | null>(null);
  $effect(() => {
    if (editing) editShown = editing;
  });

  function editProduct(p: AdminProduct) {
    notice = "";
    editing = p;
  }

  /** The form shows a refusal itself; a saved product closes the sheet and reloads the lists. */
  async function saveProduct(p: AdminProduct, changes: CustomProductRequest) {
    await api.adminEditProduct(p.ean, changes);
    editing = null;
    notice = fill(T.admin.products.saved, { name: changes.name, ean: p.ean });
    await load();
  }

  /** An adder's "Tuotteet": the products tab, filtered to their name. */
  function showProductsOf(a: AdminAdder) {
    filter = a.name;
    activeTab = "products";
  }

  async function removeProduct(p: AdminProduct) {
    if (!(await ask({ text: fill(T.admin.products.delete_ask, { name: p.name, ean: p.ean }), ok: T.admin.products.delete_ok, danger: true }))) return;
    busy = true;
    try {
      await api.adminDeleteProduct(p.ean);
      await load();
    } catch (e) {
      error = errorText(e);
    } finally {
      busy = false;
    }
  }
</script>

<svelte:head><title>{T.admin.title} · Bläkkiskili</title></svelte:head>

{#snippet timed(label: string, parts: { name?: string; values: number[] }[])}
  {#if trends.data}
    {@const { step, at, end } = trends.data.timed}
    <AdminTrend {label} {step} {at} {end} {parts} onzoom={zoom} />
  {/if}
{/snippet}

{#snippet daily(label: string, key: AdminDailyTrend)}
  {#if trends.data}
    {@const { step, at, end, counts } = trends.data.daily}
    <AdminTrend {label} {step} {at} {end} parts={[{ values: counts[key] }]} average={key === "localUsed"} onzoom={zoom} />
  {/if}
{/snippet}

<main class="page [&_code]:text-[0.9em]">
  <div class="page-top page-top-low"><span class="page-red" aria-hidden="true"></span>
    <h1>{T.admin.title}</h1>
    <p class="mt-1.5 mb-0 flex flex-wrap items-center gap-x-3 gap-y-1 text-lg text-white/80">
      {T.admin.intro}
      {#if view}{fill(T.admin.updated, { time: clock(view.now) })}{/if}
      <button class="btn btn-ghost btn-sm text-white hover:bg-white/14" disabled={busy} onclick={load}><Icon name="repeat" /> {T.admin.refresh}</button>
    </p>
  </div>
  {#if error}<ErrorToast message={error} />{/if}

  {#if view}
    {@const badges: Partial<Record<AdminTab, { n: number; label: string }>> = {
      products: { n: view.reported.length, label: T.admin.reported_count },
      restrictions: { n: view.restricted.length, label: T.admin.restricted_count },
    }}
    <div class="mb-4 flex gap-1 overflow-x-auto overscroll-x-contain border-b border-line" role="tablist" aria-label={T.admin.tabs_label}>
      {#each TAB_ORDER as tab (tab)}
        {@const badge = badges[tab]}
        <button
          id="admin-tab-{tab}"
          role="tab"
          aria-selected={activeTab === tab}
          aria-controls="admin-panel-{tab}"
          tabindex={activeTab === tab ? 0 : -1}
          class={["flex items-center gap-2 border-b-2 px-3 py-2 text-sm font-medium whitespace-nowrap", activeTab === tab ? "border-brand-2 text-fg" : "border-transparent text-secondary hover:text-fg"]}
          onclick={() => (activeTab = tab)}
          onkeydown={(event) => moveTab(event, tab)}
          >{T.admin.tabs[tab]}{#if badge?.n}<span class={count} aria-label={fill(badge.label, { n: n.format(badge.n) })}>{n.format(badge.n)}</span>{/if}</button
        >
      {/each}
    </div>

    {#if activeTab === "overview"}
      {@const b = T.admin.bot}
      {@const w = T.admin.web}
      <div id="admin-panel-overview" role="tabpanel" aria-labelledby="admin-tab-overview" tabindex="0" class="grid gap-4">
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
      </div>
    {:else if activeTab === "usage"}
      <div id="admin-panel-usage" role="tabpanel" aria-labelledby="admin-tab-usage" tabindex="0" class="grid gap-4">
        <section class="card">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <h2 class="m-0">{T.admin.top_drinks.title}</h2>
            <div class="flex gap-1" role="group" aria-label={T.admin.top_drinks.period}>
              <button class={["btn btn-sm", drinksWindow === "last30" ? "btn-primary" : "btn-ghost"]} aria-pressed={drinksWindow === "last30"} onclick={() => (drinksWindow = "last30")}>{T.admin.top_drinks.last30}</button>
              <button class={["btn btn-sm", drinksWindow === "total" ? "btn-primary" : "btn-ghost"]} aria-pressed={drinksWindow === "total"} onclick={() => (drinksWindow = "total")}>{T.admin.top_drinks.total}</button>
            </div>
          </div>
          <p class="text-[0.9rem] text-secondary">{fill(T.admin.top_drinks.text, { n: view.bot.topDrinks.minAccounts })}</p>
          {#if topDrinks.length}
            <ol class="grid gap-x-6 md:grid-cols-2">
              {#each topDrinks as d, i (d.name)}
                <li class={[productRow, "items-center"]}>
                  <span class="flex min-w-0 gap-2"><span class="text-muted tabular-nums">{i + 1}.</span><span class="wrap-anywhere">{d.name}</span></span>
                  <span class="flex-none text-right tabular-nums"><strong>{n.format(d.drinks)}</strong> <span class="text-[0.9rem] text-secondary">· {plural(d.accounts, T.admin.top_drinks.accounts)}</span></span>
                </li>
              {/each}
            </ol>
          {:else}
            <p class="text-secondary">{T.admin.top_drinks.none}</p>
          {/if}
        </section>

        <section class="card">
          <h2 class="flex items-center gap-2">{T.admin.commands.title}</h2>
          <p class="text-[0.9rem] text-secondary">{T.admin.commands.text}</p>
          {#if view.bot.commandUsage.length}
            <ol class="grid gap-x-6 sm:grid-cols-2 lg:grid-cols-3">
              {#each view.bot.commandUsage as command (command.name)}
                <li class={[productRow, "items-center"]}>
                  <code>/{command.name}</code>
                  <strong class="tabular-nums">{n.format(command.count)}</strong>
                </li>
              {/each}
            </ol>
          {:else}
            <p class="text-secondary">{T.admin.commands.none}</p>
          {/if}
        </section>

        <div class="grid gap-4 md:grid-cols-2">
          <section class="card">
            <h2 class="flex items-center gap-2">{T.admin.logins.title}</h2>
            <p class="text-[0.9rem] text-secondary">{T.admin.logins.text}</p>
            {#if view.bot.identityPlatforms.length}
              <ul>
                {#each view.bot.identityPlatforms as p (p.platform)}
                  <li class={[productRow, "items-center"]}>
                    <span class="grid min-w-0 gap-0.5">
                      <span>{PLATFORMS[p.platform] ?? p.platform}</span>
                      <span class="text-[0.9rem] text-secondary tabular-nums">{fill(T.admin.logins.details, { only: n.format(p.only), web: n.format(p.web30) })}</span>
                    </span>
                    <span class="flex-none text-right tabular-nums"
                      ><strong>{n.format(p.count)}</strong>{#if view.bot.users}{" "}<span class="text-[0.9rem] text-secondary">· {percent(p.count / view.bot.users)}</span>{/if}</span
                    >
                  </li>
                {/each}
              </ul>
            {:else}
              <p class="text-secondary">{T.admin.logins.none}</p>
            {/if}
          </section>
          <section class="card">
            <h2 class="flex items-center gap-2">{T.admin.top.title}</h2>
            <p class="text-secondary">{T.admin.top.text}</p>
            {#if view.bot.top.length}
              <ol>
                {#each view.bot.top as value, i (i)}
                  <li class="grid grid-cols-[2rem_1fr] gap-2 border-t border-line-soft py-1.25 first:border-t-0">
                    <span class="text-muted tabular-nums">{i + 1}.</span><span class="tabular-nums">{n.format(value)}</span>
                  </li>
                {/each}
              </ol>
            {:else}
              <p class="text-secondary">{T.admin.top.none}</p>
            {/if}
          </section>
        </div>
      </div>
    {:else if activeTab === "features"}
      <div id="admin-panel-features" role="tabpanel" aria-labelledby="admin-tab-features" tabindex="0" class="grid gap-4">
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
                  <div class={[productRow, "items-center"]}>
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
            <div class={[productRow, "items-center"]}>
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
            <div class={[productRow, "items-center"]}>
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
              <div class={[productRow, "items-center"]}>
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
          {#each view.yearReview as y (y.year)}
            <h3 class="mt-3 mb-1.5 text-base font-bold">{fill(T.admin.year_review.year, { year: y.year })}</h3>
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
            <p class="text-secondary">{T.admin.year_review.none}</p>
          {/each}
        </section>

        <section class="card">
          <h2 class="flex items-center gap-2">{T.admin.announcements.title}</h2>
          <p class="text-[0.9rem] text-secondary">{T.admin.announcements.text}</p>
          {#if view.announcements.length}
            <ul>
              {#each view.announcements as a (a.publishedAt)}
                <li class={[productRow, "items-center"]}>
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
      </div>
    {:else if activeTab === "server"}
      <div id="admin-panel-server" role="tabpanel" aria-labelledby="admin-tab-server" tabindex="0" class="grid grid-cols-1 gap-4">
        <AdminServer asked={view.now} />
      </div>
    {:else if activeTab === "products"}
      {@const t = T.admin.products}
      <div id="admin-panel-products" role="tabpanel" aria-labelledby="admin-tab-products" tabindex="0" class="grid gap-4">
        {#if notice}<p class="notice" role="status">{notice}</p>{/if}
        {#if view.reported.length}
          <section class="card">
            <h2 class="flex items-center gap-2">{t.reported_title} <span class={count}>{n.format(view.reported.length)}</span></h2>
            <p class="text-[0.9rem] text-secondary">{t.reported_text}</p>
            <ul>
              {#each view.reported as p (p.ean)}
                <li class={[productRow, "items-start"]}>
                  <span class="grid min-w-0 gap-0.5 wrap-anywhere">
                    <strong>{p.name}</strong>
                    <span class="text-[0.9rem] text-secondary">{t.kinds[p.kind]} · {n.format(Math.round(p.sizeL * 1000) / 10)} cl · {n.format(p.abv)} %{#if p.kcal100 !== null}{" · "}{n.format(p.kcal100)} kcal/100 ml{/if} · <code>{p.ean}</code></span>
                    <ul class="mt-1.25 grid gap-1">
                      {#each p.reports as r, i (i)}
                        <li><q class="wrap-anywhere">{r.message}</q> <span class="text-[0.9rem] text-secondary">{date(r.createdAt)}</span></li>
                      {/each}
                    </ul>
                  </span>
                  <span class="flex flex-none gap-1">
                    <button class="btn btn-sm" disabled={busy} onclick={() => clearReports(p)} title={t.resolve_title}><Icon name="check" /> {t.resolve}</button>
                    <button class="btn btn-ghost btn-sm btn-icon" disabled={busy} onclick={() => editProduct(p)} aria-label={fill(t.edit, { name: p.name })} title={t.edit_title}><Icon name="edit" /></button>
                    {#if p.adderRef}<button class="btn btn-ghost btn-sm" disabled={busy} onclick={() => restrictFromList({ ref: p.adderRef!, name: p.adderName ?? t.adder, fullName: null }, "products")} title={t.restrict_adder_title}>{t.restrict_adder}</button>{/if}
                    <button class="btn btn-ghost btn-sm btn-icon" disabled={busy} onclick={() => removeProduct(p)} aria-label={fill(t.delete, { name: p.name })} title={t.delete_title}><Icon name="trash" /></button>
                  </span>
                </li>
              {/each}
            </ul>
          </section>
        {/if}

        <section class="card">
          <h2 class="flex items-center gap-2">{t.title} <span class={count}>{n.format(view.customProducts.total)}</span></h2>
          {#if view.customProducts.total === 0}
            <p class="text-secondary">{t.none}</p>
          {:else}
            <label class="mb-3 grid gap-1.25">{t.filter}
              <input type="search" bind:value={filter} placeholder={t.filter_placeholder} />
            </label>
            {#if view.customProducts.total > view.customProducts.items.length}
              <p class="text-[0.9rem] text-secondary">{fill(t.showing, { n: view.customProducts.items.length })}</p>
            {/if}
            <ul>
              {#each products as p (p.ean)}
                <li class={[productRow, "items-center"]}>
                  <span class="grid min-w-0 gap-0.5 wrap-anywhere">
                    <strong>{p.name}</strong>
                    <span class="text-[0.9rem] text-secondary">{t.kinds[p.kind]} · {n.format(Math.round(p.sizeL * 1000) / 10)} cl · {n.format(p.abv)} %{#if p.kcal100 !== null}{" · "}{n.format(p.kcal100)} kcal/100 ml{/if}</span>
                    <span class="text-[0.9rem] text-secondary"><code>{p.ean}</code> · {fill(t.added, { date: date(p.createdAt) })}{p.adderName ? ` (${p.adderName})` : ""}{#if p.updatedAt !== p.createdAt}{" · "}{fill(t.changed, { date: date(p.updatedAt) })}{/if}{#if p.orphan}{" · "}{t.orphan}{/if}</span>
                  </span>
                  <span class="flex flex-none gap-1">
                    <button class="btn btn-ghost btn-sm btn-icon" disabled={busy} onclick={() => editProduct(p)} aria-label={fill(t.edit, { name: p.name })} title={t.edit_title}><Icon name="edit" /></button>
                    <button class="btn btn-ghost btn-sm btn-icon" disabled={busy} onclick={() => removeProduct(p)} aria-label={fill(t.delete, { name: p.name })} title={t.delete_title}><Icon name="trash" /></button>
                  </span>
                </li>
              {:else}
                <li class={[productRow, "items-center text-secondary"]}>{t.no_matches}</li>
              {/each}
            </ul>
          {/if}
        </section>
      </div>
    {:else if activeTab === "adders"}
      {@const t = T.admin.adders}
      <div id="admin-panel-adders" role="tabpanel" aria-labelledby="admin-tab-adders" tabindex="0" class="grid gap-4">
        <section class="card">
          <h2 class="flex items-center gap-2">{T.admin.tabs.adders} <span class={count}>{n.format(view.adders.items.length)}</span></h2>
          <p class="text-[0.9rem] text-secondary">{fill(t.text, { limit: view.adders.limit, shown: view.adders.shownFrom })}</p>
          {#if notice}<p class="notice" role="status">{notice}</p>{/if}
          {#if view.adders.items.length}
            <ul>
              {#each view.adders.items as a (a.ref)}
                <li class={[productRow, "items-center"]}>
                  <span class="grid min-w-0 gap-0.5 wrap-anywhere">
                    <strong class="flex items-center gap-1">{a.name}{#if a.trusted}<span class="text-positive" title={t.verified}><Icon name="check" /></span>{/if}</strong>
                    <span class="text-[0.9rem] text-secondary">{adderDetails(a)}</span>
                  </span>
                  <span class="flex flex-none gap-1">
                    {#if a.products}<button class="btn btn-ghost btn-sm" disabled={busy} onclick={() => showProductsOf(a)} title={t.products_title}>{t.products}</button>{/if}
                    <button class="btn btn-ghost btn-sm" disabled={busy} onclick={() => restrictFromList(a, "products")}>{t.restrict}</button>
                    {#if a.trusted}
                      <button class="btn btn-sm" disabled={busy} onclick={() => setTrusted(a, false)}>{t.unverify}</button>
                    {:else}
                      <button class="btn btn-primary btn-sm" disabled={busy} onclick={() => setTrusted(a, true)}><Icon name="check" /> {t.verify}</button>
                    {/if}
                  </span>
                </li>
              {/each}
            </ul>
          {:else}
            <p class="text-secondary">{t.none}</p>
          {/if}
        </section>
      </div>
    {:else if activeTab === "groups"}
      {@const t = T.admin.big_groups}
      {@const big = view.bigGroups}
      {@const size = (g: AdminGroup) => fill(t.size, { members: n.format(g.memberCount), limit: n.format(g.limit) })}
      <div id="admin-panel-groups" role="tabpanel" aria-labelledby="admin-tab-groups" tabindex="0" class="grid gap-4">
        <section class="card">
          <h2>{t.title}</h2>
          <p class="text-[0.9rem] text-secondary">{fill(t.text, { ordinary: n.format(big.ordinary) })}</p>
          {#if notice}<p class="notice" role="status">{notice}</p>{/if}
          <form class="flex flex-wrap items-end gap-2" onsubmit={findGroup}>
            <label class="grid min-w-0 flex-1 basis-60 gap-1.25">{t.link}
              <input type="text" inputmode="url" bind:value={groupLink} placeholder="{location.origin}/groups/…" autocomplete="off" />
            </label>
            <button class="btn" type="submit" disabled={busy || !groupLink.trim()}>{t.find}</button>
          </form>
          {#if group}
            {@const g = group}
            <div class="mt-4 grid gap-3 border-t border-line-soft pt-3">
              <p class="m-0 wrap-anywhere"><strong>{g.name}</strong>{" · "}<span class="text-[0.9rem] text-secondary">{size(g)}</span></p>
              <div class="flex flex-wrap items-end gap-2">
                <label class="grid gap-1.25">{t.limit}
                  <select bind:value={groupLimit}>
                    <option value={null}>{fill(t.ordinary, { n: n.format(big.ordinary) })}</option>
                    {#each big.limits as l (l)}<option value={l}>{n.format(l)}</option>{/each}
                  </select>
                </label>
                <button class="btn btn-primary" disabled={busy || (groupLimit ?? big.ordinary) === g.limit} onclick={() => saveGroupLimit(g)}>{t.save}</button>
                <button class="btn btn-ghost" disabled={busy} onclick={() => (group = null)}>{t.cancel}</button>
              </div>
            </div>
          {/if}
        </section>

        <section class="card">
          <h2 class="flex items-center gap-2">{t.list_title} <span class={count}>{n.format(big.items.length)}</span></h2>
          {#if big.items.length}
            <ul>
              {#each big.items as g (g.id)}
                <li class={[productRow, "items-center"]}>
                  <span class="grid min-w-0 gap-0.5 wrap-anywhere">
                    <strong>{g.name}</strong>
                    <span class="text-[0.9rem] text-secondary">{size(g)}</span>
                  </span>
                  <button class="btn btn-sm flex-none" disabled={busy} onclick={() => ((notice = ""), pickGroup(g))}>{t.change}</button>
                </li>
              {/each}
            </ul>
          {:else}
            <p class="text-secondary">{t.none}</p>
          {/if}
        </section>
      </div>
    {:else if activeTab === "restrictions"}
      {@const t = T.admin.restrictions}
      <div id="admin-panel-restrictions" role="tabpanel" aria-labelledby="admin-tab-restrictions" tabindex="0" class="grid gap-4">
        <section class="card">
          <h2>{t.title}</h2>
          <!-- our own markup only (the texts' <code>) -->
          <p class="text-[0.9rem] text-secondary">{@html t.text_html}</p>
          {#if notice}<p class="notice" role="status">{notice}</p>{/if}
          <form class="flex flex-wrap items-end gap-2" onsubmit={findAccount}>
            <label class="grid gap-1.25">{t.login}
              <input type="text" bind:value={login} placeholder={t.login_placeholder} autocomplete="off" />
            </label>
            <button class="btn" type="submit" disabled={busy || !login.trim()}>{t.find}</button>
          </form>
          {#if target}
            <div class="mt-4 grid gap-3 border-t border-line-soft pt-3">
              <p class="m-0">
                <strong>{target.name}</strong>{#if target.fullName}{" · "}{target.fullName}{/if}
                {#if target.logins?.length}<span class="text-[0.9rem] text-secondary"> · {target.logins.map((l) => PLATFORMS[l] ?? l).join(", ")}</span>{/if}
              </p>
              {#if target.restrictions?.length}
                <p class="m-0 text-[0.9rem] text-secondary">{fill(t.in_force, { list: target.restrictions.map((r) => `${t.scopes[r.scope].toLowerCase()} ${until(r.until)}`).join(", ") })}</p>
              {/if}
              {#if target.admin}
                <p class="m-0 text-secondary">{t.admin}</p>
              {:else}
                <div class="flex flex-wrap items-end gap-2">
                  <label class="grid gap-1.25">{t.what}
                    <select bind:value={scope}>
                      {#each Object.entries(t.scopes) as [value, label] (value)}<option {value}>{label}</option>{/each}
                    </select>
                  </label>
                  <label class="grid gap-1.25">{t.how_long}
                    <select bind:value={hours}>
                      {#each DURATION_HOURS as h, i (i)}<option value={h}>{t.durations[i]}</option>{/each}
                    </select>
                  </label>
                  <button class="btn btn-danger" disabled={busy} onclick={restrict}>{t.restrict}</button>
                  <button class="btn btn-ghost" disabled={busy} onclick={() => (target = null)}>{t.cancel}</button>
                </div>
              {/if}
            </div>
          {/if}
        </section>

        <section class="card">
          <h2 class="flex items-center gap-2">{t.restricted_title} <span class={count}>{n.format(view.restricted.length)}</span></h2>
          {#if view.restricted.length}
            <ul>
              {#each view.restricted as a (a.ref)}
                <li class={[productRow, "items-start"]}>
                  <span class="grid min-w-0 gap-0.5 wrap-anywhere">
                    <strong>{a.name}</strong>
                    <span class="text-[0.9rem] text-secondary">{[a.fullName, a.logins.map((l) => PLATFORMS[l] ?? l).join(", ")].filter(Boolean).join(" · ")}</span>
                    <ul class="mt-1.25 grid gap-1">
                      {#each a.restrictions as r (r.scope)}
                        <li class="flex flex-wrap items-center gap-2">
                          <span>{t.scopes[r.scope]} <span class="text-[0.9rem] text-secondary">{until(r.until)} · {fill(t.set_on, { date: date(r.createdAt) })}</span></span>
                          <button class="btn btn-ghost btn-sm" disabled={busy} onclick={() => lift(a, r.scope)}>{t.lift}</button>
                        </li>
                      {/each}
                    </ul>
                  </span>
                </li>
              {/each}
            </ul>
          {:else}
            <p class="text-secondary">{t.none}</p>
          {/if}
        </section>
      </div>
    {:else}
      <div id="admin-panel-analytics" role="tabpanel" aria-labelledby="admin-tab-analytics" tabindex="0" class="grid gap-4">
        <section class="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2>{T.admin.analytics.title}</h2>
            <p class="text-secondary">{T.admin.analytics.text}</p>
          </div>
          <div class="flex flex-wrap gap-2">
            <button class="btn btn-ghost" disabled={exporting !== null} onclick={exportCsv}><Icon name="download" /> CSV</button>
            <button class="btn btn-ghost" disabled={exporting !== null} onclick={exportExcel}><Icon name="download" /> {exporting === "xlsx" ? T.admin.analytics.excel_busy : T.admin.analytics.excel}</button>
          </div>
        </section>
        <div class="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {#each metrics as metric (metric.label)}
            <Stat
              label={metric.label}
              value={formatMetric(metric.average)}
              unit={metric.unit}
              sub={fill(T.admin.analytics.median, { median: formatMetric(metric.median), n: n.format(metric.sampleSize) })}
            />
          {/each}
        </div>
        <section class="card card-panel">
          <h2 class="flex items-center gap-2">{T.admin.tools.title}</h2>
          <!-- our own markup only (the texts' <code>) -->
          <p class="text-secondary">{@html T.admin.tools.text_html}</p>
        </section>
      </div>
    {/if}
  {:else if locked}
    <section class="card card-panel mt-4">
      <h2>{locked.code ? T.admin.locked.not_approved : T.admin.locked.title}</h2>
      {#if locked.code}
        <p class="text-secondary">{T.admin.locked.approve}</p>
        <p><code class="break-all">docker compose exec kili bun src/ops/adminpasskeys.ts approve {locked.code}</code></p>
      {:else}
        <p class="text-secondary">{T.auth.confirm.text_admin}</p>
      {/if}
      <button class="btn btn-primary" disabled={busy} onclick={load}><Icon name="key" /> {T.admin.locked.again}</button>
    </section>
  {:else if !error}
    <Loading text={T.loading.admin} tall />
  {/if}
</main>

<Sheet open={editing !== null} ondismiss={() => (editing = null)} labelledby="product-edit-title">
  {#if editShown}
    {@const p = editShown}
    <div class="px-5 pt-3 pb-5 min-[40rem]:pt-5">
      <h2 id="product-edit-title" class="mb-3 wrap-anywhere">{p.name}</h2>
      {#key p.ean}
        <CustomProductForm ean={p.ean} existing={p} save={(changes) => saveProduct(p, changes)} onCancel={() => (editing = null)} />
      {/key}
    </div>
  {/if}
</Sheet>
