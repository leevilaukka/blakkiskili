<script lang="ts">
  // "Bläkkiskilistä on uusi versio": a newer build has been deployed while this page was open (an
  // installed app or a tab can stay open for days). Two signs: SvelteKit's poll of
  // _app/version.json (vite.config.ts), checked again when the page comes back into view, and the
  // deploy's service worker taking over with another build than this page's (`swUpdated`,
  // #lib/app/serviceworker.ts). Päivitä reloads; the
  // banner can be closed, and SvelteKit then loads the new build on the next link anyway.
  import { updated } from "$app/state";
  import { T } from "#lib/i18n.svelte.ts";
  import { onMount } from "svelte";
  import Icon from "#lib/components/ui/Icon.svelte";

  let { swUpdated = false }: { swUpdated?: boolean } = $props();
  let closed = $state(false);
  const show = $derived((updated.current || swUpdated) && !closed);

  const CHECK_EVERY_MS = 60_000;
  onMount(() => {
    let checked = Date.now();
    const visible = () => {
      if (document.visibilityState !== "visible" || Date.now() - checked < CHECK_EVERY_MS) return;
      checked = Date.now();
      updated.check().catch(() => {});
    };
    document.addEventListener("visibilitychange", visible);
    return () => document.removeEventListener("visibilitychange", visible);
  });
</script>

{#if show}
  <!-- fixed at the top, so it is seen however far down the page; clear of the notch -->
  <div class="pointer-events-none fixed inset-x-0 top-[calc(var(--inset-top)+0.6rem)] z-40 flex justify-center px-3">
    <div class="pointer-events-auto flex w-full max-w-[34rem] items-center gap-3 rounded-md border border-line bg-surface-1 py-2 pr-2 pl-3.5 shadow-[0_6px_24px_rgb(0_0_0/22%)]" role="status">
      <Icon name="download" class="text-link" />
      <span class="min-w-0 flex-1">{T.parts.update.text}</span>
      <button class="btn btn-primary btn-sm" onclick={() => location.reload()}><Icon name="repeat" /> {T.parts.update.reload}</button>
      <button class="btn btn-ghost btn-sm btn-icon" onclick={() => (closed = true)} aria-label={T.parts.close} title={T.parts.close}><Icon name="x" /></button>
    </div>
  </div>
{/if}
