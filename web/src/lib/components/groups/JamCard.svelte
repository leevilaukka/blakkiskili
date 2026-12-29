<script lang="ts">
  // The group page's row of a web group's pikakutsut (jams): the ones going, each opening to its QR code, link and ways to
  // pass it on, and the form for a new one. Several can go at once, so each may have a name.
  import type { GroupView, JamInfo } from "#shared/api.ts";
  import { api, errorText } from "#lib/api.ts";
  import { ask } from "#lib/ui/confirm.svelte.ts";
  import ErrorToast from "#lib/components/ui/ErrorToast.svelte";
  import FoldRow from "#lib/components/ui/FoldRow.svelte";
  import Icon from "#lib/components/ui/Icon.svelte";
  import JamBig from "#lib/components/groups/JamBig.svelte";
  import JamPrint from "#lib/components/groups/JamPrint.svelte";
  import QrCode from "#lib/components/ui/QrCode.svelte";
  import { saveBlob } from "#lib/app/download.ts";
  import { dayClock } from "#lib/format.ts";
  import { fill, T } from "#lib/i18n.svelte.ts";
  import { postEvent, sendPreparedMessage, supports } from "#lib/app/miniapp.ts";
  import { session } from "#lib/session.svelte.ts";
  import { fieldOf } from "#lib/ui/timefield.ts";

  /** `first`: a new group with nobody else in it yet: an open card at the top of the page, asking only how long. */
  let { view, onview, first = false }: { view: GroupView; onview: (view: GroupView) => void; first?: boolean } = $props();
  const id = $derived(view.group.id);

  let busy = $state(false);
  let error = $state("");
  let copied = $state(false);
  /** The open invite; until one is chosen, the only one there is. */
  let chosen = $state<string | null | undefined>(undefined);
  const open = $derived(chosen === undefined ? (view.jams.length === 1 ? view.jams[0]!.ref : null) : chosen);
  let adding = $state(false);
  /** Whose name and end are open to change. */
  let editing = $state<string | null>(null);
  /** Whose code is over the whole window, and whose is on its way to the printer. */
  let big = $state<string | null>(null);
  let printing = $state<string | null>(null);

  async function run(action: () => Promise<unknown>) {
    busy = true;
    error = "";
    try {
      await action();
    } catch (e) {
      error = errorText(e);
    } finally {
      busy = false;
    }
  }

  /** The viewer may take over the invites others started: the owner or an admin. */
  const manages = $derived(view.group.role === "owner" || view.group.role === "admin");
  const me = $derived(view.members.find((m) => m.isMe)?.ref);
  /** How many more fit in the group; worth saying once it is nearly full. */
  const room = $derived(view.memberLimit === null ? Infinity : Math.max(0, view.memberLimit - view.group.memberCount));
  const nearlyFull = $derived(view.memberLimit !== null && room <= view.memberLimit * 0.1);

  const roomText = $derived(room === 0 ? fill(T.group.jam_full, { n: view.group.memberCount }) : T.group.jam_room(room));
  /** The closed row: how many are going, and that the group is nearly full. */
  const status = $derived(view.canInvite ? `${T.group.jam_count(view.jams.length)}${nearlyFull ? `. ${roomText}` : ""}` : T.group.jam_makers);

  // ---------- a new one, or changes to one ----------
  const HOUR = 3_600_000;
  const YEAR_DAYS = 365;
  /** Hours from now until 6 in the morning (the next one, at least an hour away). */
  function untilMorning(): number {
    const d = new Date();
    const morning = new Date(d.getFullYear(), d.getMonth(), d.getDate(), 6);
    if (morning.getTime() - d.getTime() < HOUR) morning.setDate(morning.getDate() + 1);
    return (morning.getTime() - d.getTime()) / HOUR;
  }
  const LENGTHS = ["morning", "h3", "day", "week", "pick", "never"] as const;
  /** `days` from today, on the hour. */
  function fieldTime(days: number, hour: number): string {
    const d = new Date();
    return fieldOf(new Date(d.getFullYear(), d.getMonth(), d.getDate() + days, hour));
  }
  interface Form {
    name: string;
    length: (typeof LENGTHS)[number];
    ends: string;
  }
  const blank = (): Form => ({ name: "", length: "morning", ends: fieldTime(14, 12) });
  let made = $state(blank());
  let changed = $state(blank());

  /** How long the form's invite lasts from now; undefined, with the error shown, when that is over already. */
  function hoursOf(f: Form): number | null | undefined {
    const hours = { morning: untilMorning, h3: () => 3, day: () => 24, week: () => 7 * 24, pick: () => (new Date(f.ends).getTime() - Date.now()) / HOUR, never: () => null }[f.length]();
    if (hours === null || hours > 0) return hours;
    error = T.group.jam_past;
  }

  function create(e: SubmitEvent) {
    e.preventDefault();
    const hours = hoursOf(made);
    if (hours === undefined) return;
    void run(async () => {
      const next = await api.startJam(id, { hours, name: made.name.trim() || undefined });
      onview(next);
      chosen = next.jams[0]?.ref; // the newest first
      adding = false;
      made = blank();
    });
  }

  /** The form as the invite is now: its end is a time of its own, whatever it was chosen by. */
  const formOf = (jam: JamInfo): Form => ({
    name: jam.name ?? "",
    length: jam.expiresAt === null ? "never" : "pick",
    ends: jam.expiresAt === null ? fieldTime(14, 12) : fieldOf(new Date(jam.expiresAt)),
  });
  function edit(jam: JamInfo) {
    changed = formOf(jam);
    editing = jam.ref;
  }
  function save(e: SubmitEvent, jam: JamInfo) {
    e.preventDefault();
    const was = formOf(jam);
    // The end goes along only when it was touched: the field has no seconds, and the server holds
    // a new end to half an hour from now at least.
    const moved = changed.length !== was.length || (changed.length === "pick" && changed.ends !== was.ends);
    const hours = moved ? hoursOf(changed) : undefined;
    if (moved && hours === undefined) return;
    void run(async () => {
      onview(await api.updateJam(id, jam.ref, { ...(moved && { hours }), name: changed.name.trim() }));
      editing = null;
    });
  }
  const takeOver = (jam: JamInfo) => run(async () => onview(await api.updateJam(id, jam.ref, { takeOver: true })));

  async function end(jam: JamInfo) {
    if (!(await ask({ text: T.group.end_ask, ok: T.group.end_ok, danger: true }))) return;
    void run(async () => {
      onview(await api.endJam(id, jam.ref));
      chosen = undefined;
    });
  }

  // ---------- passing one on ----------
  const urlOf = (jam: JamInfo) => `${location.origin}/liity/${jam.code}`;
  const textOf = (jam: JamInfo) => fill(T.group.join_text, { group: view.group.name, url: urlOf(jam) });
  const canShare = typeof navigator !== "undefined" && "share" in navigator;
  // Telegram's webviews can neither print nor save a picture the page made.
  const onPaper = $derived(!session.miniApp);
  const canPrint = $derived(onPaper && typeof window.print === "function");
  // Without the device's share sheet (desktop browsers, Android's webview), "Jaa" offers these.
  const shareTargets = (jam: JamInfo) => [
    { label: "WhatsApp", href: `https://wa.me/?text=${encodeURIComponent(textOf(jam))}` },
    { label: T.group.email, href: `mailto:?${new URLSearchParams({ subject: fill(T.group.join_subject, { group: view.group.name }), body: textOf(jam) }).toString().replaceAll("+", "%20")}` },
    { label: T.group.sms, href: `sms:?&body=${encodeURIComponent(textOf(jam))}` },
  ];

  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      copied = true;
      setTimeout(() => (copied = false), 2000);
    } catch {
      error = T.group.copy_failed;
    }
  }

  // Only in Telegram's Mini App: the bot prepares the invite as a message (the site's invite card
  // as its preview, a button into the app) and Telegram's dialog sends it to a chat the person
  // picks. Clients older than Bot API 8.0, or a failure, get Telegram's share link to the site.
  async function shareToTelegram(jam: JamInfo) {
    if (supports("8.0")) {
      try {
        sendPreparedMessage((await api.prepareJamShare(id, jam.ref)).id);
        return;
      } catch {}
    }
    postEvent("web_app_open_tg_link", { path_full: `/share/url?${new URLSearchParams({ url: urlOf(jam), text: fill(T.group.join_telegram, { group: view.group.name }) })}` });
  }

  async function share(jam: JamInfo) {
    try {
      await navigator.share({ title: view.group.name, text: textOf(jam).replace(`: ${urlOf(jam)}`, ""), url: urlOf(jam) });
    } catch {} // cancelled
  }

  const download = (jam: JamInfo) =>
    run(async () => {
      const { qrPng } = await import("#lib/groups/qrimage.ts");
      const file = `${view.group.name} ${jam.name ?? ""}`.trim().replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-+|-+$/g, "").toLowerCase();
      saveBlob(await qrPng(urlOf(jam)), `qr-${file || "bläkkiskili"}.png`);
    });
</script>

{#if first}
  <section class="card card-panel">
    <h2 class="flex items-center gap-2"><Icon name="link" /> {T.group.jam_first}</h2>
    {@render content()}
  </section>
{:else}
  <FoldRow icon="link" title={T.group.jam} {status}>{@render content()}</FoldRow>
{/if}

{#snippet content()}
  {#if error}<ErrorToast message={error} />{/if}
  {#if !view.canInvite}
    <p class="m-0 text-secondary">{T.group.jam_not_allowed}</p>
  {:else}
    <p class="m-0 text-secondary">{first ? T.group.jam_first_intro : T.group.jam_intro}</p>
    {#if nearlyFull}<p class="notice mt-3 mb-0" role="status">{roomText}</p>{/if}
    {#if view.jams.length}
      <ul class="mt-3 border-b border-line">
        {#each view.jams as jam (jam.ref)}
          {@render invite(jam)}
        {/each}
      </ul>
    {/if}
    {#if view.jams.length && !adding}
      <button class="btn mt-3" onclick={() => (adding = true)}><Icon name="plus" /> {T.group.new_jam}</button>
    {:else}
      <form class="mt-3 grid gap-3" onsubmit={create}>
        {@render fields(made, !first || view.jams.length > 0)}
        <div class="flex flex-wrap gap-2">
          <button class="btn btn-primary" disabled={busy} type="submit"><Icon name="plus" /> {T.group.start_jam}</button>
          {#if view.jams.length}<button class="btn btn-ghost" type="button" onclick={() => (adding = false)}>{T.group.jam_cancel}</button>{/if}
        </div>
      </form>
    {/if}
  {/if}
{/snippet}

{#snippet fields(f: Form, named = true)}
  {#if named}
    <label class="grid gap-1.25">{T.group.jam_name}
      <input type="text" bind:value={f.name} maxlength="40" placeholder={T.group.jam_name_placeholder} autocomplete="off" />
      <span class="text-sm text-secondary">{T.group.jam_name_note}</span>
    </label>
  {/if}
  <div class="flex flex-wrap items-end gap-3">
    <label class="grid min-w-[9rem] gap-1.25">{T.group.valid}
      <select bind:value={f.length}>
        {#each LENGTHS as l (l)}<option value={l}>{T.group.jam_lengths[l]}</option>{/each}
      </select>
    </label>
    {#if f.length === "pick"}
      <label class="grid min-w-0 flex-[1_1_14rem] grid-cols-[minmax(0,1fr)] gap-1.25">{T.group.jam_ends}
        <input class="min-w-0" type="datetime-local" bind:value={f.ends} min={fieldOf(new Date())} max={fieldTime(YEAR_DAYS, 12)} required />
      </label>
    {/if}
  </div>
  {#if f.length === "never"}<p class="m-0 text-sm text-secondary">{T.group.jam_never_note}</p>{/if}
{/snippet}

{#snippet invite(jam: JamInfo)}
  <li class="border-t border-line">
    <button class="press flex w-full items-center gap-3 rounded-sm py-2.5 text-left" aria-expanded={open === jam.ref} onclick={() => (chosen = open === jam.ref ? null : jam.ref)}>
      <span class="grid min-w-0 flex-1">
        <span class="font-bold wrap-anywhere">{jam.name ?? T.group.jam_unnamed}</span>
        <span class="text-sm wrap-anywhere text-secondary">
          {jam.startedBy} · {jam.expiresAt === null ? T.group.jam_open : fill(T.group.jam_until, { until: dayClock(jam.expiresAt, view.now) })} · {T.group.jam_joins(jam.joins)}
        </span>
      </span>
      <span class={["flex transition-transform", open === jam.ref ? "rotate-90" : "rotate-0"]}><Icon name="chevron-right" /></span>
    </button>
    {#if open === jam.ref}
      <div class="animate-fade-in pb-4">
        <div class="mx-auto mt-1 mb-4 max-w-[15rem]"><QrCode text={urlOf(jam)} label={T.group.jam_qr} goat /></div>
        <div class="flex gap-2">
          <input type="text" readonly value={urlOf(jam)} onfocus={(e) => e.currentTarget.select()} aria-label={T.group.invite_link} />
          <button class="btn" onclick={() => copy(urlOf(jam))}><Icon name={copied ? "check" : "copy"} /> {copied ? T.group.copied : T.group.copy}</button>
        </div>
        <div class="mt-3 flex flex-wrap gap-2">
          {#if session.miniApp}<button class="btn btn-primary" onclick={() => shareToTelegram(jam)}><Icon name="send" /> {T.group.share_telegram}</button>{/if}
          {#if canShare}
            <button class={["btn", !session.miniApp && "btn-primary"]} onclick={() => share(jam)}><Icon name="send" /> {T.group.share}</button>
          {:else}
            <details class="relative">
              <summary class={["btn list-none [&::-webkit-details-marker]:hidden", !session.miniApp && "btn-primary"]}><Icon name="send" /> {T.group.share}</summary>
              <div class="card absolute left-0 z-10 mt-1 grid min-w-[11rem] gap-1 p-1.5">
                {#each shareTargets(jam) as t (t.label)}
                  <a class="btn btn-ghost justify-start" href={t.href} target="_blank" rel="noopener">{t.label}</a>
                {/each}
              </div>
            </details>
          {/if}
          <button class="btn" onclick={() => (big = jam.ref)}><Icon name="maximize" /> {T.group.show_big}</button>
          {#if canPrint}<button class="btn" onclick={() => (printing = jam.ref)}><Icon name="printer" /> {T.group.print}</button>{/if}
          {#if onPaper}<button class="btn" disabled={busy} title={T.group.download_title} onclick={() => download(jam)}><Icon name="download" /> {T.group.download}</button>{/if}
          {#if jam.canEnd}<button class="btn" disabled={busy} aria-expanded={editing === jam.ref} onclick={() => (editing === jam.ref ? (editing = null) : edit(jam))}><Icon name="edit" /> {T.group.edit_jam}</button>{/if}
          {#if manages && jam.startedByRef !== me}<button class="btn" disabled={busy} title={fill(T.group.take_jam_title, { name: jam.startedBy })} onclick={() => takeOver(jam)}><Icon name="user" /> {T.group.take_jam}</button>{/if}
          {#if jam.canEnd}<button class="btn btn-ghost ml-auto" disabled={busy} onclick={() => end(jam)}><Icon name="x" /> {T.group.end_jam}</button>{/if}
        </div>
        {#if editing === jam.ref}
          <form class="mt-3 grid animate-fade-in gap-3 rounded-sm bg-surface-1 p-3" onsubmit={(e) => save(e, jam)}>
            {@render fields(changed)}
            <p class="m-0 text-sm text-secondary">{T.group.edit_jam_note}</p>
            <div class="flex flex-wrap gap-2">
              <button class="btn btn-primary" disabled={busy} type="submit"><Icon name="check" /> {T.group.save_jam}</button>
              <button class="btn btn-ghost" type="button" onclick={() => (editing = null)}>{T.group.jam_cancel}</button>
            </div>
          </form>
        {/if}
      </div>
      {#if big === jam.ref}
        <JamBig url={urlOf(jam)} group={view.group.name} until={jam.expiresAt === null ? "" : fill(T.group.big_until, { until: dayClock(jam.expiresAt, view.now) })} onclose={() => (big = null)} />
      {/if}
      <JamPrint url={urlOf(jam)} group={view.group.name} expiresAt={jam.expiresAt} startsAt={view.event?.onInvites && view.now < view.event.to ? view.event.from : null} open={printing === jam.ref} onclose={() => (printing = null)} />
    {/if}
  </li>
{/snippet}
