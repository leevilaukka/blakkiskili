<!--
  Making or editing a mixed drink (src/lib/mix.ts) in a sheet: a name and up to eight parts, each
  an Alko product found by search or one typed (tonic, juice), with its amount. The totals are
  worked out as the parts change, with the same code the server uses. Saving hands the fresh list
  to the page (`onsaved`), and `log` when it should be logged at once too.
-->
<script lang="ts">
  import type { MixItem, MixPartItem, Mixes, ProductItem } from "#shared/api.ts";
  import { MIX_LIMITS, mixTotals } from "#core/mix.ts";
  import { toStandardDrinks } from "#core/units.ts";
  import { api, errorText } from "#lib/api.ts";
  import { ask } from "#lib/ui/confirm.svelte.ts";
  import { decimal1, plainNumber } from "#lib/format.ts";
  import { fill, T } from "#lib/i18n.svelte.ts";
  import Icon from "#lib/components/ui/Icon.svelte";
  import { blurOnEnter } from "#lib/ui/keyboard.ts";
  import Sheet from "#lib/components/ui/Sheet.svelte";

  let {
    open,
    mix,
    onclose,
    onsaved,
  }: {
    open: boolean;
    /** The mix to edit; null for a new one. */
    mix: MixItem | null;
    onclose: () => void;
    onsaved: (list: Mixes, saved: MixItem | null, log: boolean) => void;
  } = $props();

  interface Row {
    key: number;
    name: string;
    cl: string;
    percent: string;
    kcal100: string;
    /** Picked from Alko's products: its name, strength and energy are the product's. */
    productId: string | null;
  }

  let nextKey = 1;
  let name = $state("");
  let rows = $state<Row[]>([]);
  let error = $state("");
  let busy = $state(false);
  let searching = $state(false);
  let query = $state("");
  let found = $state<ProductItem[]>([]);
  let timer: ReturnType<typeof setTimeout> | undefined;

  /** A number for a field, as the site's language writes it (the fields take either separator). */
  const text = (n: number | null) => (n === null ? "" : plainNumber(n));
  const toRow = (p: MixPartItem): Row => ({ key: nextKey++, name: p.name, cl: text(p.cl), percent: text(p.percent), kcal100: text(p.kcal100), productId: p.productId });

  // Opening starts from the mix being edited, or from nothing.
  $effect(() => {
    if (!open) return;
    name = mix?.name ?? "";
    rows = mix ? mix.parts.map(toRow) : [];
    error = "";
    searching = !mix;
    query = "";
    found = [];
  });

  const number = (s: string) => (s.trim() === "" ? NaN : Number(s.trim().replace(",", ".")));

  /** A row as a part, or null while it isn't one yet. */
  function partOf(r: Row): MixPartItem | null {
    const cl = number(r.cl);
    const percent = r.percent.trim() === "" ? 0 : number(r.percent);
    const kcal = r.kcal100.trim() === "" ? null : number(r.kcal100);
    if (!r.name.trim() || !(cl > 0) || cl > MIX_LIMITS.partCl || !(percent >= 0) || percent >= 100 || (kcal !== null && !(kcal >= 0))) return null;
    return { name: r.name.trim(), cl, percent, kcal100: kcal, productId: r.productId };
  }

  const parts = $derived(rows.map(partOf));
  const totals = $derived(mixTotals(parts.filter((p): p is MixPartItem => p !== null)));

  function addTyped() {
    rows.push({ key: nextKey++, name: "", cl: "", percent: "0", kcal100: "", productId: null });
    searching = false;
    requestAnimationFrame(() => document.getElementById(`mix-part-${rows.at(-1)!.key}`)?.focus());
  }

  function addProduct(p: ProductItem) {
    // A spirit's pour, a glass of wine, or a can's worth of anything milder.
    const cl = p.abv >= 15 ? 4 : p.abv >= 8 ? 12 : 20;
    rows.push({ key: nextKey++, name: p.name, cl: String(cl), percent: text(p.abv), kcal100: text(p.kcal100), productId: p.id });
    searching = false;
    query = "";
    found = [];
  }

  function onSearch() {
    clearTimeout(timer);
    timer = setTimeout(async () => {
      const q = query.trim();
      if (!q) return void (found = []);
      try {
        found = (await api.products(q)).products.slice(0, 6);
      } catch (e) {
        error = errorText(e);
      }
    }, 250);
  }

  async function save(log: boolean) {
    error = "";
    if (!name.trim()) return void (error = T.mixes.need_name);
    const bad = rows.find((r, i) => !parts[i]);
    if (bad) return void (error = fill(T.mixes.bad_part, { part: bad.name.trim() || "?" }));
    busy = true;
    try {
      const body = { name: name.trim(), parts: parts as MixPartItem[] };
      const list = mix ? await api.updateMix(mix.id, body) : await api.addMix(body);
      onsaved(list, list.mixes.find((m) => m.id === list.saved) ?? null, log);
    } catch (e) {
      error = errorText(e);
    } finally {
      busy = false;
    }
  }

  async function remove() {
    if (!mix || !(await ask({ text: fill(T.mixes.delete_ask, { name: mix.name }), ok: T.mixes.delete, danger: true }))) return;
    busy = true;
    try {
      onsaved(await api.deleteMix(mix.id), null, false);
    } catch (e) {
      error = errorText(e);
    } finally {
      busy = false;
    }
  }
</script>

<Sheet {open} ondismiss={onclose} labelledby="mix-title">
  <form class="grid gap-4 px-5 pt-3 pb-5 min-[40rem]:pt-5" onsubmit={(e) => (e.preventDefault(), void save(false))}>
    <h2 id="mix-title" class="m-0">{mix ? T.mixes.edit_title : T.mixes.new_title}</h2>

    <label class="grid gap-1.25">{T.mixes.name}
      <input type="text" bind:value={name} placeholder={T.mixes.name_placeholder} maxlength={MIX_LIMITS.name} autocomplete="off" required />
    </label>

    <fieldset class="m-0 grid gap-2 border-0 p-0">
      <legend class="mb-1.5 p-0 font-medium">{T.mixes.parts}</legend>
      {#each rows as r, i (r.key)}
        {@const label = r.name.trim() || String(i + 1)}
        <div class="grid gap-1.5 rounded-sm border border-line bg-surface-1 px-3 py-2.5">
          <div class="flex items-center gap-2">
            {#if r.productId}
              <span class="min-w-0 flex-1">
                <span class="block truncate font-medium" id="mix-part-{r.key}">{r.name}</span>
                <span class="block text-sm text-secondary">{fill(T.mixes.from_alko, { abv: r.percent })}</span>
              </span>
            {:else}
              <label class="min-w-0 flex-1"><span class="sr-only">{T.mixes.part_name}</span>
                <input id="mix-part-{r.key}" type="text" bind:value={r.name} placeholder={T.mixes.part_name_placeholder} maxlength={MIX_LIMITS.name} autocomplete="off" onkeydown={blurOnEnter} />
              </label>
            {/if}
            <button type="button" class="btn btn-ghost btn-sm btn-icon shrink-0" disabled={busy} onclick={() => rows.splice(i, 1)} aria-label={fill(T.mixes.remove_part, { part: label })} title={fill(T.mixes.remove_part, { part: label })}>
              <Icon name="x" />
            </button>
          </div>
          <div class={["grid gap-2", r.productId ? "grid-cols-[6rem]" : "grid-cols-3"]}>
            <label class="grid gap-1 text-sm text-secondary">{T.mixes.part_cl}
              <input type="text" inputmode="decimal" bind:value={r.cl} placeholder="4" aria-label={`${label}: ${T.mixes.part_cl}`} onkeydown={blurOnEnter} />
            </label>
            {#if !r.productId}
              <label class="grid gap-1 text-sm text-secondary">{T.mixes.part_abv}
                <input type="text" inputmode="decimal" bind:value={r.percent} placeholder="0" aria-label={`${label}: ${T.mixes.part_abv}`} onkeydown={blurOnEnter} />
              </label>
              <label class="grid gap-1 text-sm text-secondary" title={T.mixes.part_kcal_hint}>{T.mixes.part_kcal}
                <input type="text" inputmode="decimal" bind:value={r.kcal100} aria-label={`${label}: ${T.mixes.part_kcal}`} aria-describedby="mix-kcal-hint" onkeydown={blurOnEnter} />
              </label>
            {/if}
          </div>
        </div>
      {:else}
        <p class="m-0 text-secondary">{T.mixes.no_parts}</p>
      {/each}
      <p id="mix-kcal-hint" class="sr-only">{T.mixes.part_kcal_hint}</p>

      {#if searching}
        <div class="grid gap-2 rounded-sm border border-line bg-surface-2 px-3 py-2.5">
          <div class="flex items-center gap-2">
            <label class="min-w-0 flex-1"><span class="sr-only">{T.mixes.search_label}</span>
              <input type="search" bind:value={query} oninput={onSearch} placeholder={T.mixes.search_placeholder} autocomplete="off" autocapitalize="off" spellcheck="false" enterkeyhint="search" onkeydown={(e) => e.key === "Enter" && e.preventDefault()} />
            </label>
            <button type="button" class="btn btn-ghost btn-sm btn-icon shrink-0" onclick={() => (searching = false)} aria-label={T.mixes.search_close} title={T.mixes.search_close}><Icon name="x" /></button>
          </div>
          {#if found.length}
            <ul class="grid gap-1">
              {#each found as p (p.id)}
                <li>
                  <button type="button" class="btn w-full justify-between text-left" onclick={() => addProduct(p)}>
                    <span class="truncate">{p.emoji} {p.name}</span> <span class="text-sm whitespace-nowrap text-secondary">{text(p.abv)} %</span>
                  </button>
                </li>
              {/each}
            </ul>
          {/if}
        </div>
      {/if}

      {#if rows.length < MIX_LIMITS.parts}
        <div class="flex flex-wrap gap-2">
          {#if !searching}<button type="button" class="btn btn-sm" onclick={() => (searching = true)}><Icon name="search" /> {T.mixes.add_product}</button>{/if}
          <button type="button" class="btn btn-sm" onclick={addTyped}><Icon name="plus" /> {T.mixes.add_typed}</button>
        </div>
      {:else}
        <p class="m-0 text-sm text-secondary">{fill(T.mixes.max_parts, { max: MIX_LIMITS.parts })}</p>
      {/if}
    </fieldset>

    <p class="m-0 font-medium tabular-nums" aria-live="polite">
      {#if rows.length}
        {fill(T.mixes.totals, { cl: decimal1(totals.cl), std: decimal1(toStandardDrinks(totals.alcoholMg / 1000)) })} ·
        {totals.kcal === null ? T.mixes.kcal_unknown : fill(T.mixes.kcal, { kcal: totals.kcal })}
      {/if}
    </p>

    {#if error}<p class="m-0 text-danger" role="alert">{error}</p>{/if}

    <div class="grid gap-2 min-[30rem]:flex min-[30rem]:flex-wrap">
      <button type="button" class="btn btn-primary" disabled={busy} onclick={() => save(true)}><Icon name="plus" /> {T.mixes.save_log}</button>
      <button type="submit" class="btn" disabled={busy}><Icon name="check" /> {T.mixes.save}</button>
      {#if mix}<button type="button" class="btn btn-danger" disabled={busy} onclick={remove}><Icon name="trash" /> {T.mixes.delete}</button>{/if}
      <button type="button" class="btn btn-ghost" disabled={busy} onclick={onclose}>{T.mixes.cancel}</button>
    </div>
  </form>
</Sheet>
