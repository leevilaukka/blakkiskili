<!--
  The header's crossed-out cloud while there is no connection or drinks wait for one
  (#lib/drinks/outbox.svelte.ts), with how many wait, and its popup: what it means, the waiting
  drinks and sending them now. It goes, popup and all, once the connection is back and all is sent.
  Not for a local account, which works offline anyway.
-->
<script lang="ts">
  import { fly } from "svelte/transition";
  import { flush, outbox } from "#lib/drinks/outbox.svelte.ts";
  import { intlLocale, T } from "#lib/i18n.svelte.ts";
  import { waitingMg } from "#lib/offline/core.ts";
  import { session } from "#lib/session.svelte.ts";
  import { reducedMotion } from "#lib/ui/motion.ts";
  import HelpSheet from "#lib/components/ui/HelpSheet.svelte";
  import Icon from "#lib/components/ui/Icon.svelte";

  let { class: cls }: { class: string } = $props();

  let online = $state(navigator.onLine);
  let open = $state(false);
  const waiting = $derived(outbox.waiting.length);
  const shown = $derived(!!session.me && !session.local && (!online || session.unconfirmed || waiting > 0));
  const title = $derived(waiting ? T.layout.waiting(waiting) : T.layout.offline);
  $effect(() => {
    if (!shown) open = false; // or it would open by itself the next time
  });

  const move = () => ({ y: 8, duration: reducedMotion() ? 0 : 200 });
  const time = (at: number) => new Date(at).toLocaleString(intlLocale(), { weekday: "short", hour: "2-digit", minute: "2-digit" });
</script>

<svelte:window ononline={() => (online = true)} onoffline={() => (online = false)} />

<!-- always there, so that screen readers hear it change -->
<span class="sr-only" role="status">{shown ? title : ""}</span>
{#if shown}
  <button class={[cls, "shrink-0"]} onclick={() => (open = true)} aria-haspopup="dialog" aria-expanded={open} aria-label={title} {title} transition:fly={move()}>
    <Icon name="cloud-off" />
    {#if waiting}<span class="tabular-nums">{waiting}</span>{/if}
  </button>
{/if}

<HelpSheet open={open && shown} ondismiss={() => (open = false)} {title} lead={waiting ? T.layout.waiting_help : T.layout.offline_help}>
  {#if waiting}
    <ul class="m-0 max-h-[40vh] list-none overflow-y-auto p-0">
      {#each outbox.waiting as drink (drink.key)}
        <li class="flex justify-between gap-4 border-t border-line-soft py-2">
          <span class="min-w-0 break-words">{drink.label}{#if waitingMg(drink) === null}<span class="block text-sm text-secondary">{T.layout.waiting_unknown}</span>{/if}</span>
          <span class="shrink-0 text-secondary tabular-nums">{time(drink.request.at)}</span>
        </li>
      {/each}
    </ul>
    <button class="btn btn-primary mt-3 w-full justify-center" disabled={outbox.sending} onclick={() => void flush("manual")}>{T.layout.send_now}</button>
  {/if}
</HelpSheet>
