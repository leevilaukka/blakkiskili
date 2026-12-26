<script lang="ts">
  // The event screen with a Spotify player under the chart (the Spotify test, +page.ts).
  import JamCode from "#lib/components/screen/JamCode.svelte";
  import MusicBar from "#lib/components/screen/MusicBar.svelte";
  import QueuePanel from "#lib/components/screen/QueuePanel.svelte";
  import { Music } from "#lib/screen/spotify.svelte.ts";
  import Screen from "../+page.svelte";

  let { data } = $props();
  // svelte-ignore state_referenced_locally
  const player = new Music(data.clientId); // the page's meta: it never changes
</script>

<Screen sideReady={player.phase === "on" && player.track !== null}>
  {#snippet music(controls: boolean, queueOpen: boolean, onqueue: () => void)}<MusicBar music={player} {controls} {queueOpen} {onqueue} />{/snippet}
  {#snippet side(fit: boolean)}<QueuePanel music={player} {fit} />{/snippet}
  {#snippet corner()}<JamCode music={player} />{/snippet}
</Screen>
