<script lang="ts">
  import Loading from "#lib/components/ui/Loading.svelte";
  import { pageTitle } from "#lib/ui/pagetitle.svelte.ts";
  import "#lib/app/polyfills.ts";
  import "../app.css";
  import { afterNavigate, beforeNavigate, goto, onNavigate, preloadCode } from "$app/navigation";
  import { page } from "$app/state";
  import { onMount, tick, untrack } from "svelte";
  import { api, ApiError, errorText, meAtStart, signOut, START_MS, unreachable } from "#lib/api.ts";
  import { fill, lang, setLocale, T, takeUrlLocale } from "#lib/i18n.svelte.ts";
  import Icon, { type IconName } from "#lib/components/ui/Icon.svelte";
  import ConnectionPin from "#lib/components/layout/ConnectionPin.svelte";
  import CastButton from "#lib/components/layout/CastButton.svelte";
  import HeaderEstimate from "#lib/components/layout/HeaderEstimate.svelte";
  import { headerEstimate, refreshEstimate, resetEstimate } from "#lib/ui/headerestimate.svelte.ts";
  import { FRESH_MS, inHeader, REFRESH_MS } from "#lib/ui/headerestimate-core.ts";
  import NavMenu from "#lib/components/layout/NavMenu.svelte";
  import GroupsTab from "#lib/components/layout/GroupsTab.svelte";
  import { noteCast } from "#lib/screen/cast.ts";
  import { spotifyClientId } from "#lib/screen/spotify-access.ts";
  import { forgetRecentGroups, noteGroup } from "#lib/groups/recentgroups.ts";
  import DrinkNote from "#lib/components/layout/DrinkNote.svelte";
  import JuoTab from "#lib/components/layout/JuoTab.svelte";
  import { MUSIC_PATH } from "#shared/music.ts";
  import { FRAME_KEY, rememberReturn, session } from "#lib/session.svelte.ts";
  import { takeVisit } from "#lib/auth/signupsource.ts";
  import { logout } from "#lib/auth/logout.ts";
  import { dismissAnnouncements, loadAnnouncements } from "#lib/app/announcements.ts";
  import { me as localMe } from "#lib/local/core.ts";
  import { loadLocal, watchTabs } from "#lib/local/store.ts";
  import { countUse } from "#lib/local/usage.ts";
  import { framed, type MiniAppControls, startMiniApp, takeLaunch } from "#lib/app/miniapp.ts";
  import { registerServiceWorker } from "#lib/app/serviceworker.ts";
  import { installErrorReporting } from "#lib/app/errorreport.ts";
  import InstallPrompt from "#lib/components/layout/InstallPrompt.svelte";
  import UpdateBanner from "#lib/components/layout/UpdateBanner.svelte";
  import { install, noteUse, openPopup, popupDue, watchInstall } from "#lib/app/install.svelte.ts";
  import { applyTheme, onThemeChange, setBar } from "#lib/ui/theme.ts";
  import { newYearOf, newYearWanted, untilNextLook, yearToGreet } from "#lib/ui/newyearlook.ts";
  import Suspended from "#lib/components/layout/Suspended.svelte";
  import Toasts from "#lib/components/ui/Toasts.svelte";
  import { showError } from "#lib/ui/toasts.svelte.ts";
  import { forgetAll } from "#lib/cache.ts";
  import ConfirmSheet from "#lib/components/ui/ConfirmSheet.svelte";
  import ConfirmLogin from "#lib/components/layout/ConfirmLogin.svelte";
  import { finishConfirm } from "#lib/auth/stepup.svelte.ts";
  import ShortcutHelp from "#lib/components/layout/ShortcutHelp.svelte";
  import { greetConsole } from "#lib/ui/consolegoat.ts";
  import { watchKeyboard } from "#lib/ui/keyboard.ts";
  import { reducedMotion, scrollToTop } from "#lib/ui/motion.ts";
  import PullToRefresh from "#lib/components/layout/PullToRefresh.svelte";
  import { startOutbox } from "#lib/drinks/outbox.svelte.ts";
  import { forgetCopy, readCopy } from "#lib/offline/copy.ts";
  import { refreshCopy } from "#lib/offline/offline.ts";
  import { clearBadge, updateBadge } from "#lib/app/badge.ts";
  import { keepStorage, notePage, pageToResume } from "#lib/app/resume.ts";

  let { children } = $props();

  const sleep = (ms: number) => new Promise<null>((resolve) => setTimeout(() => resolve(null), ms));

  // The sign-in page's top is on screen as app.html drew it before this code arrived (#intro).
  let intro = $state(document.documentElement.hasAttribute("data-intro"));

  // Light or dark as chosen in Asetukset (app.html already set it; this also matches the browser bar).
  applyTheme();
  // Errors nothing caught go to the admins, from every page (screens, Cast and the Activity too).
  installErrorReporting(() => page.route.id);
  // Before the browser offers to install (beforeinstallprompt): our popup offers it instead, later.
  watchInstall();

  // Signing in and signing up happen signed out.
  // Something shared to the app (/share) may be an invite, which opens signed out too; the page
  // sends anything else to the sign-in itself.
  const onLogin = $derived(["/login", "/signup", "/liity", "/jam", "/share"].includes(page.url.pathname) || page.url.pathname.startsWith("/liity/"));
  // Event screens are opened by a link and need no account; so is the Discord Activity's screen,
  // matched by route: inside Discord the address is / with launch parameters (src/hooks.ts).
  // Telegram Web's frame of the Mini App only offers a browser (routes/tg): no session reaches it.
  // The Spotify test's screen is one for its testers only; to anyone else it is an unknown address.
  const onMusic = $derived(page.url.pathname === MUSIC_PATH && spotifyClientId() !== null);
  const onScreen = $derived(onMusic || ["/screen", "/cast", "/cast/send"].includes(page.url.pathname) || page.route.id === "/discord" || (page.route.id === "/tg" && framed));
  // The help, terms and privacy texts can be read before signing in.
  const onDocs = $derived(["/help", "/terms", "/privacy", "/changelog"].includes(page.url.pathname));

  // The app's frame (header, tab bar) is drawn at once while the session loads, as an app's own
  // would, when this browser was signed in last time: a flag, nothing about the account. A cold
  // start otherwise showed only "Ladataan…" until /api/me answered.
  const lastFrame = (() => {
    try {
      return localStorage.getItem(FRAME_KEY); // "1", or "local" for a local account (its bar has no Minä)
    } catch {
      return null;
    }
  })();
  const wasSignedIn = lastFrame !== null;
  const loadingFrame = $derived(!session.ready && wasSignedIn && !onLogin && !onDocs);
  $effect(() => {
    if (!session.ready || onScreen) return;
    if (!session.me && session.offline) return; // not signed out, only out of reach: the flag stays
    if (!session.me) {
      forgetRecentGroups();
      noteCast(false);
      forgetCopy();
    }
    try {
      if (session.me) localStorage.setItem(FRAME_KEY, session.local ? "local" : "1");
      else localStorage.removeItem(FRAME_KEY);
    } catch {
      // storage off: no frame next time
    }
  });

  // The logo is the way home, as on Alkometriikka; these are the header buttons after it. Phones get
  // them as a tab bar at the bottom instead (see `tabs`). Asetukset is drawn as Minä (`mePages`),
  // except for a local account, which has none of the other pages.
  const nav: { href: string; label: string; icon: IconName }[] = $derived([
    { href: "/log", label: T.layout.nav.log, icon: "plus" },
    { href: "/logbook", label: T.layout.nav.logbook, icon: "book" },
    { href: "/groups", label: T.layout.nav.groups, icon: "users" },
    { href: "/settings", label: T.layout.nav.settings, icon: "settings" },
  ]);
  // The account's language is the site's (the bots use it too); a local account keeps this browser's.
  $effect(() => {
    const l = session.me?.locale;
    if (l && l !== untrack(() => lang.current)) setLocale(l);
  });
  // ?lang= in an address (a search result, a link in another language: the server's hreflang
  // alternates) sets this tab's language, and is then taken off the address, after any navigation.
  afterNavigate((nav) => {
    const stripped = nav.to ? takeUrlLocale(nav.to.url) : null;
    if (stripped) void goto(stripped.pathname + stripped.search + stripped.hash, { replace: true, reset: false });
  });
  // An admin has suspended the account: only its data, signing out and the texts (Suspended.svelte).
  const suspension = $derived(session.me?.restrictions.find((r) => r.scope === "all") ?? null);
  const links = $derived(suspension ? [] : nav);
  // Minä, the last button and tab (NavMenu.svelte): the account's own pages.
  const hasMenu = $derived(session.ready ? !session.local : lastFrame !== "local");
  const mePages: { href: string; label: string; icon: IconName }[] = $derived([
    { href: "/hangovers", label: T.layout.nav.hangovers, icon: "sunrise" },
    { href: "/calibrate", label: T.layout.nav.calibrate, icon: "wind" },
    // Only for admins (ADMIN_IDS); the API answers 404 to everyone else anyway.
    ...(session.me?.admin ? [{ href: "/admin", label: T.layout.nav.admin, icon: "shield" as IconName }] : []),
    { href: "/settings", label: T.layout.nav.settings, icon: "settings" },
  ]);
  /** Which menu is open: the header's Minä, the tab bar's, or its Ryhmät (held). */
  let menuOpen = $state<"header" | "tabs" | "groups" | null>(null);
  afterNavigate(() => void (menuOpen = null));
  // The groups opened last, for Ryhmät's hold menu.
  $effect(() => {
    const group = /^\/groups\/([0-9a-f]{32,64})$/.exec(page.url.pathname)?.[1];
    if (group && session.me && !session.local) noteGroup(group);
  });
  const navButton = "btn gap-1.75 border-transparent bg-transparent px-2.5 text-on-header shadow-none hover:bg-on-header/14 aria-[current=page]:bg-on-header/14 aria-expanded:bg-on-header/14 [&_svg]:size-[1.3rem]";
  // Holding the logo or a link here shows no text selection or iOS's link preview, as in an app's bar.
  // It stays at the top as an app's bar does, one with the page top's red (.page-top). Once the page is
  // scrolled (data-scrolled) it casts a shadow and lets the page show through, blurred and darkened first:
  // white cards would otherwise turn the red pink. Solid during a page change, whose picture of the header
  // has no blur behind it. Clear of the Mini App's full-screen buttons.
  const header =
    "sticky top-0 z-20 flex items-center gap-3 bg-header px-4 pt-[calc(0.5rem+var(--inset-top))] pb-2 text-on-header backdrop-blur-md backdrop-brightness-(--header-dim) backdrop-saturate-140 transition-[background-color,box-shadow] duration-200 select-none [-webkit-touch-callout:none] scrolled:not-navigating:bg-header/82 scrolled:shadow-(--shadow-red) navigating:transition-none navigating:[view-transition-name:site-header] [&_:focus-visible]:outline-on-header";
  let headerHeight = $state(0);
  const current = (href: string) => page.url.pathname === href || page.url.pathname.startsWith(`${href}/`);

  // The site's own look (app.css), and the browser's bars in the header's colour where there is one.
  const hasHeader = $derived(!onScreen && (!!session.me || loadingFrame || (session.ready && onDocs)));
  $effect.pre(() => {
    const root = document.documentElement;
    const path = page.url.pathname;
    // the event screen, but not as a transparent overlay (OBS), which keeps the plain colours
    const screen = (path === "/screen" || onMusic) && page.url.searchParams.get("bg") !== "transparent";
    root.toggleAttribute("data-site", !onScreen);
    root.toggleAttribute("data-screen", screen);
    if (path === "/cast" || path === "/cast/send") root.setAttribute("data-cast", path === "/cast" ? "tv" : "send");
    else root.removeAttribute("data-cast");
    setBar(hasHeader || screen || path === "/cast/send" || path === "/login" || intro ? "red" : onScreen ? "plain" : "page", !onScreen);
  });

  // The New Year look (#lib/ui/newyearlook.ts): theme.ts decides whether it is on, looked at again at
  // midnight and when the page is seen again. Its parts are fetched only then.
  let newYear = $state(document.documentElement.hasAttribute("data-newyear"));
  let greeting = $state<number | null>(null);
  let greeted = $state<number | null>(null); // the last one: the page top's fireworks go off again
  let showOpen = $state(false); // the firework show, from the header or the greeting
  let showGreets = $state(false);
  function openShow(greets: boolean) {
    greeting = null;
    showGreets = greets;
    showOpen = true;
  }
  afterNavigate(() => void (showOpen = false));
  $effect(() => onThemeChange(() => (newYear = document.documentElement.hasAttribute("data-newyear"))));
  $effect(() => {
    if (onScreen) return;
    let openedAt = Date.now();
    let timer: ReturnType<typeof setTimeout>;
    const look = () => {
      clearTimeout(timer);
      applyTheme();
      const now = Date.now();
      const year = yearToGreet(now, openedAt);
      if (year && newYearWanted() && document.visibilityState === "visible") {
        openedAt = now; // once
        greeted = year;
        if (showOpen) showGreets = true;
        else greeting = year;
      }
      timer = setTimeout(look, untilNextLook(now));
    };
    timer = setTimeout(look, untilNextLook(openedAt));
    document.addEventListener("visibilitychange", look);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", look);
    };
  });
  const newYearParts = $derived(newYear && !onScreen ? Promise.all([import("#lib/components/layout/NightSky.svelte"), import("#lib/components/layout/NewYearCard.svelte"), import("#lib/components/layout/FireworkShow.svelte")])
          .then(([sky, card, show]) => ({ NightSky: sky.default, NewYearCard: card.default, FireworkShow: show.default }))
          .catch(() => null) : null);

  // The pages' kept answers (#lib/cache.ts) belong to the account they were asked for: signing
  // out, deleting the account or moving a local account online forgets them.
  const owner = $derived(session.me ? (session.local ? "local" : "server") : null);
  $effect(() => {
    void owner;
    forgetAll();
    tabScroll.clear();
  });

  // A local account open in several tabs: what one changes, the others show (an online account's
  // pages have the server's stream). Deleted or moved online in another, this one starts over.
  $effect(() => {
    if (!session.local) return;
    return watchTabs(async (news) => {
      const data = news === "changed" ? await loadLocal() : null;
      if (!session.local) return;
      if (!data) return location.reload();
      session.me = localMe(data);
      window.dispatchEvent(new CustomEvent("kili:drinks", { detail: "other-tab" }));
    });
  });

  // The site used without an account: counted once a day, never who.
  $effect(() => {
    if (session.local && !onScreen) return untrack(countUse);
  });

  // The estimate in the header (#lib/ui/headerestimate.svelte.ts), asked for while the page is seen;
  // the home page has its own live one and hands it over. Not for a suspended account.
  const estimating = $derived(session.ready && !!session.me && !onScreen && !suspension);
  $effect(() => {
    void owner;
    if (!estimating) return;
    const ask = (olderThan = 0) => {
      if (document.visibilityState === "visible" && location.pathname !== "/") void refreshEstimate(olderThan);
    };
    const changed = () => ask();
    const timer = setInterval(changed, REFRESH_MS);
    window.addEventListener("kili:drinks", changed);
    document.addEventListener("visibilitychange", changed);
    return () => {
      clearInterval(timer);
      window.removeEventListener("kili:drinks", changed);
      document.removeEventListener("visibilitychange", changed);
      resetEstimate();
    };
  });
  // the weight or another detail changed in Asetukset
  $effect(() => {
    void session.me;
    if (estimating) untrack(() => page.url.pathname !== "/" && void refreshEstimate());
  });
  afterNavigate((nav) => {
    if (estimating && nav.to?.url.pathname !== "/") void refreshEstimate(FRESH_MS);
  });
  const estimateShown = $derived(estimating && inHeader(headerEstimate.permille, page.url.pathname, headerEstimate.homeScrolledAway));

  // Drinks logged without a connection (#lib/drinks/outbox.svelte.ts) go once their account is signed in;
  // the icon badge (#lib/app/badge.ts) follows the account too. This runs again when the account
  // changes, and only then: untrack, since what it calls reads state of its own (the outbox's
  // `sending` made this call flush in a loop, thousands of requests a second while a drink waited).
  const outboxTag = $derived(session.me?.outboxTag);
  $effect(() => {
    void outboxTag;
    if (!session.ready || onScreen) return;
    const signedIn = !!session.me;
    untrack(() => {
      startOutbox();
      if (signedIn) void updateBadge();
      else clearBadge();
    });
  });

  // The phones' tabs in the tab bar's order: going between them slides by it (onNavigate below).
  const TAB_PATHS = ["/", "/logbook", "/log", "/groups", "/settings"];
  // The pages under Minä count as its tab.
  const ME_PATHS = ["/hangovers", "/calibrate", "/admin"];
  const tabOf = (path: string) => (ME_PATHS.includes(path) ? 4 : path === "/" ? 0 : TAB_PATHS.findIndex((t, i) => i > 0 && (path === t || path.startsWith(`${t}/`))));

  // Each tab keeps its place, as in a phone's own apps: leaving a tab's page notes how far down it
  // was, and coming back to it from the tab bar returns there (the page draws its kept answer at
  // once, #lib/cache.ts). Back and forward are restored by SvelteKit itself.
  const tabScroll = new Map<string, number>();
  let tabTapped: string | null = null;
  beforeNavigate((nav) => {
    const from = nav.from?.url.pathname;
    if (from && TAB_PATHS.includes(from)) tabScroll.set(from, window.scrollY);
  });
  afterNavigate((nav) => {
    const to = nav.to?.url.pathname;
    if (tabTapped && to === tabTapped && nav.type === "link") window.scrollTo(0, tabScroll.get(to) ?? 0);
    tabTapped = null;
  });
  /** A tab tapped: on its own page, back to the top; else noted, so its place is restored. */
  function tapTab(e: MouseEvent, href: string) {
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    if (page.url.pathname === href) {
      e.preventDefault();
      scrollToTop();
    } else tabTapped = href;
  }

  // Keyboard shortcuts on a computer, as a desktop app has: 1-5 the pages in the order of the bar
  // on screen (wide: the logo, then the header's buttons; narrow: the tab bar), N Juo, / the page's
  // search field (#q). Not while typing, with a modifier, or over a dialog.
  const HEADER_ORDER = ["/", "/log", "/logbook", "/groups", "/settings"]; // the logo, then `nav`
  const narrow = () => matchMedia("(width < 40rem)").matches; // the tab bar's breakpoint (max-[40rem])
  const shortcutOf = (href: string, order: readonly string[]): string | undefined => {
    const i = order.indexOf(href);
    return i < 0 ? undefined : href === "/log" ? `${i + 1} N` : String(i + 1);
  };
  // ? lists the shortcuts (#lib/components/layout/ShortcutHelp.svelte).
  let helpOpen = $state(false);
  let helpPages = $state<{ key: string; label: string }[]>([]);

  function onShortcut(e: KeyboardEvent) {
    if (e.defaultPrevented || e.repeat || e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return;
    if (!session.me || onScreen || suspension || document.querySelector("dialog[open]")) return;
    if ((e.target as Element | null)?.closest?.("input, textarea, select, [contenteditable]:not([contenteditable=false])")) return;
    if (e.key === "?") {
      e.preventDefault();
      // the pages' numbers as they are now (the bar on screen decides, as for the keys themselves)
      const label = (href: string) => (href === "/" ? T.layout.nav.home : (nav.find((n) => n.href === href)?.label ?? href));
      helpPages = (narrow() ? TAB_PATHS : HEADER_ORDER).map((href, i) => ({ key: String(i + 1), label: label(href) }));
      helpOpen = true;
      return;
    }
    if (e.key === "/") {
      const search = document.getElementById("q");
      if (search) {
        e.preventDefault();
        search.focus();
      }
      return;
    }
    const tab = e.key === "n" || e.key === "N" ? "/log" : /^[1-5]$/.test(e.key) ? (narrow() ? TAB_PATHS : HEADER_ORDER)[Number(e.key) - 1] : undefined;
    if (!tab) return;
    e.preventDefault();
    if (page.url.pathname === tab) scrollToTop();
    else void goto(tab);
  }

  // Between the groups list and a group's page, the group's picture and name glide into place
  // (a shared-element View Transition): the elements marked data-morph and data-morph-key=<group>
  // are named on both pages only during that transition, so no other one captures them apart.
  const morphKey = (from: string, to: string) => {
    const group = (path: string) => /^\/groups\/([0-9a-f]{32,64})$/.exec(path)?.[1];
    if (from === "/groups") return group(to);
    if (to === "/groups") return group(from);
    return undefined;
  };
  function nameMorphs(key: string | undefined, named: HTMLElement[]) {
    if (!key) return;
    for (const el of document.querySelectorAll<HTMLElement>(`[data-morph-key="${key}"]`)) {
      el.style.viewTransitionName = `morph-${el.dataset.morph}`;
      named.push(el);
    }
  }

  // Page changes as View Transitions (app.css): a short slide and fade, back towards where the
  // person came from. Not where the browser already animated a back swipe (`hasUAVisualTransition`:
  // Safari's edge swipe, Chrome on Android's predictive back preview from the left edge), nor for
  // less motion, the screens, or a page that only changes its query. A back through the history
  // that the browser left to us (Android's right-edge swipe, the back key, Telegram's back button)
  // is "pop", drawn like Chrome's own preview, so both edges look alike: the page can't tell them
  // apart, nor turn the browser's preview off.
  let browserAnimated = false;
  let transitions = 0;
  function noteBrowserAnimation(e: PopStateEvent) {
    browserAnimated = (e as PopStateEvent & { hasUAVisualTransition?: boolean }).hasUAVisualTransition === true;
  }
  /** How far down the window the page top's red (.page-red) reaches: negative once scrolled away, 0 without one. */
  const redBottom = () => document.querySelector(".page-red")?.getBoundingClientRect().bottom ?? 0;
  /** The new page moves in: its red like a blind from the old page's height, on phones the page from its side. */
  function moveIn(oldRed: number, back: boolean) {
    const red = document.querySelector(".page-red");
    if (red) {
      // `bottom`, not a transform: a transform makes the red a layer of its own, and the text over it
      // is then smoothed more coarsely until it stops, and snaps
      const end = parseFloat(getComputedStyle(red).bottom);
      const by = Math.max(0, oldRed) - redBottom(); // from under the header if the old page was scrolled
      red.animate({ bottom: [`${end - by}px`, `${end}px`] }, { duration: 340, easing: "cubic-bezier(0.3, 0, 0.1, 1)" });
    }
    if (narrow()) document.querySelector("main.page")?.animate({ transform: [`translateX(${back ? -30 : 30}px)`, "none"] }, { duration: 180, easing: "cubic-bezier(0.2, 0, 0, 1)" });
  }
  onNavigate((nav) => {
    // only for the popstate it came with: SvelteKit doesn't navigate on a shallow or cancelled one,
    // so the flag could otherwise outlive it and skip a later tap's transition
    const skip = browserAnimated && nav.type === "popstate";
    browserAnimated = false;
    if (!document.startViewTransition || skip || nav.willUnload || !nav.from || !nav.to || onScreen || reducedMotion()) return;
    if (intro) return; // the sign-in page's top is there already (#intro)
    const from = nav.from.url.pathname;
    const to = nav.to.url.pathname;
    if (from === to || nav.to.route.id === "/screen" || to.startsWith("/cast")) return;
    const a = tabOf(from);
    const b = tabOf(to);
    const pop = nav.type === "popstate" && (nav.delta ?? -1) < 0;
    const back = a >= 0 && b >= 0 && a !== b ? b < a : nav.type === "popstate" ? pop : from.startsWith(`${to}/`);
    const root = document.documentElement;
    root.dataset.nav = pop && narrow() ? "pop" : back ? "back" : "forward";
    const token = ++transitions;
    const morph = morphKey(from, to);
    const named: HTMLElement[] = [];
    nameMorphs(morph, named); // the old page's, before it is captured
    const red = redBottom();
    return new Promise<void>((resolve) => {
      const transition = document.startViewTransition(async () => {
        resolve();
        await nav.complete.catch(() => {});
        await tick();
        // the old page's are gone; the new page's (if it is drawn already, from its kept answer)
        for (const el of named.splice(0)) el.style.viewTransitionName = "";
        nameMorphs(morph, named);
        if (root.dataset.nav !== "pop") moveIn(red, back);
      });
      // a skipped one (another navigation, a hidden tab) rejects these: nothing to report
      transition.ready.catch(() => {});
      transition.updateCallbackDone.catch(() => {});
      transition.finished.catch(() => {}).finally(() => {
        for (const el of named) el.style.viewTransitionName = "";
        // a newer one (a quick second tap) has set its own direction
        if (token === transitions) delete root.dataset.nav;
      });
    });
  });

  // Telegram's back button in the Mini App: back through the pages opened here, or home.
  let miniApp: MiniAppControls | null = null;
  let depth = 0;
  afterNavigate((nav) => {
    // Links push a page; goto() mostly redirects with replaceState, so it isn't counted (going
    // home early beats a back button that does nothing at the start of the history).
    if (nav.type === "link") depth++;
    else if (nav.type === "popstate") depth = Math.max(0, depth + (nav.delta ?? -1));
  });
  function back() {
    if (menuOpen) {
      menuOpen = null;
      return;
    }
    if (depth > 0) history.back();
    else goto("/", { replaceState: true });
  }
  $effect(() => {
    const visible = session.ready && page.url.pathname !== "/" && !onLogin; // read first: these are what the effect follows
    miniApp?.backButton(visible);
  });
  // The Settings entry in Telegram's ⋯ menu, wherever the tab bar would offer Asetukset.
  $effect(() => {
    const visible = session.ready && !!session.me && !session.local && !suspension;
    miniApp?.settingsButton(visible);
  });

  // A deploy reached this page's service worker: the page still runs the old code (UpdateBanner).
  let updated = $state(false);

  onMount(async () => {
    registerServiceWorker(() => (updated = true));
    // before SvelteKit's own popstate listener (a capture listener runs first at the window)
    window.addEventListener("popstate", noteBrowserAnimation, { capture: true });
    window.addEventListener("keydown", onShortcut);
    // Without a touch listener Safari on iOS never applies :active, so rows wouldn't darken (`press`).
    document.addEventListener("touchstart", () => {}, { passive: true });
    watchKeyboard();
    // the sticky header's shadow (the `scrolled:` variant)
    const scrolled = () => document.documentElement.toggleAttribute("data-scrolled", window.scrollY > 2);
    window.addEventListener("scroll", scrolled, { passive: true });
    scrolled();
    // the icon badge catches up with drinks logged or taken back, and when the app comes back into view
    window.addEventListener("kili:drinks", () => void updateBadge());
    document.addEventListener("visibilitychange", () => document.visibilityState === "visible" && session.me && void updateBadge());
    // iOS's text size may have changed while the app was away (app.html's kiliTextSize)
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") (window as Window & { kiliTextSize?: () => void }).kiliTextSize?.();
    });
    // The installed app notes its page as it goes into the background, and a start at / soon after
    // goes back there (#lib/app/resume.ts); read before anything changes the address.
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "hidden" && session.me && !onScreen && !onLogin) notePage(page.url.pathname + page.url.search);
    });
    const resumeTo = onScreen ? null : pageToResume();
    // A notification tapped while the app is open (the service worker's notificationclick): its
    // page, without a reload.
    navigator.serviceWorker?.addEventListener("message", (e) => {
      const url: unknown = e.data?.type === "kili-open" ? e.data.url : null;
      if (typeof url === "string" && url.startsWith("/") && !url.startsWith("//")) void goto(url);
    });
    const launch = takeLaunch();
    if (onScreen) {
      session.ready = true;
      return;
    }
    greetConsole();
    // Most likely on the way to the sign-in: its code comes while the session is asked, not after.
    if (!wasSignedIn && !onLogin && !onDocs && !launch) void preloadCode("/login").catch(() => {});
    if (launch) {
      // The bot's Mini App: Telegram has said who opened it, so sign in as them (see miniapp.ts).
      session.miniApp = true;
      miniApp = startMiniApp(launch, back, () => void goto("/settings"));
      if (launch.initData) {
        try {
          await api.signInWithMiniApp(launch.initData);
        } catch (e) {
          // No account yet: the server holds a sign-up for this Telegram login (routes/tg sends
          // them to /signup).
          if (e instanceof ApiError && e.code === "not_registered") session.miniAppSignup = true;
          else session.notice = fill(T.layout.auto_sign_in_failed, { error: errorText(e) });
        }
      }
    }
    try {
      // Signed out here without a connection: that is finished first, and until it is nobody is signed in.
      const asked = signOut.pending() ? signOut.finish().then((done) => (done ? api.me() : Promise.reject(new ApiError(401, "unauthorized")))) : launch?.initData ? api.me() : meAtStart();
      const first = await Promise.race([asked.catch((e) => (unreachable(e) ? null : Promise.reject(e))), sleep(START_MS)]);
      // No answer (or none in a while: weak wifi can keep a request hanging for minutes): the site
      // opens from this device's copy, and the session is asked again until the server answers.
      const copy = first || launch || lastFrame !== "1" ? null : readCopy();
      session.unconfirmed = !!copy;
      if (copy) void asked.then(() => confirmSession(), () => {}); // only slow: there it is
      session.me = first || (copy ? copy.me : await asked);
      if (!copy && !session.me.restrictions.some((r) => r.scope === "all")) await Promise.race([loadAnnouncements(), sleep(START_MS)]);
    } catch (e) {
      session.me = null;
      // Not signed in on the server (or it can't be reached): a local account on this device is
      // used as it is. It works offline too, except for the catalogue search. Not for someone who was
      // signed in online here: their drinks would go to the device's old account without a word.
      const local = lastFrame === "1" ? null : await loadLocal();
      if (local) {
        session.local = true;
        session.me = localMe(local);
      } else {
        // Only a 401 means signed out. A 5xx or 429 (the bot restarting, Cloudflare's 502) must not
        // send a signed-in person to the sign-in page as if they had been logged out.
        session.offline = !(e instanceof ApiError && e.status === 401);
        // Signed in here last time and not signed out here (that clears the flag): the session
        // ended on the server (expired, signed out everywhere), so say so. A browser that never
        // signed in just gets the sign-in page.
        if (!session.offline && wasSignedIn) showError(errorText(e));
      }
    }
    if (session.me) {
      if (!session.local && !session.unconfirmed) await finishConfirm(); // back from confirming on a provider's page
      void keepStorage();
      if (!session.unconfirmed) renewNotifications();
      // Back where the app was left, before a page is drawn (no flash of home); / stays under it for Back.
      if (resumeTo && !session.miniApp && !session.me.restrictions.some((r) => r.scope === "all") && page.url.pathname === "/") {
        await goto(resumeTo).catch(() => {});
      }
    }
    session.ready = true;
    // The page is on its way now: how long it took, for the admins' counts (#lib/app/pagespeed.ts).
    setTimeout(() => void import("#lib/app/pagespeed.ts").then((m) => m.measurePageSpeed(page.route.id)).catch(() => {}), 1000);
  });

  /** Notifications are on in this browser: the server hears of a subscription the browser has changed. */
  function renewNotifications() {
    if (!session.local && !session.miniApp && "Notification" in window && Notification.permission === "granted") {
      void import("#lib/app/push.ts").then((m) => m.renewPush()).catch(() => {});
    }
  }

  // Opened without an answer from the server, from this device's copy or to "can't reach the
  // server": asked again until it answers, and the page goes on as if it had at once.
  let confirming = false;
  async function confirmSession() {
    if (confirming || document.visibilityState !== "visible") return;
    confirming = true;
    try {
      const me = await api.me(AbortSignal.timeout(12_000));
      if (!session.unconfirmed && !session.offline) return; // signed out while this was on its way
      // Signed in to another account in another tab meanwhile: nothing drawn here is theirs.
      if (session.me && session.me.outboxTag !== me.outboxTag) {
        forgetCopy();
        return location.reload();
      }
      session.me = me;
      session.offline = session.unconfirmed = false;
      renewNotifications();
      if (!me.restrictions.some((r) => r.scope === "all")) void loadAnnouncements();
    } catch (e) {
      if (unreachable(e)) return;
      session.me = null; // the session ended meanwhile; drinks waiting here stay for their account
      session.offline = session.unconfirmed = false;
      showError(errorText(e));
    } finally {
      confirming = false;
    }
  }
  const unanswered = $derived(session.ready && !onScreen && (session.unconfirmed || (session.offline && !session.me)));
  $effect(() => {
    if (!unanswered) return;
    const ask = () => void confirmSession();
    const timer = setInterval(ask, 15_000);
    window.addEventListener("online", ask);
    document.addEventListener("visibilitychange", ask);
    return () => {
      clearInterval(timer);
      window.removeEventListener("online", ask);
      document.removeEventListener("visibilitychange", ask);
    };
  });

  // A sign-out made without a connection (#lib/auth/signout-core.ts): sent when there is one again.
  $effect(() => {
    if (!session.ready || (session.me && !session.local) || !signOut.pending()) return;
    if (!onScreen) untrack(() => (session.notice ||= T.parts.logout.unfinished));
    const stop = () => {
      clearInterval(timer);
      window.removeEventListener("online", finish);
      document.removeEventListener("visibilitychange", finish);
    };
    const finish = async () => {
      if (document.visibilityState !== "visible" || !(await signOut.finish())) return;
      stop();
      if (session.notice === T.parts.logout.unfinished) session.notice = "";
    };
    const timer = setInterval(finish, 15_000);
    window.addEventListener("online", finish);
    document.addEventListener("visibilitychange", finish);
    return stop;
  });

  // This device's copy for opening without a connection (#lib/offline/), taken anew as the account
  // or its drinks change (in the bots too: every few minutes while the page is seen).
  const COPY_EVERY_MS = 5 * 60_000;
  $effect(() => {
    if (!session.ready || !session.me || session.local || onScreen || suspension || session.unconfirmed) return;
    let at = 0;
    const take = (olderThan = 0) => {
      if (document.visibilityState !== "visible" || Date.now() - at < olderThan) return;
      at = Date.now();
      untrack(() => void refreshCopy());
    };
    const changed = (e: Event) => (e as CustomEvent).detail !== "queued" && take();
    const seen = () => take(60_000);
    take();
    const timer = setInterval(seen, COPY_EVERY_MS);
    window.addEventListener("kili:drinks", changed);
    document.addEventListener("visibilitychange", seen);
    return () => {
      clearInterval(timer);
      window.removeEventListener("kili:drinks", changed);
      document.removeEventListener("visibilitychange", seen);
    };
  });

  // Signed out (first load, expired session or logout): the only page is the sign-in. The Mini
  // App's entry page (routes/tg) decides that itself: the sign-up, or a pikakutsu's own page.
  // Until the redirect lands no page is drawn: one mounted for that tick would ask the API for its
  // data, get a 401 and show a never-signed-in visitor "Istunto on päättynyt".
  const toLogin = $derived(session.ready && !session.me && !onLogin && !onScreen && !onDocs && !session.offline && page.route.id !== "/tg");
  $effect(() => {
    if (toLogin) {
      rememberReturn(page.url.pathname + page.url.search); // with what was shared to /share
      goto("/login", { replaceState: true });
    }
  });

  // #intro stays until the page to show is known, and goes in the same frame as that page is drawn.
  $effect(() => {
    if (!session.ready || toLogin) return;
    document.documentElement.removeAttribute("data-intro");
    document.getElementById("intro")?.remove();
    intro = false;
  });

  // Came through a known link on another site: a visit is counted for people signed out only, as a
  // person with an account isn't about to make one.
  $effect(() => {
    if (!session.ready || session.offline || onScreen) return;
    const source = takeVisit();
    if (source && !session.me) api.countSource({ source, event: "visit" }).catch(() => {});
  });

  // Installing as an app (#lib/app/install.svelte.ts): use is noted once signed in, and the popup opens
  // by itself on the home page once there has been enough of it, never over other notices, a
  // screen, the Mini App (Telegram has its own home screen shortcut, Asetukset) or a suspension.
  let usageNoted = false;
  let popupTried = false;
  $effect(() => {
    if (!session.ready || !session.me || onScreen || session.miniApp || suspension) return;
    if (!usageNoted) {
      usageNoted = true;
      noteUse();
    }
    // popupDue reads the held install event, which Chromium may fire only after the page loaded
    if (popupTried || page.url.pathname !== "/" || session.announcements.length || session.notice || updated || !popupDue()) return;
    // a moment after the page has settled; once per page load
    const timer = setTimeout(() => {
      popupTried = true;
      if (install.open === null) openPopup("popup");
    }, 2500);
    return () => clearTimeout(timer);
  });

  // Phones: five tabs with Juo raised in the middle as the main action, the last one
  // Minä's menu; a suspended account gets no tabs.
  const tab = (href: string) => nav.find((n) => n.href === href)!;
  const tabs = $derived(links.length ? [{ href: "/", label: T.layout.nav.home, icon: "home" as IconName }, tab("/logbook"), tab("/log"), tab("/groups"), tab("/settings")] : []);
  const currentTab = (href: string) => (href === "/settings" && hasMenu ? mePages.some((p) => current(p.href)) : href === "/" ? page.url.pathname === "/" : current(href));
  const tabClass = "flex min-h-[3.5rem] min-w-0 flex-1 flex-col items-center justify-end gap-0.5 px-0.5 pb-1.5 text-[0.79rem] leading-tight no-underline [&_svg]:size-[1.35rem]";
  /** Where the bar's marker sits (the tabs are equal fifths); none on Juo, whose circle lights up instead. */
  const markerAt = $derived(tabs.findIndex((t) => t.href !== "/log" && currentTab(t.href)));
  // The page's name in the header once its heading has scrolled away (phones only).
  const titleInHeader = $derived(pageTitle.shown && pageTitle.text !== "");
  // While hidden it stays over the tab it left, so it fades there rather than sliding away.
  let markerLast = 0;
  const markerTab = $derived(markerAt >= 0 ? (markerLast = markerAt) : markerLast);
</script>

<svelte:head><title>Bläkkiskili</title></svelte:head>

{#snippet brand(href: string, label: string)}
  <a class="mr-auto flex min-w-0 items-center gap-3 no-underline" {href} aria-label={label} aria-keyshortcuts={href === "/" ? "1" : undefined}>
    <img class="block size-[40px] shrink-0 rounded-md" src="/kili-head-96.jpg" alt="" width="40" height="40" />
    <!-- phones have the estimate, a running cast or the sign-out icon beside it (the buttons are the bottom
         tab bar); a name too long for what is left ends in an ellipsis.
         There, once the page's big heading has scrolled under the header, the page's name takes
         the wordmark's place, as an app's bar names its screen (#lib/ui/pagetitle.svelte.ts). -->
    <span class="grid min-w-0 grid-cols-[minmax(0,auto)] items-center">
      <span
        class={[
          "col-start-1 row-start-1 overflow-x-clip text-[1.75rem] text-ellipsis whitespace-nowrap leading-none font-brand tracking-tight text-on-header transition-[opacity,translate] duration-300 max-[40rem]:text-[1.45rem]",
          titleInHeader && "max-[40rem]:-translate-y-2 max-[40rem]:opacity-0",
        ]}>Bläkkiskili</span
      >
      {#if pageTitle.text}
        <span
          class={[
            "col-start-1 row-start-1 hidden truncate text-lg leading-tight font-bold text-on-header transition-[opacity,translate] duration-300 max-[40rem]:block",
            titleInHeader ? "translate-y-0 opacity-100" : "translate-y-2 opacity-0",
          ]}
          aria-hidden="true">{pageTitle.text}</span
        >
      {/if}
    </span>
  </a>
{/snippet}

{#if (session.me || loadingFrame) && !onScreen}
  <header class={header} data-titlebar bind:clientHeight={headerHeight}>
    {@render brand("/", T.layout.brand_home)}
    <!-- the New Year look's firework show; only at the top of the page, where the sky shows -->
    {#if newYear}
      <button class={[navButton, "shrink-0 scrolled:hidden"]} onclick={() => openShow(false)} aria-haspopup="dialog" aria-label={T.layout.fireworks} title={T.layout.fireworks}><span class="text-[1.3rem] leading-none" aria-hidden="true">🎆</span></button>
    {/if}
    {#if session.me}<ConnectionPin class={navButton} />{/if}
    <!-- before the Cast button, which then stays put as this comes and goes -->
    {#if estimateShown}<HeaderEstimate permille={headerEstimate.permille ?? 0} />{/if}
    {#if session.me}<CastButton class={navButton} />{/if}
    <!-- phones: the links are the bottom tab bar, so this keeps only a suspended account's sign-out;
         without it it goes, so screen readers don't list an empty menu -->
    <nav class={["flex items-center gap-2 max-[40rem]:gap-1.5", links.length > 0 && "max-[40rem]:hidden", estimateShown && "max-[48rem]:[&>a>svg]:hidden max-[48rem]:[&>div>button>svg]:hidden"]} aria-label={T.layout.main_menu}>
      {#each hasMenu ? links.filter((l) => l.href !== "/settings") : links as item (item.href)}
        <a
          class={navButton}
          href={item.href}
          aria-current={current(item.href) ? "page" : undefined}
          aria-label={item.label}
          aria-keyshortcuts={shortcutOf(item.href, HEADER_ORDER)}
          title={shortcutOf(item.href, HEADER_ORDER) ? `${item.label} (${shortcutOf(item.href, HEADER_ORDER)?.split(" ")[0]})` : undefined}
        >
          <span>{item.label}</span><Icon name={item.icon} />
        </a>
      {/each}
      <!-- Signing out is in Minä (phones: in Settings), except for a suspended account, which has
           neither. A local account has nothing to sign out of (Settings can delete it or move it
           online), and the Mini App would sign in again on its next launch. -->
      {#if hasMenu && links.length > 0}
        <NavMenu
          name="me"
          placement="header"
          label={T.layout.nav.me}
          icon="user"
          active={mePages.some((p) => current(p.href))}
          class={navButton}
          open={menuOpen === "header"}
          items={mePages.map((p) => ({ ...p, shortcut: shortcutOf(p.href, HEADER_ORDER) }))}
          {current}
          onopen={() => (menuOpen = "header")}
          onclose={() => (menuOpen = null)}
          onsignout={session.me && !session.miniApp ? logout : undefined}
        />
      {:else if suspension && !session.miniApp}
        <button class={navButton} onclick={logout} aria-label={T.layout.sign_out} title={T.layout.sign_out}>
          <Icon name="logout" />
        </button>
      {/if}
    </nav>
  </header>
{/if}

{#if session.ready && !session.me && onDocs}
  <!-- Signed out on a public text: the way back to the sign-in. -->
  <header class={header} data-titlebar>
    {@render brand("/login", T.layout.brand_login)}
    <nav class="flex items-center gap-2 max-[40rem]:gap-1.5" aria-label={T.layout.main_menu}>
      <a class={navButton} href="/login"><span class="max-[40rem]:hidden">{T.layout.sign_in}</span><Icon name="login" /></a>
    </nav>
  </header>
{/if}

<!-- the notices, over the page top's red -->
{#if !onScreen || session.notice}
  <div class="relative z-1">
    {#if session.notice}
      <div class="notice mx-auto mt-4 w-[calc(100%-2rem)] max-w-[74rem]" role="status">
        <span>{session.notice}</span>
        <button class="btn btn-ghost btn-sm ml-auto" onclick={() => (session.notice = "")} aria-label={T.layout.close}><Icon name="x" /></button>
      </div>
    {/if}

    {#if !onScreen && session.announcements.length > 0}
      <div class="notice mx-auto mt-4 w-[calc(100%-2rem)] max-w-[74rem] items-start" role="region" aria-label={T.layout.announcements}>
        <div class="min-w-0 flex-1 space-y-1">
          {#each session.announcements as announcement (announcement.id)}
            <p class="whitespace-pre-line">{#each announcement.runs as run, i (i)}{#if run.href}<a href={run.href} rel="noopener">{run.text}</a>{:else if run.code}<code>{run.text}</code>{:else if run.bold && run.italic}<b><i>{run.text}</i></b>{:else if run.bold}<b>{run.text}</b>{:else if run.italic}<i>{run.text}</i>{:else}{run.text}{/if}{/each}</p>
            {#if announcement.links.length}
              <div class="flex flex-wrap gap-2 pb-1">
                {#each announcement.links as link (link.href)}
                  <a class="btn btn-sm" href={link.href} rel="noopener">{link.text}</a>
                {/each}
              </div>
            {/if}
          {/each}
        </div>
        <button class="btn btn-ghost btn-sm ml-auto shrink-0" onclick={dismissAnnouncements} aria-label={T.layout.close_announcements}><Icon name="x" /></button>
      </div>
    {/if}

  </div>
{/if}

<!-- a newer build was deployed while this page was open; screens and the Cast receiver keep going -->
{#if !onScreen}<UpdateBanner swUpdated={updated} />{/if}

<Toasts />
<DrinkNote />
{#if session.me && !onScreen}<PullToRefresh top={headerHeight} />{/if}
{#if !onScreen}<InstallPrompt />{/if}
{#await newYearParts then parts}
  {#if parts}
    <parts.NightSky {headerHeight} greeting={greeted} />
    <parts.NewYearCard year={greeting} onshow={() => openShow(true)} onclose={() => (greeting = null)} />
    {#if showOpen}<parts.FireworkShow year={newYearOf(Date.now())} greet={showGreets} onclose={() => (showOpen = false)} />{/if}
  {/if}
{/await}
<ConfirmSheet />
<ConfirmLogin />
<ShortcutHelp open={helpOpen} pages={helpPages} ondismiss={() => (helpOpen = false)} />

{#if !session.ready && loadingFrame}
  <!-- the frame is up: the page's place holds the red top and a loading card until it can be drawn -->
  <div class="page" role="status">
    <div class="page-top h-20" aria-hidden="true"><span class="page-red" aria-hidden="true"></span></div>
    <Loading text={T.loading.account} tall />
  </div>
{:else if !session.ready}
  {#if intro}
    <!-- app.html's #intro is on screen -->
  {:else if onScreen}
    <p class="page animate-fade-in-late text-center text-secondary">{T.layout.loading}</p>
  {:else}
    <div class="page"><Loading text={T.loading.sign_in} tall /></div>
  {/if}
{:else if session.offline && !session.me && !onLogin && !onScreen && !onDocs}
  <p class="page text-danger">{T.layout.server_down}</p>
{:else if suspension && !onDocs && !onScreen && !onLogin}
  <Suspended restriction={suspension} />
{:else if toLogin}
  <!-- on the way to the sign-in page (the effect above): no page, so none asks the API -->
{:else}
  {@render children()}
{/if}

<!-- not on the way to the sign-in: alone on the empty page it would jump down once that is drawn.
     Hidden likewise while a page waits for what decides its length (data-awaiting, the logbook) -->
{#if !onScreen && session.ready && !toLogin}
  <footer class={["[:root:has([data-awaiting])_&]:invisible mx-auto flex w-[calc(100%-2rem)] flex-wrap justify-between gap-x-6 gap-y-1 border-t border-line-soft pt-5 pb-6 text-xs text-muted [&_a]:text-inherit", page.url.pathname === "/login" ? "max-w-[64rem]" : "max-w-[74rem]"]}>
    <span>{T.layout.disclaimer}</span>
    <span class="flex flex-wrap gap-x-6 gap-y-1">
      <a href="/help">{T.layout.help}</a>
      <a href="/terms">{T.layout.terms}</a>
      <a href="/privacy">{T.layout.privacy}</a>
      <a href="/changelog">{T.layout.changelog}</a>
      <span>{T.layout.product_data} <a href="https://alkometriikka.fi" rel="noopener">Alkometriikka</a></span>
    </span>
  </footer>
{/if}

{#if (session.me || loadingFrame) && !onScreen && tabs.length}
  <!-- Phones: the main links at the bottom, where a thumb reaches them, above the home indicator.
       The spacer keeps the end of the page from hiding behind the bar and Juo's raised circle.
       The bar's background and top line are its ::before at z -1, so that Juo's dimming overlay
       (inside the bar's stacking context, at -z-10) falls between them and the page. -->
  <div class="hidden h-[calc(5.25rem+var(--inset-bottom))] max-[40rem]:block" aria-hidden="true"></div>
  <!-- No text selection, link preview or long-press menu on the tabs; hidden while the keyboard is up. -->
  <nav
    class="fixed inset-x-0 bottom-0 z-20 hidden pr-[var(--inset-right)] pb-[var(--inset-bottom)] pl-[var(--inset-left)] select-none [-webkit-touch-callout:none] before:absolute before:inset-0 before:-z-1 before:border-t before:border-line before:bg-surface-1 max-[40rem]:flex keyboard:invisible navigating:[view-transition-name:tab-bar]"
    aria-label={T.layout.main_menu}
    oncontextmenu={(e) => e.preventDefault()}
  >
    <!-- A short line on the bar's top edge over the current tab, sliding (with the spring) to the
         next one; the tabs' row spans the bar between the side insets. -->
    <div class="pointer-events-none absolute inset-y-0 right-[var(--inset-right)] left-[var(--inset-left)]" aria-hidden="true">
      <span
        class={[
          "absolute top-0 left-[calc(var(--tab)*20%+10%-1rem)] h-0.75 w-8 rounded-b-full bg-link transition-[left,opacity] duration-[450ms] ease-spring",
          markerAt < 0 ? "opacity-0" : "opacity-100",
        ]}
        style:--tab={markerTab}
      ></span>
    </div>
    {#each tabs as item (item.href)}
      {#if item.href === "/log"}
        <!-- The main action: a bigger circle rising out of the bar; hold it for quick drinks. -->
        <JuoTab current={currentTab(item.href)} />
      {:else if item.href === "/groups" && hasMenu}
        <GroupsTab
          class={[tabClass, "cursor-pointer", currentTab(item.href) || menuOpen === "groups" ? "font-bold text-link" : "text-secondary"]}
          open={menuOpen === "groups"}
          active={currentTab(item.href)}
          shortcut={shortcutOf(item.href, TAB_PATHS)}
          {current}
          onopen={() => (menuOpen = "groups")}
          onclose={() => (menuOpen = null)}
          onpick={tapTab}
        />
      {:else if item.href === "/settings" && hasMenu}
        <NavMenu
          name="me"
          placement="last-tab"
          label={T.layout.nav.me}
          icon="user"
          active={currentTab(item.href)}
          class={[tabClass, "cursor-pointer", currentTab(item.href) || menuOpen === "tabs" ? "font-bold text-link" : "text-secondary"]}
          open={menuOpen === "tabs"}
          items={mePages.map((p) => ({ ...p, shortcut: shortcutOf(p.href, TAB_PATHS) }))}
          {current}
          onopen={() => (menuOpen = "tabs")}
          onclose={() => (menuOpen = null)}
          onpick={tapTab}
        />
      {:else}
        <a
          class={[tabClass, currentTab(item.href) ? "font-bold text-link" : "text-secondary"]}
          href={item.href}
          aria-current={currentTab(item.href) ? "page" : undefined}
          aria-keyshortcuts={shortcutOf(item.href, TAB_PATHS)}
          draggable="false"
          onclick={(e) => tapTab(e, item.href)}
        >
          <!-- the icon hops as its tab becomes the current one -->
          <span class={["flex", currentTab(item.href) && "animate-hop"]}><Icon name={item.icon} /></span><span class="max-w-full truncate">{item.label}</span>
        </a>
      {/if}
    {/each}
  </nav>
{/if}
