<script lang="ts">
  import FloatChart from "#lib/FloatChart.svelte";
  import { largeTitle } from "#lib/pagetitle.svelte.ts";
  import { ask } from "#lib/confirm.svelte.ts";
  import ErrorToast from "#lib/ErrorToast.svelte";
  import { goto } from "$app/navigation";
  import { page } from "$app/state";
  import { onRefresh } from "#lib/refresh.svelte.ts";
  import { onMount } from "svelte";
  import { flip } from "svelte/animate";
  import { backOut } from "svelte/easing";
  import { fly } from "svelte/transition";
  import type { AssignableRole, BoardRow, GroupJoinPreview, GroupRole, GroupSummary, GroupView, ScreenPresence } from "../../../../../shared/api.ts";
  import { api, ApiError, errorText } from "#lib/api.ts";
  import { cached, forget, keep } from "#lib/cache.ts";
  import { canCast, castPage } from "#lib/cast.ts";
  import Chart from "#lib/Chart.svelte";
  import CountTo from "#lib/CountTo.svelte";
  import ShareChart from "#lib/ShareChart.svelte";
  import GroupAvatar from "#lib/GroupAvatar.svelte";
  import Icon from "#lib/Icon.svelte";
  import { hold } from "#lib/hold.ts";
  import QrCode from "#lib/QrCode.svelte";
  import { clock, dayClock, decimal1, permille } from "#lib/format.ts";
  import { REORDER_MS, reducedMotion } from "#lib/motion.ts";
  import { session } from "#lib/session.svelte.ts";
  import { canSendPrepared, postEvent, sendPreparedMessage, supports } from "#lib/miniapp.ts";

  const KIND_LABEL = { telegram: "Telegram-ryhmä", discord: "Discord-palvelin", web: "Verkkoryhmä" } as const;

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

  // Pulled down in the app (#lib/PullToRefresh.svelte): the group as it is now, and the live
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
      error = "Liittyminen ei onnistunut. Kokeile hetken päästä uudelleen.";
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
      error = "Kopiointi ei onnistunut. Valitse linkki ja kopioi se käsin.";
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
  const JAM_LENGTHS = [
    { label: "Aamuun asti", hours: () => untilMorning() },
    { label: "3 tuntia", hours: () => 3 },
    { label: "Vuorokauden", hours: () => 24 },
    { label: "Viikon", hours: () => 7 * 24 },
  ];
  let jamLength = $state(0);
  const jamUrl = $derived(view?.jam ? `${origin()}/liity/${view.jam.code}` : "");
  const jamText = $derived(view ? `Liity ryhmään ${view.group.name} Bläkkiskilissä: ${jamUrl}` : "");
  const canShare = typeof navigator !== "undefined" && "share" in navigator;
  // Without the device's share sheet (desktop browsers, Android's webview), "Jaa" offers these.
  const shareTargets = $derived([
    { label: "WhatsApp", href: `https://wa.me/?text=${encodeURIComponent(jamText)}` },
    { label: "Sähköposti", href: `mailto:?${new URLSearchParams({ subject: `Liity ryhmään ${view?.group.name ?? ""}`, body: jamText }).toString().replaceAll("+", "%20")}` },
    { label: "Tekstiviesti", href: `sms:?&body=${encodeURIComponent(jamText)}` },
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
    postEvent("web_app_open_tg_link", { path_full: `/share/url?${new URLSearchParams({ url: jamUrl, text: `Liity ryhmään ${view?.group.name ?? ""} Bläkkiskilissä` })}` });
  }

  const startJam = () => run(async () => (view = await api.startJam(id, JAM_LENGTHS[jamLength]!.hours())));
  const endJam = async () => {
    if (!(await ask({ text: "Perutaanko pikakutsu? Linkillä ei voi enää liittyä. Jo liittyneet pysyvät ryhmässä.", ok: "Peru pikakutsu", danger: true }))) return;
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
  const SCREEN_CHOICES: { value: ScreenPresence; label: string }[] = [
    { value: "name", label: "Nimellä" },
    { value: "anonymous", label: "Nimettömänä (Nimetön 1, 2, …)" },
    { value: "absent", label: "En lainkaan" },
  ];
  const SCREEN_TAGS: Record<ScreenPresence, string | null> = { name: null, anonymous: "nimetön näytöillä", absent: "ei näytöillä" };
  const remove = async (ref: string, name: string) => {
    if (!(await ask({ text: `Poistetaanko ${name} ryhmästä?`, ok: "Poista ryhmästä", danger: true }))) return;
    return run(async () => {
      await api.removeMember(id, ref);
      editing = null;
      view = await api.group(id);
    });
  };

  // ---------- Roles (web groups) ----------
  const ROLE_TAGS: Record<GroupRole, string | null> = { owner: "perustaja", admin: "ylläpitäjä", inviter: "kutsuja", member: null };
  const ROLE_CHOICES: { value: AssignableRole; label: string; hint: string }[] = [
    { value: "member", label: "Jäsen", hint: "näkee ryhmän" },
    { value: "inviter", label: "Kutsuja", hint: "voi luoda pikakutsuja ja näyttölinkkejä" },
    { value: "admin", label: "Ylläpitäjä", hint: "voi myös nimetä ryhmän, poistaa jäseniä ja antaa kutsujan roolin" },
  ];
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
    if (!(await ask({ text: "Poistutaanko ryhmästä?", ok: "Poistu", danger: true }))) return;
    if (await run(() => api.leaveGroup(id))) gone();
  };
  const destroy = async () => {
    if (!(await ask({ text: "Poistetaanko ryhmä kaikilta? Tätä ei voi perua.", ok: "Poista ryhmä", danger: true }))) return;
    if (await run(() => api.deleteGroup(id))) gone();
  };
</script>

<svelte:head><title>{view?.group.name ?? "Ryhmä"} · Bläkkiskili</title></svelte:head>

<main class="page">
  <nav class="mb-3.5 flex items-center gap-1.5 text-base text-secondary" aria-label="Murupolku">
    <a class="inline-flex items-center gap-1.25 text-inherit no-underline hover:text-fg hover:underline" href="/groups"><Icon name="users" /> Ryhmät</a>
    {#if view || listed}<Icon name="chevron-right" /><span class="text-fg" aria-current="page">{(view?.group ?? listed)?.name}</span>{/if}
  </nav>
  {#if error}<ErrorToast message={error} />{/if}

  {#if offer}
    <section class="card card-panel mx-auto mt-6 max-w-[30rem] text-center">
      <div class="mx-auto mb-3 w-fit"><GroupAvatar group={offer} large /></div>
      <p class="m-0 text-secondary">{KIND_LABEL[offer.kind]}</p>
      <h1 class="my-1.5 wrap-anywhere">{offer.name ?? KIND_LABEL[offer.kind]}</h1>
      <p class="mt-3 mb-4 text-sm text-secondary">
        {offer.kind === "telegram" ? "Telegram" : "Discord"} kertoo, että olet tässä ryhmässä, mutta et ole vielä liittynyt siihen Bläkkiskilissä. Liittyneenä näette toistenne promillearviot ja juotujen annosten määrät.
      </p>
      <button class="btn btn-primary w-full justify-center" disabled={busy} onclick={joinHere}><Icon name="plus" /> Liity ryhmään</button>
    </section>
  {:else if notFound}
    <section class="card mx-auto mt-6 max-w-[30rem]">
      <h1>Ryhmää ei löytynyt</h1>
      <p class="text-secondary">
        Ryhmää ei ole, et ole kirjautunut tilille, jolla pääsisit siihen, tai siihen ei voi liittyä tältä sivulta. Telegram-ryhmään ja Discord-palvelimelle liitytään sanomalla ryhmässä <code>/moro</code>.
      </p>
      <a class="btn" href="/groups">Omiin ryhmiin</a>
    </section>
  {:else if view || listed}
    {@const group = view?.group ?? listed!}
    <div class={["mb-5 flex items-center gap-3.5", !kept && !listed && "animate-fade-in"]}>
      {#if group.photo}<GroupAvatar {group} large />{/if}
      <div class="min-w-0">
        <h1 class="w-fit" data-morph="name" data-morph-key={id} use:largeTitle={group.name}>{group.name}</h1>
        <p class="mt-1.5 mb-0 text-lg text-secondary">{group.memberCount} jäsentä · {KIND_LABEL[group.kind]}{#if view} · päivittyy automaattisesti ({clock(view.now)}){/if}</p>
      </div>
    </div>

    {#if !view}
      {#if !error}<p class="animate-fade-in-late text-secondary">Ladataan…</p>{/if}
    {:else}
    <div class={["grid items-start gap-4 min-[62rem]:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] min-[62rem]:gap-6", !kept && "animate-fade-in"]}>
      <div class="grid min-w-0 gap-4">
        <section class="card" aria-label="Ryhmän promillekuvaaja">
          {#if view.chart.lines.length}
            <Chart data={view.chart} animate />
            {#if !session.miniApp || canSendPrepared()}
              <div class="mt-1 flex flex-wrap justify-end gap-1">
                {#if !session.miniApp}<FloatChart data={view.chart} title={view.group.name} />{/if}
                <ShareChart url="/api/groups/{id}/chart.png" title={view.group.name} />
              </div>
            {/if}
          {:else}
            <p class="text-secondary">Kukaan ei ole juonut viimeisen vuorokauden aikana.</p>
          {/if}
        </section>

        <section class="card">
          <h2>Jäsenet</h2>
          {#if view.members.length > MEMBERS_SHOWN + 2}
            <input class="mb-2" type="search" bind:value={query} placeholder="Hae jäsentä" aria-label="Hae jäsentä" />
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
                  >{m.name}{#if m.isMe} <span class={tag}>sinä</span>{/if}{#if ROLE_TAGS[m.role]} <span class={tag}>{ROLE_TAGS[m.role]}</span>{/if}{#if m.isMe && SCREEN_TAGS[view.group.screen]}
                    <span class={tag}>{SCREEN_TAGS[view.group.screen]}</span>{/if}</span
                >
                <span class="text-right font-bold whitespace-nowrap tabular-nums"><CountTo value={m.permille} format={permille} />‰</span>
                <span class="text-right whitespace-nowrap text-secondary tabular-nums">{decimal1(m.standardDrinks12h)} ann. / 12 h</span>
                {#if canEdit(m)}
                  <button
                    class="btn btn-ghost btn-sm btn-icon"
                    disabled={busy}
                    onclick={() => (editing = editing === m.ref ? null : m.ref)}
                    aria-expanded={editing === m.ref}
                    aria-label="Muokkaa jäsentä {m.name}"
                    title="Rooli ja poistaminen"><Icon name="edit" /></button
                  >
                {:else}
                  <span></span>
                {/if}
                {#if editing === m.ref && canEdit(m)}
                  <div class="col-span-full flex flex-wrap items-end gap-3 rounded-sm bg-surface-1 p-3">
                    <label class="grid min-w-[12rem] flex-1 gap-1.25">Rooli
                      <select value={m.role} disabled={busy} onchange={(e) => setRole(m.ref, e.currentTarget.value as AssignableRole)}>
                        {#each roleChoices as c (c.value)}<option value={c.value}>{c.label} – {c.hint}</option>{/each}
                      </select>
                    </label>
                    <button class="btn btn-danger btn-sm" disabled={busy} onclick={() => remove(m.ref, m.name)}><Icon name="trash" /> Poista ryhmästä</button>
                  </div>
                {/if}
              </li>
            {/each}
          </ul>
          {#if query.trim() && !shownMembers.length}
            <p class="text-secondary">Ei hakutuloksia.</p>
          {/if}
          {#if !query.trim() && view.members.length > MEMBERS_SHOWN + 2}
            <button class="btn btn-ghost btn-sm mt-2" onclick={() => (allMembers = !allMembers)}>
              {allMembers ? "Näytä vähemmän" : `Näytä kaikki (${view.members.length})`}
            </button>
          {/if}
        </section>
      </div>

      <div class="grid min-w-0 gap-4">
        {#if view.group.kind === "web"}
          <section class="card card-panel">
            <h2 class="flex items-center gap-2"><Icon name="link" /> Pikakutsu</h2>
            {#if !view.canInvite}
              <p class="text-secondary">Pikakutsuja voivat luoda ryhmän perustaja, ylläpitäjät ja kutsujat. Pyydä heiltä linkki, jos haluat kutsua jonkun.</p>
            {:else if view.jam}
              <p class="text-secondary">
                Linkillä tai QR-koodilla pääsee ryhmään (tunnuksen voi luoda samalla). {view.jam.startedBy} loi kutsun, ja se on voimassa {dayClock(view.jam.expiresAt, view.now)} asti.
              </p>
              <div class="mx-auto my-4 max-w-[15rem]"><QrCode text={jamUrl} label="QR-koodi ryhmään liittymiseen" /></div>
              <div class="flex gap-2">
                <input type="text" readonly value={jamUrl} onfocus={(e) => e.currentTarget.select()} aria-label="Kutsulinkki" />
                <button class="btn" onclick={() => copy(jamUrl)}><Icon name={copied ? "check" : "copy"} /> {copied ? "Kopioitu" : "Kopioi"}</button>
              </div>
              <div class="mt-3 flex flex-wrap gap-2">
                {#if session.miniApp}<button class="btn btn-primary" onclick={shareToTelegram}><Icon name="send" /> Jaa Telegramiin</button>{/if}
                {#if canShare}
                  <button class={["btn", !session.miniApp && "btn-primary"]} onclick={shareJam}><Icon name="send" /> Jaa</button>
                {:else}
                  <details class="relative">
                    <summary class={["btn list-none [&::-webkit-details-marker]:hidden", !session.miniApp && "btn-primary"]}><Icon name="send" /> Jaa</summary>
                    <div class="card absolute left-0 z-10 mt-1 grid min-w-[11rem] gap-1 p-1.5">
                      {#each shareTargets as t (t.label)}
                        <a class="btn btn-ghost justify-start" href={t.href} target="_blank" rel="noopener">{t.label}</a>
                      {/each}
                    </div>
                  </details>
                {/if}
                {#if view.jam.canEnd}<button class="btn btn-ghost ml-auto" disabled={busy} onclick={endJam}><Icon name="x" /> Peru kutsu</button>{/if}
              </div>
            {:else}
              <p class="text-secondary">
                Luo pikakutsu, niin saat linkin ja QR-koodin, joilla kaverit pääsevät ryhmään parilla napautuksella (tunnuksen voi luoda samalla). Kutsu päättyy itsestään, ja liittyneet pysyvät ryhmässä.
              </p>
              <div class="mt-3 flex flex-wrap items-end gap-3">
                <label class="grid gap-1.25">Voimassa
                  <select bind:value={jamLength}>
                    {#each JAM_LENGTHS as l, i (l.label)}<option value={i}>{l.label}</option>{/each}
                  </select>
                </label>
                <button class="btn btn-primary" disabled={busy} onclick={startJam}><Icon name="plus" /> Luo pikakutsu</button>
              </div>
            {/if}
          </section>
        {/if}

        <section class="card card-panel">
          <h2 class="flex items-center gap-2"><Icon name="monitor" /> Näytä ruudulla</h2>
          {#if !view.canMakeScreens}
            <p class="text-secondary">
              Ryhmän voi näyttää tv:ssä tai muulla yhteisellä näytöllä näyttölinkillä. Niitä voivat luoda ryhmän perustaja, ylläpitäjät ja kutsujat.
            </p>
          {:else}
            <p class="text-secondary">
              Luo linkki, jonka voi avata ilman kirjautumista esimerkiksi tv:ssä tai muulla yhteisellä näytöllä. Linkin haltija näkee ryhmän jäsenten nimet ja promillet, joten jaa se vain näytölle.
            </p>
            <div class="mt-3 flex flex-wrap items-end gap-3">
              <label class="grid min-w-[9rem] gap-1.25 max-[480px]:flex-[1_1_100%]">Voimassa
                <select bind:value={hours}>
                  <option value="6">6 tuntia</option>
                  <option value="24">24 tuntia</option>
                  <option value="72">3 päivää</option>
                  <option value="168">7 päivää</option>
                </select>
              </label>
              <div class="flex flex-wrap gap-2 max-[480px]:flex-[1_1_100%] max-[480px]:*:flex-[1_1_0]">
                <button class="btn btn-primary" disabled={busy} onclick={makeScreen}><Icon name="link" /> Luo näyttölinkki</button>
                {#if castOffered}
                <button class="btn" disabled={busy} onclick={castNow} title="Luo linkin ja lähettää sen suoraan tv:hen tai muulle näytölle.">
                  <Icon name="cast" /> Lähetä näytölle
                </button>
                {/if}
              </div>
            </div>

            {#if fresh?.kind === "screen"}
              {@render freshLink("Linkki näkyy vain nyt. Kopioi se ja avaa näytöllä:", "Näyttölinkki", fresh.url)}
            {/if}
          {/if}

          {#if view.screens.length}
            <ul class="mt-3">
              {#each view.screens as s (s.ref)}
                <li class="flex items-center justify-between gap-2 border-t border-line py-1.5">
                  <span class="min-w-0 wrap-anywhere">Näyttölinkki · {s.mine ? "oma" : (s.createdBy ?? "entinen jäsen")} · voimassa {dayClock(s.expiresAt, view.now)}</span>
                  {#if s.mine || manages || view.isTelegramAdmin}
                    <button class="btn btn-sm shrink-0" disabled={busy} onclick={() => revokeScreen(s.ref)}>Peru</button>
                  {/if}
                </li>
              {/each}
            </ul>
          {/if}

          <fieldset class="mt-4">
            <legend class="mb-1">Näyn tämän ryhmän näytöillä</legend>
            {#each SCREEN_CHOICES as c (c.value)}
              <label class="flex items-center gap-2.5 py-1.25">
                <input type="radio" name="screen" value={c.value} checked={view.group.screen === c.value} disabled={busy} onchange={() => setScreen(c.value)} />
                {c.label}
              </label>
            {/each}
            <p class="mt-1 text-sm text-secondary">Ryhmän jäsenet näkevät sinut täällä joka tapauksessa. Valinnasta ei kerrota muille.</p>
          </fieldset>
        </section>


        {#if manages}
          <section class="card card-panel">
            <form class="grid gap-1.25" onsubmit={saveName}>
              <label for="rn">Ryhmän nimi</label>
              <div class="flex gap-2">
                <input id="rn" type="text" bind:value={rename} maxlength="40" required />
                <button class="btn" disabled={busy} type="submit">Nimeä uudelleen</button>
              </div>
            </form>
          </section>
        {/if}

        <section class="flex flex-wrap justify-end gap-2">
          <button class="btn" disabled={busy} onclick={leave}><Icon name="door" /> Poistu ryhmästä</button>
          {#if view.group.kind === "web" && view.group.isOwner}
            <button class="btn btn-danger" disabled={busy} onclick={destroy}><Icon name="trash" /> Poista ryhmä</button>
          {/if}
        </section>
      </div>
    </div>
    {/if}
  {:else if !error}
    <p class="animate-fade-in-late text-secondary">Ladataan…</p>
  {/if}
</main>

{#snippet freshLink(intro: string, label: string, url: string)}
  <div class="mt-3 grid gap-2 rounded-sm border border-dashed border-axis bg-surface-1 p-3">
    <p class="m-0">{intro}</p>
    <input class="w-full" type="text" readonly value={url} onfocus={(e) => e.currentTarget.select()} aria-label={label} />
    <div class="flex gap-2 *:flex-1">
      <button class="btn" onclick={() => copy(url)}><Icon name={copied ? "check" : "copy"} /> {copied ? "Kopioitu" : "Kopioi"}</button>
      <a class="btn" href={url} target="_blank" rel="noopener"><Icon name="external-link" /> Avaa uuteen välilehteen</a>
    </div>
  </div>
{/snippet}
