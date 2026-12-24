<!-- How groups work: a web group beside a Telegram or Discord one. Opened by the info icon of the Create card on /groups. -->
<script lang="ts">
  import Sheet from "./Sheet.svelte";
  import { T } from "#lib/i18n.svelte.ts";

  let { open, ondismiss }: { open: boolean; ondismiss: () => void } = $props();
  const h = $derived(T.groups.how);
  // The dialog would focus its only button, at the end, and open scrolled down to it on a small phone.
  let heading = $state<HTMLElement>();
  $effect(() => {
    if (!open || !heading) return;
    heading.focus();
    heading.closest("dialog")?.scrollTo(0, 0);
  });
</script>

<Sheet {open} {ondismiss} labelledby="groups-help">
  <div class="px-5 pt-3 pb-5 min-[40rem]:pt-5">
    <h2 id="groups-help" class="mt-0 mb-2 outline-none" tabindex="-1" bind:this={heading}>{h.title}</h2>
    <p class="mt-0 mb-4 text-secondary">{h.lead}</p>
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
    <div class="mt-4 flex justify-end"><button class="btn" onclick={ondismiss}>{T.parts.close}</button></div>
  </div>
</Sheet>
