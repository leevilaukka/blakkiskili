<script lang="ts">
  import Loading from "#lib/components/ui/Loading.svelte";
  import { largeTitle } from "#lib/ui/pagetitle.svelte.ts";
  import { intlLocale, T } from "#lib/i18n.svelte.ts";
  import ErrorToast from "#lib/components/ui/ErrorToast.svelte";
  import { goto } from "$app/navigation";
  import { onRefresh } from "#lib/ui/refresh.svelte.ts";
  import { onDestroy, onMount } from "svelte";
  import { page } from "$app/state";
  import type { GroupKind, GroupSummary } from "#shared/api.ts";
  import { api, ApiError, errorText } from "#lib/api.ts";
  import { cached, forget, keep } from "#lib/cache.ts";
  import { ask } from "#lib/ui/confirm.svelte.ts";
  import CodeReader from "#lib/components/ui/CodeReader.svelte";
  import GroupsEdit from "#lib/components/groups/GroupsEdit.svelte";
  import GroupsHelp from "#lib/components/groups/GroupsHelp.svelte";
  import GroupAvatar from "#lib/components/groups/GroupAvatar.svelte";
  import Icon from "#lib/components/ui/Icon.svelte";
  import Sheet from "#lib/components/ui/Sheet.svelte";
  import { FILTER_FROM, filterGroups, isKind, kindCounts } from "#lib/groups/groupfilter.ts";
  import { defaultSort, GROUP_SORTS, type GroupSort, sortGroups } from "#lib/groups/groupsort.ts";
  import { blurOnEnter } from "#lib/ui/keyboard.ts";
  import { setMoving } from "#lib/local/migrate.ts";
  import { groupSort, keepGroupSort, recentGroups } from "#lib/groups/recentgroups.ts";
  import { showError } from "#lib/ui/toasts.svelte.ts";
  import { session } from "#lib/session.svelte.ts";
  import { canScanQr, scanQr } from "#lib/app/miniapp.ts";
  import { invitePathFromUrl } from "#core/sharetarget.ts";

  function startMove() {
    setMoving(true);
    goto("/login");
  }

  // Back on the page: the list as last seen at once, until the fresh one replaces it.
  const kept = cached<GroupSummary[]>("groups");
  let groups = $state<GroupSummary[] | null>(kept ?? null);
  // (A first visit fades the list in when it arrives; a kept one is there from the start.)
  let error = $state("");
  let name = $state("");
  let invite = $state("");
  let busy = $state(false);
  /** Which of the page's sheets is open: the buttons at the top, and how groups work from the create sheet. */
  let sheet = $state<"create" | "join" | "bot" | "help" | null>(null);
  let discordInvite = $state<string | null>(null);
  let discordUserInstall = $state<string | null>(null);
  let telegramInvite = $state<string | null>(null);

  // The search and the filter live in the address too (?q=&kind=), so coming back from a group finds
  // them as they were, and the tab opens the whole list.
  const asked = page.url.searchParams.get("kind");
  let search = $state(page.url.searchParams.get("q") ?? "");
  let kind = $state<GroupKind | null>(isKind(asked) ? asked : null);
  const kinds = $derived(kindCounts(groups ?? []));
  const filters = $derived((groups?.length ?? 0) >= FILTER_FROM);
  // (a filter whose groups are gone, or a list grown short, hides nothing)
  const chosen = $derived(kinds.some((k) => k.kind === kind) ? kind : null);
  const filtering = $derived(filters && (!!search.trim() || !!chosen));
  // The order: chosen in this browser, one's own (kept with the account) once there is one.
  const recent = recentGroups();
  let picked = $state<GroupSort | null>(groupSort());
  const sort = $derived(picked ?? defaultSort(groups ?? []));
  const sorted = $derived(sortGroups(groups ?? [], sort, recent, intlLocale()));
  const shown = $derived(filtering ? filterGroups(sorted, search, chosen) : sorted);
  function chooseSort(s: GroupSort) {
    picked = s;
    keepGroupSort(s);
  }

  let timer: ReturnType<typeof setTimeout> | undefined;
  onDestroy(() => clearTimeout(timer));
  function noteFilters() {
    clearTimeout(timer);
    timer = setTimeout(() => {
      const url = new URL(page.url.href);
      for (const [k, v] of [["q", search.trim()], ["kind", kind]] as const) {
        if (v) url.searchParams.set(k, v);
        else url.searchParams.delete(k);
      }
      if (url.search !== page.url.search) goto(url, { replace: true, reset: false });
    }, 300);
  }
  function choose(k: GroupKind | null) {
    kind = k;
    noteFilters();
  }
  function showAll() {
    search = "";
    choose(null);
  }

  function openSheet(which: "create" | "join" | "bot") {
    error = "";
    sheet = which;
  }
  function dismiss() {
    error = "";
    sheet = null;
  }
  // The join sheet's heading takes the focus: on the field, the keyboard would cover the QR reader.
  let joinHeading = $state<HTMLElement>();
  $effect(() => {
    if (sheet === "join") joinHeading?.focus();
  });

  // Editing: leaving several groups at once, and one's own order.
  let editMode = $state(false);
  let leaving = $state(false);
  const editing = $derived(editMode && !!groups?.length);

  let saved: Promise<unknown> = Promise.resolve();
  function reorder(ids: string[]) {
    groups = keep("groups", (groups ?? []).map((g) => ({ ...g, position: ids.indexOf(g.id) })));
    chooseSort("own");
    // one at a time, so the last order is the one that stays
    saved = saved.then(() => api.orderGroups(ids)).catch((e) => {
      showError(errorText(e));
      return load();
    });
  }

  const names = (list: GroupSummary[]) => new Intl.ListFormat(intlLocale(), { type: "conjunction" }).format(list.map((g) => g.name));
  async function leave(list: GroupSummary[]) {
    const last = list.filter((g) => g.kind === "web" && g.memberCount === 1); // goes with its last member
    const text = [
      T.groups.leave_ask(list.length, names(list)),
      list.some((g) => g.kind !== "web" || g.role !== "member") && T.groups.leave_links,
      list.some((g) => g.role === "owner" && g.memberCount > 1) && T.groups.leave_owner,
      last.length > 0 && T.groups.leave_last(last.length, names(last)),
    ].filter(Boolean);
    if (!(await ask({ text: text.join(" "), ok: T.groups.leave(list.length > 1 ? list.length : 0), danger: true }))) return;
    leaving = true;
    let failed = "";
    for (const g of list) {
      try {
        await api.leaveGroup(g.id);
      } catch (e) {
        // (one that is gone, or was left elsewhere, is left all the same)
        if (!(e instanceof ApiError && e.code === "not_found")) {
          failed = errorText(e);
          continue;
        }
      }
      forget(`group:${g.id}`);
      groups = keep("groups", (groups ?? []).filter((x) => x.id !== g.id));
    }
    leaving = false;
    if (failed) showError(failed); // those stay in the list, still ticked
    if (!groups?.length) editMode = false;
  }

  async function load() {
    try {
      groups = keep("groups", (await api.groups()).groups);
    } catch (e) {
      error = errorText(e);
    }
  }
  $effect(() => onRefresh(() => !session.local && load()));
  onMount(() => {
    // Only the "add the bot" links depend on this, so a failure just leaves them out.
    void api.config().then((c) => {
      discordInvite = c.discordInvite;
      discordUserInstall = c.discordUserInstall;
      // startgroup opens Telegram's group picker; the username is "" until the bot knows it.
      telegramInvite = c.botUsername ? `https://t.me/${c.botUsername}?startgroup=true` : null;
    }, () => {});
    if (!session.local) void load();
  });

  async function create(e: SubmitEvent) {
    e.preventDefault();
    busy = true;
    error = "";
    try {
      const g = await api.createGroup(name);
      goto(`/groups/${g.id}`);
    } catch (err) {
      error = errorText(err);
      busy = false;
    }
  }

  // A pikakutsu's or a screen's QR code (the group's page) opens here: read by Telegram's own reader in
  // the Mini App, elsewhere by the browser (CodeReader).
  const telegramReader = $derived(session.miniApp && canScanQr()); // session.miniApp: the layout may start the Mini App after this page
  async function scan() {
    const text = await scanQr(T.groups.scanner.aim);
    if (text !== null) error = opened(text) ?? "";
  }
  /** Opens the invite a code holds, or says why not. */
  function opened(text: string): string | void {
    const path = invitePathFromUrl(text.trim(), location.origin);
    if (!path) return T.groups.not_ours;
    void goto(path);
  }

  async function join(e: SubmitEvent) {
    e.preventDefault();
    error = "";
    // Accepts the whole link (a pikakutsu's opens its page) or just an old invite's code.
    const path = invitePathFromUrl(invite.trim(), location.origin);
    if (path) return void goto(path);
    busy = true;
    const code = invite.includes("#c=") ? invite.split("#c=")[1]! : invite.trim();
    try {
      const { id } = await api.joinGroup(code.trim());
      goto(`/groups/${id}`);
    } catch (err) {
      error = errorText(err);
      busy = false;
    }
  }
</script>

<svelte:head><title>{T.groups.title} · Bläkkiskili</title></svelte:head>

{#snippet action(which: "create" | "join" | "bot", icon: "plus" | "link" | "send", label: string)}
  <!-- the icon over the word on phones, so three fit beside each other in every language -->
  <button class="btn flex-1 px-2 max-[40rem]:flex-col max-[40rem]:gap-1 max-[40rem]:py-2 min-[40rem]:flex-none" aria-haspopup="dialog" onclick={() => openSheet(which)}><Icon name={icon} /> {label}</button>
{/snippet}

{#snippet filter(k: GroupKind | null, label: string, count: number)}
  <button
    class="btn btn-sm min-w-0 flex-auto gap-1.25 px-1 aria-pressed:border-brand-4 aria-pressed:bg-brand-4 aria-pressed:font-bold aria-pressed:text-white"
    aria-pressed={chosen === k}
    onclick={() => choose(k)}>{label} <span class="font-normal tabular-nums opacity-70 max-[22rem]:hidden">{count}</span></button
  >
{/snippet}

{#snippet bot()}
  <p class="text-secondary">{@html T.groups.add_bot_html}</p>
  <div class="flex flex-wrap gap-2">
    {#if telegramInvite}
      <a class="btn" href={telegramInvite} target="_blank" rel="noopener"><Icon name="send" /> {T.groups.add_telegram}</a>
    {/if}
    {#if discordInvite}
      <a class="btn" href={discordInvite} target="_blank" rel="noopener"><Icon name="discord" /> {T.groups.add_discord}</a>
    {/if}
  </div>
  {#if discordUserInstall}
    <p class="mt-4 text-secondary">
      {@html T.groups.user_install_html}
    </p>
    <a class="btn" href={discordUserInstall} target="_blank" rel="noopener"><Icon name="discord" /> {T.groups.add_own_discord}</a>
  {/if}
{/snippet}

{#snippet close()}
  <div class="mt-5 flex justify-end"><button class="btn" onclick={dismiss}>{T.parts.close}</button></div>
{/snippet}

<main class="page">
<div class="mx-auto max-w-[46rem]">
  <div class="page-top"><span class="page-red" aria-hidden="true"></span>
    <div class="flex items-center justify-between gap-3">
      <h1 use:largeTitle={T.groups.title}>{T.groups.title}</h1>
      {#if !session.local && (editing || (groups?.length ?? 0) > 1)}
        <button class="btn btn-sm border-on-header/25 bg-on-header/10 text-on-header shadow-none hover:bg-on-header/20" aria-pressed={editing} disabled={leaving} onclick={() => (editMode = !editing)}
          ><Icon name={editing ? "check" : "edit"} /> {editing ? T.groups.edit_done : T.groups.edit}</button
        >
      {/if}
    </div>
    {#if session.local || groups?.length === 0}
      <p class="mt-1.5 mb-0 text-lg text-on-header/80">{T.groups.intro}</p>
    {/if}
    {#if editing}
      <p class="mt-3 mb-0 text-on-header/80 min-h-[2.75rem] max-[40rem]:min-h-[3.9rem]">{filtering ? T.groups.edit_hint_filtered : T.groups.edit_hint}</p>
    {:else if !session.local}
      <div class="mt-3 flex gap-2">
        {@render action("create", "plus", T.groups.create)}
        {@render action("join", "link", T.groups.join_button)}
        {#if telegramInvite || discordInvite}{@render action("bot", "send", T.groups.add_bot_short)}{/if}
      </div>
    {/if}
  </div>
  {#if session.local}
    <!-- Groups show people's promilles to each other, so they live on the server. -->
    <section class="card card-panel">
      <h2>{T.groups.local_title}</h2>
      <p class="text-secondary">
        {T.groups.local_text}
      </p>
      <button class="btn btn-primary" onclick={startMove}><Icon name="upload" /> {T.groups.move_online}</button>
    </section>
    {#if telegramInvite || discordInvite}
      <section class="card card-panel mt-4">
        <h2>{T.groups.add_bot}</h2>
        {@render bot()}
      </section>
    {/if}
  {:else}
    {#if error && !sheet}<ErrorToast message={error} />{/if}

    {#if groups === null}
      <Loading text={T.loading.groups} />
    {:else if groups.length === 0}
      <div class={["card text-secondary", !kept && "animate-fade-in"]}>
        <p class="m-0">{T.groups.none}</p>
        {#if telegramInvite || discordInvite}<p class="mt-2 mb-0 text-sm">{@html T.groups.none_bot_html}</p>{/if}
      </div>
    {:else}
      {#if filters || editing}
        <section class={["card card-panel mb-3 grid gap-3 p-3", !kept && "animate-fade-in"]} role="search">
          <div class="flex gap-2">
            {#if filters}
              <div class="relative flex min-w-0 flex-1 items-center">
                <Icon name="search" class="pointer-events-none absolute left-2.75 text-muted" />
                <label class="sr-only" for="q">{T.groups.search_label}</label>
                <input id="q" class="pl-8.75" type="search" placeholder={T.groups.search_label} bind:value={search} oninput={noteFilters} autocomplete="off" maxlength="80" enterkeyhint="search" autocapitalize="off" autocorrect="off" spellcheck="false" onkeydown={blurOnEnter} />
              </div>
            {/if}
            <!-- the browser's own list opens over it; on phones only the icon beside the search -->
            <label class="btn relative flex-none has-focus-visible:outline-2 has-focus-visible:outline-offset-2" title={T.groups.sort_label}>
              <Icon name="sort" /><span class={[filters && "max-[40rem]:hidden"]}>{T.groups.sorts[sort]}</span>
              <select class="absolute inset-0 size-full cursor-pointer opacity-0" aria-label={T.groups.sort_label} value={sort} onchange={(e) => chooseSort(e.currentTarget.value as GroupSort)}>
                {#each GROUP_SORTS as s (s)}<option value={s}>{T.groups.sorts[s]}</option>{/each}
              </select>
            </label>
          </div>
          {#if filters && kinds.length}
            <div class="flex flex-wrap gap-1.5" role="group" aria-label={T.groups.filter_label}>
              {@render filter(null, T.groups.all, groups.length)}
              {#each kinds as k (k.kind)}{@render filter(k.kind, T.groups.kinds_short[k.kind], k.count)}{/each}
            </div>
          {/if}
          <p class="sr-only" role="status">{filtering ? T.groups.found(shown.length) : ""}</p>
        </section>
      {/if}
      {#if shown.length === 0}
        <div class="card grid justify-items-start gap-3">
          <p class="m-0 text-secondary">{T.groups.none_found}</p>
          <button class="btn" onclick={showAll}>{T.groups.show_all}</button>
        </div>
      {/if}
      {#if editing}
        <GroupsEdit groups={shown} movable={!filtering} {leaving} onmove={reorder} onleave={leave} />
      {:else}
        <ul class={["grid gap-2", !kept && "animate-fade-in"]}>
          {#each shown as g (g.id)}
            <li>
              <a
                class="card flex items-center gap-3.5 px-4 py-3.25 text-secondary no-underline transition-colors hover:bg-surface-2 press"
                href="/groups/{g.id}"
              >
                <GroupAvatar group={g} />
                <span class="grid min-w-0 flex-1 gap-0.5">
                  <span class="w-fit text-lg font-bold wrap-anywhere text-fg" data-morph="name" data-morph-key={g.id}>{g.name}</span>
                  <span>{T.groups.members(g.memberCount)} · {T.groups.kinds[g.kind]}{g.role !== "member" ? ` · ${T.groups.roles[g.role]}` : ""}</span>
                </span>
                <Icon name="chevron-right" />
              </a>
            </li>
          {/each}
        </ul>
      {/if}
    {/if}
  {/if}
</div>
</main>

<!-- Errors show inside the sheets, since toasts are under the dialog. -->
<Sheet open={sheet === "create"} ondismiss={dismiss} labelledby="create-title">
  <div class="px-5 pt-3 pb-5 min-[40rem]:pt-5">
    <h2 id="create-title" class="mt-0 mb-3">{T.groups.create}</h2>
    <form class="flex gap-2" onsubmit={create}>
      <label class="sr-only" for="gname">{T.groups.name_label}</label>
      <input id="gname" type="text" bind:value={name} maxlength="40" placeholder={T.groups.name_placeholder} required />
      <button class="btn btn-primary" disabled={busy} type="submit"><Icon name="plus" /> {T.groups.create_button}</button>
    </form>
    {#if error}<p class="mt-3 mb-0 text-danger" role="alert">{error}</p>{/if}
    <p class="mt-4 mb-0 text-secondary">{T.groups.create_note}{#if telegramInvite || discordInvite}{" "}<button class="cursor-pointer text-link underline" onclick={() => openSheet("bot")}>{T.groups.create_note_bot}</button>{/if}</p>
    <div class="mt-5 flex flex-wrap items-center justify-between gap-2">
      <button class="btn btn-ghost -ml-2 px-2" aria-haspopup="dialog" onclick={() => (sheet = "help")}><Icon name="info" /> {T.groups.how.title}</button>
      <button class="btn" onclick={dismiss}>{T.parts.close}</button>
    </div>
  </div>
</Sheet>

<Sheet open={sheet === "join"} ondismiss={dismiss} labelledby="join-title">
  <div class="px-5 pt-3 pb-5 min-[40rem]:pt-5">
    <h2 id="join-title" class="mt-0 mb-3 outline-none" tabindex="-1" bind:this={joinHeading}>{T.groups.join}</h2>
    <form class="flex gap-2" onsubmit={join}>
      <label class="sr-only" for="invite">{T.groups.invite_label}</label>
      <input id="invite" type="text" bind:value={invite} placeholder={T.groups.invite_placeholder} required autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" enterkeyhint="go" />
      <button class="btn btn-primary" disabled={busy} type="submit">{T.groups.join_button}</button>
    </form>
    {#if error}<p class="mt-3 mb-0 text-danger" role="alert">{error}</p>{/if}
    <div class="mt-3">
      {#if telegramReader}
        <button class="btn" disabled={busy} onclick={scan}><Icon name="camera" /> {T.groups.scanner.open}</button>
      {:else if sheet === "join"}
        <!-- drawn only while open, so closing the sheet turns the camera off -->
        <CodeReader kind="qr" texts={T.groups.scanner} onCode={opened} disabled={busy} inSheet />
      {/if}
    </div>
    {@render close()}
  </div>
</Sheet>

<Sheet open={sheet === "bot"} ondismiss={dismiss} labelledby="bot-title">
  <div class="px-5 pt-3 pb-5 min-[40rem]:pt-5">
    <h2 id="bot-title" class="mt-0 mb-2">{T.groups.add_bot}</h2>
    {@render bot()}
    {@render close()}
  </div>
</Sheet>

<GroupsHelp open={sheet === "help"} ondismiss={dismiss} />
