<!-- Where the home page's estimate comes from. Opened by the info icon beside it. -->
<script lang="ts">
  import HelpSheet from "#lib/components/ui/HelpSheet.svelte";
  import { T } from "#lib/i18n.svelte.ts";
  import { session } from "#lib/session.svelte.ts";

  /** `calibrated`: the estimate uses the account's own model. */
  let { open, ondismiss, calibrated }: { open: boolean; ondismiss: () => void; calibrated: boolean } = $props();
  const h = $derived(T.home.how);
</script>

<HelpSheet {open} {ondismiss} title={h.title} lead={calibrated ? `${h.lead} ${h.calibrated}` : h.lead}>
  <dl class="m-0">
    {#each h.rows as row (row.label)}
      <div class="border-t border-line-soft py-2.5">
        <dt class="font-bold">{row.label}</dt>
        <dd class="m-0 mt-0.5">{row.text}</dd>
      </div>
    {/each}
  </dl>
  <p class="mt-1 mb-0 rounded-sm bg-surface-2 p-3">{h.driving}</p>
  {#snippet links()}
    <a href="/help">{h.help}</a>
    <!-- a local account has no Calibrate -->
    {#if !session.local}<a href="/calibrate">{T.layout.nav.calibrate}</a>{/if}
  {/snippet}
</HelpSheet>
