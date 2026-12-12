<script lang="ts">
  // Drop-in for an inline error line: shows `message` as a toast whenever it becomes non-empty.
  import { showError } from "./toasts.svelte.ts";

  let { message }: { message: string } = $props();

  $effect(() => {
    if (message) showError(message);
  });
</script>
