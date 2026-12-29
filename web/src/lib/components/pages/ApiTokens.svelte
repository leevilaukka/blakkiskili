<!--
  Settings' personal API tokens (docs/api.md): a row to make one, and a row each to delete them.
  Making one opens a sheet: what to call it and how long it lasts, then the token itself, this once.
  One about to expire, or expired lately, offers a new one like it.
-->
<script lang="ts">
  import { onMount } from "svelte";
  import { API_TOKEN_DAYS, API_TOKEN_WARN_DAYS, type ApiTokenDays, type ApiTokenItem, type Config } from "#shared/api.ts";
  import { api, errorText } from "#lib/api.ts";
  import { cached, keep } from "#lib/cache.ts";
  import { date } from "#lib/format.ts";
  import { fill, T } from "#lib/i18n.svelte.ts";
  import { ask } from "#lib/ui/confirm.svelte.ts";
  import ErrorToast from "#lib/components/ui/ErrorToast.svelte";
  import Icon from "#lib/components/ui/Icon.svelte";
  import SettingRow from "#lib/components/ui/SettingRow.svelte";
  import Sheet from "#lib/components/ui/Sheet.svelte";

  /** `count`: how many there are, for the page. `version`: the running build's (Config.version). */
  let { count = $bindable(0), version }: { count?: number; version: Config["version"] } = $props();

  // docs/api.md as it was in the running build, beside its commit's page; none when the repository isn't known.
  const docs = $derived(version?.url && /\/commit\/\w+$/.test(version.url) ? version.url.replace(/\/commit\/(\w+)$/, "/blob/$1/docs/api.md") : null);

  let tokens = $state<ApiTokenItem[]>(cached("apiTokens") ?? []);
  let busy = $state(false);
  let error = $state("");

  let open = $state(false);
  let name = $state("");
  let days = $state<ApiTokenDays>(90);
  let canReadDrinks = $state(true);
  let canLog = $state(false);
  let canEditFavorites = $state(false);
  let canAddProducts = $state(false);
  let made = $state(""); // the new token, while the sheet shows it
  let copied = $state(false);
  let sheetError = $state(""); // in the sheet: toasts are under it
  let replaced: ApiTokenItem | null = null; // the one the sheet makes a new one for

  const DAY_MS = 86_400_000;
  const expired = (t: ApiTokenItem) => t.expiresAt <= Date.now();
  const expiring = (t: ApiTokenItem) => t.expiresAt - Date.now() <= API_TOKEN_WARN_DAYS * DAY_MS;

  $effect(() => {
    count = tokens.filter((t) => !expired(t)).length;
  });

  const show = (list: ApiTokenItem[]) => (tokens = keep("apiTokens", list));
  onMount(() => {
    api.apiTokens().then((r) => show(r.tokens), () => undefined);
  });

  /** `like`: a new one in place of this, with the same name, length and rights to begin with. */
  function start(like: ApiTokenItem | null = null) {
    made = sheetError = "";
    copied = false;
    replaced = like;
    name = like?.name ?? "";
    days = API_TOKEN_DAYS.find((d) => like && d === Math.round((like.expiresAt - like.createdAt) / DAY_MS)) ?? 90;
    canReadDrinks = like?.canReadDrinks ?? true;
    canLog = like?.canLog ?? false;
    canEditFavorites = like?.canEditFavorites ?? false;
    canAddProducts = like?.canAddProducts ?? false;
    open = true;
  }

  async function create(e: SubmitEvent) {
    e.preventDefault();
    busy = true;
    sheetError = "";
    try {
      const { token, item } = await api.createApiToken({ name, days, canReadDrinks, canLog, canEditFavorites: canReadDrinks && canEditFavorites, canAddProducts });
      made = token;
      show([...tokens, item]);
      // An expired one has done its part. One that still works stays until the program has the new one.
      const old = replaced;
      if (old && expired(old)) api.revokeApiToken(old.ref).then(() => show(tokens.filter((x) => x.ref !== old.ref)), () => undefined);
    } catch (err) {
      sheetError = errorText(err);
    } finally {
      busy = false;
    }
  }

  async function copy() {
    sheetError = "";
    try {
      await navigator.clipboard.writeText(made);
      copied = true;
    } catch {
      sheetError = T.settings.token_copy_failed;
    }
  }

  function close() {
    if (busy) return;
    open = false;
  }

  async function remove(t: ApiTokenItem) {
    if (!(await ask({ text: fill(T.settings.token_remove_ask, { name: t.name }), ok: T.settings.remove, danger: true }))) return;
    busy = true;
    error = "";
    try {
      await api.revokeApiToken(t.ref);
      show(tokens.filter((x) => x.ref !== t.ref));
    } catch (err) {
      error = errorText(err);
    } finally {
      busy = false;
    }
  }
</script>

{#snippet help()}
  {#if docs}<a class="inline-flex items-center gap-1.5 text-sm" href={docs} target="_blank" rel="noopener" aria-label={T.settings.token_docs_label}>{T.settings.token_docs} <Icon name="external-link" /></a>{/if}
{/snippet}

<!-- the sheet outside the rows, or it would count as the last of them and get the dividing line -->
<div>
  <div class="divide-y divide-line-soft">
    <SettingRow title={T.settings.tokens} hint={T.settings.tokens_text}>
      <div class="flex flex-wrap items-center gap-x-4 gap-y-2">
        {@render help()}
        <button class="btn btn-sm" disabled={busy} onclick={() => start()}><Icon name="key" /> {T.settings.token_new}</button>
      </div>
    </SettingRow>
    {#each tokens as t (t.ref)}
      <div class="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2.5">
        <strong class="min-w-0 break-words">{t.name}</strong>
        <span class="text-sm text-secondary">
          {t.canReadDrinks ? "" : T.settings.token_only_estimate}{t.canLog ? T.settings.token_logs : ""}{t.canEditFavorites ? T.settings.token_edits_favorites : ""}{t.canAddProducts ? T.settings.token_adds_products : ""}{fill(expired(t) ? T.settings.token_expired : T.settings.token_expires, { date: date(t.expiresAt) })}{t.lastUsedAt ? fill(T.settings.passkey_used, { used: date(t.lastUsedAt) }) : T.settings.token_unused}
        </span>
        <div class="ml-auto flex flex-wrap items-center gap-2">
          {#if expiring(t)}<button class="btn btn-sm" disabled={busy} onclick={() => start(t)} aria-label={`${T.settings.token_renew}: ${t.name}`}><Icon name="key" /> {T.settings.token_renew}</button>{/if}
          <button class="btn btn-ghost btn-sm" disabled={busy} onclick={() => remove(t)} aria-label={`${T.settings.remove}: ${t.name}`}><Icon name="trash" /> {T.settings.remove}</button>
        </div>
      </div>
    {/each}
    {#if error}<div class="px-4 py-2"><ErrorToast message={error} /></div>{/if}
  </div>
  <Sheet {open} ondismiss={close} labelledby="token-title">
    {#if made}
      <div class="grid gap-4 px-5 pt-3 pb-5 min-[40rem]:pt-5">
        <h2 id="token-title" class="m-0">{T.settings.token_made}</h2>
        <p class="m-0 text-secondary">{T.settings.token_once}</p>
        <label class="grid gap-1.25"><span class="sr-only">{T.settings.tokens}</span>
          <input class="font-mono text-sm" type="text" readonly value={made} onfocus={(e) => e.currentTarget.select()} />
        </label>
        <div class="grid gap-1 text-sm text-secondary">
          <span>{T.settings.token_use}</span>
          <code class="break-all">Authorization: Bearer kili_…</code>
          <span class="mt-1.5">{T.settings.token_estimate}</span>
          <code class="break-all">{location.origin}/api/v1/estimate</code>
          {#if canReadDrinks}
            <span class="mt-1.5">{T.settings.token_drinks}</span>
            <code class="break-all">{location.origin}/api/v1/drinks</code>
          {/if}
          {#if canLog}
            <span class="mt-1.5">{T.settings.token_log}</span>
            <code class="break-all">{location.origin}/api/v1/drinks<br />{'{ "cl": 33, "percent": 4.7 }'}</code>
          {/if}
          {#if docs}<span class="mt-1.5">{T.settings.token_more}</span>{/if}
        </div>
        {#if sheetError}<p class="m-0 text-danger" role="alert">{sheetError}</p>{/if}
        <div class="flex flex-wrap items-center justify-end gap-2">
          <span class="mr-auto">{@render help()}</span>
          <button class="btn" onclick={close}>{T.parts.close}</button>
          <button class="btn btn-primary" onclick={copy}><Icon name={copied ? "check" : "copy"} /> <span aria-live="polite">{copied ? T.settings.token_copied : T.settings.token_copy}</span></button>
        </div>
      </div>
    {:else}
      <form class="grid gap-4 px-5 pt-3 pb-5 min-[40rem]:pt-5" onsubmit={create}>
        <h2 id="token-title" class="m-0">{T.settings.token_new_title}</h2>
        <p class="m-0 text-secondary">{T.settings.token_warning}</p>
        <label class="grid gap-1.25">{T.settings.token_name}
          <input type="text" bind:value={name} maxlength="40" placeholder={T.settings.token_name_placeholder} autocomplete="off" required />
        </label>
        <label class="grid gap-1.25">{T.settings.token_days}
          <select bind:value={days}>
            {#each API_TOKEN_DAYS as d (d)}<option value={d}>{T.settings.token_days_n(d)}</option>{/each}
          </select>
        </label>
        <label class="grid gap-1.25">{T.settings.token_sees}
          <select bind:value={canReadDrinks}>
            <option value={true}>{T.settings.token_sees_all}</option>
            <option value={false}>{T.settings.token_sees_estimate}</option>
          </select>
        </label>
        <div class="grid gap-2.5">
          <label class="flex cursor-pointer items-center gap-2.5"><input class="shrink-0" type="checkbox" bind:checked={canLog} /> {T.settings.token_can_log}</label>
          <!-- changing the favourites shows them -->
          {#if canReadDrinks}<label class="flex cursor-pointer items-center gap-2.5"><input class="shrink-0" type="checkbox" bind:checked={canEditFavorites} /> {T.settings.token_can_edit_favorites}</label>{/if}
          <label class="flex cursor-pointer items-center gap-2.5"><input class="shrink-0" type="checkbox" bind:checked={canAddProducts} /> {T.settings.token_can_add_products}</label>
        </div>
        {#if sheetError}<p class="m-0 text-danger" role="alert">{sheetError}</p>{/if}
        <div class="flex flex-wrap justify-end gap-2">
          <button class="btn" type="button" disabled={busy} onclick={close}>{T.settings.token_cancel}</button>
          <button class="btn btn-primary" type="submit" disabled={busy || !name.trim()}><Icon name="key" /> {T.settings.token_create}</button>
        </div>
      </form>
    {/if}
  </Sheet>
</div>
