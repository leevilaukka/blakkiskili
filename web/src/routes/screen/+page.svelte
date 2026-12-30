<script lang="ts">
  // An event screen: a group's (or one person's) live chart, opened with a link and no account.
  //
  // For OBS and other streaming software there is an embed view, set with search parameters
  // before the link's #t= part, e.g. /screen?embed=1&board=1&bg=transparent#t=TOKEN:
  //   embed=1           no footer or buttons; the chart fills the window (the browser source)
  //   title=0           no heading (name, picture, time)
  //   legend=0          no names-and-values list above the chart
  //   board=1           the leaderboard beside the chart (also overrides the saved choice outside embed)
//   scroll=1          the leaderboard scrolls by itself when it has more rows than fit (scroll=0 turns it off)
  //   qr=1              a QR code to the group's page (always shown outside embed)
  //   bg=transparent    transparent background, for an overlay
  //   theme=dark|light  fixed colours (otherwise the site's, as chosen in Asetukset, or the system's)
  //   color=lonkero     the accent colour (an id in #lib/ui/accents.ts; otherwise the one chosen on this screen, and
  //                     Punaviini in the embed view); nothing to colour on a transparent background
  import { onMount, type Snippet, untrack } from "svelte";
  import type { ScreenRemote, ScreenView } from "#shared/api.ts";
  import { api, ApiError } from "#lib/api.ts";
  import { canCast, castPage } from "#lib/screen/cast.ts";
  import Chart from "#lib/components/charts/Chart.svelte";
  import { flip } from "svelte/animate";
  import { fade } from "svelte/transition";
  import CountTo from "#lib/components/ui/CountTo.svelte";
  import SeriesKey, { slotsByName } from "#lib/components/charts/SeriesKey.svelte";
  import Icon from "#lib/components/ui/Icon.svelte";
  import { followedUntil, newPicks, noteFollowed } from "#lib/screen/remote.ts";
  import { rowKeys } from "#lib/screen/rowkeys.ts";
  import { GLIDE_MAX, BOARD_MS, rankWatcher, REORDER_MS, reducedMotion } from "#lib/ui/motion.ts";
  import EventClosing from "#lib/components/screen/EventClosing.svelte";
  import NewYear from "#lib/components/screen/NewYear.svelte";
  import { ScreenSound } from "#lib/screen/screensound.ts";
  import { EventClock } from "#lib/screen/countdown.svelte.ts";
  import ScreenCountdown from "#lib/components/screen/ScreenCountdown.svelte";
  import { NewYearClock } from "#lib/screen/newyear.svelte.ts";
  import NoteText from "#lib/components/groups/NoteText.svelte";
  import QrCode from "#lib/components/ui/QrCode.svelte";
  import ScreenQr from "#lib/components/screen/ScreenQr.svelte";
  import { showError } from "#lib/ui/toasts.svelte.ts";
  import { clock, decimal1, permille } from "#lib/format.ts";
  import { around, fill, isLocale, lang, type Locale, showLocale, T } from "#lib/i18n.svelte.ts";
  import { follow, type Live } from "#lib/live.ts";
  import { type Accent, ACCENTS, accentOf, DEFAULT_ACCENT } from "#lib/ui/accents.ts";
  import { applyTheme as applySiteTheme, paintBars, setScreenAccent } from "#lib/ui/theme.ts";

  // Only routes/screen/music gives `music`: its row under the chart, told whether buttons show now, `corner`, a QR code at the
  // footer's right, and `side`, the queue, which takes the board's column while it is open (`sideReady`: there is one to show). This page's own sounds are then off, as Spotify doesn't let its music be mixed with others'.
  let { music, corner, side, sideReady = false }: { music?: Snippet<[boolean, boolean, () => void]>; corner?: Snippet; side?: Snippet<[boolean]>; sideReady?: boolean } = $props();
  let sideOpen = $state(false);
  const showSide = $derived(sideOpen && sideReady && !!side);

  type Theme = "auto" | "dark" | "light";

  let view = $state.raw<ScreenView | null>(null); // raw: a big group's chart is too much to wrap in proxies
  /** New Year's Eve, by the server's clock; not on an overlay over a video. */
  const newYear = new NewYearClock();
  const eventClock = new EventClock();
  $effect(() => {
    if (!view || bare) return;
    newYear.sync(view.now);
    eventClock.sync(view.now, view.startsAt);
  });
  $effect(() => () => {
    newYear.stop();
    eventClock.stop();
  });
  // Sound effects (#lib/screen/screensound.ts), off until turned on here (kept in this browser) or in the embed link.
  const sound = new ScreenSound();
  let soundOn = $state(false);
  /** On, but the browser waits for a tap or a key before it plays (after a reload). */
  let soundBlocked = $state(false);
  sound.onstate = () => (soundBlocked = sound.blocked);
  function setSound(on: boolean) {
    soundOn = on;
    sound.set(on);
    soundBlocked = sound.blocked;
  }
  function toggleSound() {
    if (soundOn && soundBlocked) return sound.unlock();
    chooseSound(!soundOn);
  }
  function chooseSound(on: boolean) {
    setSound(on);
    try {
      localStorage.setItem("kili-screen-sound", soundOn ? "on" : "off");
    } catch {}
  }
  /** Any tap or key will do for the browser; the button's own is toggleSound's. */
  function allowSound(e: Event) {
    if (soundBlocked && !(e.target instanceof Element && e.target.closest("[data-sound]"))) sound.unlock();
  }
  $effect(() => {
    if (view) sound.update(view.members);
  });
  $effect(() => sound.count(newYear.now, eventClock.now));
  $effect(() => () => sound.close());
  /** From the search parameters (see the top of this file). */
  let embed = $state(false);
  // Controlled from the group's page (ScreenRemote.svelte). What has a button here follows each pick
  // once, as if the button had been pressed; the rest is as last picked. An embed view shows what its link says.
  const remote = $derived<ScreenRemote>((!embed && view?.remote) || {});
  const hideNames = $derived(remote.hideNames?.value ?? false);
  const chart = $derived(view && hideNames ? { ...view.chart, lines: view.chart.lines.map((l) => ({ ...l, name: "" })) } : view?.chart);
  let followed: number | undefined;
  $effect(() => {
    const ref = view?.ref;
    if (!ref) return;
    const picks = remote;
    untrack(() => {
      followed ??= followedUntil(ref);
      const { look, since } = newPicks(picks, followed);
      if (since === followed) return;
      followed = since;
      noteFollowed(ref, since);
      if (look.theme) applyTheme(look.theme);
      if (look.accent) applyAccent(accentOf(look.accent).id);
      if (look.board !== undefined) chooseBoard(look.board);
      if (look.scroll !== undefined) chooseAutoScroll(look.scroll);
      if (look.sounds !== undefined && !music) chooseSound(look.sounds);
    });
  });
  // The language isn't saved: this browser's own is back when the page is left.
  let ownLocale: Locale | undefined;
  $effect(() => {
    const picked = remote.locale?.value;
    if (!isLocale(picked)) return;
    ownLocale ??= untrack(() => lang.current);
    showLocale(picked);
  });
  $effect(() => () => {
    if (ownLocale) showLocale(ownLocale);
  });
  let status = $state<"loading" | "live" | "ended" | "reconnecting">("loading");
  let theme = $state<Theme>("auto");
  let accent = $state<Accent>(DEFAULT_ACCENT);
  /** The group's picture failed to load (none, or its service unreachable): show the goat. */
  let photoFailed = $state(false);
  /** The leaderboard beside the chart; closed by default so the chart gets the whole width. */
  let boardOpen = $state(false);
  const showBoard = $derived(boardOpen && !showSide && !!view && view.members.length > 1);
  /** The board scrolls by itself when it has more rows than fit (off by default, saved per device). */
  let autoScroll = $state(false);
  let boardEl = $state<HTMLElement>();
  /** The board lists only people above zero. */
  const boardRows = $derived(view?.members.filter((m) => m.permille > 0.005) ?? []);
  // Rows slide to a new rank and their numbers count to the new values, in step with the chart.
  // Not in a big group, where the chart doesn't glide either.
  const still = $derived((view?.members.length ?? 0) > GLIDE_MAX);
  const reorderMs = $derived(still || reducedMotion() ? 0 : REORDER_MS);
  // A row that moves up passes over the others, on the page's colour (none in a transparent embed).
  const watchRanks = rankWatcher();
  const keys = $derived(rowKeys(boardRows.map((m) => m.name)));
  const risers = $derived(watchRanks(keys));
  // Someone taking the top spot from someone else: their row glows once (not the first leader, nor
  // the board coming back with the same one on top).
  let leader: string | null = null;
  let crowned = $state<string | null>(null);
  let crownTimer: ReturnType<typeof setTimeout> | undefined;
  $effect(() => {
    const top = boardRows[0]?.name ?? null;
    if (top && leader && top !== leader && !reducedMotion()) {
      crowned = top;
      clearTimeout(crownTimer);
      crownTimer = setTimeout(() => (crowned = null), 1700);
    }
    if (top) leader = top;
  });
  $effect(() => () => clearTimeout(crownTimer));
  // With rows on the board, the board is the legend: each row has the person's key, and the chart
  // drops its own legend to give the plot the room. Not if two people share a name: their keys
  // couldn't be told apart, so the chart keeps its legend.
  const slots = $derived(slotsByName(view?.chart.lines ?? []));
  const boardIsLegend = $derived(showBoard && boardRows.length > 0 && boardRows.every((m) => slots.has(m.name)));

  // The rest of the search parameters (see the top of this file).
  let showTitle = $state(true);
  let showLegend = $state(true);
  let qrParam = $state(false);
  /** A transparent overlay: no red top or cards, only the plain chart (and board) over the video. */
  let bare = $state(false);
  /** A QR code in the footer: to the pikakutsu its maker chose, or the group's page (members can open it, e.g. to hide their name). */
  const showQr = $derived(!!view?.groupId && (!embed || qrParam));
  const qrUrl = $derived(view?.groupId && typeof location !== "undefined" ? `${location.origin}${view.invite ? `/liity/${view.invite}` : `/groups/${view.groupId}`}` : "");

  /** The link's token, kept in memory only, to build the embed link. Gone after a reload. */
  let linkToken = $state<string | null>(null);
  let panelOpen = $state(false);
  /**
   * Fullscreen with no buttons, for a TV. Follows the browser's fullscreen (Esc leaves it); where
   * there is none (iPhone Safari) the buttons are just hidden. A double-click brings them back.
   * Moving the mouse shows the board toggle and an exit button until it stops again.
   */
  let presenting = $state(false);
  /** The window's size: when there's room, the chart fills the height (as on a TV). */
  let innerWidth = $state(1280);
  let innerHeight = $state(800);
  const fit = $derived(embed || presenting || (innerWidth > 800 && innerHeight >= 480 && !panelOpen));
  /**
   * Text and chart details grow gently on displays bigger than 1280×800, so a TV stays readable:
   * half as fast as the window (2560×1440 gives 1.4), at most 2×.
   */
  const scale = $derived((remote.large?.value ? 1.35 : 1) * Math.min(1 + Math.max(Math.min(innerWidth / 1280, innerHeight / 800) - 1, 0) / 2, 2));

  /**
   * The mouse pointer (and the chart's hover tooltip) hides after a few seconds without moving,
   * so it doesn't sit on a TV's chart. Moving the mouse brings it back. Not while the OBS panel is
   * open, where it's in use.
   */
  let mouseStopped = $state(false);
  const mouseIdle = $derived(mouseStopped && !panelOpen);
  /** A mouse has moved in the last few seconds: while presenting, the header buttons show then. */
  let mouseSeen = $state(false);
  const cursorShown = $derived(mouseSeen && !mouseStopped);
  /**
   * A countdown and the header's buttons share the corner: the buttons are there while the mouse
   * moves (or the keyboard is on them), the countdown otherwise. Without a mouse both stay.
   */
  const counting = $derived(newYear.now?.phase === "soon" || !!eventClock.now);
  let hasMouse = $state(false);
  let buttonsFocused = $state(false);
  const sharing = $derived(counting && hasMouse && !embed);
  const buttonsShown = $derived(sharing ? cursorShown || buttonsFocused || panelOpen : !presenting || cursorShown);
  let mouseTimer: ReturnType<typeof setTimeout> | undefined;
  function onMouse(e: PointerEvent) {
    if (e.pointerType !== "mouse") return;
    mouseSeen = true;
    mouseStopped = false;
    clearTimeout(mouseTimer);
    mouseTimer = setTimeout(() => (mouseStopped = true), 3000);
  }

  async function present() {
    panelOpen = false;
    presenting = true;
    try {
      await document.documentElement.requestFullscreen?.();
    } catch {} // not allowed or not supported: the buttons stay hidden anyway
  }
  function stopPresenting() {
    presenting = false;
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  }
  function onFullscreenChange() {
    if (!document.fullscreenElement) presenting = false;
  }
  let castOffered = $state(false);
  let copied = $state(false);
  const opt = $state({ title: true, legend: true, board: false, scroll: false, qr: false, sound: false, transparent: true, theme: "dark" as Theme, accent: DEFAULT_ACCENT as Accent });
  const embedUrl = $derived.by(() => {
    if (typeof location === "undefined") return "";
    const p = new URLSearchParams({ embed: "1" });
    if (!opt.title) p.set("title", "0");
    if (!opt.legend) p.set("legend", "0");
    if (opt.board) p.set("board", "1");
    if (opt.board && opt.scroll) p.set("scroll", "1");
    if (opt.qr) p.set("qr", "1");
    if (opt.sound) p.set("sound", "1");
    if (opt.transparent) p.set("bg", "transparent");
    if (opt.theme !== "auto") p.set("theme", opt.theme);
    if (!opt.transparent && opt.accent !== DEFAULT_ACCENT) p.set("color", opt.accent);
    return `${location.origin}/screen?${p}${linkToken ? `#t=${linkToken}` : ""}`;
  });

  /** The board opens and closes with motion only after a click (not as the page loads). */
  let boardMotion = $state(false);
  const boardMs = $derived(boardMotion ? BOARD_MS : 0);
  const toggleBoard = () => chooseBoard(showSide || !boardOpen);
  function chooseBoard(open: boolean) {
    boardMotion = !reducedMotion();
    boardOpen = open;
    sideOpen = false;
    try {
      localStorage.setItem("kili-screen-board", boardOpen ? "open" : "closed");
    } catch {}
  }
  /** The board, if it was open, is back when this closes. */
  function toggleSide() {
    boardMotion = !reducedMotion();
    sideOpen = !showSide;
  }
  const toggleAutoScroll = () => chooseAutoScroll(!autoScroll);
  function chooseAutoScroll(on: boolean) {
    autoScroll = on;
    try {
      localStorage.setItem("kili-screen-autoscroll", autoScroll ? "on" : "off");
    } catch {}
  }
  // Auto-scroll: down at a steady pace, a pause at the bottom, then back to the top and a pause.
  // Whoever scrolls the board by hand (wheel, touch, scrollbar) holds it still for a while: that
  // is noticed as the position differing from where this loop left it. Not with reduced motion.
  const SCROLL_PX_PER_S = 40;
  const SCROLL_HOLD_MS = 4000;
  const SCROLL_IDLE_MS = 15_000;
  $effect(() => {
    const el = boardEl;
    if (!el || !autoScroll || reducedMotion()) return;
    let raf = 0;
    let last = performance.now();
    let pos = el.scrollTop;
    let holdUntil = last + SCROLL_HOLD_MS;
    const tick = (now: number) => {
      const dt = Math.min(now - last, 100);
      last = now;
      const max = el.scrollHeight - el.clientHeight;
      if (max > 1) {
        pos = Math.min(pos, max); // the list shrank under us
        if (Math.abs(el.scrollTop - pos) > 2) {
          pos = el.scrollTop;
          holdUntil = now + SCROLL_IDLE_MS;
        } else if (now >= holdUntil) {
          if (pos >= max - 1) {
            pos = 0;
            el.scrollTop = 0;
            holdUntil = now + SCROLL_HOLD_MS;
          } else {
            pos = Math.min(max, pos + (SCROLL_PX_PER_S * scale * dt) / 1000);
            el.scrollTop = pos;
            if (pos >= max) holdUntil = now + SCROLL_HOLD_MS;
          }
        }
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  });
  /** The anonymity note, with the site's address put in as text. */
  const anonymous = $derived(around(T.screen.anonymous_html, "host"));
  const subtitle = "mt-0.75 mb-0 text-[clamp(1rem,1.8vw,calc(1.4rem*var(--k,1)))]";
  const cornerFade = "transition-[opacity,visibility] duration-300 motion-reduce:transition-none";
  const headerButton = "btn flex-none border-transparent bg-on-header/14 text-on-header shadow-none hover:bg-on-header/22 text-[clamp(1rem,1.3vw,calc(1.25rem*var(--k,1)))]";
  const themeButton =
    "rounded-(--radius-control) border border-line bg-raised px-2.5 py-1 text-secondary aria-expanded:bg-surface-2 aria-expanded:text-fg aria-pressed:bg-surface-2 aria-pressed:text-fg";
  const host = typeof location === "undefined" ? "" : location.host;

  function applyTheme(t: Theme, save = true) {
    theme = t;
    if (t === "auto") applySiteTheme();
    else document.documentElement.setAttribute("data-theme", t);
    paintBars();
    if (!save) return;
    try {
      localStorage.setItem("kili-screen-theme", t);
    } catch {}
  }

  /** This screen's accent colour, kept in its browser apart from the person's own in Asetukset. */
  function applyAccent(a: Accent, save = true) {
    accent = a;
    setScreenAccent(a);
    if (!save) return;
    try {
      localStorage.setItem("kili-screen-accent", a);
    } catch {}
  }
  $effect(() => () => setScreenAccent(null));

  async function copyEmbed() {
    try {
      await navigator.clipboard.writeText(embedUrl);
      copied = true;
      setTimeout(() => (copied = false), 2000);
    } catch {}
  }

  onMount(() => {
    hasMouse = matchMedia("(hover: hover) and (pointer: fine)").matches;
    canCast().then((can) => (castOffered = can));
    const params = new URLSearchParams(location.search);
    embed = params.get("embed") === "1";
    showTitle = params.get("title") !== "0";
    showLegend = params.get("legend") !== "0";
    qrParam = params.get("qr") === "1";
    bare = params.get("bg") === "transparent";
    if (bare) document.documentElement.setAttribute("data-bg", "transparent");
    try {
      boardOpen = localStorage.getItem("kili-screen-board") === "open";
      const saved = localStorage.getItem("kili-screen-theme");
      if (!embed && (saved === "dark" || saved === "light")) applyTheme(saved);
      if (!embed) applyAccent(accentOf(localStorage.getItem("kili-screen-accent")).id, false);
    } catch {}
    if (embed) boardOpen = false;
    if (params.has("board")) boardOpen = params.get("board") === "1";
    try {
      autoScroll = !embed && localStorage.getItem("kili-screen-autoscroll") === "on";
    } catch {}
    if (params.has("scroll")) autoScroll = params.get("scroll") === "1";
    try {
      if (!music && (embed ? params.get("sound") === "1" : localStorage.getItem("kili-screen-sound") === "on")) setSound(true);
    } catch {}
    const fixed = params.get("theme");
    if (fixed === "dark" || fixed === "light") applyTheme(fixed, false);
    if (params.has("color")) applyAccent(accentOf(params.get("color")).id, false);

    let live: Live | undefined;
    let stopped = false;
    let wakeLock: WakeLockSentinel | undefined;
    let wakeLockPending = false;

    // Keep the display awake while it is showing the chart (where the browser allows it). The
    // browser releases the lock whenever the page is hidden (another tab, the screen turned off,
    // the TV's browser in the background), so it is asked for again each time the page is shown.
    const showing = () => !stopped && status !== "ended" && !!view;
    async function keepAwake() {
      if (!showing() || wakeLock || wakeLockPending) return;
      if (document.visibilityState !== "visible" || !("wakeLock" in navigator)) return;
      wakeLockPending = true;
      try {
        const lock = await navigator.wakeLock.request("screen");
        if (!showing()) {
          lock.release().catch(() => {});
          return;
        }
        wakeLock = lock;
        lock.addEventListener("release", () => {
          if (wakeLock === lock) wakeLock = undefined;
        });
      } catch {
        // not allowed (e.g. battery saver) or not supported
      } finally {
        wakeLockPending = false;
      }
    }
    function letSleep() {
      wakeLock?.release().catch(() => {});
      wakeLock = undefined;
    }
    document.addEventListener("visibilitychange", keepAwake);

    function listen() {
      const ended = () => {
        status = "ended";
        letSleep();
      };
      live = follow<ScreenView>(
        "/api/screen/events?chart=moves",
        {
          ask: api.screen,
          update(next) {
            view = next;
            status = "live";
          },
          end: ended,
          gone: ended, // the link is no longer valid
          lost: () => (status = "reconnecting"),
        },
        { always: true },
      );
    }

    // A screen often starts on a TV whose connection is still coming up, or while the bot restarts.
    // Only an answer that the link is invalid ends it; anything else is retried, since the token
    // is already gone from the address bar and a reload couldn't bring it back.
    async function untilAnswered<T>(call: () => Promise<T>): Promise<T | undefined> {
      for (let delay = 2000; !stopped; delay = Math.min(delay * 2, 30_000)) {
        try {
          return await call();
        } catch (e) {
          if (e instanceof ApiError && [400, 401, 404].includes(e.status)) {
            status = "ended";
            return undefined;
          }
          status = "reconnecting";
          await new Promise((r) => setTimeout(r, delay));
        }
      }
    }

    async function start() {
      // The link is /screen#t=TOKEN: the token is exchanged for a cookie right away and removed
      // from the address bar and history (the search parameters stay). After that, reloading the
      // page keeps working.
      const token = new URLSearchParams(location.hash.slice(1)).get("t");
      if (token) {
        history.replaceState(null, "", location.pathname + location.search);
        if (!(await untilAnswered(() => api.openScreen(token)))) return;
        linkToken = token;
      }
      const first = await untilAnswered(() => api.screen());
      if (!first) return;
      view = first;
      status = "live";
      if (!stopped) listen();
      keepAwake();
    }
    start();

    return () => {
      stopped = true;
      live?.stop();
      document.removeEventListener("visibilitychange", keepAwake);
      clearTimeout(mouseTimer);
      letSleep();
      document.documentElement.removeAttribute("data-bg");
      applySiteTheme();
    };
  });
</script>

<!-- Another screen link opened in a tab already on /screen only changes the fragment: start over with it -->
<svelte:window
  onhashchange={() => new URLSearchParams(location.hash.slice(1)).has("t") && location.reload()}
  bind:innerWidth
  bind:innerHeight
  onpointermove={onMouse}
  onpointerdown={onMouse}
  onpointerup={allowSound}
  onkeydown={allowSound}
/>
<svelte:document onfullscreenchange={onFullscreenChange} />

<svelte:head>
  <title>{view?.title ?? T.screen.screen} · Bläkkiskili</title>
  <meta name="referrer" content="no-referrer" />
</svelte:head>

<!-- fit (embed, fullscreen, or a roomy window): exactly the window, the chart taking what the
     heading and footer leave -->
<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<main
  class={[
    "flex flex-col gap-4",
    fit ? "h-screen min-h-0 overflow-hidden" : "min-h-screen",
    embed ? "p-[clamp(0.5rem,1.5vw,1rem)]" : "p-[clamp(0.75rem,2.5vw,2rem)]",
    mouseIdle && "cursor-none **:cursor-none",
  ]}
  style:--k={scale}
  ondblclick={() => presenting && stopPresenting()}
>
  {#if status === "ended"}
    <div class="absolute inset-x-0 top-0 bottom-1/2 -z-1 bg-brand-4 shadow-(--shadow-red)" aria-hidden="true"></div>
    <div class="card m-auto max-w-[34rem] px-10 py-8 text-center">
      <h1 class="tracking-normal">{T.screen.ended_title}</h1>
      <p>{T.screen.ended_text}</p>
    </div>
  {:else if !view}
    <p class="text-center text-secondary">{status === "reconnecting" ? T.screen.reconnecting : T.layout.loading}</p>
  {:else}
    {#if showTitle || !embed}
      <!-- the red reaches past the gap below (main's gap-4), so the cards overlap its edge -->
      <header class={["flex items-start justify-between gap-4 max-[40rem]:flex-wrap", !bare && "page-top [--gap:0rem] [--over:calc(1rem+3.25rem*var(--k,1))]"]}>
        {#if !bare}<span class="page-red" aria-hidden="true"></span>{/if}
        <div class="min-w-0">
          <h1 class="flex items-center gap-[0.4em] text-[clamp(1.8rem,4.5vw,calc(3.5rem*var(--k,1)))] tracking-normal wrap-anywhere">
            {#if view.photo && !photoFailed}
              <!-- Telegram photo or Discord server icon, fetched by our server (src/server/photos.ts); both are shown round -->
              <img class="size-[0.9em] flex-none rounded-full" src="/api/screen/photo" alt="" width="48" height="48" onerror={() => (photoFailed = true)} />
            {:else}
              <img class="size-[0.9em] flex-none rounded-[0.1em]" src="/kili-256.jpg" alt="" width="48" height="48" />
            {/if}
            {view.title}
          </h1>
          <p class={[subtitle, bare ? "text-secondary" : "text-on-header/85"]}>{fill(T.screen.estimated, { time: clock(view.now) })}{status === "reconnecting" ? T.screen.reconnecting_suffix : ""}</p>
        </div>
        <div class={sharing ? "ml-auto grid flex-none items-start justify-items-end *:[grid-area:1/1]" : "contents"}>
        {#if counting}
          <p class={["m-0 ml-auto flex-none text-right leading-tight text-on-header/85 text-[clamp(1rem,1.8vw,calc(1.4rem*var(--k,1)))]", cornerFade, sharing && buttonsShown && "opacity-0"]}>
            <ScreenCountdown newYear={newYear.now} event={eventClock.now} startsAt={view.startsAt} />
          </p>
        {/if}
        {#if !embed}
          <!-- presenting: only the board toggle and the way out, and only while the mouse moves;
               invisible rather than removed, so the heading doesn't reflow when they come and go -->
          <!-- the fade: visibility flips at the end of a fade-out and at the start of a fade-in -->
          <div
            class={[
              "flex flex-none flex-wrap justify-end gap-2 max-[40rem]:flex-initial max-[40rem]:justify-start",
              cornerFade,
              // in a window the keyboard still finds them, which brings them back
              !buttonsShown && (presenting ? "invisible opacity-0" : "opacity-0"),
            ]}
            onfocusin={(e) => (buttonsFocused = e.target instanceof Element && e.target.matches(":focus-visible"))}
            onfocusout={() => (buttonsFocused = false)}
          >
            {#if view.members.length > 1}
              <button class={headerButton} aria-expanded={showBoard} aria-controls="board" onclick={toggleBoard}>
                <Icon name="list" /> {showBoard ? T.screen.hide_board : T.screen.show_board}
              </button>
            {/if}
            {#if presenting}
              <button class={headerButton} onclick={stopPresenting}>
                <Icon name="minimize" /> {T.screen.exit_full}
              </button>
            {:else if castOffered && linkToken}
              <!-- a new tab: only that page may load Google's SDK, and this screen stays -->
              <a class={headerButton} href={castPage(linkToken, { accent, theme: theme === "auto" ? undefined : theme })} target="_blank" rel="noopener" title={T.screen.cast_title}>
                <Icon name="cast" /> {T.screen.cast}
              </a>
            {/if}
            {#if !presenting}
              <button class={headerButton} onclick={present} title={T.screen.present_title}>
                <Icon name="maximize" /> {T.screen.present}
              </button>
            {/if}
          </div>
        {/if}
        </div>
      </header>
    {/if}

    <!-- board closed (or a person's screen): the chart gets the whole width. Both states have two
         columns, the board's at 0fr when closed, so the change can glide; the gap between them is the
         board's own padding, so a closed board leaves none. -->
    <div
      class={[
        "@container grid flex-1 gap-y-[clamp(1rem,2.5vw,2.5rem)] max-[800px]:grid-cols-[minmax(0,1fr)]",
        showBoard || showSide ? "grid-cols-[minmax(0,2fr)_minmax(0,1fr)]" : "grid-cols-[minmax(0,2fr)_minmax(0,0fr)]",
        boardMotion && "transition-[grid-template-columns] duration-[450ms] ease-in-out",
        fit ? "min-h-0 grid-rows-[minmax(0,1fr)] items-stretch" : "items-start",
      ]}
    >
      <section class={[fit && "min-h-0", !bare && "card px-[calc(1.1rem*var(--k,1))] pt-[calc(1rem*var(--k,1))] pb-[calc(0.5rem*var(--k,1))]"]}>
        {#if view.closing && !bare}
          <EventClosing recap={view.closing} />
        {:else if chart?.lines.length}
          <Chart data={chart} big legend={showLegend && !boardIsLegend} fill={fit} {scale} {mouseIdle} animate onCard={!bare} />
        {:else}
          <p class="flex h-full items-center justify-center text-center text-[calc(1.6rem*var(--k,1))] text-secondary">{T.screen.no_drinks}</p>
        {/if}
      </section>

      <!-- Opening and closing (after a click): its column grows from nothing or shrinks away while it
           fades, and the chart resizes with it. The inside is always as wide as the open column (a
           third of the grid, cqw), so the column uncovers it rather than rows rewrapping. -->
      {#if showBoard || showSide}
        <!-- clipped only sideways where the browser can, so the card keeps its shadow -->
        <div class={["min-w-0 overflow-hidden supports-[overflow:clip]:overflow-x-clip supports-[overflow:clip]:overflow-y-visible", fit && "min-h-0"]} transition:fade={{ duration: boardMs }}>
          <div class={["w-[33.333cqw] min-w-[16rem] pl-[clamp(1rem,2.5vw,2.5rem)] max-[800px]:w-full max-[800px]:pl-0", fit && "h-full"]}>
          <div class={[fit && "flex max-h-full flex-col", !bare && "card px-[calc(1.1rem*var(--k,1))] py-[calc(0.4rem*var(--k,1))]"]} id="side">
          {#if showSide}
            {@render side?.(fit)}
          {:else if !boardRows.length}
            <!-- everyone back at zero: say so, rather than leave the board's column empty -->
            <p class="m-0 self-start py-2.25 text-[clamp(1.1rem,2vw,calc(1.7rem*var(--k,1)))] text-secondary" id="board">
              {T.screen.nobody}
            </p>
          {:else}
            <ol bind:this={boardEl} class={["grid gap-1", fit && "min-h-0 overflow-y-auto overscroll-contain [overflow-anchor:none] [scrollbar-width:thin]"]} id="board" aria-label={T.screen.board}>
              {#each boardRows as m, i (keys[i])}
                <li
                  class="grid grid-cols-[2ch_1fr_auto] items-center gap-3 border-b border-line-soft last:border-transparent py-2.25 text-[clamp(1.1rem,2vw,calc(1.7rem*var(--k,1)))] relative bg-surface-1 [:root[data-bg=transparent]_&]:bg-transparent"
                  class:z-10={risers.has(keys[i]!)}
                  class:animate-crown={crowned === m.name && i === 0}
                  animate:flip={{ duration: reorderMs }}
                  in:fade={{ duration: reorderMs }}
                >
                  <span class="text-muted tabular-nums">{i + 1}</span>
                  <!-- the key beside the name, and the portions under the value, leave the name room -->
                  <span class="flex min-w-0 items-center gap-[0.4em]">{#if slots.has(m.name)}<SeriesKey slot={slots.get(m.name)!} onCard={!bare} />{/if}<span class="min-w-0 wrap-anywhere">{hideNames ? "" : m.name}</span></span>
                  <span class="grid justify-items-end leading-tight">
                    <span class="font-bold tabular-nums"><CountTo value={m.permille} format={permille} {still} /><small class="ml-[0.1em] text-[0.6em] text-secondary">‰</small></span>
                    <span class="text-[0.6em] whitespace-nowrap text-secondary"><CountTo value={m.standardDrinks12h} format={decimal1} {still} /> {T.screen.std}</span>
                  </span>
                </li>
              {/each}
            </ol>
          {/if}
          </div>
          </div>
        </div>
      {/if}
    </div>
    {#if view.note && !bare}<p class="m-0 flex-none line-clamp-3 text-[calc(1.35rem*var(--k,1))] leading-snug wrap-anywhere">📌 <NoteText text={view.note} flat /></p>{/if}
  {/if}

  {@render music?.(!presenting || cursorShown, showSide, toggleSide)}

  {#if !embed}
    {#if panelOpen && !presenting}
      <section class="card card-panel grid gap-2.5 px-5 py-4" id="embed-panel" aria-labelledby="embed-title">
        <h2 class="flex items-center gap-2 text-[1.15rem]" id="embed-title"><Icon name="monitor" /> {T.screen.embed_title}</h2>
        <p class="m-0 text-secondary">
          {@html T.screen.embed_html}
        </p>
        <div class="flex flex-wrap items-center gap-x-5 gap-y-2 [&_label]:flex [&_label]:items-center [&_label]:gap-1.75">
          <label><input type="checkbox" switch bind:checked={opt.title} /> {T.screen.opt_title}</label>
          <label><input type="checkbox" switch bind:checked={opt.legend} /> {T.screen.opt_legend}</label>
          <label><input type="checkbox" switch bind:checked={opt.board} /> {T.screen.opt_board}</label>
          {#if opt.board}<label><input type="checkbox" switch bind:checked={opt.scroll} /> {T.screen.opt_scroll}</label>{/if}
          {#if view?.groupId}<label><input type="checkbox" switch bind:checked={opt.qr} /> {T.screen.opt_qr}</label>{/if}
          <label><input type="checkbox" switch bind:checked={opt.sound} /> {T.screen.sound}</label>
          <label><input type="checkbox" switch bind:checked={opt.transparent} /> {T.screen.opt_transparent}</label>
          <label>{T.screen.colours}
            <select class="w-auto" bind:value={opt.theme}>
              <option value="dark">{T.screen.dark}</option>
              <option value="light">{T.screen.light}</option>
              <option value="auto">{T.screen.system}</option>
            </select>
          </label>
          {#if !opt.transparent}
            <label>{T.screen.accent}
              <select class="w-auto" bind:value={opt.accent}>
                {#each ACCENTS as a (a.id)}<option value={a.id}>{T.accents[a.id]}</option>{/each}
              </select>
            </label>
          {/if}
        </div>
        <div class="flex gap-2">
          <input type="text" readonly value={embedUrl} onfocus={(e) => e.currentTarget.select()} aria-label={T.screen.embed_link} />
          <button class="btn" onclick={copyEmbed}><Icon name={copied ? "check" : "copy"} /> {copied ? T.group.copied : T.group.copy}</button>
          {#if linkToken}<a class="btn" href={embedUrl} target="_blank" rel="noopener">{T.screen.preview}</a>{/if}
        </div>
        {#if linkToken}
          <p class="m-0 text-[0.9rem] text-secondary">{T.screen.embed_key}</p>
        {:else}
          <p class="m-0 text-[0.9rem] text-secondary">
            {@html T.screen.embed_no_key_html}
          </p>
        {/if}
      </section>
    {/if}
  {/if}

  {#if !embed || showQr}
    <footer class="flex items-end max-[40rem]:flex-wrap justify-between gap-4 text-[clamp(0.85rem,1.1vw,calc(1rem*var(--k,1)))]">
      <!-- the QR code, then the notes, at the footer's left -->
      <div class="flex min-w-0 items-end gap-[calc(1rem*var(--k,1))]">
        {#if showQr}
          <figure class="m-0 w-[calc(5.5rem*var(--k,1))] flex-none text-center">
            <figcaption class="mb-0.75 text-[0.85em] text-secondary">{view?.invite ? T.screen.join : T.screen.group_page}</figcaption>
            <QrCode text={qrUrl} label={view?.invite ? T.screen.join_label : T.screen.qr_label} plain={bare} />
          </figure>
        {/if}
        {#if !embed}
      <div class="max-w-[calc(60rem*var(--k,1))] text-secondary [&_p]:mt-0.75 [&_p]:mb-0">
        {#if view?.kind === "group"}
          <p>
            {T.screen.shown_to_all}
            {@html anonymous[0]}{host}{@html anonymous[1]}
          </p>
        {/if}
        <p>{T.screen.auto_update}</p>
      </div>
        {/if}
      </div>
      {#if !embed}
      <div class={presenting ? "hidden" : ["flex flex-none flex-wrap items-center gap-3 max-[40rem]:flex-initial", corner && "min-[40rem]:ml-auto"]}>
        {#if view?.groupId && view.ref}
          <!-- only for someone signed in here who may invite -->
          <ScreenQr
            class="flex min-w-0 items-center gap-2 text-secondary"
            selectClass="w-auto min-w-0 max-w-[16rem]"
            group={view.groupId}
            screen={view.ref}
            invite={view.invite}
            onerror={(text) => text && showError(text)}
          />
        {/if}
        {#if view}
          <button class={themeButton} aria-expanded={panelOpen} aria-controls="embed-panel" onclick={() => (panelOpen = !panelOpen)}>{T.screen.obs}</button>
        {/if}
        {#if showBoard}
          <button class={themeButton} aria-pressed={autoScroll} onclick={toggleAutoScroll} title={T.screen.scroll_title}>{T.screen.scroll}</button>
        {/if}
        {#if view && !music}
          <button class={[themeButton, "flex items-center gap-1.5"]} data-sound aria-pressed={soundOn} onclick={toggleSound} title={T.screen.sound_title}>
            <Icon name={soundOn && !soundBlocked ? "volume" : "volume-off"} /> {soundOn && soundBlocked ? T.screen.sound_blocked : T.screen.sound}
          </button>
        {/if}
        {#if !bare}
          <label class="flex items-center gap-2 text-secondary">{T.screen.accent}
            <select class="w-auto" value={accent} onchange={(e) => applyAccent(accentOf(e.currentTarget.value).id)}>
              {#each ACCENTS as a (a.id)}<option value={a.id}>{T.accents[a.id]}</option>{/each}
            </select>
          </label>
        {/if}
        <span class="flex gap-1" role="group" aria-label={T.screen.theme}>
          {#each [["auto", T.screen.auto], ["dark", T.screen.dark], ["light", T.screen.light]] as [value, label]}
            <button class={themeButton} aria-pressed={theme === value} onclick={() => applyTheme(value as Theme)}>{label}</button>
          {/each}
        </span>
      </div>
      {/if}
      {@render corner?.()}
    </footer>
  {/if}
</main>
<NewYear now={newYear.now} />
