<script lang="ts">
  // The Spotify test: what plays next, in the event screen's side column (the board's place).
  import { untrack } from "svelte";
  import SongCover from "#lib/components/screen/SongCover.svelte";
  import Icon from "#lib/components/ui/Icon.svelte";
  import { T } from "#lib/i18n.svelte.ts";
  import type { Music } from "#lib/screen/spotify.svelte.ts";

  /** `fit`: the page is exactly the window, so the list scrolls inside its card. */
  let { music, fit }: { music: Music; fit: boolean } = $props();

  /** Spotify's servers know of a change a moment after the player; several changes at once are one request. */
  const SETTLE_MS = 700;
  let failed = $state(false);

  // Asked for when it opens and when the player tells of another song coming, never on a timer:
  // Spotify counts the requests of all testers together.
  $effect(() => {
    void music.queueKey;
    const load = () =>
      music.loadQueue().then(
        () => (failed = false),
        () => (failed = true),
      );
    const timer = setTimeout(load, untrack(() => music.queue) ? SETTLE_MS : 0);
    return () => clearTimeout(timer);
  });
</script>

<h2 class="m-0 flex flex-none items-center gap-[0.5em] py-[0.5em] text-[clamp(1.1rem,1.7vw,calc(1.45rem*var(--k,1)))]" id="music-queue-title"><Icon name="spotify" /> {T.screen.music.queue_title}</h2>
{#if failed}<p class="m-0 pb-2 text-secondary" role="alert">{T.screen.music.queue_failed}</p>{/if}
{#if music.queue?.length}
  <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
  <ol
    class={["m-0 grid list-none p-0", fit && "min-h-0 overflow-y-auto overscroll-contain [scrollbar-width:thin]"]}
    aria-labelledby="music-queue-title"
    tabindex={fit ? 0 : undefined}
  >
    {#each music.queue as song, i (i)}
      <li class="flex items-center gap-[0.7em] border-b border-line-soft py-[0.45em] text-[clamp(1rem,1.4vw,calc(1.25rem*var(--k,1)))] last:border-transparent">
        <SongCover uri={song.uri} name={song.name} src={song.cover} class="size-[2.4em]" />
        <span class="grid min-w-0 flex-1 leading-tight" title="{song.name} · {song.artists}">
          <span class="truncate font-bold">{song.name}</span>
          <span class="truncate text-[0.85em] text-secondary">{song.artists}</span>
        </span>
      </li>
    {/each}
  </ol>
{:else if music.queue}
  <p class="m-0 pb-3 text-secondary">{T.screen.music.queue_empty}</p>
{:else if !failed}
  <p class="m-0 pb-3 text-secondary" role="status">{T.screen.music.queue_loading}</p>
{/if}
