<!--
  The home page's question the morning after a night with drinks: how does it feel? One tap rates
  the night (PUT /api/hangovers/:night), "Ei nyt" hides it in this browser for that night. Only
  asked here, while the page is open: never a notification. Accounts only (as Calibrate).
-->
<script lang="ts">
  import { onMount } from "svelte";
  import { slide } from "svelte/transition";
  import type { HangoverNight, HangoverRating } from "#shared/api.ts";
  import { api, errorText } from "#lib/api.ts";
  import { decimal1 } from "#lib/format.ts";
  import { fill, T } from "#lib/i18n.svelte.ts";
  import Icon from "#lib/components/ui/Icon.svelte";
  import { haptic } from "#lib/app/miniapp.ts";
  import { reducedMotion } from "#lib/ui/motion.ts";
  import { dismiss, FACES, RATINGS, wasDismissed } from "#lib/drinks/mornings.ts";
  import { showError } from "#lib/ui/toasts.svelte.ts";

  let night = $state<HangoverNight | null>(null);
  let rated = $state<HangoverRating | null>(null);
  let busy = $state(false);
  const ms = $derived(reducedMotion() ? 0 : 300);

  onMount(() => {
    api.hangoverPrompt().then(
      (p) => (night = p.prompt && !wasDismissed(p.prompt.night) ? p.prompt : null),
      () => {}, // only a question: no error for it
    );
  });

  async function rate(r: HangoverRating) {
    if (!night) return;
    busy = true;
    try {
      await api.rateNight(night.night, r);
      haptic("success");
      rated = r;
    } catch (e) {
      showError(errorText(e));
    } finally {
      busy = false;
    }
  }

  function later() {
    if (night) dismiss(night.night);
    night = null;
  }
</script>

{#if night}
  <section class="card card-panel" aria-labelledby="morning-title" transition:slide={{ duration: ms }}>
    {#if rated === null}
      <div class="flex items-start justify-between gap-2">
        <div>
          <h2 id="morning-title" class="m-0">{T.hangovers.card_title}</h2>
          <p class="mt-1 mb-0 text-secondary">{fill(T.hangovers.card_text, { std: decimal1(night.standardDrinks) })}</p>
        </div>
        <button class="btn btn-ghost btn-sm shrink-0" onclick={later}>{T.hangovers.card_dismiss}</button>
      </div>
      <div class="mt-3 grid grid-cols-5 gap-1.5">
        {#each RATINGS as r (r)}
          <button class="btn flex-col gap-0.5 px-1 py-2 whitespace-normal" disabled={busy} onclick={() => rate(r)}>
            <span class="text-2xl leading-none" aria-hidden="true">{FACES[r]}</span>
            <span class="text-sm">{T.hangovers.ratings[r]}</span>
          </button>
        {/each}
      </div>
    {:else}
      <div class="flex items-center justify-between gap-3">
        <p id="morning-title" class="m-0"><span aria-hidden="true">{FACES[rated]}</span> {fill(T.hangovers.card_thanks, { rating: T.hangovers.ratings[rated] ?? "" })}</p>
        <div class="flex shrink-0 gap-1">
          <a class="btn btn-sm" href="/hangovers">{T.hangovers.card_more} <Icon name="chevron-right" /></a>
          <button class="btn btn-ghost btn-sm btn-icon" onclick={() => (night = null)} aria-label={T.parts.close} title={T.parts.close}><Icon name="x" /></button>
        </div>
      </div>
    {/if}
  </section>
{/if}
