<script lang="ts">
  // The Spotify test's row on the event screen (routes/screen/music): signing in to Spotify, then
  // what is playing. Songs are picked in the person's own Spotify app. The song and its artist are
  // shown as Spotify gives them, with Spotify's logo and a link there, as its design rules ask.
  import { onMount } from "svelte";
  import DevicePicker from "#lib/components/screen/DevicePicker.svelte";
  import SongSearch from "#lib/components/screen/SongSearch.svelte";
  import VolumeButton from "#lib/components/screen/VolumeButton.svelte";
  import Icon from "#lib/components/ui/Icon.svelte";
  import { fill, T } from "#lib/i18n.svelte.ts";
  import { nearEnd, playTime, trackUrl } from "#lib/screen/spotify-core.ts";
  import { DEVICE, type Music } from "#lib/screen/spotify.svelte.ts";

  /** `controls`: the buttons show; off on a TV until the mouse moves, as the screen's own. The queue is in the screen's side column. */
  let { music, controls, queueOpen, onqueue }: { music: Music; controls: boolean; queueOpen: boolean; onqueue: () => void } = $props();
  const queueLabel = $derived(queueOpen ? T.screen.music.queue_hide : T.screen.music.queue_show);
  const next = $derived(music.next && nearEnd(music.played, music.duration) ? music.next : null);
  /** The cover that couldn't be loaded, if any. */
  let coverFailed = $state<string | null>(null);
  const cover = $derived(music.track && music.track.cover !== coverFailed ? music.track.cover : null);
  const playLabel = $derived(music.paused ? T.screen.music.play : T.screen.music.pause);
  const link = $derived(music.track && trackUrl(music.track.uri));

  // A Jam's QR code: Spotify doesn't tell apps about a Jam, so the host pastes its invite link.
  // The code itself is in the screen's footer (JamCode), as here it would take its height from the chart.
  let jamOpen = $state(false);
  let searchOpen = $state(false);
  let devicesOpen = $state(false);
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
  class="card flex flex-none flex-wrap items-center gap-x-4 gap-y-2 px-[calc(1.1rem*var(--k,1))] py-[calc(0.35rem*var(--k,1))] text-[clamp(1rem,1.4vw,calc(1.25rem*var(--k,1)))]"
  aria-label={T.screen.music.label}
>
  <!-- in the text's colour: Spotify allows its green on black and white only -->
  {#if link}
    <!-- the song's link to Spotify, which its rules ask for; the margin takes back the tap area's padding -->
    <a
      class="-m-1.5 flex flex-none rounded-full p-1.5 text-fg transition-opacity hover:opacity-70 [&_svg]:size-[1.7em]"
      href={link}
      target="_blank"
      rel="noopener"
      title={T.screen.music.open}
      aria-label={T.screen.music.open}><Icon name="spotify" /></a>
  {:else}
    <span class="flex flex-none [&_svg]:size-[1.7em]"><Icon name="spotify" /><span class="sr-only">Spotify</span></span>
  {/if}
  {#if music.phase === "off"}
    <button class="btn btn-primary" onclick={() => music.signIn()}>{T.screen.music.connect}</button>
    {#if !music.problem}<span class="min-w-0 text-secondary">{T.screen.music.connect_text}</span>{/if}
  {:else if music.phase === "loading"}
    <span class="text-secondary" role="status">{T.screen.music.loading}</span>
  {:else if music.phase === "ready"}
    <button class="btn btn-primary" onclick={() => music.start()}><Icon name="volume" /> {T.screen.music.start}</button>
    {#if !music.problem}<span class="min-w-0 text-secondary">{T.screen.music.start_text}</span>{/if}
  {:else if music.track}
    {#if cover}
      <!-- whole and with nothing over it, as Spotify asks -->
      <img class="size-[2.5em] flex-none rounded-[4px] object-contain" src={cover} alt="" width="48" height="48" onerror={() => (coverFailed = cover)} />
    {/if}
    <span class="grid min-w-0 flex-[1_1_12rem] leading-tight">
      <!-- a long name is cut rather than let take the chart's height -->
      <span class="line-clamp-1 min-w-0 wrap-anywhere max-[40rem]:line-clamp-2" title="{music.track.name} · {music.track.artists}">
        <span class="font-bold">{music.track.name}</span>
        <span class="text-secondary">· {music.track.artists}</span>
      </span>
      <!-- one line always, so the chart above keeps its height when the next song comes to it -->
      <span class="mt-0.5 flex min-w-0 gap-[0.6em] text-[0.85em] text-secondary">
        <span class="flex-none tabular-nums">{playTime(music.played)} / {playTime(music.duration)}{#if music.paused}{" · "}{T.screen.music.paused}{/if}</span>
        {#if music.remote}
          <span class="flex min-w-0 items-center gap-[0.35em]" title={fill(T.screen.music.playing_on, { name: music.remote.name })}>
            <Icon name="devices" /><span class="sr-only">{fill(T.screen.music.playing_on, { name: music.remote.name })}</span><span class="truncate" aria-hidden="true">{music.remote.name}</span>
          </span>
        {/if}
        {#if next}<span class="min-w-0 animate-fade-in truncate">{fill(T.screen.music.next, { name: next.name, artists: next.artists })}</span>{/if}
      </span>
    </span>
  {:else}
    <span class="min-w-0 flex-[1_1_12rem] leading-tight text-secondary" role="status">{fill(T.screen.music.waiting, { device: DEVICE })}</span>
  {/if}
  {#if music.problem}<span class="min-w-0" role="alert">{T.screen.music.problems[music.problem]}</span>{/if}
  <!-- invisible rather than removed, so nothing moves when they come and go. Two quick presses here
       (skipping twice) aren't the double click that ends the full screen. -->
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <span
    ondblclick={(e) => e.stopPropagation()}
    class={[
      "ml-auto flex flex-wrap items-center justify-end gap-1 min-[40rem]:gap-2 transition-[opacity,visibility] duration-300 motion-reduce:transition-none",
      !controls && "invisible opacity-0",
    ]}
  >
    {#if music.phase === "on" && !music.track}
      <button class="btn" onclick={() => music.continueHere()}><Icon name="play" /> {T.screen.music.continue_here}</button>
    {/if}
    {#if music.phase === "on"}
      <button class={["btn", music.track && "btn-icon"]} onclick={() => (searchOpen = true)} title={T.screen.music.add} aria-label={T.screen.music.add} aria-haspopup="dialog">
        <Icon name="plus" />{#if !music.track}{T.screen.music.add}{/if}
      </button>
    {/if}
    {#if music.phase === "on" && music.track}
      <button class="btn btn-icon" onclick={() => music.toggle()} disabled={!music.canControl} title={playLabel} aria-label={playLabel}>
        <Icon name={music.paused ? "play" : "pause"} />
      </button>
      <button class="btn btn-icon" onclick={() => music.skip()} disabled={!music.canSkip} title={T.screen.music.skip} aria-label={T.screen.music.skip}><Icon name="skip" /></button>
      <button class="btn btn-icon aria-expanded:bg-surface-2" onclick={onqueue} title={queueLabel} aria-label={queueLabel} aria-expanded={queueOpen} aria-controls="side"><Icon name="queue" /></button>
      <VolumeButton volume={music.volume} shown={controls} onchange={(v) => music.setVolume(v)} />
    {/if}
    {#if music.phase === "on"}
      <button class="btn btn-icon" onclick={() => (devicesOpen = true)} title={T.screen.music.devices} aria-label={T.screen.music.devices} aria-haspopup="dialog"><Icon name="devices" /></button>
    {/if}
    {#if music.jam}
      <button class="btn btn-ghost btn-icon" onclick={() => music.setJam("")} title={T.screen.music.jam_hide} aria-label={T.screen.music.jam_hide}><Icon name="qr-off" /></button>
    {:else}
      <button
        class="btn btn-ghost btn-icon"
        onclick={() => (jamOpen = !jamOpen)}
        title={T.screen.music.jam_show}
        aria-label={T.screen.music.jam_show}
        aria-expanded={jamOpen}
        aria-controls="jam-form"><Icon name="qr" /></button>
    {/if}
    {#if music.phase === "ready" || music.phase === "on"}
      <button class="btn btn-ghost btn-icon" onclick={() => music.disconnect()} title={T.screen.music.disconnect} aria-label={T.screen.music.disconnect}><Icon name="logout" /></button>
    {/if}
  </span>
  {#if jamOpen && !music.jam}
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
<!-- its double clicks aren't the one that ends the full screen either -->
<!-- svelte-ignore a11y_no_static_element_interactions -->
<div class="contents" ondblclick={(e) => e.stopPropagation()}>
  <SongSearch open={searchOpen && music.phase === "on"} {music} ondismiss={() => (searchOpen = false)} />
  <DevicePicker open={devicesOpen && music.phase === "on"} {music} ondismiss={() => (devicesOpen = false)} />
</div>
