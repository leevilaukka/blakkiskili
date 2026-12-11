<script lang="ts">
  import "#lib/polyfills.ts";
  import "../app.css";
  import { goto } from "$app/navigation";
  import { page } from "$app/state";
  import { onMount } from "svelte";
  import { api, ApiError } from "#lib/api.ts";
  import Icon, { type IconName } from "#lib/Icon.svelte";
  import { rememberReturn, session } from "#lib/session.svelte.ts";
  import { logout } from "#lib/logout.ts";
  import { dismissAnnouncements, loadAnnouncements } from "#lib/announcements.ts";
  import { me as localMe } from "#lib/local/core.ts";
  import { loadLocal } from "#lib/local/store.ts";
  import { registerServiceWorker } from "#lib/serviceworker.ts";
  import Suspended from "#lib/Suspended.svelte";

  let { children } = $props();

  // Signing in and signing up happen signed out.
  const onLogin = $derived(["/login", "/signup", "/liity", "/jam"].includes(page.url.pathname) || page.url.pathname.startsWith("/liity/"));
  // Event screens are opened by a link and need no account; so is the Discord Activity's screen,
  // matched by route: inside Discord the address is / with launch parameters (src/hooks.ts).
  const onScreen = $derived(["/screen", "/cast", "/cast/send"].includes(page.url.pathname) || page.route.id === "/discord");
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

  onMount(async () => {
    registerServiceWorker();
    if (onScreen) {
      session.ready = true;
      return;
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

  // Signed out (first load, expired session or logout): the only page is the sign-in.
  $effect(() => {
    if (session.ready && !session.me && !onLogin && !onScreen && !onDocs && !session.offline) {
      rememberReturn(page.url.pathname);
      goto("/login", { replaceState: true });
    }
  });

  // Phones: five tabs with Juo raised in the middle as the main action. Ylläpito stays in the header
  // (as an icon) so that Juo can stay centred; a suspended account gets no tabs.
  const tab = (href: string) => nav.find((n) => n.href === href)!;
  const tabs = $derived(links.length ? [{ href: "/", label: "Etusivu", icon: "home" as IconName }, tab("/logbook"), tab("/log"), tab("/groups"), tab("/settings")] : []);
  const currentTab = (href: string) => (href === "/" ? page.url.pathname === "/" : current(href));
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
    <!-- phones: the links are the bottom tab bar -->
    <nav class="flex items-center gap-2 max-[40rem]:gap-1.5" aria-label="Päävalikko">
      {#each links as item (item.href)}
        <!-- Ylläpito isn't one of the phones' tabs, so it stays here as an icon. -->
        <a class={[navButton, item.href !== "/admin" && "max-[40rem]:hidden"]} href={item.href} aria-current={current(item.href) ? "page" : undefined} aria-label={item.label}>
          <span class="max-[40rem]:hidden">{item.label}</span><Icon name={item.icon} />
        </a>
      {/each}
      <!-- A local account has nothing to sign out of (Settings can delete it or move it online).
           Phones sign out in Settings, except a suspended account, which has no tab bar or Settings. -->
      {#if !session.local}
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
       The spacer keeps the end of the page from hiding behind the bar and Juo's raised circle. -->
  <div class="hidden h-[calc(5.25rem+env(safe-area-inset-bottom))] max-[40rem]:block" aria-hidden="true"></div>
  <nav class="fixed inset-x-0 bottom-0 z-20 hidden border-t border-line bg-surface-1 pr-[env(safe-area-inset-right)] pb-[env(safe-area-inset-bottom)] pl-[env(safe-area-inset-left)] max-[40rem]:flex" aria-label="Päävalikko">
    {#each tabs as item (item.href)}
      {#if item.href === "/log"}
        <!-- The main action: a bigger circle rising out of the bar. Its ring is the bar's colour, so
             it cuts through the bar's top line. -->
        <a
          class={["flex min-h-[3.5rem] min-w-0 flex-1 flex-col items-center justify-end gap-0.5 px-0.5 pb-1.5 text-[0.79rem] leading-tight no-underline", currentTab(item.href) ? "font-bold text-link" : "text-secondary"]}
          href={item.href}
          aria-current={currentTab(item.href) ? "page" : undefined}
        >
          <span class={["-mt-7 flex size-[3.9rem] items-center justify-center rounded-full border-4 border-surface-1 text-white shadow-[0_3px_8px_rgb(0_0_0/28%)] [&_svg]:size-[1.75rem] [&_svg]:stroke-[2.6]", currentTab(item.href) ? "bg-brand-3" : "bg-brand-2"]}><Icon name={item.icon} /></span>
          <span class="max-w-full truncate">{item.label}</span>
        </a>
      {:else}
        <a
          class={["flex min-h-[3.5rem] min-w-0 flex-1 flex-col items-center justify-end gap-0.5 px-0.5 pb-1.5 text-[0.79rem] leading-tight no-underline [&_svg]:size-[1.35rem]", currentTab(item.href) ? "font-bold text-link" : "text-secondary"]}
          href={item.href}
          aria-current={currentTab(item.href) ? "page" : undefined}
        >
          <Icon name={item.icon} /><span class="max-w-full truncate">{item.label}</span>
        </a>
      {/if}
    {/each}
  </nav>
{/if}
