<!-- A group's year review, for its members. -->
<script lang="ts">
  import { page } from "$app/state";
  import YearStory from "#lib/components/YearStory.svelte";
</script>

<YearStory group={page.params.id!} />
