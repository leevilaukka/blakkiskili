<script lang="ts">
  import { noteEstimate } from "#lib/ui/headerestimate.svelte.ts";
  import Loading from "#lib/components/ui/Loading.svelte";
  import FloatChart from "#lib/components/charts/FloatChart.svelte";
  import { largeTitle } from "#lib/ui/pagetitle.svelte.ts";
  import { fill, T } from "#lib/i18n.svelte.ts";
  import { ask } from "#lib/ui/confirm.svelte.ts";
  import ErrorToast from "#lib/components/ui/ErrorToast.svelte";
  import { goto } from "$app/navigation";
  import { page } from "$app/state";
  import { onRefresh } from "#lib/ui/refresh.svelte.ts";
  import { onMount } from "svelte";
  import { flip } from "svelte/animate";
  import { backOut } from "svelte/easing";
  import { fly } from "svelte/transition";
  import type { AssignableRole, BoardRow, GroupJoinPreview, GroupRole, GroupSummary, GroupView, ScreenPresence } from "#shared/api.ts";
  import { MUSIC_PATH } from "#shared/music.ts";
  import { api, ApiError, errorText } from "#lib/api.ts";
  import { cached, forget, keep } from "#lib/cache.ts";
  import { canCast, castPage } from "#lib/screen/cast.ts";
  import Chart from "#lib/components/charts/Chart.svelte";
  import CountTo from "#lib/components/ui/CountTo.svelte";
  import ShareChart from "#lib/components/charts/ShareChart.svelte";
  import GroupAvatar from "#lib/components/groups/GroupAvatar.svelte";
  import Icon from "#lib/components/ui/Icon.svelte";
  import { hold } from "#lib/ui/hold.ts";
  import { follow, type Live } from "#lib/live.ts";
  import ScreenQrSelect from "#lib/components/screen/ScreenQrSelect.svelte";
  import JamCard from "#lib/components/groups/JamCard.svelte";
  import FoldRow from "#lib/components/ui/FoldRow.svelte";
  import EventCard from "#lib/components/groups/EventCard.svelte";
  import NightCard from "#lib/components/groups/NightCard.svelte";
  import NoteCard from "#lib/components/groups/NoteCard.svelte";
  import { dayClock, decimal1, permille } from "#lib/format.ts";
  import { GLIDE_MAX, REORDER_MS, reducedMotion } from "#lib/ui/motion.ts";
  import { PEOPLE_SHOWN, shortlist } from "#lib/ui/shortlist.ts";
  import { session } from "#lib/session.svelte.ts";
  import { homeCardYear } from "#lib/year/year.ts";
  import { canSendPrepared } from "#lib/app/miniapp.ts";


  const id = page.params.id!;
  // Back on the page: the group as last seen at once, until the stream's first update replaces it.
  const viewKey = `group:${id}`;
  const kept = cached<GroupView>(viewKey);
  // Raw: it is only ever replaced whole, and a deep $state would wrap every point of a big group's chart.
  let view = $state.raw<GroupView | null>(kept ?? null);
  // A first visit from the groups list draws the header (picture, name) at once from the list's own
  // answer, so it glides there from the list (morphKey in +layout.svelte) and only the rest waits.
  const listed = kept ? undefined : cached<GroupSummary[]>("groups")?.find((g) => g.id === id);
  // (A first visit fades the page in when it arrives; a kept one is there from the start.)
  $effect(() => {
    if (view) keep(viewKey, view);
  });
  let error = $state("");
  let busy = $state(false);
  let rename = $state(kept?.group.name ?? "");
  let hours = $state<"6" | "24" | "72" | "168">("24");
  /** Links are only shown right after they are made: the server keeps just a hash. */
  let fresh = $state<{ kind: "invite" | "screen"; url: string } | null>(null);
  let copied = $state(false);
  /** Large groups: only the top of the list until asked, and a name filter. */
  let allMembers = $state(false);
  let query = $state("");
  const shownMembers = $derived.by(() => {
    const all = view?.members ?? [];
    const q = query.trim().toLocaleLowerCase("fi");
    if (q) return all.filter((m) => m.name.toLocaleLowerCase("fi").includes(q));
    return allMembers ? all : shortlist(all, (m) => m.isMe);
  });

  // Someone joining (a pikakutsu, the stream says so) drops into the list with a bounce and the
  // rows slide to their places; a search just filters, at once.
  const manyRows = $derived(shownMembers.length > GLIDE_MAX);
  const rowMs = () => (manyRows || reducedMotion() || query.trim() ? 0 : REORDER_MS);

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
  let live: Live | null = null;

  function connect() {
    live?.stop();
    live = follow<GroupView>(`/api/groups/${id}/events?chart=moves`, {
      ask: () => api.group(id),
      update(next) {
        view = next;
        const mine = next.members.find((m) => m.isMe);
        if (mine) noteEstimate(mine.permille); // the header's says the same as the list
        rename ||= next.group.name;
        error = "";
      },
      // Deleted, or you were removed: back to the list.
      end() {
        forget(viewKey);
        forget("groups");
        goto("/groups", { replaceState: true });
      },
      async gone(e) {
        if (e instanceof ApiError && e.status === 401) {
          session.me = null;
          return;
        }
        forget(viewKey);
        // Never in it (a QR code or link from a screen): Telegram or Discord says first whether they are in the chat or server, and only then is anything shown.
        if (view) return goto("/groups", { replaceState: true });
        try {
          offer = await api.groupJoinPreview(id);
        } catch {
          notFound = true; // not in it, or it couldn't be found out: the same
        }
      },
      lost(e) {
        if (e && !view) error = errorText(e);
      },
    });
  }

  // Pulled down in the app (#lib/components/layout/PullToRefresh.svelte): the group as it is now, and the live
  // stream again if it had stopped.
  $effect(() =>
    onRefresh(async () => {
      try {
        view = await api.group(id);
        error = "";
      } catch (e) {
        error = errorText(e);
      }
      live?.retry();
    }),
  );
  onMount(() => {
    canCast().then((can) => (castOffered = can));
    connect();
    return () => live?.stop();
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

  /** The group's year review is offered when the home page offers one's own: January 1-14, the year that just ended. */
  const reviewYear = homeCardYear(new Date());

  /** A finished event's recap is linked at the top for a week; after that only the event's row has it. */
  const RECAP_SHOWN_MS = 7 * 24 * 3_600_000;
  const recapFresh = $derived(!!view?.event && view.now >= view.event.to && view.now < view.event.to + RECAP_SHOWN_MS);
  /** A regular member of a web group can only read that others make screen links: that is a row. */
  const screenCard = $derived(!!view && (view.canMakeScreens || view.screens.length > 0));

  /** A web group with nobody else in it yet: inviting comes first. Settled once a visit, so the QR code being shown stays when the first friend joins. */
  let inviteFirst = $state<boolean>();
  $effect.pre(() => {
    if (view && inviteFirst === undefined) inviteFirst = view.group.kind === "web" && view.group.memberCount === 1 && view.canInvite;
  });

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

  /** The pikakutsu whose QR code a new screen shows ("": the group's page), while it goes. */
  let screenJam = $state("");
  const shownJam = $derived(view?.jams.some((j) => j.ref === screenJam) ? screenJam : undefined);
  /** The closed options' word of the QR code a new screen shows. */
  const shownQr = $derived.by(() => {
    const jam = view?.jams.find((j) => j.ref === shownJam);
    return fill(T.group.screen_qr_now, { what: jam ? (jam.name ?? T.group.jam_unnamed) : T.group.screen_qr_now_page });
  });
  const makeScreen = () =>
    run(async () => {
      const r = await api.createGroupScreen(id, { hours: Number(hours), invite: shownJam });
      fresh = { kind: "screen", url: `${origin()}/screen#t=${r.token}` };
      view = await api.group(id);
    });
  /** Makes a screen link and goes to send it to a display; the link is not shown, and ends with the cast. */
  const castNow = () =>
    run(async () => {
      const r = await api.createGroupScreen(id, { hours: Number(hours), cast: true, invite: shownJam });
      location.assign(castPage(r.token, { once: true, qr: !!shownJam })); // a full page load: only that page may load Google's SDK
    });
  /** The Spotify test: makes a screen link and opens it with the player. A full page load, which brings that page's own policy. */
  const musicNow = () =>
    run(async () => {
      const r = await api.createGroupScreen(id, { hours: Number(hours), invite: shownJam });
      location.assign(`${MUSIC_PATH}#t=${r.token}`);
    });
  /** Changes the QR code of a screen, also one that is on. */
  const setScreenInvite = (ref: string, invite: string | null) => run(async () => (view = await api.setScreenInvite(id, ref, invite)));
  // The controls of a screen that is on: their code and texts load with the first press.
  let ScreenRemote = $state.raw<typeof import("#lib/components/screen/ScreenRemote.svelte").default>();
  let controlled = $state<string | null>(null);
  let controlling = $state(false);
  /** Gone when the link is revoked or expires, which takes the sheet away. */
  const controlledLink = $derived(view?.screens.find((s) => s.ref === controlled));
  const control = async (ref: string) => {
    try {
      ScreenRemote ??= (await import("#lib/components/screen/ScreenRemote.svelte")).default;
    } catch (e) {
      error = errorText(e);
      return;
    }
    controlled = ref;
    controlling = true;
  };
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
  /** How many pikakutsut would end with this member leaving or no longer inviting (0 to a viewer who isn't shown them). */
  const jamsOf = (ref: string | undefined) => (ref ? (view?.jams.filter((j) => j.startedByRef === ref).length ?? 0) : 0);
  const remove = async (ref: string, name: string) => {
    const n = jamsOf(ref);
    const others = (view?.jams.length ?? 0) > n;
    if (!(await ask({ text: `${fill(T.group.remove_ask, { name })}${n ? ` ${T.group.their_jams(n)}` : ""}${others ? ` ${T.group.other_jams}` : ""}`, ok: T.group.remove_member, danger: true }))) return;
    return run(async () => {
      await api.removeMember(id, ref);
      editing = null;
      view = await api.group(id);
    });
  };

  // ---------- Roles (web groups) ----------
  const ROLE_TAGS = $derived<Record<GroupRole, string | null>>({ ...T.group.role_tags, member: null });
  const ROLE_CHOICES = $derived((["member", "inviter", "admin"] as const).map((value: AssignableRole) => ({ value, ...T.group.roles[value], ...(value === "admin" && view?.events && { hint: T.group.admin_hint_events }) })));
  /** The owner or an admin of a web group. */
  const manages = $derived(view?.group.kind === "web" && (view.group.role === "owner" || view.group.role === "admin"));
  /** The owner manages everyone else; an admin manages members and inviters. */
  const canEdit = (m: BoardRow) =>
    !m.isMe && view?.group.kind === "web" && (view.group.role === "owner" || (view.group.role === "admin" && (m.role === "member" || m.role === "inviter")));
  /** An admin can't appoint admins. */
  const roleChoices = $derived(view?.group.role === "owner" ? ROLE_CHOICES : ROLE_CHOICES.filter((c) => c.value !== "admin"));
  /** The member whose role and removal are open. */
  let editing = $state<string | null>(null);
  const setRole = async (m: BoardRow, select: HTMLSelectElement) => {
    const role = select.value as AssignableRole;
    const n = role === "member" ? jamsOf(m.ref) : 0;
    const go = !n || (await ask({ text: `${fill(T.group.role_ask, { name: m.name })} ${T.group.their_jams(n)}`, ok: T.group.role_ok, danger: true }));
    if (!go || !(await run(async () => (view = await api.setMemberRole(id, m.ref, role))))) select.value = m.role;
  };
  /** Out of the group: neither it nor the list as kept shows it again. */
  function gone() {
    forget(viewKey);
    forget("groups");
    goto("/groups");
  }

  const leave = async () => {
    const n = jamsOf(view?.members.find((m) => m.isMe)?.ref);
    if (!(await ask({ text: `${T.group.leave_ask}${n ? ` ${T.group.my_jams(n)}` : ""}`, ok: T.group.leave_ok, danger: true }))) return;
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
    <nav class="flex items-center gap-1.5 text-base text-on-header/80" aria-label={T.group.breadcrumb}>
      <a class="inline-flex items-center gap-1.25 text-inherit no-underline hover:text-on-header hover:underline" href="/groups"><Icon name="users" /> {T.groups.title}</a>
      {#if view || listed}<Icon name="chevron-right" /><span class="text-on-header" aria-current="page">{(view?.group ?? listed)?.name}</span>{/if}
    </nav>
    {#if !offer && !notFound && (view || listed)}
      {@const group = view?.group ?? listed!}
      <div class={["mt-3.5 flex items-center gap-3.5", !kept && !listed && "animate-fade-in"]}>
        {#if group.photo}<GroupAvatar {group} large />{/if}
        <div class="min-w-0">
          <h1 class="w-fit" data-morph="name" data-morph-key={id} use:largeTitle={group.name}>{group.name}</h1>
          <p class="mt-1.5 mb-0 text-lg text-on-header/80">{T.groups.members(group.memberCount)} · {T.group.kinds[group.kind]}</p>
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
    <!-- Phones: what is going on first, the tools last. Wide: the first and last part share the right column. -->
    <div class={["grid items-start gap-4 min-[62rem]:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] min-[62rem]:grid-rows-[auto_1fr] min-[62rem]:gap-x-6", !kept && "animate-fade-in"]}>
      {#if recapFresh || view.note || inviteFirst}
        <div class="grid min-w-0 gap-4 min-[62rem]:col-start-2">
          {#if view.note}<NoteCard {view} {manages} onview={(next) => (view = next)} />{/if}
          {#if recapFresh && view.event}
            <a class="card press flex items-center gap-3 text-fg no-underline hover:bg-surface-2" href="/groups/{id}/event">
              <Icon name="star" />
              <span class="min-w-0 flex-1">
                <span class="block font-bold">{T.party.recap_link}</span>
                <span class="block text-sm text-secondary">{dayClock(view.event.from, view.now)} – {dayClock(view.event.to, view.now)}</span>
              </span>
              <Icon name="chevron-right" />
            </a>
          {/if}
          {#if inviteFirst}<JamCard first {view} onview={(next) => (view = next)} />{/if}
        </div>
      {/if}

      <div class="grid min-w-0 gap-4 min-[62rem]:col-start-1 min-[62rem]:row-span-2 min-[62rem]:row-start-1">
        <section class="card" aria-label={T.group.chart}>
          {#if view.chart.lines.length}
            <Chart data={view.chart} animate mine={view.members.find((m) => m.isMe)?.ref} />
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
          {#if view.members.length > PEOPLE_SHOWN + 2}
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
                <span class="text-right font-bold whitespace-nowrap tabular-nums"><CountTo value={m.permille} format={permille} still={manyRows} />‰</span>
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
                      <select value={m.role} disabled={busy} onchange={(e) => setRole(m, e.currentTarget)}>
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
          {#if !query.trim() && view.members.length > PEOPLE_SHOWN + 2}
            <button class="btn btn-ghost btn-sm mt-2" onclick={() => (allMembers = !allMembers)}>
              {allMembers ? T.group.show_less : fill(T.group.show_all, { n: view.members.length })}
            </button>
          {/if}
        </section>
      </div>

      <div class="grid min-w-0 gap-4 min-[62rem]:col-start-2">
        {#if reviewYear && view.group.memberCount >= 3}
          <a class="card press flex items-center gap-3 text-fg no-underline hover:bg-surface-2" href="/groups/{id}/year?y={reviewYear}">
            <span class="text-2xl leading-none" aria-hidden="true">🎉</span>
            <span class="min-w-0 flex-1">
              <span class="block font-bold">{fill(T.year.group.link, { year: reviewYear })}</span>
              <span class="block text-sm text-secondary">{T.year.group.link_text}</span>
            </span>
            <Icon name="chevron-right" />
          </a>
        {/if}

        {#if screenCard}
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
              <div class="mt-3 flex flex-wrap gap-2 max-[480px]:*:flex-[1_1_0]">
                <button class={["btn", !inviteFirst && "btn-primary"]} disabled={busy} onclick={makeScreen}><Icon name="link" /> {T.group.make_screen}</button>
                {#if castOffered}
                <button class="btn" disabled={busy} onclick={castNow} title={T.group.cast_title}>
                  <Icon name="cast" /> {T.group.cast}
                </button>
                {/if}
                {#if session.me?.music}
                  <button class="btn" disabled={busy} onclick={musicNow}><Icon name="volume" /> {T.group.screen_music}</button>
                {/if}
              </div>
              <!-- rarely changed: said on one line, which opens to the choices -->
              <details class="mt-3">
                <summary class="cursor-pointer text-sm text-secondary">{T.group.valid}: {T.group.screen_lengths[hours]}{#if view.jams.length}{" · "}{shownQr}{/if}</summary>
                <div class="mt-3 flex flex-wrap items-end gap-3">
                  <label class="grid min-w-[9rem] gap-1.25 max-[480px]:flex-[1_1_100%]">{T.group.valid}
                    <select bind:value={hours}>
                      {#each ["6", "24", "72", "168"] as const as h (h)}<option value={h}>{T.group.screen_lengths[h]}</option>{/each}
                    </select>
                  </label>
                  {#if view.jams.length}
                    <label class="grid min-w-0 flex-[1_1_14rem] grid-cols-[minmax(0,1fr)] gap-1.25">{T.group.screen_qr}
                      <ScreenQrSelect jams={view.jams} value={shownJam ?? null} onpick={(ref) => (screenJam = ref ?? "")} />
                    </label>
                  {/if}

                </div>
                {#if view.canInvite && !view.jams.length}<p class="mt-2 mb-0 text-sm text-secondary">{T.group.screen_qr_none}</p>{/if}
              </details>
              {#if shownJam}<p class="mt-2 mb-0 text-sm text-secondary">{T.group.screen_qr_note}</p>{/if}
              {#if fresh?.kind === "screen"}
                {@render freshLink(T.group.fresh_intro, T.group.screen_link, fresh.url)}
              {/if}
            {/if}

            {#if view.screens.length}
              <ul class="mt-3">
                {#each view.screens as s (s.ref)}
                  <li class="flex flex-wrap items-center justify-between gap-2 border-t border-line py-1.5">
                    <span class="min-w-0 flex-1 wrap-anywhere">{fill(s.cast ? T.group.screen_item_cast : T.group.screen_item, { who: s.mine ? T.group.own : (s.createdBy ?? T.group.former_member), until: dayClock(s.expiresAt, view.now) })}</span>
                    {#if (s.mine || manages) && !s.cast}
                      <button class="btn btn-sm shrink-0" aria-haspopup="dialog" onclick={() => control(s.ref)}>{T.group.screen_control}</button>
                    {/if}
                    {#if s.mine || manages || view.isTelegramAdmin}
                      <button class="btn btn-sm shrink-0" disabled={busy} onclick={() => revokeScreen(s.ref)}>{T.group.revoke}</button>
                    {/if}
                    {#if view.canInvite && view.jams.length && (s.mine || manages)}
                      <!-- the screen changes at once -->
                      <ScreenQrSelect class="basis-full" label={T.group.screen_qr} jams={view.jams} value={s.invite} onpick={(ref) => setScreenInvite(s.ref, ref)} disabled={busy} />
                    {/if}
                  </li>
                {/each}
              </ul>
            {/if}
          </section>
        {/if}

        <NightCard group={id} />

        <ul class="card p-0">
          {#if view.group.kind === "web"}
            {#if !view.note}<NoteCard {view} {manages} onview={(next) => (view = next)} />{/if}
            {#if view.events}<EventCard {view} {manages} onview={(next) => (view = next)} />{/if}
            {#if !inviteFirst}<JamCard {view} onview={(next) => (view = next)} />{/if}
          {/if}
          {#if !screenCard}
            <FoldRow icon="monitor" title={T.group.screen} status={T.group.screen_makers}><p class="m-0 text-secondary">{T.group.screen_not_allowed}</p></FoldRow>
          {/if}
          <FoldRow icon="user" title={T.group.presence} status={T.group.presences[view.group.screen]}>
            <fieldset class="m-0">
              <legend class="sr-only">{T.group.presence}</legend>
              {#each SCREEN_CHOICES as c (c.value)}
                <label class="flex items-center gap-2.5 py-1.25">
                  <input type="radio" name="screen" value={c.value} checked={view.group.screen === c.value} disabled={busy} onchange={() => setScreen(c.value)} />
                  {c.label}
                </label>
              {/each}
              <p class="mt-1 text-sm text-secondary">{T.group.presence_note}</p>
            </fieldset>
          </FoldRow>
          <FoldRow icon="settings" title={T.group.settings} status={T.group.settings_hints[view.group.isOwner ? "owner" : manages ? "admin" : "member"]}>
            {#if manages}
              <form class="grid gap-1.25" onsubmit={saveName}>
                <label for="rn">{T.group.name}</label>
                <div class="flex gap-2">
                  <input id="rn" type="text" bind:value={rename} maxlength="40" required />
                  <button class="btn" disabled={busy} type="submit">{T.group.rename}</button>
                </div>
              </form>
            {/if}
            <div class={["flex flex-wrap gap-2", manages && "mt-4"]}>
              <button class="btn" disabled={busy} onclick={leave}><Icon name="door" /> {T.group.leave}</button>
              {#if view.group.kind === "web" && view.group.isOwner}
                <button class="btn btn-danger" disabled={busy} onclick={destroy}><Icon name="trash" /> {T.group.delete}</button>
              {/if}
            </div>
          </FoldRow>
        </ul>
      </div>
    </div>
    {/if}
  {:else if !error}
    <Loading text={T.loading.group} tall />
  {/if}
</main>

{#if ScreenRemote && controlledLink}
  <ScreenRemote open={controlling} group={id} link={controlledLink} onview={(next) => (view = next)} ondismiss={() => (controlling = false)} />
{/if}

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
