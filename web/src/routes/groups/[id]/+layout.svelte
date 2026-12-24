<!-- SvelteKit keeps a page's component from one group to the next (the Ryhmät tab's quick picks), and
     the page reads its id and opens its live stream once: each group gets a page of its own. -->
<script lang="ts">
  import { page } from "$app/state";
  let { children } = $props();
</script>

{#key page.params.id}
  {@render children()}
{/key}
