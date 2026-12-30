<script lang="ts">
  // The admin page's feedback tab: problems and ideas sent from the settings, until one is marked handled.
  import type { AdminView } from "#shared/api.ts";
  import { COUNT, ROW } from "#lib/admin-parts.ts";
  import { api, errorText } from "#lib/api.ts";
  import Icon from "#lib/components/ui/Icon.svelte";
  import { date } from "#lib/format.ts";
  import { T } from "#lib/i18n.svelte.ts";

  let { view, reload, busy = $bindable(), error = $bindable() }: { view: AdminView; reload: () => Promise<void>; busy: boolean; error: string } = $props();
  const t = $derived(T.admin.feedback);

  async function clear(id: number) {
    busy = true;
    try {
      await api.adminClearFeedback(id);
      await reload();
    } catch (e) {
      error = errorText(e);
    } finally {
      busy = false;
    }
  }
</script>

<section class="card">
  <h2>{t.title}</h2>
  <p class="text-[0.9rem] text-secondary">{t.text}</p>
  <ul>
    {#each view.feedback as f (f.id)}
      <li class={[ROW, "items-start"]}>
        <div class="grid min-w-0 gap-1.25 wrap-anywhere">
          <span class="flex flex-wrap items-center gap-2 text-[0.9rem] text-secondary"><span class={COUNT}>{t.kinds[f.kind]}</span> {date(f.createdAt)}</span>
          <p class="m-0 whitespace-pre-wrap">{f.message}</p>
          {#if f.details}<p class="m-0 text-sm whitespace-pre-wrap text-secondary">{f.details}</p>{/if}
        </div>
        <button class="btn btn-sm flex-none" disabled={busy} onclick={() => clear(f.id)} title={t.resolve_title}><Icon name="check" /> {t.resolve}</button>
      </li>
    {:else}
      <li class={[ROW, "text-secondary"]}>{t.none}</li>
    {/each}
  </ul>
</section>
