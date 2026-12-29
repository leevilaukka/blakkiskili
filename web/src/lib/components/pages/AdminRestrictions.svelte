<script lang="ts">
  // The admin page's restrictions tab: restricting an account, and the restrictions in force.
  import type { AdminAccount, AdminView, RestrictionScope } from "#shared/api.ts";
  import { COUNT, PLATFORMS, ROW, type RestrictionForm } from "#lib/admin-parts.ts";
  import { api, errorText } from "#lib/api.ts";
  import { clock, date } from "#lib/format.ts";
  import { fill, intlLocale, T } from "#lib/i18n.svelte.ts";
  import { ask } from "#lib/ui/confirm.svelte.ts";

  /** `form` is the page's: other tabs fill it in, and what is typed stays when the tab is changed. */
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
    form: RestrictionForm;
    busy: boolean;
    error: string;
    notice: string;
  } = $props();

  // The restriction's lengths, labelled by T.admin.restrictions.durations in the same order.
  const DURATION_HOURS: (number | null)[] = [1, 24, 7 * 24, 30 * 24, null];
  const n = $derived(new Intl.NumberFormat(intlLocale()));
  const t = $derived(T.admin.restrictions);
  const until = (ms: number | null) => (ms === null ? T.admin.restrictions.until_lifted : fill(T.admin.restrictions.until, { date: date(ms), time: clock(ms) }));

  async function findAccount(e: SubmitEvent) {
    e.preventDefault();
    busy = true;
    error = "";
    try {
      form.target = await api.adminFindAccount(form.login.trim());
    } catch (err) {
      form.target = null;
      error = errorText(err);
    } finally {
      busy = false;
    }
  }

  async function restrict() {
    if (!form.target) return;
    if (form.scope === "all" && !(await ask({ text: fill(T.admin.restrictions.suspend_ask, { name: form.target.name, until: until(form.hours === null ? null : Date.now() + form.hours * 3600_000) }), ok: T.admin.restrictions.suspend_ok, danger: true }))) return;
    busy = true;
    error = "";
    try {
      const r = await api.adminRestrict(form.target.ref, form.scope, form.hours);
      notice = fill(r.notified ? T.admin.restrictions.restricted_told : T.admin.restrictions.restricted_not_told, { name: form.target.name });
      form.target = null;
      form.login = "";
      await reload();
    } catch (err) {
      error = errorText(err);
    } finally {
      busy = false;
    }
  }

  async function lift(a: AdminAccount, s: RestrictionScope) {
    if (!(await ask({ text: fill(T.admin.restrictions.lift_ask, { name: a.name, scope: T.admin.restrictions.scopes[s].toLowerCase() }), ok: T.admin.restrictions.lift }))) return;
    busy = true;
    error = "";
    try {
      await api.adminLift(a.ref, s);
      notice = fill(T.admin.restrictions.lifted, { name: a.name });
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
  <!-- our own markup only (the texts' <code>) -->
  <p class="text-[0.9rem] text-secondary">{@html t.text_html}</p>
  {#if notice}<p class="notice" role="status">{notice}</p>{/if}
  <form class="flex flex-wrap items-end gap-2" onsubmit={findAccount}>
    <label class="grid gap-1.25">{t.login}
      <input type="text" bind:value={form.login} placeholder={t.login_placeholder} autocomplete="off" />
    </label>
    <button class="btn" type="submit" disabled={busy || !form.login.trim()}>{t.find}</button>
  </form>
  {#if form.target}
    <div class="mt-4 grid gap-3 border-t border-line-soft pt-3">
      <p class="m-0">
        <strong>{form.target.name}</strong>{#if form.target.fullName}{" · "}{form.target.fullName}{/if}
        {#if form.target.logins?.length}<span class="text-[0.9rem] text-secondary"> · {form.target.logins.map((l) => PLATFORMS[l] ?? l).join(", ")}</span>{/if}
      </p>
      {#if form.target.restrictions?.length}
        <p class="m-0 text-[0.9rem] text-secondary">{fill(t.in_force, { list: form.target.restrictions.map((r) => `${t.scopes[r.scope].toLowerCase()} ${until(r.until)}`).join(", ") })}</p>
      {/if}
      {#if form.target.admin}
        <p class="m-0 text-secondary">{t.admin}</p>
      {:else}
        <div class="flex flex-wrap items-end gap-2">
          <label class="grid gap-1.25">{t.what}
            <select bind:value={form.scope}>
              {#each Object.entries(t.scopes) as [value, label] (value)}<option {value}>{label}</option>{/each}
            </select>
          </label>
          <label class="grid gap-1.25">{t.how_long}
            <select bind:value={form.hours}>
              {#each DURATION_HOURS as h, i (i)}<option value={h}>{t.durations[i]}</option>{/each}
            </select>
          </label>
          <button class="btn btn-danger" disabled={busy} onclick={restrict}>{t.restrict}</button>
          <button class="btn btn-ghost" disabled={busy} onclick={() => (form.target = null)}>{t.cancel}</button>
        </div>
      {/if}
    </div>
  {/if}
</section>

<section class="card">
  <h2 class="flex items-center gap-2">{t.restricted_title} <span class={COUNT}>{n.format(view.restricted.length)}</span></h2>
  {#if view.restricted.length}
    <ul>
      {#each view.restricted as a (a.ref)}
        <li class={[ROW, "items-start"]}>
          <span class="grid min-w-0 gap-0.5 wrap-anywhere">
            <strong>{a.name}</strong>
            <span class="text-[0.9rem] text-secondary">{[a.fullName, a.logins.map((l) => PLATFORMS[l] ?? l).join(", ")].filter(Boolean).join(" · ")}</span>
            <ul class="mt-1.25 grid gap-1">
              {#each a.restrictions as r (r.scope)}
                <li class="flex flex-wrap items-center gap-2">
                  <span>{t.scopes[r.scope]} <span class="text-[0.9rem] text-secondary">{until(r.until)} · {fill(t.set_on, { date: date(r.createdAt) })}</span></span>
                  <button class="btn btn-ghost btn-sm" disabled={busy} onclick={() => lift(a, r.scope)}>{t.lift}</button>
                </li>
              {/each}
            </ul>
          </span>
        </li>
      {/each}
    </ul>
  {:else}
    <p class="text-secondary">{t.none}</p>
  {/if}
</section>
