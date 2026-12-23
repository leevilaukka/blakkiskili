<script lang="ts">
  import ErrorToast from "#lib/components/ErrorToast.svelte";
  import { plainNumber } from "#lib/format.ts";
  import { fill, T } from "#lib/i18n.svelte.ts";
  // Adding (or editing) a product for a barcode Alko doesn't know, as the bot's ➕ Lisää tuote:
  // kind, name, size of one can or bottle, ABV and optionally energy. Shared with everyone.
  // `save` sends it: the barcode route from BarcodePanel, the admin route from /admin; its error
  // is shown here.
  import type { CustomKind, CustomProductItem, CustomProductRequest } from "#shared/api.ts";
  import { errorText } from "#lib/api.ts";
  import { holdClose } from "#lib/miniapp.ts";

  let {
    ean,
    existing = null,
    save: send,
    onCancel,
  }: {
    ean: string;
    existing?: Pick<CustomProductItem, "kind" | "name" | "sizeL" | "abv" | "kcal100"> | null;
    save: (product: CustomProductRequest) => Promise<void>;
    onCancel: () => void;
  } = $props();

  const KINDS = $derived((["olut", "viini", "kuohu", "vakeva", "muu"] as const).map((id: CustomKind) => ({ id, label: T.products.kind_choices[id] })));

  const text = (n: number | null | undefined) => (n == null ? "" : plainNumber(Math.round(n * 100) / 100));
  // The form starts from the product being edited; it is shown again for another barcode.
  // svelte-ignore state_referenced_locally
  let kind = $state<CustomKind | "">(existing?.kind ?? "");
  // svelte-ignore state_referenced_locally
  let name = $state(existing?.name ?? "");
  // svelte-ignore state_referenced_locally
  let sizeCl = $state(text(existing && existing.sizeL * 100));
  // svelte-ignore state_referenced_locally
  let abv = $state(text(existing?.abv));
  // svelte-ignore state_referenced_locally
  let kcal = $state(text(existing?.kcal100));
  let error = $state("");
  let busy = $state(false);
  // Typed into: the Mini App asks before it is closed, until the form is saved or cancelled.
  let touched = $state(false);
  $effect(() => {
    if (touched) return holdClose();
  });

  const num = (s: string) => Number(s.trim().replace(",", ".").replace(/\s*(cl|%|kcal)$/i, ""));

  async function save(e: SubmitEvent) {
    e.preventDefault();
    error = "";
    const size = num(sizeCl);
    const percent = num(abv);
    const energy = kcal.trim() ? num(kcal) : null;
    if (!kind) return void (error = T.products.form.pick_kind);
    if (!Number.isFinite(size) || !sizeCl.trim()) return void (error = "Kirjoita koko senttilitroina, esim. 33.");
    if (!Number.isFinite(percent) || !abv.trim()) return void (error = "Kirjoita alkoholiprosentti, esim. 4,5.");
    if (energy !== null && !Number.isFinite(energy)) return void (error = T.products.form.bad_energy);
    busy = true;
    try {
      await send({ kind, name: name.trim(), sizeL: Math.round(size * 100) / 10000, abv: percent, kcal100: energy });
    } catch (e) {
      error = errorText(e);
    } finally {
      busy = false;
    }
  }
</script>

<form class="grid gap-3.5" onsubmit={save} oninput={() => (touched = true)}>
  <p class="m-0">
    {#if existing}
      {fill(T.products.form.editing, { ean })}
    {:else}
      {fill(T.products.form.adding, { ean })}
    {/if}
  </p>

  <fieldset>
    <legend class="mb-1.5">{T.products.form.kind}</legend>
    <div class="grid grid-cols-[repeat(auto-fill,minmax(13rem,1fr))] gap-1.5">
      {#each KINDS as k (k.id)}
        <label class="flex cursor-pointer items-center gap-2 rounded-(--radius-control) border border-line bg-raised px-2.75 py-1.75 has-checked:border-accent"><input type="radio" name="kind" value={k.id} bind:group={kind} /> {k.label}</label>
      {/each}
    </div>
  </fieldset>

  <label class="grid gap-1.25">{T.products.form.name}<input type="text" bind:value={name} maxlength="60" placeholder={T.products.form.name_placeholder} required /></label>
  <div class="grid grid-cols-2 gap-3">
    <label class="grid gap-1.25">{T.products.form.size}<input type="text" inputmode="decimal" bind:value={sizeCl} placeholder="33" required /></label>
    <label class="grid gap-1.25">{T.products.form.abv}<input type="text" inputmode="decimal" bind:value={abv} placeholder={T.products.form.abv_placeholder} required /></label>
  </div>
  <label class="grid gap-1.25">{T.products.form.energy}<input type="text" inputmode="decimal" bind:value={kcal} placeholder="43" /></label>

  {#if error}<ErrorToast message={error} />{/if}

  <div class="flex flex-wrap gap-2">
    <button class="btn btn-primary" type="submit" disabled={busy}>{existing ? T.products.form.save : T.products.form.add}</button>
    <button class="btn btn-ghost" type="button" disabled={busy} onclick={onCancel}>{T.products.form.cancel}</button>
  </div>
  <p class="m-0 text-sm text-secondary">{T.products.form.note}</p>
</form>

