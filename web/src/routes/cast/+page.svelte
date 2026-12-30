<script lang="ts">
  // The Google Cast receiver: the page a TV or smart display opens when someone casts a screen. The
  // screen link's token arrives in a Cast message and is kept in memory only (Google's terms forbid
  // storing data on the receiver), so the updates are read with it as a Bearer token, as in the
  // Discord Activity. Registered in the Cast console as <origin>/cast (RUNBOOK §11).
  import { onMount } from "svelte";
  import type { ScreenView } from "#shared/api.ts";
  import { watchScreen, type WatchStatus } from "#lib/screen/activity.ts";
  import { CAST_NAMESPACE, endCast, loadScript } from "#lib/screen/cast.ts";
  import { type CastState, type CastTheme, accentIn, LOOK, lookOf, shownScreen, themeIn } from "#lib/screen/cast-core.ts";
  import Chart from "#lib/components/charts/Chart.svelte";
  import EventClosing from "#lib/components/screen/EventClosing.svelte";
  import NewYear from "#lib/components/screen/NewYear.svelte";
  import { EventClock } from "#lib/screen/countdown.svelte.ts";
  import ScreenCountdown from "#lib/components/screen/ScreenCountdown.svelte";
  import { NewYearClock } from "#lib/screen/newyear.svelte.ts";
  import NoteText from "#lib/components/groups/NoteText.svelte";
  import QrCode from "#lib/components/ui/QrCode.svelte";
  import { clock } from "#lib/format.ts";
  import { ScreenSound } from "#lib/screen/screensound.ts";
  import { around, fill, isLocale, lang, showLocale, T } from "#lib/i18n.svelte.ts";
  import { type Accent, DEFAULT_ACCENT } from "#lib/ui/accents.ts";
  import { applyTheme, setScreenAccent } from "#lib/ui/theme.ts";

  const SDK = "https://www.gstatic.com/cast/sdk/libs/caf_receiver/v3/cast_receiver_framework.js";
  /** Nothing to show for this long (no screen was sent, or it ended): give the TV back. */
  const WAIT_MS = 60_000;
  const ENDED_MS = 15_000;
  /** Everyone at zero this long: the party is over, so the TV goes back to its own screensaver. */
  const SOBER_MS = 60 * 60_000;
  // Against burn-in (Google's terms ask for it): the picture moves every minute, and the heading and
  // notes change sides now and then, unless the sender turned that off (look.oledSaver). The padding
  // around the picture is wider than the largest move.
  const SHIFTS = [[0, 0], [-16, -12], [16, -12], [16, 12], [-16, 12]] as const;
  const FLIP_MINUTES = 7;

  /** The anonymity note, with the site's address put in as text. */
  const anonymous = $derived(around(T.screen.cast_receiver.anonymous_html, "host"));
  let view = $state.raw<ScreenView | null>(null); // raw: a big group's chart is too much to wrap in proxies
  /** New Year's Eve, by the server's clock: a TV's own may be off. */
  const newYear = new NewYearClock();
  const eventClock = new EventClock();
  $effect(() => {
    if (!view) return;
    newYear.sync(view.now);
    eventClock.sync(view.now, view.startsAt);
  });
  $effect(() => () => {
    newYear.stop();
    eventClock.stop();
  });
  /** Off unless the sender turned them on (look.sounds). */
  const sound = new ScreenSound();
  $effect(() => sound.set(look.sounds));
  $effect(() => {
    if (view) sound.update(view.members);
  });
  $effect(() => sound.count(newYear.now, eventClock.now));
  $effect(() => () => sound.close());
  /** Something counts down in the heading's corner. */
  const corner = $derived(newYear.now?.phase === "soon" || !!eventClock.now);
  let status = $state<WatchStatus | "waiting" | "ended" | "failed">("waiting");
  let minutes = $state(0);
  /** The sender's switches. */
  let look = $state({ ...LOOK });
  /** Dark, unless the sender picked light. */
  let theme = $state<CastTheme>("dark");
  $effect(() => document.documentElement.setAttribute("data-theme", theme));
  /** The sender's colour for the TV. */
  let accent = $state<Accent>(DEFAULT_ACCENT);
  $effect(() => setScreenAccent(accent));
  $effect(() => () => setScreenAccent(null));
  const shift = $derived(look.oledSaver ? SHIFTS[minutes % SHIFTS.length]! : SHIFTS[0]);
  const flipped = $derived(look.oledSaver && Math.floor(minutes / FLIP_MINUTES) % 2 === 1);
  let innerWidth = $state(1280);
  let innerHeight = $state(720);
  /** Large text: everything that follows --k, and the widths that hold it back on a small screen. */
  const size = $derived(look.large ? 1.35 : 1);
  const scale = $derived(size * Math.min(1 + Math.max(Math.min(innerWidth / 1280, innerHeight / 800) - 1, 0) / 2, 2));
  const host = typeof location === "undefined" ? "" : location.host;
  // Names hidden: only on this screen, and a person's own screen has theirs as its title too.
  const chart = $derived(view && look.hideNames ? { ...view.chart, lines: view.chart.lines.map((l) => ({ ...l, name: "" })) } : view?.chart);
  const title = $derived(look.hideNames && view?.kind === "person" ? "Bläkkiskili" : view?.title);
  /** The pikakutsu chosen for this screen, or the group's page (members only). */
  const qrUrl = $derived(look.qr && view?.groupId ? `${location.origin}${view.invite ? `/liity/${view.invite}` : `/groups/${view.groupId}`}` : null);

  onMount(() => {
    let context: any;
    let shown: string | undefined;
    let stopWatching: (() => void) | undefined;
    let closing: ReturnType<typeof setTimeout> | undefined;
    let soberSince: number | undefined;
    const closeIn = (ms: number) => {
      clearTimeout(closing);
      closing = setTimeout(() => context?.stop(), ms);
    };

    /** The cast is over, or shows another screen from now on: a link made for it goes too. */
    const over = () => {
      if (shown) endCast(shown);
      shown = undefined;
    };

    function show(token: string) {
      stopWatching?.();
      over();
      clearTimeout(closing);
      shown = token;
      view = null;
      sound.forget();
      soberSince = undefined;
      status = "waiting";
      stopWatching = watchScreen(token, {
        update: (v) => {
          view = v;
          if (v.members.some((m) => m.permille > 0.005)) soberSince = undefined;
          else soberSince ??= Date.now();
        },
        status: (s) => (status = s),
        end: () => {
          status = "ended";
          shown = undefined;
          view = null;
          closeIn(ENDED_MS);
        },
      });
    }

    loadScript(SDK, () => (status = "failed"), () => {
      const { framework } = (window as any).cast;
      context = framework.CastReceiverContext.getInstance();
      context.addCustomMessageListener(CAST_NAMESPACE, (e: { senderId?: string; data?: { type?: unknown; token?: unknown; locale?: unknown } }) => {
        const { type, token, locale } = e.data ?? {};
        if (type === "ask") {
          const showing = shownScreen(view?.groupId, view?.ref);
          const state: CastState = { type: "state", locale: lang.current, accent, theme, ...look, same: !!shown && token === shown, ...(showing && { showing }) };
          context.sendCustomMessage(CAST_NAMESPACE, e.senderId, state);
          return;
        }
        const screen = type === "screen" && typeof token === "string" && /^[A-Za-z0-9_-]{1,200}$/.test(token) ? token : null;
        if (!screen && type !== "options") return;
        if (isLocale(locale)) showLocale(locale);
        look = lookOf(e.data);
        accent = accentIn(e.data);
        theme = themeIn(e.data);
        if (screen && screen !== shown) show(screen);
      });
      // stopped by a sender, the remote or another app, or by the timers here
      context.addEventListener(framework.system.EventType.SHUTDOWN, over);
      const options = new framework.CastReceiverOptions();
      options.disableIdleTimeout = true; // no media plays, and the sender may leave
      options.skipPlayersLoad = true;
      options.customNamespaces = { [CAST_NAMESPACE]: framework.system.MessageType.JSON };
      context.start(options);
      closeIn(WAIT_MS);
    });

    const everyMinute = setInterval(() => {
      minutes++;
      if (soberSince !== undefined && Date.now() - soberSince >= SOBER_MS) context?.stop();
    }, 60_000);
    return () => {
      stopWatching?.();
      clearTimeout(closing);
      clearInterval(everyMinute);
      applyTheme();
    };
  });
</script>

<svelte:window bind:innerWidth bind:innerHeight />
<svelte:head><title>{title ?? T.screen.screen} · Bläkkiskili</title></svelte:head>

<!-- Over the whole screen: on TVs Google's SDK adds a media controls overlay to the page, which our
     policy leaves unstyled, as plain text under the picture. -->
<div class="fixed inset-0 z-[2147483647] cursor-none overflow-hidden bg-page">
<main
  class="flex h-full flex-col p-[clamp(1.5rem,2.5vw,2rem)]"
  style:--k={scale}
  style:--size={size}
  style:transform="translate({shift[0]}px, {shift[1]}px)"
>
  {#if view && chart}
    <header class={["page-top [--gap:1rem] [--over:calc(3.25rem*var(--k,1))]", flipped ? "text-right" : "text-left"]}>
      <span class="page-red" aria-hidden="true"></span>
      <h1 class={["flex items-center gap-[0.4em] text-[clamp(1.8rem,calc(4.5vw*var(--size,1)),calc(3.5rem*var(--k,1)))] tracking-normal wrap-anywhere", flipped ? "flex-row-reverse" : "flex-row", corner && "max-w-[72%]", corner && flipped && "ml-auto"]}>
        <img class="size-[0.9em] flex-none rounded-[0.1em]" src="/kili-256.jpg" alt="" width="48" height="48" />
        {title}
      </h1>
      <p class="mt-0.75 mb-0 text-[clamp(1rem,calc(1.8vw*var(--size,1)),calc(1.4rem*var(--k,1)))] text-on-header/85">
        {fill(T.screen.estimated, { time: clock(view.now) })}{status === "reconnecting" ? T.screen.reconnecting_suffix : ""}
      </p>
      {#if corner}
          <p class={["absolute top-0 m-0 text-[clamp(1rem,1.8vw,calc(1.4rem*var(--k,1)))] leading-tight text-on-header/85", flipped ? "left-0 text-left" : "right-0 text-right"]}>
            <ScreenCountdown newYear={newYear.now} event={eventClock.now} startsAt={view.startsAt} />
          </p>
        {/if}
    </header>
    <section class="card min-h-0 flex-1 px-[calc(1.1rem*var(--k,1))] pt-[calc(1rem*var(--k,1))] pb-[calc(0.5rem*var(--k,1))]">
      {#if view.closing}
        <EventClosing recap={view.closing} />
      {:else if chart.lines.length}
        <Chart data={chart} big legend fill {scale} mouseIdle animate onCard />
      {:else}
        <p class="flex h-full items-center justify-center text-center text-[calc(1.6rem*var(--k,1))] text-secondary">{T.screen.no_drinks}</p>
      {/if}
    </section>
    {#if view.note}<p class="mt-3 mb-0 line-clamp-2 text-[calc(1.35rem*var(--k,1))] leading-snug wrap-anywhere">📌 <NoteText text={view.note} flat /></p>{/if}
    <!-- the QR code, then the notes, as in the event screen's footer (routes/screen) -->
    <footer
      class={[
        "mt-4 flex items-end gap-[calc(1rem*var(--k,1))] text-[clamp(0.85rem,calc(1.1vw*var(--size,1)),calc(1rem*var(--k,1)))] text-secondary",
        flipped ? "flex-row-reverse text-right" : "flex-row text-left",
      ]}
    >
      {#if qrUrl}
        <figure class="m-0 w-[calc(5.5rem*var(--k,1))] flex-none text-center">
          <figcaption class="mb-0.75 text-[0.85em]">{view.invite ? T.screen.join : T.screen.group_page}</figcaption>
          <QrCode text={qrUrl} label={view.invite ? T.screen.join_label : T.screen.qr_label} />
        </figure>
      {/if}
      <div class="min-w-0">
        {T.screen.estimates}
        {#if view.kind === "group"}
          {#if qrUrl}<br />{/if}
          {@html anonymous[0]}{host}{@html anonymous[1]}
        {/if}
      </div>
    </footer>
  {:else}
    <div class="absolute -inset-x-10 -top-10 bottom-1/2 bg-brand-4 shadow-(--shadow-red)" aria-hidden="true"></div>
    <div class="card relative m-auto min-w-[32rem] px-14 py-10 text-center">
      <img class="mx-auto size-32 rounded-md" src="/kili-256.jpg" alt="" width="128" height="128" />
      <h1 class="mt-5 text-[calc(2.6rem*var(--k,1))] tracking-normal">Bläkkiskili</h1>
      <p class="mt-2 mb-0 text-[calc(1.6rem*var(--k,1))] text-secondary">
        {status === "ended"
          ? T.screen.cast_receiver.ended
          : status === "failed"
            ? T.screen.cast_receiver.off
            : status === "reconnecting"
              ? T.screen.reconnecting
              : T.screen.cast_receiver.waiting}
      </p>
    </div>
  {/if}
</main>
<NewYear now={newYear.now} />
</div>
