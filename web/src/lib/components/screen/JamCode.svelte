<script lang="ts">
  // The Spotify test: a Jam's QR code in the event screen's footer, the size of the group's own there.
  import QrCode from "#lib/components/ui/QrCode.svelte";
  import { T } from "#lib/i18n.svelte.ts";
  import type { Music } from "#lib/screen/spotify.svelte.ts";

  let { music }: { music: Music } = $props();
</script>

{#if music.jam}
  <figure class="m-0 w-[calc(5.5rem*var(--k,1))] flex-none text-center">
    <figcaption class="mb-0.75 text-[0.85em] text-secondary">{T.screen.music.jam}</figcaption>
    <QrCode text={music.jam} label={T.screen.music.jam_label} />
  </figure>
{/if}
