<script lang="ts">
  // A pikakutsu's QR code over the whole window, to hold up for others to read ("Näytä isona").
  // The display is kept awake meanwhile.
  import { onMount } from "svelte";
  import Icon from "#lib/components/ui/Icon.svelte";
  import QrCode from "#lib/components/ui/QrCode.svelte";
  import { T } from "#lib/i18n.svelte.ts";

  /** `until`: when the invite ends, ready to show; "" when it doesn't. */
  let { url, group, until, onclose }: { url: string; group: string; until: string; onclose: () => void } = $props();

  let dialog = $state<HTMLDialogElement>();

  onMount(() => {
    dialog?.showModal();
    let lock: WakeLockSentinel | undefined;
    let gone = false;
    // The browser lets go of it whenever the page is hidden, so it is asked for again on the way back.
    const awake = async () => {
      if (document.visibilityState !== "visible" || !("wakeLock" in navigator)) return;
      try {
        lock = await navigator.wakeLock.request("screen");
        if (gone) void lock.release().catch(() => {});
      } catch {} // low battery, say: it only dims sooner
    };
    void awake();
    document.addEventListener("visibilitychange", awake);
    return () => {
      gone = true;
      document.removeEventListener("visibilitychange", awake);
      void lock?.release().catch(() => {});
    };
  });
</script>

<!-- lying down on a phone, the texts go beside the code -->
<dialog
  bind:this={dialog}
  class="brand-red m-0 h-dvh max-h-none w-full max-w-none animate-fade-in overflow-y-auto border-0 bg-brand-4 p-0 text-white"
  aria-labelledby="jam-big-name"
  {onclose}
>
  <div
    class="flex min-h-full flex-col items-center justify-center gap-6 px-6 pt-[calc(4rem+var(--inset-top))] pb-[calc(2rem+var(--inset-bottom))] text-center [@media(orientation:landscape)_and_(height<34rem)]:flex-row [@media(orientation:landscape)_and_(height<34rem)]:gap-10 [@media(orientation:landscape)_and_(height<34rem)]:py-4"
  >
    <div class="min-w-0">
      <p class="m-0 text-lg text-white/80">{T.group.big_join}</p>
      <h2 class="m-0 text-3xl leading-tight wrap-anywhere" id="jam-big-name">{group}</h2>
      {#if until}<p class="mt-2 mb-0 text-white/80">{until}</p>{/if}
    </div>
    <div class="w-[min(100%,calc(100dvh-16rem))] flex-none rounded-xl bg-white p-2 [@media(orientation:landscape)_and_(height<34rem)]:w-[calc(100dvh-2rem)]">
      <QrCode text={url} label={T.group.jam_qr} goat />
    </div>
  </div>
  <button class="btn fixed top-[calc(0.75rem+var(--inset-top))] right-3" onclick={() => dialog?.close()}><Icon name="x" /> {T.group.big_close}</button>
</dialog>
