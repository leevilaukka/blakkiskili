<script lang="ts">
  // The Spotify test: where the music plays, as in the Spotify app: this screen or another of the
  // account's devices. The list is asked for when it opens; Spotify lists only devices it can reach.
  import { untrack } from "svelte";
  import Icon, { type IconName } from "#lib/components/ui/Icon.svelte";
  import Sheet from "#lib/components/ui/Sheet.svelte";
  import { T } from "#lib/i18n.svelte.ts";
  import type { Device } from "#lib/screen/spotify-core.ts";
  import type { Music } from "#lib/screen/spotify.svelte.ts";

  let { open, music, ondismiss }: { open: boolean; music: Music; ondismiss: () => void } = $props();

  let devices = $state.raw<Device[] | null>(null);
  let busy = $state(false);
  let failed = $state(false);

  async function run(request: () => Promise<void>) {
    if (busy) return;
    busy = true;
    failed = false;
    try {
      await request();
    } catch {
      failed = true;
    } finally {
      busy = false;
    }
  }
  const load = () => run(async () => void (devices = await music.devices()));
  const choose = (id: string) => run(async () => (await music.playOn(id), ondismiss()));
  $effect(() => {
    if (open) untrack(() => void load());
  });

  const iconOf = (d: Device): IconName => (music.isHere(d.id) || /computer|tv/i.test(d.type) ? "monitor" : /phone|tablet/i.test(d.type) ? "smartphone" : "speaker");
</script>

<Sheet {open} {ondismiss} labelledby="music-devices-title">
  <div class="grid gap-3 px-5 pt-3 pb-5 min-[40rem]:pt-5">
    <div class="flex items-center gap-2.5">
      <Icon name="spotify" class="size-[1.5em]" />
      <h2 class="m-0 flex-1 text-[1.15rem]" id="music-devices-title">{T.screen.music.devices}</h2>
      <button class="btn btn-ghost btn-icon" disabled={busy} onclick={load} title={T.screen.music.devices_refresh} aria-label={T.screen.music.devices_refresh}><Icon name="refresh" /></button>
      <button class="btn btn-ghost btn-icon" onclick={ondismiss} title={T.screen.music.close} aria-label={T.screen.music.close}><Icon name="x" /></button>
    </div>
    {#if devices}
      <ul class="m-0 grid list-none gap-2 p-0">
        {#each devices as d (d.id)}
          {@render device(d, music.isPlayingOn(d.id))}
        {/each}
      </ul>
    {:else if !failed}
      <p class="m-0 text-secondary" role="status">{T.screen.music.searching}</p>
    {/if}
    {#if failed}<p class="m-0 text-[0.9rem]" role="alert">{T.screen.music.search_failed}</p>{/if}
    <p class="m-0 text-[0.9rem] text-secondary">{T.screen.music.devices_hint}</p>
  </div>
</Sheet>

{#snippet device(d: Device, current: boolean)}
  <li>
    <button class="btn w-full justify-start gap-3 text-left whitespace-normal" disabled={busy || d.restricted} aria-current={current || undefined} onclick={() => (current ? ondismiss() : choose(d.id))}>
      <Icon name={iconOf(d)} />
      <span class="min-w-0 flex-1 wrap-anywhere">{d.name}{#if music.isHere(d.id)}<span class="text-secondary">{" · "}{T.screen.music.this_screen}</span>{/if}</span>
      {#if current}<span class="flex flex-none items-center gap-1.5 text-[0.85em] font-bold"><Icon name="check" /> {T.screen.music.device_current}</span>{/if}
    </button>
  </li>
{/snippet}
