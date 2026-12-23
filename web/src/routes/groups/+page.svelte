<script lang="ts">
  import Loading from "#lib/components/Loading.svelte";
  import { largeTitle } from "#lib/pagetitle.svelte.ts";
  import { T } from "#lib/i18n.svelte.ts";
  import ErrorToast from "#lib/components/ErrorToast.svelte";
  import { goto } from "$app/navigation";
  import { onRefresh } from "#lib/refresh.svelte.ts";
  import { onMount } from "svelte";
  import type { GroupSummary } from "#shared/api.ts";
  import { api, errorText } from "#lib/api.ts";
  import { cached, keep } from "#lib/cache.ts";
  import GroupAvatar from "#lib/components/GroupAvatar.svelte";
  import Icon from "#lib/components/Icon.svelte";
  import { setMoving } from "#lib/local/migrate.ts";
  import { session } from "#lib/session.svelte.ts";
  import { canScanQr, scanQr } from "#lib/miniapp.ts";
  import { startPath } from "#shared/startapp.ts";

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
  let discordInvite = $state<string | null>(null);
  let discordUserInstall = $state<string | null>(null);
  let telegramInvite = $state<string | null>(null);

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

  // In the Mini App, Telegram's own QR reader: a pikakutsu's or a screen's code (the group's page) opens here.
  const scannable = $derived(session.miniApp && canScanQr()); // session.miniApp: the layout may start the Mini App after this page
  async function scan() {
    const text = await scanQr(T.groups.scan_prompt);
    if (text === null) return;
    const path = ownPath(text.trim());
    if (path) void goto(path);
    else error = T.groups.not_ours;
  }
  /** The site's page a read code points to: one of our addresses, or the bot's t.me startapp link. */
  function ownPath(text: string): string | null {
    let url: URL;
    try {
      url = new URL(text);
    } catch {
      return null;
    }
    if (url.origin === location.origin) return url.pathname + url.search + url.hash;
    const param = url.hostname === "t.me" ? url.searchParams.get("startapp") : null;
    return param ? startPath(param) : null;
  }

  async function join(e: SubmitEvent) {
    e.preventDefault();
    busy = true;
    error = "";
    // Accepts the whole link or just the code.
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

<main class="page">
<div class="mx-auto max-w-[46rem]">
  <div class="page-top"><span class="page-red" aria-hidden="true"></span>
    <h1 use:largeTitle={T.groups.title}>{T.groups.title}</h1>
    <p class="mt-1.5 mb-0 text-lg text-white/80">{T.groups.intro}</p>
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
  {:else}
  {#if error}<ErrorToast message={error} />{/if}

  {#if groups === null}
    <Loading text={T.loading.groups} class="mb-6" />
  {:else if groups.length === 0}
    <p class={["card text-secondary", !kept && "animate-fade-in"]}>{T.groups.none}</p>
  {:else}
    <ul class={["mb-6 grid gap-2", !kept && "animate-fade-in"]}>
      {#each groups as g (g.id)}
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

  <div class="grid gap-4 min-[46rem]:grid-cols-2">
    <section class="card card-panel">
      <h2>{T.groups.create}</h2>
      <form class="flex gap-2" onsubmit={create}>
        <label class="sr-only" for="gname">{T.groups.name_label}</label>
        <input id="gname" type="text" bind:value={name} maxlength="40" placeholder={T.groups.name_placeholder} required />
        <button class="btn btn-primary" disabled={busy} type="submit"><Icon name="plus" /> {T.groups.create_button}</button>
      </form>
    </section>

    <section class="card card-panel">
      <h2>{T.groups.join}</h2>
      <form class="flex gap-2" onsubmit={join}>
        <label class="sr-only" for="invite">{T.groups.invite_label}</label>
        <input id="invite" type="text" bind:value={invite} placeholder={T.groups.invite_placeholder} required autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" enterkeyhint="go" />
        <button class="btn" disabled={busy} type="submit">{T.groups.join_button}</button>
      </form>
      {#if scannable}
        <button class="btn mt-3" disabled={busy} onclick={scan}><Icon name="camera" /> {T.groups.scan}</button>
      {/if}
    </section>
  </div>
  {/if}

  {#if telegramInvite || discordInvite}
    <section class="card card-panel mt-4">
      <h2>{T.groups.add_bot}</h2>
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
        <p class="mt-3 text-secondary">
          {@html T.groups.user_install_html}
        </p>
        <a class="btn" href={discordUserInstall} target="_blank" rel="noopener"><Icon name="discord" /> {T.groups.add_own_discord}</a>
      {/if}
    </section>
  {/if}
</div>
</main>
