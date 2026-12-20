<script lang="ts">
  import { fadeIn } from "#lib/fadein.ts";
  // A group's Telegram photo or Discord server icon, or its platform's icon when there is none.
  import type { GroupSummary } from "#shared/api.ts";
  import Icon from "#lib/components/Icon.svelte";

  let { group, large = false }: { group: Pick<GroupSummary, "id" | "kind" | "photo">; large?: boolean } = $props();

  let failed = $state(false);
  const size = $derived(large ? "size-14" : "size-10");
</script>

{#if group.photo && !failed}
  <!-- fetched by our server (src/server/photos.ts), so the browser never contacts Telegram or Discord -->
  <img class={[size, "flex-none rounded-full"]} src="/api/groups/{group.id}/photo" alt="" loading="lazy" onerror={() => (failed = true)} use:fadeIn data-morph="avatar" data-morph-key={group.id} />
{:else}
  <span class={[size, "grid flex-none place-items-center rounded-sm bg-brand-4 text-white"]} aria-hidden="true" data-morph="avatar" data-morph-key={group.id}>
    <Icon name={group.kind === "telegram" ? "send" : group.kind === "discord" ? "discord" : "users"} />
  </span>
{/if}
