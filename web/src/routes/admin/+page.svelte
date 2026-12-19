<script lang="ts">
  import { ask } from "#lib/confirm.svelte.ts";
  import ErrorToast from "#lib/ErrorToast.svelte";
  import { goto } from "$app/navigation";
  import { onMount } from "svelte";
  import type { AdminAccount, AdminAdder, AdminProduct, AdminView, RestrictionScope } from "../../../../shared/api.ts";
  import { api, ApiError, errorText } from "#lib/api.ts";
  import { clock } from "#lib/format.ts";
  import Icon from "#lib/Icon.svelte";
  import AdminTrend from "#lib/AdminTrend.svelte";
  import Stat from "#lib/Stat.svelte";
  import { session } from "#lib/session.svelte.ts";
  import { adminCsv, adminExportSheets, adminMetrics } from "#lib/admin-export.ts";

  type AdminTab = "overview" | "analytics" | "products" | "adders" | "restrictions";
  const TAB_ORDER: AdminTab[] = ["overview", "analytics", "products", "adders", "restrictions"];
  let view = $state<AdminView | null>(null);
  let error = $state("");
  let busy = $state(false);
  let filter = $state("");
  let notice = $state("");
  let activeTab = $state<AdminTab>("overview");
  let exporting = $state<"csv" | "xlsx" | null>(null);
  let hasLoaded = false;

  const KINDS: Record<AdminProduct["kind"], string> = { olut: "Olut", viini: "Viini", kuohu: "Kuohuviini", vakeva: "Väkevä", muu: "Muu" };
  const PLATFORMS: Record<string, string> = { telegram: "Telegram", discord: "Discord", google: "Google", microsoft: "Microsoft", github: "GitHub", passkey: "Passkey" };
  const SCOPES: Record<RestrictionScope, string> = { all: "Koko palvelu", products: "Tuotteiden lisääminen ja muokkaus", reports: "Virheilmoitukset" };
  const DURATIONS: { hours: number | null; label: string }[] = [
    { hours: 1, label: "1 tunti" },
    { hours: 24, label: "1 vuorokausi" },
    { hours: 7 * 24, label: "1 viikko" },
    { hours: 30 * 24, label: "30 vuorokautta" },
    { hours: null, label: "Toistaiseksi" },
  ];
  const n = new Intl.NumberFormat("fi-FI");
  const date = (ms: number) => new Date(ms).toLocaleDateString("fi-FI", { day: "numeric", month: "numeric", year: "numeric" });

  const count = "rounded-sm border border-line px-1.5 text-sm font-medium text-secondary";
  const productRow = "flex justify-between gap-3 border-t border-line-soft py-2.25";
  const stats = "grid grid-cols-2 gap-2.5";

  const SURFACES: Record<string, string> = { telegram: "Telegram", discord: "Discord", web: "Verkkosivu", inline: "Telegramin inline-haku" };
  const OUTCOMES: Record<string, string> = {
    found: "Löytyi",
    chosen: "Tulos valittu",
    none: "Ei tuloksia",
    catalogue: "Alkometriikan katalogista",
    alko: "Alkon rajapinnasta",
    custom: "Käyttäjän lisäämä",
    unknown: "Tuntematon",
    gone: "Poistunut valikoimasta",
    alcohol_free: "Alkoholiton",
    invalid: "Virheellinen koodi",
    rate_limited: "Rajapinta rajoitti",
    unavailable: "Rajapinta ei vastannut",
  };
  const featureRows = (feature: "search" | "barcode") => view?.alkometriikka.rows.filter((r) => r.feature === feature) ?? [];
  const featureTotal = (feature: "search" | "barcode", key: "last7" | "last30" | "total") => featureRows(feature).reduce((sum, r) => sum + r[key], 0);
  // The installed app (PWA): the install prompt's events, summed over where and how.
  const APP_EVENTS: Record<string, string> = { shown: "Kehote näytetty", later: "Ei nyt", done: "Ohjeet luettu (Selvä)", accepted: "Asennusikkunassa asennettu", declined: "Asennusikkuna suljettu", installed: "Asennettu (selain ilmoitti)" };
  const APP_SOURCES: Record<string, string> = { popup: "Kehote", settings: "Asetukset", browser: "Selaimen oma valikko" };
  const APP_METHODS: Record<string, string> = { prompt: "Chromium", ios: "iPhone/iPad", menu: "Firefox Android", mac: "Safari Mac", unknown: "muu" };
  const appTotal = (event: string, key: "last7" | "last30" | "total", source?: string) =>
    view?.app.rows.filter((r) => r.event === event && (!source || r.source === source)).reduce((sum, r) => sum + r[key], 0) ?? 0;

  const plural = (x: number, one: string, many: string) => `${n.format(x)} ${x === 1 ? one : many}`;
  const adderDetails = (a: AdminAdder) =>
    [
      a.fullName,
      plural(a.products, "tuote", "tuotetta"),
      a.openReports ? plural(a.openReports, "virheilmoitus", "virheilmoitusta") : null,
      a.lastAddedAt ? `viimeksi ${date(a.lastAddedAt)}` : null,
    ]
      .filter(Boolean)
      .join(" · ");

  const products = $derived.by(() => {
    const items = view?.customProducts.items ?? [];
    const q = filter.trim().toLowerCase();
    return q ? items.filter((p) => p.name.toLowerCase().includes(q) || p.ean.includes(q) || p.adderName?.toLowerCase().includes(q)) : items;
  });
  const metrics = $derived.by(() => (view ? adminMetrics(view) : []));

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
    saveFile(new Blob([adminCsv(view)], { type: "text/csv;charset=utf-8" }), "blakkiskili-tilastot.csv");
  }

  async function exportExcel() {
    if (!view) return;
    exporting = "xlsx";
    error = "";
    try {
      const { default: ExcelJS } = await import("exceljs");
      const workbook = new ExcelJS.Workbook();
      workbook.creator = "Bläkkiskili";
      for (const table of adminExportSheets(view)) {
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
        "blakkiskili-tilastot.xlsx",
      );
    } catch (e) {
      error = errorText(e);
    } finally {
      exporting = null;
    }
  }

  async function load() {
    try {
      view = await api.admin();
      if (!hasLoaded) {
        activeTab = view.reported.length ? "products" : "overview";
        hasLoaded = true;
      }
      error = "";
    } catch (e) {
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
    if (!trusted && !(await ask({ text: `Perutaanko käyttäjän ${a.name} vahvistus? Hän voi sen jälkeen lisätä enintään ${view?.adders.limit} tuotetta.`, ok: "Peru vahvistus", danger: true }))) return;
    busy = true;
    try {
      const r = await api.adminTrustAdder(a.ref, trusted);
      notice = !trusted
        ? `Käyttäjän ${a.name} vahvistus peruttu.`
        : r.notified
          ? `${a.name} vahvistettu. Hänelle kerrottiin siitä Telegramissa.`
          : `${a.name} vahvistettu, mutta viestiä ei saatu lähetettyä hänelle Telegramiin.`;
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

  const until = (ms: number | null) => (ms === null ? "toistaiseksi" : `${date(ms)} klo ${clock(ms)} asti`);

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
    if (scope === "all" && !(await ask({ text: `Estetäänkö käyttäjältä ${target.name} koko palvelu ${until(hours === null ? null : Date.now() + hours * 3600_000)}? Hän voi silti ladata ja poistaa tietonsa.`, ok: "Estä", danger: true }))) return;
    busy = true;
    error = "";
    try {
      const r = await api.adminRestrict(target.ref, scope, hours);
      notice = r.notified ? `${target.name} rajoitettu. Hänelle kerrottiin siitä botissa.` : `${target.name} rajoitettu, mutta viestiä ei saatu lähetettyä hänelle.`;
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
    if (!(await ask({ text: `Poistetaanko käyttäjän ${a.name} rajoitus (${SCOPES[s].toLowerCase()})?`, ok: "Poista rajoitus" }))) return;
    busy = true;
    error = "";
    try {
      await api.adminLift(a.ref, s);
      notice = `Käyttäjän ${a.name} rajoitus poistettu.`;
      await load();
    } catch (err) {
      error = errorText(err);
    } finally {
      busy = false;
    }
  }

  async function removeProduct(p: AdminProduct) {
    if (!(await ask({ text: `Poistetaanko tuote ${p.name} (${p.ean}) kaikilta? Jo kirjatut juomat säilyvät.`, ok: "Poista", danger: true }))) return;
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

<svelte:head><title>Ylläpito · Bläkkiskili</title></svelte:head>

<main class="page [&_code]:text-[0.9em]">
  <div class="mb-5">
    <h1>Ylläpito</h1>
    <p class="mt-1.5 mb-0 flex flex-wrap items-center gap-x-3 gap-y-1 text-lg text-secondary">
      Vain ADMIN_IDS-listassa olevat Telegram-tilit pääsevät tänne.
      {#if view}Päivitetty {clock(view.now)}.{/if}
      <button class="btn btn-ghost btn-sm" disabled={busy} onclick={load}><Icon name="repeat" /> Päivitä</button>
    </p>
  </div>
  {#if error}<ErrorToast message={error} />{/if}

  {#if view}
    <div class="mb-4 flex gap-1 overflow-x-auto overscroll-x-contain border-b border-line" role="tablist" aria-label="Ylläpidon näkymät">
      <button id="admin-tab-overview" role="tab" aria-selected={activeTab === "overview"} aria-controls="admin-panel-overview" tabindex={activeTab === "overview" ? 0 : -1} class={["border-b-2 px-3 py-2 text-sm font-medium whitespace-nowrap", activeTab === "overview" ? "border-brand-2 text-fg" : "border-transparent text-secondary hover:text-fg"]} onclick={() => (activeTab = "overview")} onkeydown={(event) => moveTab(event, "overview")}>Yhteenveto</button>
      <button id="admin-tab-analytics" role="tab" aria-selected={activeTab === "analytics"} aria-controls="admin-panel-analytics" tabindex={activeTab === "analytics" ? 0 : -1} class={["border-b-2 px-3 py-2 text-sm font-medium whitespace-nowrap", activeTab === "analytics" ? "border-brand-2 text-fg" : "border-transparent text-secondary hover:text-fg"]} onclick={() => (activeTab = "analytics")} onkeydown={(event) => moveTab(event, "analytics")}>Tunnusluvut ja vienti</button>
      <button id="admin-tab-products" role="tab" aria-selected={activeTab === "products"} aria-controls="admin-panel-products" tabindex={activeTab === "products" ? 0 : -1} class={["flex items-center gap-2 border-b-2 px-3 py-2 text-sm font-medium whitespace-nowrap", activeTab === "products" ? "border-brand-2 text-fg" : "border-transparent text-secondary hover:text-fg"]} onclick={() => (activeTab = "products")} onkeydown={(event) => moveTab(event, "products")}>Tuotteet ja ilmoitukset{#if view.reported.length}<span class={count} aria-label="Ilmoitettuja tuotteita: {n.format(view.reported.length)}">{n.format(view.reported.length)}</span>{/if}</button>
      <button id="admin-tab-adders" role="tab" aria-selected={activeTab === "adders"} aria-controls="admin-panel-adders" tabindex={activeTab === "adders" ? 0 : -1} class={["border-b-2 px-3 py-2 text-sm font-medium whitespace-nowrap", activeTab === "adders" ? "border-brand-2 text-fg" : "border-transparent text-secondary hover:text-fg"]} onclick={() => (activeTab = "adders")} onkeydown={(event) => moveTab(event, "adders")}>Tuotteiden lisääjät</button>
      <button id="admin-tab-restrictions" role="tab" aria-selected={activeTab === "restrictions"} aria-controls="admin-panel-restrictions" tabindex={activeTab === "restrictions" ? 0 : -1} class={["flex items-center gap-2 border-b-2 px-3 py-2 text-sm font-medium whitespace-nowrap", activeTab === "restrictions" ? "border-brand-2 text-fg" : "border-transparent text-secondary hover:text-fg"]} onclick={() => (activeTab = "restrictions")} onkeydown={(event) => moveTab(event, "restrictions")}>Rajoitukset{#if view.restricted.length}<span class={count} aria-label="Rajoitettuja tunnuksia: {n.format(view.restricted.length)}">{n.format(view.restricted.length)}</span>{/if}</button>
    </div>

    {#if activeTab === "overview"}
      <div id="admin-panel-overview" role="tabpanel" aria-labelledby="admin-tab-overview" tabindex="0" class="grid gap-4">
        <div class="grid gap-4 min-[62rem]:grid-cols-2">
          <section class="min-w-0">
            <h2 class="flex items-center gap-2">Botin käyttö</h2>
            <div class={stats}>
              <Stat label="Käyttäjätilit" value={n.format(view.bot.users)} />
              <Stat label="Uusia tilejä · 7 vrk" value={n.format(view.bot.newUsers7)} sub="30 vrk: {n.format(view.bot.newUsers30)}" />
              <Stat label="Aktiivisia käyttäjiä · 7 vrk" value={n.format(view.bot.activeUsers7)} sub="Juoman kirjanneet · 30 vrk: {n.format(view.bot.activeUsers30)}" />
              <Stat label="Ryhmät" value={n.format(view.bot.groups)} sub="Telegram {n.format(view.bot.telegramGroups)} · Discord {n.format(view.bot.discordGroups)} · verkko {n.format(view.web.webGroups)}" />
              <Stat label="Aktiivisia ryhmiä · 7 vrk" value={n.format(view.bot.activeGroups7)} sub="30 vrk: {n.format(view.bot.activeGroups30)}" />
              <Stat label="Jäsenyyksiä" value={n.format(view.bot.groupMembers)} sub="Käyttäjä–ryhmä-pareja" />
              <Stat label="Juomakirjauksia" value={n.format(view.bot.drinks)} />
              <Stat label="Kirjauksia · 24 h" value={n.format(view.bot.drinks24h)} sub="7 vrk: {n.format(view.bot.drinks7)} · 30 vrk: {n.format(view.bot.drinks30)}" />
              <Stat label="Suosikkijuomia" value={n.format(view.bot.favorites)} sub="Kaikilla käyttäjillä yhteensä" />
              <Stat label="Kalibrointimittauksia" value={n.format(view.bot.calibrationReadings)} sub="{n.format(view.bot.calibrationAccounts)} käyttäjätilillä" />
              <Stat label="Alkoholia yhteensä" value={`${n.format(Math.round(view.bot.alcoholGrams))} g`} sub="Kaikista juomakirjauksista" />
            </div>
          </section>

          <section class="min-w-0">
            <h2 class="flex items-center gap-2">Verkkosivun käyttö</h2>
            <div class={stats}>
              <Stat label="Istuntoja voimassa" value={n.format(view.web.sessions)} sub="{n.format(view.web.accounts)} käyttäjätilillä" />
              <Stat label="Aktiivisia tilejä · 24 h" value={n.format(view.web.activeAccounts1)} sub="7 vrk: {n.format(view.web.activeAccounts7)} · 30 vrk: {n.format(view.web.activeAccounts30)}" />
              <Stat label="Uusia istuntoja · 7 vrk" value={n.format(view.web.sessions7)} sub="30 vrk: {n.format(view.web.sessions30)}" />
              <Stat label="Live-yhteyksiä nyt" value={n.format(view.web.liveViewers)} />
              <Stat label="Verkkoryhmiä" value={n.format(view.web.webGroups)} sub="Luotu 30 vrk: {n.format(view.web.webGroups30)}" />
              <Stat label="Pikakutsuja voimassa" value={n.format(view.web.activeJams)} />
              <Stat label="Näyttölinkkejä voimassa" value={n.format(view.web.screenLinks)} sub="Luotu 30 vrk: {n.format(view.web.screenLinks30)}" />
              <Stat label="Alkon tuotekatalogi" value={view.catalogue.ready ? n.format(view.catalogue.drinks) : "–"} sub={view.catalogue.ready ? "haettavia juomia" : "ei ladattu"} />
            </div>
          </section>
        </div>

        <section class="card">
          <h2 class="flex items-center gap-2">Tuntikohtainen kehitys · viimeiset 72 h</h2>
          <div class="grid gap-5 md:grid-cols-2">
            <AdminTrend label="Juomakirjauksia tunnissa" kind="hour" points={view.bot.hourlyActivity.map((point) => ({ hour: point.hour, value: point.drinks }))} />
            <AdminTrend label="Uusia käyttäjätilejä tunnissa" kind="hour" points={view.bot.hourlyActivity.map((point) => ({ hour: point.hour, value: point.newUsers }))} />
          </div>
        </section>

        <section class="card">
          <h2 class="flex items-center gap-2">Päiväkohtainen kehitys · viimeiset 30 vrk</h2>
          <div class="grid gap-5 md:grid-cols-2">
            <AdminTrend label="Juomakirjauksia päivässä" points={view.bot.dailyActivity.map((point) => ({ day: point.day, value: point.drinks }))} />
            <AdminTrend label="Uusia käyttäjätilejä päivässä" points={view.bot.dailyActivity.map((point) => ({ day: point.day, value: point.newUsers }))} />
          </div>
        </section>

        <section class="card">
          <h2 class="flex items-center gap-2">Tuote- ja viivakoodihaut</h2>
          <p class="text-[0.9rem] text-secondary">
            Tuotehaut ja viivakoodihaut päivän, paikan ja lopputuloksen mukaan. Tallennetaan vain määrät, ei käyttäjää, hakusanaa tai viivakoodia.
            Haku lasketaan vasta kun se on valmis: Telegramin valikossa lähetetystä hakusanasta, muualla (inline, Discord, verkkosivu) kun hakutulos valitaan. Kirjoittaessa tehtyjä hakuja ei lasketa.
          </p>
          <div class="grid gap-5 md:grid-cols-2">
            <AdminTrend label="Tuotehakuja päivässä" points={view.alkometriikka.daily.map((point) => ({ day: point.day, value: point.search }))} />
            <AdminTrend label="Viivakoodihakuja päivässä" points={view.alkometriikka.daily.map((point) => ({ day: point.day, value: point.barcode }))} />
          </div>
          <div class="grid gap-x-6 gap-y-4 md:grid-cols-2">
            {#each [["search", "Tuotehaut"], ["barcode", "Viivakoodit"]] as const as [feature, title] (feature)}
              <div>
                <h3 class="flex justify-between gap-3">
                  <span>{title}</span>
                  <span class="text-sm font-normal text-secondary tabular-nums">
                    7 vrk {n.format(featureTotal(feature, "last7"))} · 30 vrk {n.format(featureTotal(feature, "last30"))} · yht. {n.format(featureTotal(feature, "total"))}
                  </span>
                </h3>
                {#each featureRows(feature) as r (`${r.surface}:${r.outcome}`)}
                  <div class={[productRow, "items-center"]}>
                    <span>{SURFACES[r.surface] ?? r.surface} · {OUTCOMES[r.outcome] ?? r.outcome}</span>
                    <span class="tabular-nums"><strong>{n.format(r.last30)}</strong> <span class="text-secondary">/ 30 vrk</span></span>
                  </div>
                {:else}
                  <p class="text-secondary">Ei vielä käyttöä.</p>
                {/each}
              </div>
            {/each}
          </div>
        </section>

        <section class="card">
          <h2 class="flex items-center gap-2">Asennettu sovellus</h2>
          <p class="text-[0.9rem] text-secondary">
            Käyttäjät: tunnukset, joiden voimassa olevaa istuntoa on käytetty asennetusta sovelluksesta (merkintä poistuu istunnon mukana; paikallisia tunnuksia ei lasketa).
            Kehotteen tapahtumat ovat päiväkohtaisia määriä ilman käyttäjää. Asennuksen ilmoittavat vain Chromium-selaimet; iPhonella asennusta ei näe, vain sovelluksen käytön.
          </p>
          <div class="grid grid-cols-[repeat(auto-fit,minmax(11rem,1fr))] gap-2.5">
            <Stat label="Asennetun sovelluksen käyttäjiä" value={n.format(view.app.accounts)} sub="24 h: {n.format(view.app.active1)} · 7 vrk: {n.format(view.app.active7)} · 30 vrk: {n.format(view.app.active30)}" />
            <Stat label="Asennuksia · 30 vrk" value={n.format(appTotal("installed", "last30"))} sub="Kehotteesta {n.format(appTotal("installed", "last30", "popup"))} · yht. {n.format(appTotal("installed", "total"))}" />
            <Stat label="Kehote näytetty · 30 vrk" value={n.format(appTotal("shown", "last30", "popup"))} sub="Ei nyt {n.format(appTotal("later", "last30", "popup"))} · Asetuksista {n.format(appTotal("shown", "last30", "settings"))}" />
          </div>
          <div class="mt-4 grid gap-5 md:grid-cols-2">
            <AdminTrend label="Kehotteita päivässä" points={view.app.daily.map((point) => ({ day: point.day, value: point.shown }))} />
            <AdminTrend label="Asennuksia päivässä" points={view.app.daily.map((point) => ({ day: point.day, value: point.installed }))} />
          </div>
          {#each view.app.rows as r (`${r.event}:${r.source}:${r.method}`)}
            <div class={[productRow, "items-center"]}>
              <span>{APP_EVENTS[r.event] ?? r.event} · {APP_SOURCES[r.source] ?? r.source} · {APP_METHODS[r.method] ?? r.method}</span>
              <span class="tabular-nums"><strong>{n.format(r.last30)}</strong> <span class="text-secondary">/ 30 vrk · yht. {n.format(r.total)}</span></span>
            </div>
          {:else}
            <p class="text-secondary">Ei vielä tapahtumia.</p>
          {/each}
        </section>

        <section class="card">
          <h2 class="flex items-center gap-2">Tiedotteiden tavoittavuus</h2>
          <p class="text-[0.9rem] text-secondary">Kuinka monelle tiedote on näytetty tai lähetetty niistä tileistä, jotka olivat olemassa sen julkaisuhetkellä. Näytetty ei tarkoita luettua.</p>
          {#if view.announcements.length}
            <ul>
              {#each view.announcements as a (a.publishedAt)}
                <li class={[productRow, "items-center"]}>
                  <span class="grid min-w-0 gap-0.5 wrap-anywhere">
                    <strong>{a.title}</strong>
                    <span class="text-[0.9rem] text-secondary">{date(a.publishedAt)} {clock(a.publishedAt)}{a.push ? " · lähetetty heti (push)" : ""}</span>
                  </span>
                  <span class="grid flex-none justify-items-end tabular-nums">
                    <strong>{n.format(a.seen)} / {n.format(a.eligible)}</strong>
                    <span class="text-[0.9rem] text-secondary">{a.eligible ? Math.round((a.seen / a.eligible) * 100) : 0} %</span>
                  </span>
                </li>
              {/each}
            </ul>
          {:else}
            <p class="text-secondary">Tiedotteita ei ole vielä julkaistu.</p>
          {/if}
        </section>

        <section class="card">
          <h2 class="flex items-center gap-2">Botin komentojen käyttö</h2>
          <p class="text-[0.9rem] text-secondary">Käyttökerrat yhteensä komennon mukaan. Tallennetaan vain komento ja kokonaismäärä.</p>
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
            <p class="text-secondary">Komentokäyttöä ei ole vielä.</p>
          {/if}
        </section>

        <div class="grid gap-4 md:grid-cols-2">
          <section class="card">
            <h2 class="flex items-center gap-2">Linkitetyt kirjautumistilit</h2>
            <p class="text-[0.9rem] text-secondary">Luku kertoo tileistä kirjautumistavan mukaan, ei kirjautumiskerroista.</p>
            {#if view.bot.identityPlatforms.length}
              <ul>
                {#each view.bot.identityPlatforms as p (p.platform)}
                  <li class={productRow}><span>{PLATFORMS[p.platform] ?? p.platform}</span><strong class="tabular-nums">{n.format(p.count)}</strong></li>
                {/each}
              </ul>
            {:else}
              <p class="text-secondary">Kirjautumistilejä ei ole vielä.</p>
            {/if}
          </section>
          <section class="card">
            <h2 class="flex items-center gap-2">Eniten juomia yhdellä tilillä</h2>
            <p class="text-secondary">Kymmenen suurinta kirjausmäärää ilman nimiä.</p>
            {#if view.bot.top.length}
              <ol>
                {#each view.bot.top as value, i (i)}
                  <li class="grid grid-cols-[2rem_1fr] gap-2 border-t border-line-soft py-1.25 first:border-t-0">
                    <span class="text-muted tabular-nums">{i + 1}.</span><span class="tabular-nums">{n.format(value)}</span>
                  </li>
                {/each}
              </ol>
            {:else}
              <p class="text-secondary">Juomakirjauksia ei vielä ole.</p>
            {/if}
          </section>
        </div>
        <section class="card card-panel">
          <h2 class="flex items-center gap-2">Muut ylläpitotyökalut</h2>
          <p class="text-secondary">
            Botin puolen tilastot: <code>/admin_stats</code> ja <code>/admin_kuvaaja</code>. Tuotteita voi korjata myös botissa skannaamalla viivakoodin.
            Varmuuskopiot, palvelin ja häiriöt: <code>deploy/RUNBOOK.md</code>.
          </p>
        </section>
      </div>
    {:else if activeTab === "products"}
      <div id="admin-panel-products" role="tabpanel" aria-labelledby="admin-tab-products" tabindex="0" class="grid gap-4">
        {#if view.reported.length}
          <section class="card">
            <h2 class="flex items-center gap-2">Ilmoitetut tuotteet <span class={count}>{n.format(view.reported.length)}</span></h2>
            <p class="text-[0.9rem] text-secondary">Määrä on tuotteita, joista on avoin ilmoitus. Korjaa tuote lukemalla sen viivakoodi botille tai Juo-sivulla ja kuittaa ilmoitus. Ilmoittajia ei näytetä.</p>
            <ul>
              {#each view.reported as p (p.ean)}
                <li class={[productRow, "items-start"]}>
                  <span class="grid min-w-0 gap-0.5 wrap-anywhere">
                    <strong>{p.name}</strong>
                    <span class="text-[0.9rem] text-secondary">{KINDS[p.kind]} · {n.format(Math.round(p.sizeL * 1000) / 10)} cl · {n.format(p.abv)} %{#if p.kcal100 !== null}{" · "}{n.format(p.kcal100)} kcal/100 ml{/if} · <code>{p.ean}</code></span>
                    <ul class="mt-1.25 grid gap-1">
                      {#each p.reports as r, i (i)}
                        <li><q class="wrap-anywhere">{r.message}</q> <span class="text-[0.9rem] text-secondary">{date(r.createdAt)}</span></li>
                      {/each}
                    </ul>
                  </span>
                  <span class="flex flex-none gap-1">
                    <button class="btn btn-sm" disabled={busy} onclick={() => clearReports(p)} title="Merkitse käsitellyksi"><Icon name="check" /> Kuittaa</button>
                    {#if p.adderRef}<button class="btn btn-ghost btn-sm" disabled={busy} onclick={() => restrictFromList({ ref: p.adderRef!, name: p.adderName ?? "Lisääjä", fullName: null }, "products")} title="Rajoita tuotteen lisääjää">Rajoita lisääjää</button>{/if}
                    <button class="btn btn-ghost btn-sm btn-icon" disabled={busy} onclick={() => removeProduct(p)} aria-label="Poista {p.name}" title="Poista tuote"><Icon name="trash" /></button>
                  </span>
                </li>
              {/each}
            </ul>
          </section>
        {/if}

        <section class="card">
          <h2 class="flex items-center gap-2">Käyttäjien lisäämät tuotteet <span class={count}>{n.format(view.customProducts.total)}</span></h2>
          {#if view.customProducts.total === 0}
            <p class="text-secondary">Kukaan ei ole vielä lisännyt tuotetta viivakoodilla.</p>
          {:else}
            <label class="mb-3 grid gap-1.25">Rajaa nimellä tai viivakoodilla
              <input type="search" bind:value={filter} placeholder="esim. lager tai 6415…" />
            </label>
            {#if view.customProducts.total > view.customProducts.items.length}
              <p class="text-[0.9rem] text-secondary">Näytetään {view.customProducts.items.length} viimeksi muutettua.</p>
            {/if}
            <ul>
              {#each products as p (p.ean)}
                <li class={[productRow, "items-center"]}>
                  <span class="grid min-w-0 gap-0.5 wrap-anywhere">
                    <strong>{p.name}</strong>
                    <span class="text-[0.9rem] text-secondary">{KINDS[p.kind]} · {n.format(Math.round(p.sizeL * 1000) / 10)} cl · {n.format(p.abv)} %{#if p.kcal100 !== null}{" · "}{n.format(p.kcal100)} kcal/100 ml{/if}</span>
                    <span class="text-[0.9rem] text-secondary"><code>{p.ean}</code> · lisätty {date(p.createdAt)}{p.adderName ? ` (${p.adderName})` : ""}{#if p.updatedAt !== p.createdAt}{" · "}muutettu {date(p.updatedAt)}{/if}{#if p.orphan}{" · "}lisääjä poistanut tunnuksensa{/if}</span>
                  </span>
                  <button class="btn btn-ghost btn-sm btn-icon" disabled={busy} onclick={() => removeProduct(p)} aria-label="Poista {p.name}" title="Poista tuote"><Icon name="trash" /></button>
                </li>
              {:else}
                <li class={[productRow, "items-center text-secondary"]}>Ei osumia.</li>
              {/each}
            </ul>
          {/if}
        </section>
      </div>
    {:else if activeTab === "adders"}
      <div id="admin-panel-adders" role="tabpanel" aria-labelledby="admin-tab-adders" tabindex="0" class="grid gap-4">
        <section class="card">
          <h2 class="flex items-center gap-2">Tuotteiden lisääjät <span class={count}>{n.format(view.adders.items.length)}</span></h2>
          <p class="text-[0.9rem] text-secondary">
            Muut voivat lisätä enintään {view.adders.limit} tuotetta. Tässä näkyvät ne, joilla on vähintään {view.adders.shownFrom}, ja vahvistetut.
            Vahvista ne, joiden tuotteet ovat kunnossa: vahvistetuilla ei ole rajaa.
          </p>
          {#if notice}<p class="notice" role="status">{notice}</p>{/if}
          {#if view.adders.items.length}
            <ul>
              {#each view.adders.items as a (a.ref)}
                <li class={[productRow, "items-center"]}>
                  <span class="grid min-w-0 gap-0.5 wrap-anywhere">
                    <strong class="flex items-center gap-1">{a.name}{#if a.trusted}<span class="text-positive" title="Vahvistettu"><Icon name="check" /></span>{/if}</strong>
                    <span class="text-[0.9rem] text-secondary">{adderDetails(a)}</span>
                  </span>
                  <span class="flex flex-none gap-1">
                    {#if a.products}<button class="btn btn-ghost btn-sm" disabled={busy} onclick={() => (filter = a.name)} title="Näytä hänen tuotteensa listassa">Tuotteet</button>{/if}
                    <button class="btn btn-ghost btn-sm" disabled={busy} onclick={() => restrictFromList(a, "products")}>Rajoita</button>
                    {#if a.trusted}
                      <button class="btn btn-sm" disabled={busy} onclick={() => setTrusted(a, false)}>Peru vahvistus</button>
                    {:else}
                      <button class="btn btn-primary btn-sm" disabled={busy} onclick={() => setTrusted(a, true)}><Icon name="check" /> Vahvista</button>
                    {/if}
                  </span>
                </li>
              {/each}
            </ul>
          {:else}
            <p class="text-secondary">Vahvistettuja lisääjiä ei ole, eikä kukaan ole lähellä tuotemäärän rajaa.</p>
          {/if}
        </section>
      </div>
    {:else if activeTab === "restrictions"}
      <div id="admin-panel-restrictions" role="tabpanel" aria-labelledby="admin-tab-restrictions" tabindex="0" class="grid gap-4">
        <section class="card">
          <h2>Rajoita tunnusta</h2>
          <p class="text-[0.9rem] text-secondary">
            Hae tunnus Telegram-käyttäjän numerolla tai muodossa <code>discord:numero</code> (Discordin kehittäjätilassa: Kopioi käyttäjätunnus).
            Tuotteiden lisääjiä voi rajoittaa myös lisääjien ja ilmoitettujen tuotteiden listoista. Rajoitettu saa siitä viestin botilta.
            Koko palvelun rajoitus jättää hänelle vain tietojen latauksen, tunnuksen poiston ja ohjeet.
          </p>
          {#if notice}<p class="notice" role="status">{notice}</p>{/if}
          <form class="flex flex-wrap items-end gap-2" onsubmit={findAccount}>
            <label class="grid gap-1.25">Telegram- tai Discord-tunnus
              <input type="text" bind:value={login} placeholder="123456789 tai discord:…" autocomplete="off" />
            </label>
            <button class="btn" type="submit" disabled={busy || !login.trim()}>Hae</button>
          </form>
          {#if target}
            <div class="mt-4 grid gap-3 border-t border-line-soft pt-3">
              <p class="m-0">
                <strong>{target.name}</strong>{#if target.fullName}{" · "}{target.fullName}{/if}
                {#if target.logins?.length}<span class="text-[0.9rem] text-secondary"> · {target.logins.map((l) => PLATFORMS[l] ?? l).join(", ")}</span>{/if}
              </p>
              {#if target.restrictions?.length}
                <p class="m-0 text-[0.9rem] text-secondary">Voimassa: {target.restrictions.map((r) => `${SCOPES[r.scope].toLowerCase()} ${until(r.until)}`).join(", ")}</p>
              {/if}
              {#if target.admin}
                <p class="m-0 text-secondary">Ylläpitäjän tunnusta ei voi rajoittaa.</p>
              {:else}
                <div class="flex flex-wrap items-end gap-2">
                  <label class="grid gap-1.25">Mitä
                    <select bind:value={scope}>
                      {#each Object.entries(SCOPES) as [value, label] (value)}<option {value}>{label}</option>{/each}
                    </select>
                  </label>
                  <label class="grid gap-1.25">Kuinka kauan
                    <select bind:value={hours}>
                      {#each DURATIONS as d (d.label)}<option value={d.hours}>{d.label}</option>{/each}
                    </select>
                  </label>
                  <button class="btn btn-danger" disabled={busy} onclick={restrict}>Rajoita</button>
                  <button class="btn btn-ghost" disabled={busy} onclick={() => (target = null)}>Peruuta</button>
                </div>
              {/if}
            </div>
          {/if}
        </section>

        <section class="card">
          <h2 class="flex items-center gap-2">Rajoitetut tunnukset <span class={count}>{n.format(view.restricted.length)}</span></h2>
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
                          <span>{SCOPES[r.scope]} <span class="text-[0.9rem] text-secondary">{until(r.until)} · asetettu {date(r.createdAt)}</span></span>
                          <button class="btn btn-ghost btn-sm" disabled={busy} onclick={() => lift(a, r.scope)}>Poista rajoitus</button>
                        </li>
                      {/each}
                    </ul>
                  </span>
                </li>
              {/each}
            </ul>
          {:else}
            <p class="text-secondary">Ei rajoitettuja tunnuksia.</p>
          {/if}
        </section>
      </div>
    {:else}
      <div id="admin-panel-analytics" role="tabpanel" aria-labelledby="admin-tab-analytics" tabindex="0" class="grid gap-4">
        <section class="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2>Tarkemmat tunnusluvut</h2>
            <p class="text-secondary">Keskiarvo ja mediaani. Otoskoko kertoo, monesta päivästä, tilistä, ryhmästä tai komennosta luku lasketaan.</p>
          </div>
          <div class="flex flex-wrap gap-2">
            <button class="btn btn-ghost" disabled={exporting !== null} onclick={exportCsv}><Icon name="download" /> CSV</button>
            <button class="btn btn-ghost" disabled={exporting !== null} onclick={exportExcel}><Icon name="download" />{exporting === "xlsx" ? " Muodostetaan Exceliä…" : " Excel (.xlsx)"}</button>
          </div>
        </section>
        <div class="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {#each metrics as metric (metric.label)}
            <Stat
              label={metric.label}
              value={formatMetric(metric.average)}
              unit={metric.unit}
              sub="Mediaani: {formatMetric(metric.median)} · n = {n.format(metric.sampleSize)}"
            />
          {/each}
        </div>
      </div>
    {/if}
  {:else if !error}
    <p class="animate-fade-in-late text-secondary">Ladataan…</p>
  {/if}
</main>
