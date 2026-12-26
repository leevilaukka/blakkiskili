<script lang="ts">
  // The Spotify test: the cover of a song or a playlist in a list. It links to Spotify, as its
  // rules ask of what it tells; without a picture it is Spotify's logo, in the text's colour.
  import Icon from "#lib/components/ui/Icon.svelte";
  import { fill, T } from "#lib/i18n.svelte.ts";
  import { trackUrl } from "#lib/screen/spotify-core.ts";

  let { uri, name, src, class: size = "size-11" }: { uri: string; name: string; src: string | null; class?: string } = $props();
  let failed = $state<string | null>(null);
  const link = $derived(trackUrl(uri));
</script>

{#snippet picture()}
  {#if src && src !== failed}
    <img class={[size, "rounded-[4px] object-contain"]} {src} alt="" width="44" height="44" loading="lazy" onerror={() => (failed = src)} />
  {:else}<Icon name="spotify" class="m-auto size-[55%]" />{/if}
{/snippet}

{#if link}
  <a class={["flex flex-none text-fg", size]} href={link} target="_blank" rel="noopener" title={T.screen.music.open} aria-label={fill(T.screen.music.open_song, { name })}>{@render picture()}</a>
{:else}
  <!-- a file of the listener's own has no page there -->
  <span class={["flex flex-none", size]}>{@render picture()}</span>
{/if}
