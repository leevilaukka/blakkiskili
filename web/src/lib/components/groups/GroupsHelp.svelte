<!-- How groups work: a web group beside a Telegram or Discord one. Opened from the create sheet on /groups. -->
<script lang="ts">
  import HelpSheet from "#lib/components/ui/HelpSheet.svelte";
  import { T } from "#lib/i18n.svelte.ts";

  let { open, ondismiss }: { open: boolean; ondismiss: () => void } = $props();
  const h = $derived(T.groups.how);
</script>

<HelpSheet {open} {ondismiss} title={h.title} lead={h.lead}>
  <table class="w-full table-fixed border-collapse text-left align-top">
    <thead>
      <tr>
        <th class="pr-3 pb-2 font-bold" scope="col">{h.web}</th>
        <th class="pb-2 pl-3 font-bold" scope="col">{h.chat}</th>
      </tr>
    </thead>
    {#each h.rows as row (row.label)}
      <tbody class="border-t border-line-soft">
        <tr><th class="pt-2 text-sm font-medium text-secondary" colspan="2" scope="rowgroup">{row.label}</th></tr>
        <tr class="align-top">
          <td class="pt-0.5 pr-3 pb-2.5">{row.web}</td>
          <td class="pt-0.5 pb-2.5 pl-3">{@html row.chat_html}</td>
        </tr>
      </tbody>
    {/each}
  </table>
  <p class="mt-1 mb-0 rounded-sm bg-surface-2 p-3">{h.next}</p>
</HelpSheet>
