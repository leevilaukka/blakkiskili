<script lang="ts">
  // The Spotify test's row on the event screen (routes/screen/music): signing in to Spotify, then
  // what is playing. Songs are picked in the person's own Spotify app. The song and its artist are
  // shown as Spotify gives them, with Spotify's name and a link there, as its design rules ask.
  import { onMount } from "svelte";
  import Icon from "#lib/components/ui/Icon.svelte";
  import QrCode from "#lib/components/ui/QrCode.svelte";
  import { fill, T } from "#lib/i18n.svelte.ts";
  import { trackUrl } from "#lib/screen/spotify-core.ts";
  import { DEVICE, Music } from "#lib/screen/spotify.svelte.ts";

  let { clientId }: { clientId: string } = $props();
  // svelte-ignore state_referenced_locally
  const music = new Music(clientId); // the page's meta: it never changes
  const link = $derived(music.track && trackUrl(music.track.uri));

  // A Jam's QR code: Spotify doesn't tell apps about a Jam, so the host pastes its invite link.
  let jamOpen = $state(false);
  let jamText = $state("");
  let jamWrong = $state(false);
  function showJam(e: SubmitEvent) {
    e.preventDefault();
    jamWrong = !jamText.trim() || !music.setJam(jamText);
    if (jamWrong) return;
    jamOpen = false;
    jamText = "";
  }

  onMount(() => {
    void music.open();
    return () => music.close();
  });
</script>

<section
  class="card flex flex-none flex-wrap items-center gap-x-4 gap-y-2 px-[calc(1.1rem*var(--k,1))] py-[calc(0.6rem*var(--k,1))] text-[clamp(1rem,1.4vw,calc(1.25rem*var(--k,1)))]"
  aria-label={T.screen.music.label}
>
  <span class="font-bold">Spotify</span>
  {#if music.phase === "off"}
    <button class="btn btn-primary" onclick={() => music.signIn()}>{T.screen.music.connect}</button>
    {#if !music.problem}<span class="min-w-0 text-secondary">{T.screen.music.connect_text}</span>{/if}
  {:else if music.phase === "loading"}
    <span class="text-secondary" role="status">{T.screen.music.loading}</span>
  {:else if music.phase === "ready"}
    <button class="btn btn-primary" onclick={() => music.start()}><Icon name="volume" /> {T.screen.music.start}</button>
    {#if !music.problem}<span class="min-w-0 text-secondary">{T.screen.music.start_text}</span>{/if}
  {:else if music.track}
    <button class="btn btn-icon" onclick={() => music.toggle()} aria-label={music.paused ? T.screen.music.play : T.screen.music.pause}>
      <Icon name={music.paused ? "play" : "pause"} />
    </button>
    <span class="min-w-0 flex-[1_1_12rem] leading-tight wrap-anywhere">
      <span class="font-bold">{music.track.name}</span>
      <span class="text-secondary">· {music.track.artists}{#if music.paused}{" · "}{T.screen.music.paused}{/if}</span>
    </span>
    {#if link}<a class="text-[0.85em]" href={link} target="_blank" rel="noopener">{T.screen.music.open}</a>{/if}
  {:else}
    <span class="min-w-0 text-secondary" role="status">{fill(T.screen.music.waiting, { device: DEVICE })}</span>
  {/if}
  {#if music.problem}<span class="min-w-0" role="alert">{T.screen.music.problems[music.problem]}</span>{/if}
  <span class="ml-auto flex flex-wrap items-center justify-end gap-2">
    {#if music.jam}
      <button class="btn btn-ghost btn-sm" onclick={() => music.setJam("")}>{T.screen.music.jam_hide}</button>
    {:else}
      <button class="btn btn-ghost btn-sm" aria-expanded={jamOpen} aria-controls="jam-form" onclick={() => (jamOpen = !jamOpen)}>{T.screen.music.jam_show}</button>
    {/if}
    {#if music.phase === "ready" || music.phase === "on"}
      <button class="btn btn-ghost btn-sm" onclick={() => music.disconnect()}>{T.screen.music.disconnect}</button>
    {/if}
  </span>
  {#if music.jam}
    <figure class="m-0 w-[calc(5.5rem*var(--k,1))] flex-none text-center">
      <figcaption class="mb-0.75 text-[0.7em] text-secondary">{T.screen.music.jam}</figcaption>
      <QrCode text={music.jam} label={T.screen.music.jam_label} />
    </figure>
  {:else if jamOpen}
    <form class="flex basis-full flex-wrap items-end gap-2" id="jam-form" onsubmit={showJam}>
      <label class="grid min-w-0 flex-[1_1_16rem] gap-1 text-[0.85em]">
        {T.screen.music.jam_paste}
        <input type="text" inputmode="url" autocomplete="off" bind:value={jamText} oninput={() => (jamWrong = false)} aria-invalid={jamWrong} />
      </label>
      <button class="btn">{T.screen.music.jam_ok}</button>
      {#if jamWrong}<span class="basis-full text-[0.85em]" role="alert">{T.screen.music.jam_wrong}</span>{/if}
    </form>
  {/if}
</section>
