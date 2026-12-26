<script lang="ts">
  // The event screen with a Spotify player under the chart (the Spotify test, +page.ts).
  import MusicBar from "#lib/components/screen/MusicBar.svelte";
  import Screen from "../+page.svelte";

  let { data } = $props();
</script>

<Screen>
  {#snippet music()}<MusicBar clientId={data.clientId} />{/snippet}
</Screen>
