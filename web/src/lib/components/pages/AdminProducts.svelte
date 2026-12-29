<script lang="ts">
  // The admin page's products tab: the products people have added, those reported first, and editing one in a sheet.
  import type { AdminProduct, AdminView, CustomProductRequest, RestrictionScope } from "#shared/api.ts";
  import { COUNT, ROW } from "#lib/admin-parts.ts";
  import { api, errorText } from "#lib/api.ts";
  import CustomProductForm from "#lib/components/drinks/CustomProductForm.svelte";
  import Icon from "#lib/components/ui/Icon.svelte";
  import Sheet from "#lib/components/ui/Sheet.svelte";
  import { date } from "#lib/format.ts";
  import { fill, intlLocale, T } from "#lib/i18n.svelte.ts";
  import { ask } from "#lib/ui/confirm.svelte.ts";

  let {
    view,
    reload,
    restrict,
    filter = $bindable(),
    busy = $bindable(),
    error = $bindable(),
    notice = $bindable(),
  }: {
    view: AdminView;
    reload: () => Promise<void>;
    /** Opens the restriction form for someone. */
    restrict: (account: { ref: string; name: string; fullName: string | null }, preset: RestrictionScope) => void;
    filter: string;
    busy: boolean;
    error: string;
    notice: string;
  } = $props();

  const n = $derived(new Intl.NumberFormat(intlLocale()));
  const t = $derived(T.admin.products);
  const products = $derived.by(() => {
    const items = view.customProducts.items;
    const q = filter.trim().toLowerCase();
    return q ? items.filter((p) => p.name.toLowerCase().includes(q) || p.ean.includes(q) || p.adderName?.toLowerCase().includes(q)) : items;
  });

  /** The reports are handled: the product was fixed, or nothing was wrong. */
  async function clearReports(p: AdminProduct) {
    busy = true;
    try {
      await api.adminClearReports(p.ean);
      await reload();
    } catch (e) {
      error = errorText(e);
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
    await reload();
  }

  async function removeProduct(p: AdminProduct) {
    if (!(await ask({ text: fill(T.admin.products.delete_ask, { name: p.name, ean: p.ean }), ok: T.admin.products.delete_ok, danger: true }))) return;
    busy = true;
    try {
      await api.adminDeleteProduct(p.ean);
      await reload();
    } catch (e) {
      error = errorText(e);
    } finally {
      busy = false;
    }
  }
</script>

{#if notice}<p class="notice" role="status">{notice}</p>{/if}
{#if view.reported.length}
  <section class="card">
    <h2 class="flex items-center gap-2">{t.reported_title} <span class={COUNT}>{n.format(view.reported.length)}</span></h2>
    <p class="text-[0.9rem] text-secondary">{t.reported_text}</p>
    <ul>
      {#each view.reported as p (p.ean)}
        <li class={[ROW, "items-start"]}>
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
            {#if p.adderRef}<button class="btn btn-ghost btn-sm" disabled={busy} onclick={() => restrict({ ref: p.adderRef!, name: p.adderName ?? t.adder, fullName: null }, "products")} title={t.restrict_adder_title}>{t.restrict_adder}</button>{/if}
            <button class="btn btn-ghost btn-sm btn-icon" disabled={busy} onclick={() => removeProduct(p)} aria-label={fill(t.delete, { name: p.name })} title={t.delete_title}><Icon name="trash" /></button>
          </span>
        </li>
      {/each}
    </ul>
  </section>
{/if}

<section class="card">
  <h2 class="flex items-center gap-2">{t.title} <span class={COUNT}>{n.format(view.customProducts.total)}</span></h2>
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
        <li class={[ROW, "items-center"]}>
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
        <li class={[ROW, "items-center text-secondary"]}>{t.no_matches}</li>
      {/each}
    </ul>
  {/if}
</section>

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
