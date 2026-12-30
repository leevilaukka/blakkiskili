<script lang="ts">
  import Loading from "#lib/components/ui/Loading.svelte";
  import ErrorToast from "#lib/components/ui/ErrorToast.svelte";
  import { goto } from "$app/navigation";
  import { onMount } from "svelte";
  import type { AdminAdder, AdminView, RestrictionScope } from "#shared/api.ts";
  import { COUNT, type GroupLimitForm, type RestrictionForm } from "#lib/admin-parts.ts";
  import { api, ApiError, errorText } from "#lib/api.ts";
  import { clock } from "#lib/format.ts";
  import { fill, intlLocale, T } from "#lib/i18n.svelte.ts";
  import Icon from "#lib/components/ui/Icon.svelte";
  import AdminAdders from "#lib/components/pages/AdminAdders.svelte";
  import AdminAnalytics from "#lib/components/pages/AdminAnalytics.svelte";
  import AdminFeatures from "#lib/components/pages/AdminFeatures.svelte";
  import AdminFeedback from "#lib/components/pages/AdminFeedback.svelte";
  import AdminGroups from "#lib/components/pages/AdminGroups.svelte";
  import AdminGrowth from "#lib/components/pages/AdminGrowth.svelte";
  import AdminOverview from "#lib/components/pages/AdminOverview.svelte";
  import AdminProducts from "#lib/components/pages/AdminProducts.svelte";
  import AdminRestrictions from "#lib/components/pages/AdminRestrictions.svelte";
  import AdminServer from "#lib/components/pages/AdminServer.svelte";
  import AdminUsage from "#lib/components/pages/AdminUsage.svelte";
  import { session } from "#lib/session.svelte.ts";
  import { TrendView } from "#lib/admin-trends.svelte.ts";

  type AdminTab = "overview" | "growth" | "usage" | "features" | "analytics" | "server" | "feedback" | "products" | "adders" | "groups" | "restrictions";
  const TAB_ORDER: AdminTab[] = ["overview", "growth", "usage", "features", "analytics", "server", "feedback", "products", "adders", "groups", "restrictions"];
  let view = $state<AdminView | null>(null);
  /** The trend charts, on two tabs: one range for them all. */
  const trends = new TrendView();
  let error = $state("");
  let busy = $state(false);
  let notice = $state("");
  let activeTab = $state<AdminTab>("overview");
  let hasLoaded = false;

  // Only the open tab is drawn; what its component must remember until it is opened again is here.
  let exporting = $state(false);
  let drinksWindow = $state<"last30" | "total">("last30");
  let filter = $state("");
  let restriction = $state<RestrictionForm>({ login: "", target: null, scope: "products", hours: 24 });
  let groupLimit = $state<GroupLimitForm>({ link: "", group: null, limit: null });

  const n = $derived(new Intl.NumberFormat(intlLocale()));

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
        activeTab = view.reported.length ? "products" : view.feedback.length ? "feedback" : "overview";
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

  /** Opens the restriction form for someone in the lists (an adder of products). */
  function restrictFromList(account: { ref: string; name: string; fullName: string | null }, preset: RestrictionScope) {
    restriction.target = account;
    restriction.scope = preset;
    activeTab = "restrictions";
  }

  /** An adder's "Tuotteet": the products tab, filtered to their name. */
  function showProductsOf(a: AdminAdder) {
    filter = a.name;
    activeTab = "products";
  }
</script>

<svelte:head><title>{T.admin.title} · Bläkkiskili</title></svelte:head>

<main class="page [&_code]:text-[0.9em]">
  <div class="page-top page-top-low"><span class="page-red" aria-hidden="true"></span>
    <h1>{T.admin.title}</h1>
    <p class="mt-1.5 mb-0 flex flex-wrap items-center gap-x-3 gap-y-1 text-lg text-on-header/80">
      {T.admin.intro}
      {#if view}{fill(T.admin.updated, { time: clock(view.now) })}{/if}
      <button class="btn btn-ghost btn-sm text-on-header hover:bg-on-header/14" disabled={busy} onclick={load}><Icon name="repeat" /> {T.admin.refresh}</button>
    </p>
  </div>
  {#if error}<ErrorToast message={error} />{/if}

  {#if view}
    {@const badges: Partial<Record<AdminTab, { n: number; label: string }>> = {
      feedback: { n: view.feedback.length, label: T.admin.feedback_count },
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
          >{T.admin.tabs[tab]}{#if badge?.n}<span class={COUNT} aria-label={fill(badge.label, { n: n.format(badge.n) })}>{n.format(badge.n)}</span>{/if}</button
        >
      {/each}
    </div>

    {#if activeTab === "overview"}
      <div id="admin-panel-overview" role="tabpanel" aria-labelledby="admin-tab-overview" tabindex="0" class="grid gap-4">
        <AdminOverview {view} {trends} />
      </div>
    {:else if activeTab === "growth"}
      <div id="admin-panel-growth" role="tabpanel" aria-labelledby="admin-tab-growth" tabindex="0" class="grid grid-cols-1 gap-4">
        <AdminGrowth {trends} />
      </div>
    {:else if activeTab === "usage"}
      <div id="admin-panel-usage" role="tabpanel" aria-labelledby="admin-tab-usage" tabindex="0" class="grid gap-4">
        <AdminUsage {view} bind:drinksWindow />
      </div>
    {:else if activeTab === "features"}
      <div id="admin-panel-features" role="tabpanel" aria-labelledby="admin-tab-features" tabindex="0" class="grid gap-4">
        <AdminFeatures {view} {trends} />
      </div>
    {:else if activeTab === "server"}
      <div id="admin-panel-server" role="tabpanel" aria-labelledby="admin-tab-server" tabindex="0" class="grid grid-cols-1 gap-4">
        <AdminServer asked={view.now} />
      </div>
    {:else if activeTab === "feedback"}
      <div id="admin-panel-feedback" role="tabpanel" aria-labelledby="admin-tab-feedback" tabindex="0" class="grid gap-4">
        <AdminFeedback {view} reload={load} bind:busy bind:error />
      </div>
    {:else if activeTab === "products"}
      <div id="admin-panel-products" role="tabpanel" aria-labelledby="admin-tab-products" tabindex="0" class="grid gap-4">
        <AdminProducts {view} reload={load} restrict={restrictFromList} bind:filter bind:busy bind:error bind:notice />
      </div>
    {:else if activeTab === "adders"}
      <div id="admin-panel-adders" role="tabpanel" aria-labelledby="admin-tab-adders" tabindex="0" class="grid gap-4">
        <AdminAdders {view} reload={load} restrict={restrictFromList} showProducts={showProductsOf} bind:busy bind:error bind:notice />
      </div>
    {:else if activeTab === "groups"}
      <div id="admin-panel-groups" role="tabpanel" aria-labelledby="admin-tab-groups" tabindex="0" class="grid gap-4">
        <AdminGroups {view} reload={load} bind:form={groupLimit} bind:busy bind:error bind:notice />
      </div>
    {:else if activeTab === "restrictions"}
      <div id="admin-panel-restrictions" role="tabpanel" aria-labelledby="admin-tab-restrictions" tabindex="0" class="grid gap-4">
        <AdminRestrictions {view} reload={load} bind:form={restriction} bind:busy bind:error bind:notice />
      </div>
    {:else}
      <div id="admin-panel-analytics" role="tabpanel" aria-labelledby="admin-tab-analytics" tabindex="0" class="grid gap-4">
        <AdminAnalytics {view} bind:exporting bind:error />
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
