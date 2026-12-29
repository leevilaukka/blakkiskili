<script lang="ts">
  // The admin page's adders tab: the people who have added many products, and verifying them.
  import type { AdminAdder, AdminView, RestrictionScope } from "#shared/api.ts";
  import { COUNT, plural, ROW } from "#lib/admin-parts.ts";
  import { api, errorText } from "#lib/api.ts";
  import Icon from "#lib/components/ui/Icon.svelte";
  import { date } from "#lib/format.ts";
  import { fill, intlLocale, T } from "#lib/i18n.svelte.ts";
  import { ask } from "#lib/ui/confirm.svelte.ts";

  let {
    view,
    reload,
    restrict,
    showProducts,
    busy = $bindable(),
    error = $bindable(),
    notice = $bindable(),
  }: {
    view: AdminView;
    reload: () => Promise<void>;
    /** Opens the restriction form for someone. */
    restrict: (account: { ref: string; name: string; fullName: string | null }, preset: RestrictionScope) => void;
    /** Opens the products tab, filtered to their name. */
    showProducts: (a: AdminAdder) => void;
    busy: boolean;
    error: string;
    notice: string;
  } = $props();

  const n = $derived(new Intl.NumberFormat(intlLocale()));
  const t = $derived(T.admin.adders);
  const adderDetails = (a: AdminAdder) =>
    [
      a.fullName,
      plural(a.products, T.admin.adders.product_word),
      a.openReports ? plural(a.openReports, T.admin.adders.report_word) : null,
      a.lastAddedAt ? fill(T.admin.adders.last_added, { date: date(a.lastAddedAt) }) : null,
    ]
      .filter(Boolean)
      .join(" · ");

  /** Verified adders have no limit on adding products. */
  async function setTrusted(a: AdminAdder, trusted: boolean) {
    if (!trusted && !(await ask({ text: fill(T.admin.adders.unverify_ask, { name: a.name, limit: view.adders.limit }), ok: T.admin.adders.unverify, danger: true }))) return;
    busy = true;
    try {
      const r = await api.adminTrustAdder(a.ref, trusted);
      notice = fill(!trusted ? T.admin.adders.unverified : r.notified ? T.admin.adders.verified_told : T.admin.adders.verified_not_told, { name: a.name });
      await reload();
    } catch (e) {
      error = errorText(e);
    } finally {
      busy = false;
    }
  }
</script>

<section class="card">
  <h2 class="flex items-center gap-2">{T.admin.tabs.adders} <span class={COUNT}>{n.format(view.adders.items.length)}</span></h2>
  <p class="text-[0.9rem] text-secondary">{fill(t.text, { limit: view.adders.limit, shown: view.adders.shownFrom })}</p>
  {#if notice}<p class="notice" role="status">{notice}</p>{/if}
  {#if view.adders.items.length}
    <ul>
      {#each view.adders.items as a (a.ref)}
        <li class={[ROW, "items-center"]}>
          <span class="grid min-w-0 gap-0.5 wrap-anywhere">
            <strong class="flex items-center gap-1">{a.name}{#if a.trusted}<span class="text-positive" title={t.verified}><Icon name="check" /></span>{/if}</strong>
            <span class="text-[0.9rem] text-secondary">{adderDetails(a)}</span>
          </span>
          <span class="flex flex-none gap-1">
            {#if a.products}<button class="btn btn-ghost btn-sm" disabled={busy} onclick={() => showProducts(a)} title={t.products_title}>{t.products}</button>{/if}
            <button class="btn btn-ghost btn-sm" disabled={busy} onclick={() => restrict(a, "products")}>{t.restrict}</button>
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
