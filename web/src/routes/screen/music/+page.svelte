<script lang="ts">
  // The event screen with a Spotify player under the chart (the Spotify test, +page.ts).
  import JamCode from "#lib/components/screen/JamCode.svelte";
  import MusicBar from "#lib/components/screen/MusicBar.svelte";
  import { Music } from "#lib/screen/spotify.svelte.ts";
  import Screen from "../+page.svelte";

  let { data } = $props();
  // svelte-ignore state_referenced_locally
  const player = new Music(data.clientId); // the page's meta: it never changes
</script>

<Screen>
  {#snippet music(controls: boolean)}<MusicBar music={player} {controls} />{/snippet}
  {#snippet corner()}<JamCode music={player} />{/snippet}
</Screen>
