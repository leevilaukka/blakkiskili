<script lang="ts">
  import "#lib/polyfills.ts";
  import "../app.css";
  import { afterNavigate, goto } from "$app/navigation";
  import { page } from "$app/state";
  import { onMount } from "svelte";
  import { api, ApiError, errorText } from "#lib/api.ts";
  import Icon, { type IconName } from "#lib/Icon.svelte";
  import DrinkNote from "#lib/DrinkNote.svelte";
  import JuoTab from "#lib/JuoTab.svelte";
  import { rememberReturn, session } from "#lib/session.svelte.ts";
  import { logout } from "#lib/logout.ts";
  import { dismissAnnouncements, loadAnnouncements } from "#lib/announcements.ts";
  import { me as localMe } from "#lib/local/core.ts";
  import { loadLocal } from "#lib/local/store.ts";
  import { framed, type MiniAppControls, startMiniApp, takeLaunch } from "#lib/miniapp.ts";
  import { registerServiceWorker } from "#lib/serviceworker.ts";
  import { installErrorReporting } from "#lib/errorreport.ts";
  import InstallPrompt from "#lib/InstallPrompt.svelte";
  import UpdateBanner from "#lib/UpdateBanner.svelte";
  import { install, noteUse, openPopup, popupDue, watchInstall } from "#lib/install.svelte.ts";
  import { applyTheme } from "#lib/theme.ts";
  import Suspended from "#lib/Suspended.svelte";
  import Toasts from "#lib/Toasts.svelte";

  let { children } = $props();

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
  const onScreen = $derived(["/screen", "/cast", "/cast/send"].includes(page.url.pathname) || page.route.id === "/discord" || (page.route.id === "/tg" && framed));
  // The help, terms and privacy texts can be read before signing in.
  const onDocs = $derived(["/help", "/terms", "/privacy"].includes(page.url.pathname));

  // The logo is the way home, as on Alkometriikka; these are the header buttons after it. Phones get
  // them as a tab bar at the bottom instead (see `tabs`), and sign out in Settings.
  const nav: { href: string; label: string; icon: IconName }[] = [
    { href: "/log", label: "Juo", icon: "plus" },
    { href: "/logbook", label: "Päiväkirja", icon: "book" },
    { href: "/groups", label: "Ryhmät", icon: "users" },
    { href: "/settings", label: "Asetukset", icon: "settings" },
  ];
  // An admin has suspended the account: only its data, signing out and the texts (Suspended.svelte).
  const suspension = $derived(session.me?.restrictions.find((r) => r.scope === "all") ?? null);
  // Only for admins (ADMIN_IDS); the API answers 404 to everyone else anyway.
  const links = $derived(suspension ? [] : session.me?.admin ? [...nav, { href: "/admin", label: "Ylläpito", icon: "shield" as IconName }] : nav);
  const navButton = "btn gap-1.75 px-2.5 [&_svg]:size-[1.3rem]";
  const current = (href: string) => page.url.pathname === href || page.url.pathname.startsWith(`${href}/`);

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
    const launch = takeLaunch();
    if (onScreen) {
      session.ready = true;
      return;
    }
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
          else session.notice = `Automaattinen kirjautuminen ei onnistunut: ${errorText(e)}`;
        }
      }
    }
    try {
      session.me = await api.me();
      if (!session.me.restrictions.some((r) => r.scope === "all")) await loadAnnouncements();
    } catch (e) {
      session.me = null;
      // Not signed in on the server (or it can't be reached): a local account on this device is
      // used as it is. It works offline too, except for the catalogue search.
      const local = await loadLocal();
      if (local) {
        session.local = true;
        session.me = localMe(local);
      } else {
        // Only a 401 means signed out. A 5xx or 429 (the bot restarting, Cloudflare's 502) must not
        // send a signed-in person to the sign-in page as if they had been logged out.
        session.offline = !(e instanceof ApiError && e.status === 401);
      }
    }
    session.ready = true;
  });

  // Signed out (first load, expired session or logout): the only page is the sign-in. The Mini
  // App's entry page (routes/tg) decides that itself: the sign-up, or a pikakutsu's own page.
  $effect(() => {
    if (session.ready && !session.me && !onLogin && !onScreen && !onDocs && !session.offline && page.route.id !== "/tg") {
      rememberReturn(page.url.pathname + page.url.search); // with what was shared to /share
      goto("/login", { replaceState: true });
    }
  });

  // Installing as an app (#lib/install.svelte.ts): use is noted once signed in, and the popup opens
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

  // Phones: five tabs with Juo raised in the middle as the main action. Ylläpito stays in the header
  // (as an icon) so that Juo can stay centred; a suspended account gets no tabs.
  const tab = (href: string) => nav.find((n) => n.href === href)!;
  const tabs = $derived(links.length ? [{ href: "/", label: "Etusivu", icon: "home" as IconName }, tab("/logbook"), tab("/log"), tab("/groups"), tab("/settings")] : []);
  const currentTab = (href: string) => (href === "/" ? page.url.pathname === "/" : current(href));
  /** Where the bar's marker sits (the tabs are equal fifths); none on Juo, whose circle lights up instead. */
  const markerAt = $derived(tabs.findIndex((t) => t.href !== "/log" && currentTab(t.href)));
  // While hidden it stays over the tab it left, so it fades there rather than sliding away.
  let markerLast = 0;
  const markerTab = $derived(markerAt >= 0 ? (markerLast = markerAt) : markerLast);
</script>

<svelte:head><title>Bläkkiskili</title></svelte:head>

{#snippet brand(href: string, label: string)}
  <a class="mr-auto flex shrink-0 items-center gap-3 no-underline" {href} aria-label={label}>
    <img class="block size-[40px] rounded-md" src="/kili-head-96.jpg" alt="" width="40" height="40" />
    <!-- phones have at most one icon beside it (the buttons are the bottom tab bar), so it always fits -->
    <span class="text-[1.75rem] leading-none tracking-tight text-wordmark max-[40rem]:text-[1.45rem]">Bläkkiskili</span>
  </a>
{/snippet}

{#if session.me && !onScreen}
  <header class="flex items-center gap-3 border-b border-line bg-surface-1 px-4 py-2">
    {@render brand("/", "Bläkkiskili, etusivu")}
    <!-- phones: the links are the bottom tab bar, so this keeps only Ylläpito, or sign-out for a
         suspended account; with neither it goes, so screen readers don't list an empty menu -->
    <nav class={["flex items-center gap-2 max-[40rem]:gap-1.5", links.length > 0 && !session.me.admin && "max-[40rem]:hidden"]} aria-label="Päävalikko">
      {#each links as item (item.href)}
        <!-- Ylläpito isn't one of the phones' tabs, so it stays here as an icon. -->
        <a class={[navButton, item.href !== "/admin" && "max-[40rem]:hidden"]} href={item.href} aria-current={current(item.href) ? "page" : undefined} aria-label={item.label}>
          <span class="max-[40rem]:hidden">{item.label}</span><Icon name={item.icon} />
        </a>
      {/each}
      <!-- A local account has nothing to sign out of (Settings can delete it or move it online), and
           the Mini App would sign in again on its next launch.
           Phones sign out in Settings, except a suspended account, which has no tab bar or Settings. -->
      {#if !session.local && !session.miniApp}
        <button class={[navButton, links.length > 0 && "max-[40rem]:hidden"]} onclick={logout} aria-label="Kirjaudu ulos" title="Kirjaudu ulos">
          <Icon name="logout" />
        </button>
      {/if}
    </nav>
  </header>
{/if}

{#if session.ready && !session.me && onDocs}
  <!-- Signed out on a public text: the way back to the sign-in. -->
  <header class="flex items-center gap-3 border-b border-line bg-surface-1 px-4 py-2">
    {@render brand("/login", "Bläkkiskili, kirjautuminen")}
    <nav class="flex items-center gap-2 max-[40rem]:gap-1.5" aria-label="Päävalikko">
      <a class={navButton} href="/login"><span class="max-[40rem]:hidden">Kirjaudu</span><Icon name="login" /></a>
    </nav>
  </header>
{/if}

{#if session.notice}
  <div class="notice mx-auto mt-4 w-[calc(100%-2rem)] max-w-[74rem]" role="status">
    <span>{session.notice}</span>
    <button class="btn btn-ghost btn-sm ml-auto" onclick={() => (session.notice = "")} aria-label="Sulje"><Icon name="x" /></button>
  </div>
{/if}

{#if !onScreen && session.announcements.length > 0}
  <div class="notice mx-auto mt-4 w-[calc(100%-2rem)] max-w-[74rem] items-start" role="region" aria-label="Tiedotteet">
    <div class="min-w-0 flex-1 space-y-1">
      {#each session.announcements as announcement (announcement.id)}
        <p class="whitespace-pre-line">{#each announcement.runs as run, i (i)}{#if run.href}<a href={run.href} rel="noopener">{run.text}</a>{:else if run.code}<code>{run.text}</code>{:else if run.bold && run.italic}<b><i>{run.text}</i></b>{:else if run.bold}<b>{run.text}</b>{:else if run.italic}<i>{run.text}</i>{:else}{run.text}{/if}{/each}</p>
      {/each}
    </div>
    <button class="btn btn-ghost btn-sm ml-auto shrink-0" onclick={dismissAnnouncements} aria-label="Sulje tiedotteet"><Icon name="x" /></button>
  </div>
{/if}

<!-- a newer build was deployed while this page was open; screens and the Cast receiver keep going -->
{#if !onScreen}<UpdateBanner swUpdated={updated} />{/if}

<Toasts />
<DrinkNote />
{#if !onScreen}<InstallPrompt />{/if}

{#if !session.ready}
  <p class="page text-secondary">Ladataan…</p>
{:else if session.offline && !session.me && !onLogin && !onScreen && !onDocs}
  <p class="page text-danger">Yhteys palvelimeen ei toimi. Päivitä sivu hetken päästä.</p>
{:else if suspension && !onDocs && !onScreen && !onLogin}
  <Suspended restriction={suspension} />
{:else}
  {@render children()}
{/if}

{#if !onScreen && session.ready}
  <footer class="mx-auto flex w-[calc(100%-2rem)] max-w-[74rem] flex-wrap justify-between gap-x-6 gap-y-1 border-t border-line-soft pt-5 pb-6 text-xs text-muted [&_a]:text-inherit">
    <span>Promillet ovat laskennallisia arvioita, eivät mittaustulos.</span>
    <span class="flex flex-wrap gap-x-6 gap-y-1">
      <a href="/help">Ohje</a>
      <a href="/terms">Käyttöehdot</a>
      <a href="/privacy">Yksityisyys</a>
      <span>Tuotetiedot: <a href="https://alkometriikka.fi" rel="noopener">Alkometriikka</a></span>
    </span>
  </footer>
{/if}

{#if session.me && !onScreen && tabs.length}
  <!-- Phones: the main links at the bottom, where a thumb reaches them, above the home indicator.
       The spacer keeps the end of the page from hiding behind the bar and Juo's raised circle.
       The bar's background and top line are its ::before at z -1, so that Juo's dimming overlay
       (inside the bar's stacking context, at -z-10) falls between them and the page. -->
  <div class="hidden h-[calc(5.25rem+var(--inset-bottom))] max-[40rem]:block" aria-hidden="true"></div>
  <nav class="fixed inset-x-0 bottom-0 z-20 hidden pr-[var(--inset-right)] pb-[var(--inset-bottom)] pl-[var(--inset-left)] before:absolute before:inset-0 before:-z-1 before:border-t before:border-line before:bg-surface-1 max-[40rem]:flex" aria-label="Päävalikko">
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
      {:else}
        <a
          class={["flex min-h-[3.5rem] min-w-0 flex-1 flex-col items-center justify-end gap-0.5 px-0.5 pb-1.5 text-[0.79rem] leading-tight no-underline [&_svg]:size-[1.35rem]", currentTab(item.href) ? "font-bold text-link" : "text-secondary"]}
          href={item.href}
          aria-current={currentTab(item.href) ? "page" : undefined}
        >
          <!-- the icon hops as its tab becomes the current one -->
          <span class={["flex", currentTab(item.href) && "animate-hop"]}><Icon name={item.icon} /></span><span class="max-w-full truncate">{item.label}</span>
        </a>
      {/if}
    {/each}
  </nav>
{/if}
