<script lang="ts">
  import Loading from "#lib/components/Loading.svelte";
  import FloatChart from "#lib/components/FloatChart.svelte";
  import { largeTitle } from "#lib/pagetitle.svelte.ts";
  import { fill, T } from "#lib/i18n.svelte.ts";
  import { ask } from "#lib/confirm.svelte.ts";
  import ErrorToast from "#lib/components/ErrorToast.svelte";
  import { goto } from "$app/navigation";
  import { page } from "$app/state";
  import { onRefresh } from "#lib/refresh.svelte.ts";
  import { onMount } from "svelte";
  import { flip } from "svelte/animate";
  import { backOut } from "svelte/easing";
  import { fly } from "svelte/transition";
  import type { AssignableRole, BoardRow, GroupJoinPreview, GroupRole, GroupSummary, GroupView, ScreenPresence } from "#shared/api.ts";
  import { api, ApiError, errorText } from "#lib/api.ts";
  import { cached, forget, keep } from "#lib/cache.ts";
  import { canCast, castPage } from "#lib/cast.ts";
  import Chart from "#lib/components/Chart.svelte";
  import CountTo from "#lib/components/CountTo.svelte";
  import ShareChart from "#lib/components/ShareChart.svelte";
  import GroupAvatar from "#lib/components/GroupAvatar.svelte";
  import Icon from "#lib/components/Icon.svelte";
  import { hold } from "#lib/hold.ts";
  import JamBig from "#lib/components/JamBig.svelte";
  import JamPoster from "#lib/components/JamPoster.svelte";
  import QrCode from "#lib/components/QrCode.svelte";
  import { clock, dateClock, dayClock, decimal1, permille } from "#lib/format.ts";
  import { REORDER_MS, reducedMotion } from "#lib/motion.ts";
  import { session } from "#lib/session.svelte.ts";
  import { canSendPrepared, postEvent, sendPreparedMessage, supports } from "#lib/miniapp.ts";


  const id = page.params.id!;
  // Back on the page: the group as last seen at once, until the stream's first update replaces it.
  const viewKey = `group:${id}`;
  const kept = cached<GroupView>(viewKey);
  let view = $state<GroupView | null>(kept ?? null);
  // A first visit from the groups list draws the header (picture, name) at once from the list's own
  // answer, so it glides there from the list (morphKey in +layout.svelte) and only the rest waits.
  const listed = kept ? undefined : cached<GroupSummary[]>("groups")?.find((g) => g.id === id);
  // (A first visit fades the page in when it arrives; a kept one is there from the start.)
  $effect(() => {
    if (view) keep(viewKey, $state.snapshot(view));
  });
  let error = $state("");
  let busy = $state(false);
  let rename = $state(kept?.group.name ?? "");
  let hours = $state("24");
  /** Links are only shown right after they are made: the server keeps just a hash. */
  let fresh = $state<{ kind: "invite" | "screen"; url: string } | null>(null);
  let copied = $state(false);
  /** Large groups: only the top of the list until asked, and a name filter. */
  const MEMBERS_SHOWN = 12;
  let allMembers = $state(false);
  let query = $state("");
  const shownMembers = $derived.by(() => {
    const all = view?.members ?? [];
    const q = query.trim().toLocaleLowerCase("fi");
    if (q) return all.filter((m) => m.name.toLocaleLowerCase("fi").includes(q));
    if (allMembers || all.length <= MEMBERS_SHOWN + 2) return all;
    return all.filter((m, i) => i < MEMBERS_SHOWN || m.isMe);
  });

  // Someone joining (a pikakutsu, the stream says so) drops into the list with a bounce and the
  // rows slide to their places; a search just filters, at once.
  const rowMs = () => (reducedMotion() || query.trim() ? 0 : REORDER_MS);

  const tag = "ml-1.5 inline-block rounded-sm border border-line px-1.5 text-xs whitespace-nowrap text-secondary";

  async function run<T>(action: () => Promise<T>): Promise<T | undefined> {
    busy = true;
    error = "";
    try {
      return await action();
    } catch (e) {
      error = errorText(e);
    } finally {
      busy = false;
    }
  }

  let castOffered = $state(false);
  /** In the chat or server (Telegram or Discord says so) but not in the group yet: the group, with a button to join. */
  let offer = $state<GroupJoinPreview | null>(null);
  /** Not in the group, and Telegram or Discord doesn't put them in it either (or couldn't be asked): nothing is shown of the group. */
  let notFound = $state(false);
  let source: EventSource | null = null;

  function connect() {
    source?.close();
    const s = (source = new EventSource(`/api/groups/${id}/events`));
    s.addEventListener("update", (e) => {
      view = JSON.parse((e as MessageEvent).data);
      rename ||= view!.group.name;
      error = "";
    });
    // Deleted, or you were removed: back to the list.
    s.addEventListener("end", () => {
      s.close();
      forget(viewKey);
      forget("groups");
      goto("/groups", { replaceState: true });
    });
    s.onerror = async () => {
      try {
        await api.group(id);
      } catch (e) {
        if (e instanceof ApiError && e.status === 404) {
          s.close();
          forget(viewKey);
          // Never in it (a QR code or link from a screen): Telegram or Discord says first whether they are in the chat or server, and only then is anything shown.
          if (view) return goto("/groups", { replaceState: true });
          try {
            offer = await api.groupJoinPreview(id);
          } catch {
            notFound = true; // not in it, or it couldn't be found out: the same
          }
        } else if (e instanceof ApiError && e.status === 401) {
          s.close();
          session.me = null;
        }
      }
    };
  }

  // Pulled down in the app (#lib/components/PullToRefresh.svelte): the group as it is now, and the live
  // stream again if it had stopped.
  $effect(() =>
    onRefresh(async () => {
      try {
        view = await api.group(id);
        error = "";
      } catch (e) {
        error = errorText(e);
      }
      if (source?.readyState === EventSource.CLOSED) connect();
    }),
  );
  onMount(() => {
    canCast().then((can) => (castOffered = can));
    connect();
    return () => source?.close();
  });

  const joinHere = async () => {
    busy = true;
    error = "";
    try {
      await api.joinGroupHere(id);
      offer = null;
      connect();
    } catch {
      error = T.group.join_failed;
    } finally {
      busy = false;
    }
  };

  const origin = () => location.origin;

  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      copied = true;
      setTimeout(() => (copied = false), 2000);
    } catch {
      error = T.group.copy_failed;
    }
  }

  // ---------- Jam: the evening's join link ----------
  /** Hours from now until 6 in the morning (the next one, at least an hour away). */
  function untilMorning(): number {
    const d = new Date();
    const morning = new Date(d.getFullYear(), d.getMonth(), d.getDate(), 6);
    if (morning.getTime() - d.getTime() < 60 * 60 * 1000) morning.setDate(morning.getDate() + 1);
    return (morning.getTime() - d.getTime()) / 3_600_000;
  }
  const JAM_LENGTHS = $derived([
    { label: T.group.jam_lengths.morning, hours: () => untilMorning() },
    { label: T.group.jam_lengths.h3, hours: () => 3 },
    { label: T.group.jam_lengths.day, hours: () => 24 },
    { label: T.group.jam_lengths.week, hours: () => 7 * 24 },
  ]);
  let jamLength = $state(0);
  const jamUrl = $derived(view?.jam ? `${origin()}/liity/${view.jam.code}` : "");
  const jamText = $derived(view ? fill(T.group.join_text, { group: view.group.name, url: jamUrl }) : "");
  /** The QR code over the whole window, and on its way to the printer. */
  let jamBig = $state(false);
  let jamPrinting = $state(false);
  // Telegram's webviews can't print.
  const canPrint = $derived(!session.miniApp && typeof window.print === "function");
  const canShare = typeof navigator !== "undefined" && "share" in navigator;
  // Without the device's share sheet (desktop browsers, Android's webview), "Jaa" offers these.
  const shareTargets = $derived([
    { label: "WhatsApp", href: `https://wa.me/?text=${encodeURIComponent(jamText)}` },
    { label: T.group.email, href: `mailto:?${new URLSearchParams({ subject: fill(T.group.join_subject, { group: view?.group.name ?? "" }), body: jamText }).toString().replaceAll("+", "%20")}` },
    { label: T.group.sms, href: `sms:?&body=${encodeURIComponent(jamText)}` },
  ]);

  // Only in Telegram's Mini App: the bot prepares the invite as a message (the site's invite card
  // as its preview, a button into the app) and Telegram's dialog sends it to a chat the person
  // picks. Clients older than Bot API 8.0, or a failure, get Telegram's share link to the site.
  async function shareToTelegram() {
    if (supports("8.0")) {
      try {
        sendPreparedMessage((await api.prepareJamShare(id)).id);
        return;
      } catch {}
    }
    postEvent("web_app_open_tg_link", { path_full: `/share/url?${new URLSearchParams({ url: jamUrl, text: fill(T.group.join_telegram, { group: view?.group.name ?? "" }) })}` });
  }

  const startJam = () => run(async () => (view = await api.startJam(id, JAM_LENGTHS[jamLength]!.hours())));
  const endJam = async () => {
    if (!(await ask({ text: T.group.end_ask, ok: T.group.end_ok, danger: true }))) return;
    void run(async () => (view = await api.endJam(id)));
  };
  async function shareJam() {
    try {
      await navigator.share({ title: view?.group.name, text: jamText.replace(`: ${jamUrl}`, ""), url: jamUrl });
    } catch {} // cancelled
  }
  const makeScreen = () =>
    run(async () => {
      const r = await api.createGroupScreen(id, Number(hours));
      fresh = { kind: "screen", url: `${origin()}/screen#t=${r.token}` };
      view = await api.group(id);
    });
  /** Makes a screen link and goes to send it to a display; the link is not shown. */
  const castNow = () =>
    run(async () => {
      const r = await api.createGroupScreen(id, Number(hours));
      location.assign(castPage(r.token)); // a full page load: only that page may load Google's SDK
    });
  const revokeScreen = (ref: string) =>
    run(async () => {
      await api.revokeGroupScreen(id, ref);
      view = await api.group(id);
    });
  const saveName = (e: SubmitEvent) => {
    e.preventDefault();
    return run(async () => (view = await api.renameGroup(id, rename)));
  };
  const setScreen = (screen: ScreenPresence) => run(async () => (view = await api.setScreenPresence(id, screen)));
  const SCREEN_CHOICES = $derived((["name", "anonymous", "absent"] as const).map((value: ScreenPresence) => ({ value, label: T.group.presences[value] })));
  const SCREEN_TAGS = $derived<Record<ScreenPresence, string | null>>({ name: null, ...T.group.screen_tags });
  const remove = async (ref: string, name: string) => {
    if (!(await ask({ text: fill(T.group.remove_ask, { name }), ok: T.group.remove_member, danger: true }))) return;
    return run(async () => {
      await api.removeMember(id, ref);
      editing = null;
      view = await api.group(id);
    });
  };

  // ---------- Roles (web groups) ----------
  const ROLE_TAGS = $derived<Record<GroupRole, string | null>>({ ...T.group.role_tags, member: null });
  const ROLE_CHOICES = $derived((["member", "inviter", "admin"] as const).map((value: AssignableRole) => ({ value, ...T.group.roles[value] })));
  /** The owner or an admin of a web group. */
  const manages = $derived(view?.group.kind === "web" && (view.group.role === "owner" || view.group.role === "admin"));
  /** The owner manages everyone else; an admin manages members and inviters. */
  const canEdit = (m: BoardRow) =>
    !m.isMe && view?.group.kind === "web" && (view.group.role === "owner" || (view.group.role === "admin" && (m.role === "member" || m.role === "inviter")));
  /** An admin can't appoint admins. */
  const roleChoices = $derived(view?.group.role === "owner" ? ROLE_CHOICES : ROLE_CHOICES.filter((c) => c.value !== "admin"));
  /** The member whose role and removal are open. */
  let editing = $state<string | null>(null);
  const setRole = (ref: string, role: AssignableRole) => run(async () => (view = await api.setMemberRole(id, ref, role)));
  /** Out of the group: neither it nor the list as kept shows it again. */
  function gone() {
    forget(viewKey);
    forget("groups");
    goto("/groups");
  }

  const leave = async () => {
    if (!(await ask({ text: T.group.leave_ask, ok: T.group.leave_ok, danger: true }))) return;
    if (await run(() => api.leaveGroup(id))) gone();
  };
  const destroy = async () => {
    if (!(await ask({ text: T.group.delete_ask, ok: T.group.delete, danger: true }))) return;
    if (await run(() => api.deleteGroup(id))) gone();
  };
</script>

<svelte:head><title>{view?.group.name ?? T.group.group} · Bläkkiskili</title></svelte:head>

<main class="page">
  <div class={["page-top", (offer || notFound) && "page-top-low"]}><span class="page-red" aria-hidden="true"></span>
    <nav class="flex items-center gap-1.5 text-base text-white/80" aria-label={T.group.breadcrumb}>
      <a class="inline-flex items-center gap-1.25 text-inherit no-underline hover:text-white hover:underline" href="/groups"><Icon name="users" /> {T.groups.title}</a>
      {#if view || listed}<Icon name="chevron-right" /><span class="text-white" aria-current="page">{(view?.group ?? listed)?.name}</span>{/if}
    </nav>
    {#if !offer && !notFound && (view || listed)}
      {@const group = view?.group ?? listed!}
      <div class={["mt-3.5 flex items-center gap-3.5", !kept && !listed && "animate-fade-in"]}>
        {#if group.photo}<GroupAvatar {group} large />{/if}
        <div class="min-w-0">
          <h1 class="w-fit" data-morph="name" data-morph-key={id} use:largeTitle={group.name}>{group.name}</h1>
          <p class="mt-1.5 mb-0 text-lg text-white/80">{T.groups.members(group.memberCount)} · {T.group.kinds[group.kind]}{#if view}{" · "}{fill(T.group.updates, { time: clock(view.now) })}{/if}</p>
        </div>
      </div>
    {/if}
  </div>
  {#if error}<ErrorToast message={error} />{/if}

  {#if offer}
    <section class="card card-panel mx-auto mt-6 max-w-[30rem] text-center">
      <div class="mx-auto mb-3 w-fit"><GroupAvatar group={offer} large /></div>
      <p class="m-0 text-secondary">{T.group.kinds[offer.kind]}</p>
      <h1 class="my-1.5 wrap-anywhere">{offer.name ?? T.group.kinds[offer.kind]}</h1>
      <p class="mt-3 mb-4 text-sm text-secondary">
        {fill(T.group.offer, { platform: offer.kind === "telegram" ? "Telegram" : "Discord" })}
      </p>
      <button class="btn btn-primary w-full justify-center" disabled={busy} onclick={joinHere}><Icon name="plus" /> {T.group.join}</button>
    </section>
  {:else if notFound}
    <section class="card mx-auto mt-6 max-w-[30rem]">
      <h1>{T.group.not_found}</h1>
      <p class="text-secondary">
        {@html T.group.not_found_html}
      </p>
      <a class="btn" href="/groups">{T.group.own_groups}</a>
    </section>
  {:else if view || listed}
    {#if !view}
      {#if !error}<Loading text={T.loading.group} tall />{/if}
    {:else}
    <div class={["grid items-start gap-4 min-[62rem]:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] min-[62rem]:gap-6", !kept && "animate-fade-in"]}>
      <div class="grid min-w-0 gap-4">
        <section class="card" aria-label={T.group.chart}>
          {#if view.chart.lines.length}
            <Chart data={view.chart} animate />
            {#if !session.miniApp || canSendPrepared()}
              <div class="mt-1 flex flex-wrap justify-end gap-1">
                {#if !session.miniApp}<FloatChart data={view.chart} title={view.group.name} />{/if}
                <ShareChart url="/api/groups/{id}/chart.png" title={view.group.name} />
              </div>
            {/if}
          {:else}
            <p class="text-secondary">{T.group.nobody}</p>
          {/if}
        </section>

        <section class="card">
          <h2>{T.group.members}</h2>
          {#if view.members.length > MEMBERS_SHOWN + 2}
            <input class="mb-2" type="search" bind:value={query} placeholder={T.group.search_member} aria-label={T.group.search_member} />
          {/if}
          <ul>
            {#each shownMembers as m (m.ref)}
              <!-- holding a member one may edit opens the editor, as the pencil does -->
              <li
                class={["grid grid-cols-[1fr_auto_auto_2.5rem] items-center gap-3 border-t border-line-soft py-1.75 first:border-t-0", canEdit(m) && "press -mx-2 px-2 select-none [-webkit-touch-callout:none]"]}
                use:hold={canEdit(m) && !busy ? () => (editing = m.ref) : null}
                animate:flip={{ duration: rowMs() }}
                in:fly={{ y: -18, duration: rowMs() * 1.3, easing: backOut }}
              >
                <span class="wrap-anywhere"
                  >{m.name}{#if m.isMe} <span class={tag}>{T.group.you}</span>{/if}{#if ROLE_TAGS[m.role]} <span class={tag}>{ROLE_TAGS[m.role]}</span>{/if}{#if m.isMe && SCREEN_TAGS[view.group.screen]}
                    <span class={tag}>{SCREEN_TAGS[view.group.screen]}</span>{/if}</span
                >
                <span class="text-right font-bold whitespace-nowrap tabular-nums"><CountTo value={m.permille} format={permille} />‰</span>
                <span class="text-right whitespace-nowrap text-secondary tabular-nums">{fill(T.group.std_12h, { n: decimal1(m.standardDrinks12h) })}</span>
                {#if canEdit(m)}
                  <button
                    class="btn btn-ghost btn-sm btn-icon"
                    disabled={busy}
                    onclick={() => (editing = editing === m.ref ? null : m.ref)}
                    aria-expanded={editing === m.ref}
                    aria-label={fill(T.group.edit_member, { name: m.name })}
                    title={T.group.edit_title}><Icon name="edit" /></button
                  >
                {:else}
                  <span></span>
                {/if}
                {#if editing === m.ref && canEdit(m)}
                  <div class="col-span-full flex flex-wrap items-end gap-3 rounded-sm bg-surface-1 p-3">
                    <label class="grid min-w-[12rem] flex-1 gap-1.25">{T.group.role}
                      <select value={m.role} disabled={busy} onchange={(e) => setRole(m.ref, e.currentTarget.value as AssignableRole)}>
                        {#each roleChoices as c (c.value)}<option value={c.value}>{c.label} – {c.hint}</option>{/each}
                      </select>
                    </label>
                    <button class="btn btn-danger btn-sm" disabled={busy} onclick={() => remove(m.ref, m.name)}><Icon name="trash" /> {T.group.remove_member}</button>
                  </div>
                {/if}
              </li>
            {/each}
          </ul>
          {#if query.trim() && !shownMembers.length}
            <p class="text-secondary">{T.group.no_matches}</p>
          {/if}
          {#if !query.trim() && view.members.length > MEMBERS_SHOWN + 2}
            <button class="btn btn-ghost btn-sm mt-2" onclick={() => (allMembers = !allMembers)}>
              {allMembers ? T.group.show_less : fill(T.group.show_all, { n: view.members.length })}
            </button>
          {/if}
        </section>
      </div>

      <div class="grid min-w-0 gap-4">
        {#if view.group.kind === "web"}
          <section class="card card-panel">
            <h2 class="flex items-center gap-2"><Icon name="link" /> {T.group.jam}</h2>
            {#if !view.canInvite}
              <p class="text-secondary">{T.group.jam_not_allowed}</p>
            {:else if view.jam}
              <p class="text-secondary">
                {fill(T.group.jam_info, { who: view.jam.startedBy, until: dayClock(view.jam.expiresAt, view.now) })}
              </p>
              <div class="mx-auto my-4 max-w-[15rem]"><QrCode text={jamUrl} label={T.group.jam_qr} goat /></div>
              <div class="flex gap-2">
                <input type="text" readonly value={jamUrl} onfocus={(e) => e.currentTarget.select()} aria-label={T.group.invite_link} />
                <button class="btn" onclick={() => copy(jamUrl)}><Icon name={copied ? "check" : "copy"} /> {copied ? T.group.copied : T.group.copy}</button>
              </div>
              <div class="mt-3 flex flex-wrap gap-2">
                {#if session.miniApp}<button class="btn btn-primary" onclick={shareToTelegram}><Icon name="send" /> {T.group.share_telegram}</button>{/if}
                {#if canShare}
                  <button class={["btn", !session.miniApp && "btn-primary"]} onclick={shareJam}><Icon name="send" /> {T.group.share}</button>
                {:else}
                  <details class="relative">
                    <summary class={["btn list-none [&::-webkit-details-marker]:hidden", !session.miniApp && "btn-primary"]}><Icon name="send" /> {T.group.share}</summary>
                    <div class="card absolute left-0 z-10 mt-1 grid min-w-[11rem] gap-1 p-1.5">
                      {#each shareTargets as t (t.label)}
                        <a class="btn btn-ghost justify-start" href={t.href} target="_blank" rel="noopener">{t.label}</a>
                      {/each}
                    </div>
                  </details>
                {/if}
                <button class="btn" onclick={() => (jamBig = true)}><Icon name="maximize" /> {T.group.show_big}</button>
                {#if canPrint}<button class="btn" onclick={() => (jamPrinting = true)}><Icon name="printer" /> {T.group.print}</button>{/if}
                {#if view.jam.canEnd}<button class="btn btn-ghost ml-auto" disabled={busy} onclick={endJam}><Icon name="x" /> {T.group.end_jam}</button>{/if}
              </div>
              {#if jamBig}
                <JamBig url={jamUrl} group={view.group.name} until={fill(T.group.big_until, { until: dayClock(view.jam.expiresAt, view.now) })} onclose={() => (jamBig = false)} />
              {/if}
              {#if jamPrinting}
                <JamPoster url={jamUrl} group={view.group.name} until={fill(T.group.poster_until, dateClock(view.jam.expiresAt))} ondone={() => (jamPrinting = false)} />
              {/if}
            {:else}
              <p class="text-secondary">
                {T.group.jam_intro}
              </p>
              <div class="mt-3 flex flex-wrap items-end gap-3">
                <label class="grid gap-1.25">{T.group.valid}
                  <select bind:value={jamLength}>
                    {#each JAM_LENGTHS as l, i (l.label)}<option value={i}>{l.label}</option>{/each}
                  </select>
                </label>
                <button class="btn btn-primary" disabled={busy} onclick={startJam}><Icon name="plus" /> {T.group.start_jam}</button>
              </div>
            {/if}
          </section>
        {/if}

        <section class="card card-panel">
          <h2 class="flex items-center gap-2"><Icon name="monitor" /> {T.group.screen}</h2>
          {#if !view.canMakeScreens}
            <p class="text-secondary">
              {T.group.screen_not_allowed}
            </p>
          {:else}
            <p class="text-secondary">
              {T.group.screen_intro}
            </p>
            <div class="mt-3 flex flex-wrap items-end gap-3">
              <label class="grid min-w-[9rem] gap-1.25 max-[480px]:flex-[1_1_100%]">{T.group.valid}
                <select bind:value={hours}>
                  {#each ["6", "24", "72", "168"] as const as h (h)}<option value={h}>{T.group.screen_lengths[h]}</option>{/each}
                </select>
              </label>
              <div class="flex flex-wrap gap-2 max-[480px]:flex-[1_1_100%] max-[480px]:*:flex-[1_1_0]">
                <button class="btn btn-primary" disabled={busy} onclick={makeScreen}><Icon name="link" /> {T.group.make_screen}</button>
                {#if castOffered}
                <button class="btn" disabled={busy} onclick={castNow} title={T.group.cast_title}>
                  <Icon name="cast" /> {T.group.cast}
                </button>
                {/if}
              </div>
            </div>

            {#if fresh?.kind === "screen"}
              {@render freshLink(T.group.fresh_intro, T.group.screen_link, fresh.url)}
            {/if}
          {/if}

          {#if view.screens.length}
            <ul class="mt-3">
              {#each view.screens as s (s.ref)}
                <li class="flex items-center justify-between gap-2 border-t border-line py-1.5">
                  <span class="min-w-0 wrap-anywhere">{fill(T.group.screen_item, { who: s.mine ? T.group.own : (s.createdBy ?? T.group.former_member), until: dayClock(s.expiresAt, view.now) })}</span>
                  {#if s.mine || manages || view.isTelegramAdmin}
                    <button class="btn btn-sm shrink-0" disabled={busy} onclick={() => revokeScreen(s.ref)}>{T.group.revoke}</button>
                  {/if}
                </li>
              {/each}
            </ul>
          {/if}

          <fieldset class="mt-4">
            <legend class="mb-1">{T.group.presence}</legend>
            {#each SCREEN_CHOICES as c (c.value)}
              <label class="flex items-center gap-2.5 py-1.25">
                <input type="radio" name="screen" value={c.value} checked={view.group.screen === c.value} disabled={busy} onchange={() => setScreen(c.value)} />
                {c.label}
              </label>
            {/each}
            <p class="mt-1 text-sm text-secondary">{T.group.presence_note}</p>
          </fieldset>
        </section>


        {#if manages}
          <section class="card card-panel">
            <form class="grid gap-1.25" onsubmit={saveName}>
              <label for="rn">{T.group.name}</label>
              <div class="flex gap-2">
                <input id="rn" type="text" bind:value={rename} maxlength="40" required />
                <button class="btn" disabled={busy} type="submit">{T.group.rename}</button>
              </div>
            </form>
          </section>
        {/if}

        <section class="flex flex-wrap justify-end gap-2">
          <button class="btn" disabled={busy} onclick={leave}><Icon name="door" /> {T.group.leave}</button>
          {#if view.group.kind === "web" && view.group.isOwner}
            <button class="btn btn-danger" disabled={busy} onclick={destroy}><Icon name="trash" /> {T.group.delete}</button>
          {/if}
        </section>
      </div>
    </div>
    {/if}
  {:else if !error}
    <Loading text={T.loading.group} tall />
  {/if}
</main>

{#snippet freshLink(intro: string, label: string, url: string)}
  <div class="mt-3 grid gap-2 rounded-sm border border-dashed border-axis bg-surface-1 p-3">
    <p class="m-0">{intro}</p>
    <input class="w-full" type="text" readonly value={url} onfocus={(e) => e.currentTarget.select()} aria-label={label} />
    <div class="flex gap-2 *:flex-1">
      <button class="btn" onclick={() => copy(url)}><Icon name={copied ? "check" : "copy"} /> {copied ? T.group.copied : T.group.copy}</button>
      <a class="btn" href={url} target="_blank" rel="noopener"><Icon name="external-link" /> {T.group.new_tab}</a>
    </div>
  </div>
{/snippet}
