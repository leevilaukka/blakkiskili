<script lang="ts">
  import { fadeIn } from "#lib/ui/fadein.ts";
  // A group's Telegram photo or Discord server icon, or its platform's icon when there is none.
  import type { GroupSummary } from "#shared/api.ts";
  import Icon from "#lib/components/ui/Icon.svelte";

  let { group, large = false, pill = false }: { group: Pick<GroupSummary, "id" | "kind" | "photo">; large?: boolean; pill?: boolean } = $props();

  let failed = $state(false);
  const size = $derived(large ? "size-14" : pill ? "size-9" : "size-10");
  // In the tab bar's menu (GroupsTab) it is round and takes no part in the glide between pages:
  // the page behind may show the same group's, and a transition's names must be unique.
  const morph = $derived(pill ? {} : { "data-morph": "avatar", "data-morph-key": group.id });
</script>

{#if group.photo && !failed}
  <!-- fetched by our server (src/server/photos.ts), so the browser never contacts Telegram or Discord -->
  <img class={[size, "flex-none rounded-full"]} src="/api/groups/{group.id}/photo" alt="" loading={pill ? "eager" : "lazy"} onerror={() => (failed = true)} use:fadeIn {...morph} />
{:else}
  <span class={[size, "grid flex-none place-items-center bg-brand-4 text-white", pill ? "rounded-full [&_svg]:size-[1.1rem]" : "rounded-sm"]} aria-hidden="true" {...morph}>
    <Icon name={group.kind === "telegram" ? "send" : group.kind === "discord" ? "discord" : "users"} />
  </span>
{/if}
