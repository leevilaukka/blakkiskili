<script lang="ts">
  // The Spotify test: choosing music here, without another device. First the account's playlists;
  // a search shows songs in their place, to add to the queue or play at once. It searches when
  // asked to and not at every letter, as Spotify counts the requests of all testers together.
  import { untrack } from "svelte";
  import Icon from "#lib/components/ui/Icon.svelte";
  import Sheet from "#lib/components/ui/Sheet.svelte";
  import { fill, T } from "#lib/i18n.svelte.ts";
  import { SvelteSet } from "svelte/reactivity";
  import { ApiError, playTime, trackUrl, type Found } from "#lib/screen/spotify-core.ts";
  import type { Music } from "#lib/screen/spotify.svelte.ts";

  let { open, music, ondismiss }: { open: boolean; music: Music; ondismiss: () => void } = $props();

  let query = $state("");
  let found = $state.raw<Found[] | null>(null);
  let searching = $state(false);
  /** Covers that couldn't be loaded. */
  const broken = new SvelteSet<string>();
  /** What is being sent to Spotify: one at a time, so two taps don't queue it twice. */
  let sending = $state<string | null>(null);
  /** What was queued last, told to screen readers too. */
  let queued = $state<Found | null>(null);
  let problem = $state<"busy" | "failed" | null>(null);

  let loading = $state(false);
  // a finger's keyboard would cover the playlists
  const typing = typeof matchMedia !== "undefined" && matchMedia("(pointer: fine)").matches;

  const problemOf = (e: unknown) => (e instanceof ApiError && e.status === 429 ? "busy" : "failed");

  async function load(more = false) {
    if (loading) return;
    loading = true;
    problem = null;
    try {
      await music.loadPlaylists(more);
    } catch (e) {
      problem = problemOf(e);
    } finally {
      loading = false;
    }
  }
  $effect(() => {
    if (open) untrack(() => void load());
  });

  async function search(e: SubmitEvent) {
    e.preventDefault();
    if (!query.trim() || searching) return;
    searching = true;
    problem = queued = null;
    try {
      found = await music.search(query.trim());
    } catch (e) {
      problem = problemOf(e);
    } finally {
      searching = false;
    }
  }

  async function send(uri: string, request: () => Promise<void>) {
    if (sending) return;
    sending = uri;
    problem = queued = null;
    try {
      await request();
    } catch (e) {
      problem = problemOf(e);
    } finally {
      sending = null;
    }
  }
  const queue = (song: Found) => send(song.uri, async () => (await music.enqueue(song.uri), void (queued = song)));
  const play = (song: Found) => send(song.uri, async () => (await music.playNow(song), ondismiss()));
  const playList = (uri: string) => send(uri, async () => (await music.playPlaylist(uri), ondismiss()));
</script>

{#snippet cover(uri: string, name: string, src: string | null)}
  <!-- it links to Spotify, as its rules ask of what it tells -->
  <a class="flex size-11 flex-none text-fg" href={trackUrl(uri)} target="_blank" rel="noopener" title={T.screen.music.open} aria-label={fill(T.screen.music.open_song, { name })}>
    {#if src && !broken.has(src)}
      <img class="size-11 rounded-[4px] object-contain" {src} alt="" width="44" height="44" loading="lazy" onerror={() => broken.add(src)} />
    {:else}<Icon name="spotify" class="m-auto size-6" />{/if}
  </a>
{/snippet}

<Sheet {open} {ondismiss} labelledby="song-search-title">
  <div class="grid gap-3 px-5 pt-3 pb-5 min-[40rem]:pt-5">
    <div class="flex items-center gap-2.5">
      <Icon name="spotify" class="size-[1.5em]" />
      <h2 class="m-0 flex-1 text-[1.15rem]" id="song-search-title">{T.screen.music.add}</h2>
      <button class="btn btn-ghost btn-icon" onclick={ondismiss} title={T.screen.music.close} aria-label={T.screen.music.close}><Icon name="x" /></button>
    </div>
    <form class="flex gap-2" onsubmit={search}>
      <!-- svelte-ignore a11y_autofocus -->
      <input
        class="min-w-0 flex-1"
        type="search"
        autofocus={typing}
        bind:value={query}
        oninput={() => !query && (found = null)}
        placeholder={T.screen.music.search_label}
        aria-label={T.screen.music.search_label}
        autocomplete="off"
        spellcheck="false"
        maxlength="100"
        enterkeyhint="search"
      />
      <button class="btn btn-primary" disabled={searching}>{T.screen.music.search}</button>
    </form>
    <p class={["m-0 text-[0.9rem] text-secondary", !searching && !queued && !(loading && !music.playlists) && "sr-only"]} role="status">
      {#if searching || (loading && !music.playlists)}{T.screen.music.searching}{:else if queued}{fill(T.screen.music.queued, { name: queued.name })}{/if}
    </p>
    {#if problem}<p class="m-0 text-[0.9rem]" role="alert">{problem === "busy" ? T.screen.music.search_busy : T.screen.music.search_failed}</p>{/if}
    {#if found?.length}
      <ul class="m-0 grid list-none gap-0 p-0">
        {#each found as song (song.uri)}
          <li class="flex items-center gap-3 border-b border-line-soft py-2 last:border-transparent">
            {@render cover(song.uri, song.name, song.cover)}
            <span class="grid min-w-0 flex-1 leading-tight" title="{song.name} · {song.artists}">
              <span class="line-clamp-2 font-bold wrap-anywhere">{song.name}</span>
              <span class="truncate text-[0.85em] text-secondary">{song.artists} · {playTime(song.duration)}</span>
            </span>
            {#if music.track}
              <button
                class="btn btn-icon"
                disabled={sending !== null}
                onclick={() => queue(song)}
                title={fill(T.screen.music.queue, { name: song.name })}
                aria-label={fill(T.screen.music.queue, { name: song.name })}><Icon name={queued?.uri === song.uri ? "check" : "plus"} /></button
              >
            {/if}
            <button
              class="btn btn-icon"
              disabled={sending !== null}
              onclick={() => play(song)}
              title={fill(T.screen.music.play_now, { name: song.name })}
              aria-label={fill(T.screen.music.play_now, { name: song.name })}><Icon name="play" /></button
            >
          </li>
        {/each}
      </ul>
    {:else if found && !searching && !problem}
      <p class="m-0 text-secondary">{T.screen.music.none}</p>
    {:else if !found && music.playlists?.list.length}
      <section aria-labelledby="song-search-lists">
        <h3 class="m-0 text-[0.95rem]" id="song-search-lists">{T.screen.music.playlists}</h3>
        <ul class="m-0 grid list-none gap-0 p-0">
          {#each music.playlists.list as list (list.uri)}
            <li class="flex items-center gap-3 border-b border-line-soft py-2 last:border-transparent">
              {@render cover(list.uri, list.name, list.cover)}
              <span class="grid min-w-0 flex-1 leading-tight" title={list.name}>
                <span class="line-clamp-2 font-bold wrap-anywhere">{list.name}</span>
                <span class="text-[0.85em] text-secondary">{list.songs === 1 ? T.screen.music.song_one : fill(T.screen.music.songs, { n: list.songs })}</span>
              </span>
              <button
                class="btn btn-icon"
                disabled={sending !== null}
                onclick={() => playList(list.uri)}
                title={fill(T.screen.music.play_now, { name: list.name })}
                aria-label={fill(T.screen.music.play_now, { name: list.name })}><Icon name="play" /></button
              >
            </li>
          {/each}
        </ul>
        {#if music.playlists.more}<button class="btn btn-sm mt-2" disabled={loading} onclick={() => load(true)}>{T.screen.music.more}</button>{/if}
      </section>
    {/if}
  </div>
</Sheet>
