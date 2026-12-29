<script lang="ts">
  // The admin page's groups tab: raising a web group's member limit for an event.
  import type { AdminGroup, AdminView } from "#shared/api.ts";
  import { COUNT, ROW, type GroupLimitForm } from "#lib/admin-parts.ts";
  import { api, errorText } from "#lib/api.ts";
  import { fill, intlLocale, T } from "#lib/i18n.svelte.ts";

  /** `form` is the page's, so what is typed stays when the tab is changed. */
  let {
    view,
    reload,
    form = $bindable(),
    busy = $bindable(),
    error = $bindable(),
    notice = $bindable(),
  }: {
    view: AdminView;
    reload: () => Promise<void>;
    form: GroupLimitForm;
    busy: boolean;
    error: string;
    notice: string;
  } = $props();

  const n = $derived(new Intl.NumberFormat(intlLocale()));
  const t = $derived(T.admin.big_groups);
  const big = $derived(view.bigGroups);
  const size = (g: AdminGroup) => fill(t.size, { members: n.format(g.memberCount), limit: n.format(g.limit) });

  function pickGroup(g: AdminGroup) {
    form.group = g;
    form.limit = g.limit === big.ordinary ? null : g.limit;
  }

  async function findGroup(e: SubmitEvent) {
    e.preventDefault();
    busy = true;
    error = notice = "";
    try {
      pickGroup(await api.adminFindGroup(form.link.trim()));
    } catch (err) {
      form.group = null;
      error = errorText(err);
    } finally {
      busy = false;
    }
  }

  async function saveGroupLimit(g: AdminGroup) {
    busy = true;
    error = "";
    try {
      const saved = await api.adminGroupLimit(g.id, form.limit);
      notice = fill(T.admin.big_groups.saved, { name: saved.name, limit: n.format(saved.limit) });
      form.group = null;
      form.link = "";
      await reload();
    } catch (err) {
      error = errorText(err);
    } finally {
      busy = false;
    }
  }
</script>

<section class="card">
  <h2>{t.title}</h2>
  <p class="text-[0.9rem] text-secondary">{fill(t.text, { ordinary: n.format(big.ordinary) })}</p>
  {#if notice}<p class="notice" role="status">{notice}</p>{/if}
  <form class="flex flex-wrap items-end gap-2" onsubmit={findGroup}>
    <label class="grid min-w-0 flex-1 basis-60 gap-1.25">{t.link}
      <input type="text" inputmode="url" bind:value={form.link} placeholder="{location.origin}/groups/…" autocomplete="off" />
    </label>
    <button class="btn" type="submit" disabled={busy || !form.link.trim()}>{t.find}</button>
  </form>
  {#if form.group}
    {@const g = form.group}
    <div class="mt-4 grid gap-3 border-t border-line-soft pt-3">
      <p class="m-0 wrap-anywhere"><strong>{g.name}</strong>{" · "}<span class="text-[0.9rem] text-secondary">{size(g)}</span></p>
      <div class="flex flex-wrap items-end gap-2">
        <label class="grid gap-1.25">{t.limit}
          <select bind:value={form.limit}>
            <option value={null}>{fill(t.ordinary, { n: n.format(big.ordinary) })}</option>
            {#each big.limits as l (l)}<option value={l}>{n.format(l)}</option>{/each}
          </select>
        </label>
        <button class="btn btn-primary" disabled={busy || (form.limit ?? big.ordinary) === g.limit} onclick={() => saveGroupLimit(g)}>{t.save}</button>
        <button class="btn btn-ghost" disabled={busy} onclick={() => (form.group = null)}>{t.cancel}</button>
      </div>
    </div>
  {/if}
</section>

<section class="card">
  <h2 class="flex items-center gap-2">{t.list_title} <span class={COUNT}>{n.format(big.items.length)}</span></h2>
  {#if big.items.length}
    <ul>
      {#each big.items as g (g.id)}
        <li class={[ROW, "items-center"]}>
          <span class="grid min-w-0 gap-0.5 wrap-anywhere">
            <strong>{g.name}</strong>
            <span class="text-[0.9rem] text-secondary">{size(g)}</span>
          </span>
          <button class="btn btn-sm flex-none" disabled={busy} onclick={() => ((notice = ""), pickGroup(g))}>{t.change}</button>
        </li>
      {/each}
    </ul>
  {:else}
    <p class="text-secondary">{t.none}</p>
  {/if}
</section>
