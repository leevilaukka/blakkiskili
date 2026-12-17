<script lang="ts">
  import ErrorToast from "#lib/ErrorToast.svelte";
  // "Lisää juoma" in the Discord Activity: a dialog on this person's own screen (everyone runs
  // their own copy of the page), showing only their own account's quick drinks. The rest of the
  // channel just sees the chart change.
  import { onMount } from "svelte";
  import type { ActivityDrinkItem, ActivityDrinkRequest, ActivityDrinks, PresetItem } from "../../../shared/api.ts";
  import { activityDrinks, activityLog, activityUndo } from "#lib/activity.ts";
  import { ApiError, errorText } from "#lib/api.ts";
  import { decimal1, permille } from "#lib/format.ts";
  import Icon from "#lib/Icon.svelte";

  let { token, presets, onclose }: { token: string; presets: PresetItem[]; onclose: () => void } = $props();

  const CATEGORIES = [
    { id: "miedot", title: "Miedot" },
    { id: "viinit", title: "Viinit" },
    { id: "shotit", title: "Shotit" },
  ] as const;

  let dialog: HTMLDialogElement;
  let drinks = $state<ActivityDrinks | null>(null);
  /** The drink just logged here, which "Kumoa" takes back. */
  let added = $state<ActivityDrinkItem | null>(null);
  let message = $state("");
  let error = $state("");
  let busy = $state(false);
  let cl = $state("");
  let percent = $state("");

  const explain = (e: unknown) =>
    e instanceof ApiError && e.status === 401 ? "Yhteys vanheni. Sulje tämä ja yritä hetken päästä uudelleen." : errorText(e);

  async function run(action: () => Promise<void>) {
    busy = true;
    error = "";
    try {
      await action();
    } catch (e) {
      error = explain(e);
      message = "";
      added = null;
    } finally {
      busy = false;
    }
  }

  const log = (drink: ActivityDrinkRequest) =>
    run(async () => {
      const r = await activityLog(token, drink);
      drinks = r.state;
      added = r.drink;
      message = `Lisätty: ${r.drink.description}`;
      dialog.scrollTo({ top: 0 });
    });

  const undo = (drink: ActivityDrinkItem) =>
    run(async () => {
      drinks = await activityUndo(token, drink.id);
      added = null;
      message = `Peruttu: ${drink.description}`;
    });

  function custom(e: SubmitEvent) {
    e.preventDefault();
    const c = Number(cl.replace(",", "."));
    const p = Number(percent.replace(",", "."));
    if (!(c > 0) || !(p > 0)) {
      error = "Tarkista määrä ja prosentti.";
      dialog.scrollTo({ top: 0 });
      return;
    }
    log({ kind: "custom", cl: c, percent: p });
  }

  onMount(() => {
    dialog.showModal();
    void run(async () => {
      drinks = await activityDrinks(token);
    });
  });
</script>

<dialog
  bind:this={dialog}
  class="m-auto max-h-[calc(100dvh-1rem)] w-[min(34rem,calc(100vw-1rem))] overflow-y-auto overscroll-contain rounded-md border border-line bg-surface-1 p-4 text-fg backdrop:bg-black/60"
  aria-labelledby="add-drink"
  {onclose}
>
  <div class="flex items-start justify-between gap-3">
    <div>
      <h2 id="add-drink">Lisää juoma</h2>
      <p class="m-0 text-sm text-secondary">
        Tämä näkyy vain sinulle.{drinks?.account ? ` Promillesi arviolta ${permille(drinks.permille)} ‰.` : ""}
      </p>
    </div>
    <button type="button" class="btn btn-ghost btn-sm btn-icon" aria-label="Sulje" onclick={() => dialog.close()}><Icon name="x" /></button>
  </div>

  <div aria-live="polite">
    {#if message}
      <p class="notice mt-3">
        <Icon name="check" /> <span class="min-w-0 flex-1 wrap-anywhere">{message}</span>
        {#if added}<button type="button" class="btn btn-sm" disabled={busy} onclick={() => added && undo(added)}><Icon name="undo" /> Kumoa</button>{/if}
      </p>
    {/if}
    {#if error}<ErrorToast message={error} />{/if}
  </div>

  {#if !drinks}
    {#if !error}<p class="animate-fade-in-late text-secondary">Ladataan…</p>{/if}
  {:else if !drinks.account}
    <p>Sinulla ei ole vielä Bläkkiskili-tunnusta tälle Discord-tilille. Sano palvelimella <code>/moro</code>, niin voit lisätä juomia täältä.</p>
  {:else}
    {#if !drinks.member}
      <p class="mt-3 text-secondary">Et ole tämän palvelimen ryhmässä, joten juomasi eivät näy kuvaajassa. Liity sanomalla <code>/moro</code>.</p>
    {/if}

    {#if drinks.last}
      <button type="button" class="btn btn-primary mt-3 w-full min-w-0" disabled={busy} onclick={() => log({ kind: "repeat" })} title={drinks.last.description}>
        <Icon name="repeat" /> <span class="truncate">Sama uudelleen: {drinks.last.description}</span>
      </button>
    {/if}

    {#if drinks.favorites.length}
      <h3 class="mt-4 mb-1.5">Suosikit</h3>
      <div class="grid grid-cols-[repeat(auto-fill,minmax(min(100%,14rem),1fr))] gap-2">
        {#each drinks.favorites as f (f.id)}
          <button type="button" class="btn min-w-0 justify-between text-left" disabled={busy} onclick={() => log({ kind: "favorite", id: f.id })} title={f.description}>
            <span class="truncate">{f.description}</span> <span class="text-sm whitespace-nowrap text-secondary">{decimal1(f.standardDrinks)} ann.</span>
          </button>
        {/each}
      </div>
    {/if}

    {#each CATEGORIES as cat (cat.id)}
      <h3 class="mt-4 mb-1.5">{cat.title}</h3>
      <div class="grid grid-cols-[repeat(auto-fill,minmax(9.5rem,1fr))] gap-2">
        {#each presets.filter((p) => p.category === cat.id) as p (p.id)}
          <button type="button" class="btn justify-between text-left whitespace-normal" disabled={busy} onclick={() => log({ kind: "preset", id: p.id })}>
            <span>{p.name}</span> <span class="text-sm whitespace-nowrap text-secondary">{decimal1(p.standardDrinks)} ann.</span>
          </button>
        {/each}
      </div>
    {/each}

    <h3 class="mt-4 mb-1.5">Oma juoma</h3>
    <form class="grid grid-cols-[1fr_1fr_auto] items-end gap-2 max-[30rem]:grid-cols-2" onsubmit={custom}>
      <label class="grid gap-1.25">Määrä (cl)<input type="text" inputmode="decimal" bind:value={cl} placeholder="33" required /></label>
      <label class="grid gap-1.25">Alkoholia (%)<input type="text" inputmode="decimal" bind:value={percent} placeholder="5,1" required /></label>
      <button type="submit" class="btn max-[30rem]:col-span-full" disabled={busy}><Icon name="plus" /> Lisää</button>
    </form>
  {/if}
</dialog>
