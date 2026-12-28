<script lang="ts">
  import ErrorToast from "#lib/components/ui/ErrorToast.svelte";
  import { fill, LANGUAGE_LINKS, lang, LOCALES, setLocale, T } from "#lib/i18n.svelte.ts";
  import { goto } from "$app/navigation";
  import { onMount } from "svelte";
  import type { LoginProvider, TelegramReturn } from "#shared/api.ts";
  import { startPath } from "#shared/startapp.ts";
  import { api, ApiError, configInPage, errorText } from "#lib/api.ts";
  import { loadAnnouncements } from "#lib/app/announcements.ts";
  import Icon from "#lib/components/ui/Icon.svelte";
  import Loading from "#lib/components/ui/Loading.svelte";
  import { goToProvider, goToTelegram, isOAuthProvider, LOGIN_ICONS, passkeysSupported, signInWithPasskey, telegramReturn, type OAuthProvider } from "#lib/auth/logins.ts";
  import { keptJam, session, takeReturn } from "#lib/session.svelte.ts";
  import { finishMove, isMoving, setMoving } from "#lib/local/migrate.ts";
  import { signupSource } from "#lib/auth/signupsource.ts";
  import { lastLogin, noteLoginStart, rememberLogin } from "#lib/auth/lastlogin.ts";

  let error = $state("");
  let working = $state(false);
  // A /web link waiting for a yes: anyone can send one, and theirs would sign in to their account.
  // `to`: the page it is for (the bot's /tiedot: downloading one's data), else null.
  let link = $state<{ token: string; name: string; to: string | null } | null>(null);
  // From the page itself, so the card has its buttons and its height from the first frame; loadOptions
  // asks for them where the server didn't write them (`vite dev`).
  let botUsername = $state(configInPage?.botUsername ?? "");
  let botId = $state(configInPage?.botId ?? 0);
  // Someone a known link brought here takes it along to the bot, whose /start then begins registering.
  const source = signupSource();
  const botStart = source ? `?start=tunnus_${source}` : "";
  let providers = $state<LoginProvider[]>(configInPage?.loginProviders ?? []);
  let localAccounts = $state(configInPage?.localAccounts ?? false);
  let discordBot = $state(!!configInPage?.discordInvite);
  // Shown after a passkey sign-in that produced no session, so a first-time visitor isn't left
  // with a silent no-op (there is no way to tell "no passkey here" from a cancelled dialog).
  let passkeyOffer = $state(false);
  // Moving this device's local account online ("Siirrä verkkoon" in Settings).
  const moving = isMoving();
  const oauth = $derived(providers.filter(isOAuthProvider));
  const passkeys = $derived(providers.includes("passkey") && passkeysSupported());
  const oauthName = (p: OAuthProvider) => T.auth.with_oauth[p];
  // The method this browser signed in with last time goes first, apart from the rest.
  let last = $state<LoginProvider | null>(lastLogin());
  const options = $derived<LoginProvider[]>(["telegram", ...oauth, ...(passkeys ? (["passkey"] as const) : [])]);
  const recent = $derived(last && options.includes(last) ? last : null);
  // One method full width (the one used last time, else Telegram), the rest two to a row under it.
  const first = $derived(recent ?? "telegram");
  const others = $derived(options.filter((p) => p !== first));

  /** `method`: the one used (`null`: the bot's /web link); left out, the one noted before a redirect. `to`: the page to open. */
  async function done(method?: LoginProvider | null, to: string | null = null) {
    rememberLogin(method);
    session.local = false; // a server session now; a local account on the device stays until moved
    session.me = await api.me();
    await loadAnnouncements();
    try {
      const moved = await finishMove();
      if (moved) session.notice = moved;
    } catch (e) {
      session.notice = fill(T.auth.move_failed, { error: errorText(e) });
    }
    // An invite link opened while signed out is waiting in sessionStorage (see /join).
    let pending: string | null = null;
    try {
      pending = keptJam() ? `/liity/${keptJam()}` : sessionStorage.getItem("kili-invite") ? "/join" : null;
    } catch {}
    const back = takeReturn();
    goto(to ?? pending ?? back ?? "/", { replaceState: true });
  }

  async function askLink(token: string, to: string | null) {
    working = true;
    error = "";
    link = null;
    try {
      link = { token, to, name: (await api.linkInfo(token)).name };
    } catch (e) {
      error = errorText(e);
      void loadOptions();
    }
    working = false;
  }

  function dropLink() {
    link = null;
    if (signedInHere()) return void goto("/", { replaceState: true });
    void loadOptions();
  }

  /** Signed in already: only a link that is for a page of its own is asked about then. */
  const signedInHere = () => !!session.me && !session.local;

  async function withLink({ token, to }: { token: string; to: string | null }) {
    working = true;
    error = "";
    link = null;
    try {
      await api.signInWithLink(token);
      // It may have been another account's until now: a fresh page keeps nothing of theirs.
      if (signedInHere()) return location.replace(to ?? "/");
      await done(null, to);
    } catch (e) {
      error = errorText(e);
      working = false;
      void loadOptions();
    }
  }

  /** Back from a provider's page with the browser's back button: the buttons again, or on if the sign-in went through after all. */
  async function cameBack() {
    try {
      session.me = await api.me();
    } catch {
      working = false; // still signed out
      return;
    }
    await done();
  }

  async function toTelegram() {
    working = true;
    error = "";
    try {
      await goToTelegram(botId, "login"); // the browser leaves for Telegram's page
      await cameBack();
    } catch (e) {
      error = errorText(e);
      working = false;
    }
  }

  async function withTelegram(back: TelegramReturn) {
    working = true;
    error = "";
    try {
      await api.signInWithTelegram(back);
      await done("telegram");
    } catch (e) {
      // No account yet: the server holds a sign-up for this Telegram login, as for the others.
      if (e instanceof ApiError && e.code === "not_registered") return goto("/signup", { replaceState: true });
      error = errorText(e);
      working = false;
      void loadOptions();
    }
  }

  async function withProvider(platform: OAuthProvider) {
    working = true;
    error = "";
    try {
      noteLoginStart(platform);
      await goToProvider(platform, "login"); // the browser leaves for the provider's page
      await cameBack();
    } catch (e) {
      error = errorText(e);
      working = false;
    }
  }

  async function withPasskey() {
    working = true;
    error = "";
    passkeyOffer = false;
    try {
      if (await signInWithPasskey()) return await done("passkey");
      passkeyOffer = true;
    } catch (e) {
      error = errorText(e);
    }
    working = false;
  }

  // /web in the bot gives /login#t=TOKEN (/tiedot and /data add &to=data, shared/startapp.ts), and
  // Telegram's sign-in comes back as /login?state=…#tgAuthResult=…. Both are in the fragment so they never reach a server log; remove
  // them from the address bar and history right away. OAuth providers come back through the
  // server, which sends the browser to /login#signedin or /login#error=<code>.
  function takeFragment(): { token?: string; to: string | null; telegram?: string; search: string; signedIn: boolean; failed?: string } {
    const params = new URLSearchParams(location.hash.slice(1));
    const token = params.get("t") ?? undefined;
    const to = startPath(params.get("to") ?? "");
    const telegram = params.get("tgAuthResult") ?? undefined;
    const signedIn = params.has("signedin");
    const failed = params.get("error") ?? undefined;
    const { search } = location;
    if (token || telegram !== undefined || signedIn || failed) history.replaceState(null, "", location.pathname);
    return { token, to, telegram, search, signedIn, failed };
  }

  function handleFragment(): boolean {
    const { token, to, telegram, search, signedIn, failed } = takeFragment();
    if (failed) error = errorText(new ApiError(0, failed));
    if (signedIn) {
      working = true;
      done().catch((e) => {
        error = errorText(e);
        working = false;
      });
      return true;
    }
    if (token) {
      askLink(token, to);
      return true;
    }
    if (telegram !== undefined) {
      let back: TelegramReturn;
      try {
        back = telegramReturn(telegram, search);
      } catch {
        error = T.auth.telegram_cancelled;
        return false;
      }
      withTelegram(back);
      return true;
    }
    return false;
  }

  // A link opened in a tab already showing this page only changes the fragment: the browser
  // doesn't load the page again, so the token arrives here instead of in onMount.
  function onHashChange() {
    if (!working) handleFragment();
  }

  // Signed in in another tab (or with the link in a new tab): move on when this one is looked at.
  async function onVisible() {
    if (document.visibilityState !== "visible" || working || session.me) return;
    try {
      session.me = await api.me();
    } catch {
      return; // still signed out
    }
    await done();
  }

  onMount(async () => {
    // A signed-in visitor sees this page only to answer a link that is for a page of its own.
    if (signedInHere() && !location.hash.includes("signedin") && !/[#&]to=/.test(location.hash)) return goto("/", { replaceState: true });
    // The Mini App's Telegram user has no account: the sign-up for that login is waiting.
    if (session.miniAppSignup) return goto("/signup", { replaceState: true });

    if (!handleFragment()) await loadOptions();
  });

  /** The sign-in methods, when nothing is being signed in with already (or it failed, or was turned down). */
  async function loadOptions() {
    last = lastLogin();

    // The Telegram button needs the bot's id, and the site's domain registered with BotFather
    // (/setdomain), or Telegram's page says "Bot domain invalid".
    try {
      const config = await api.config();
      botUsername = config.botUsername;
      botId = config.botId;
      providers = config.loginProviders;
      localAccounts = config.localAccounts;
      discordBot = config.discordInvite !== null;
    } catch (e) {
      error ||= errorText(e);
    }
  }
</script>

{#snippet option(p: LoginProvider, primary: boolean, wide = false)}
  {@const cls = ["btn justify-center", primary && "btn-primary", wide && "col-span-2"]}
  {#if p === "telegram"}
    <button class={cls} disabled={!botId} onclick={toTelegram}><Icon name={LOGIN_ICONS[p]} /> {T.auth.with_telegram}</button>
  {:else if p === "passkey"}
    <button class={cls} onclick={withPasskey}><Icon name={LOGIN_ICONS[p]} /> {T.auth.with_passkey}</button>
  {:else}
    <button class={cls} onclick={() => withProvider(p)}><Icon name={LOGIN_ICONS[p]} /> {oauthName(p)}</button>
  {/if}
{/snippet}

<svelte:head><title>{T.auth.page_title}</title></svelte:head>
<svelte:window onhashchange={onHashChange} />
<svelte:document onvisibilitychange={onVisible} />

<main class="page">
  <div class="front">
    <!-- the same as app.html's #intro, which is on screen until this is -->
    <div class="front-top page-top"><span class="page-red" aria-hidden="true"></span>
      <img src="/kili-256.jpg" alt="" width="96" height="96" />
      <div>
        <h1>Bläkkiskili</h1>
        <p>{T.auth.tagline}</p>
      </div>
    </div>

    <section class="front-sign card card-panel p-5 sm:p-7">
      {#if working}
        <!-- about as tall as the buttons it stands in for, so the page doesn't jump -->
        <div class="grid min-h-[27rem] place-content-center min-[52rem]:min-h-[25.75rem]" role="status"><Loading text={T.auth.signing_in} bare /></div>
      {:else if link}
        <h2 class="mb-2 mt-0 wrap-anywhere">{fill(T.auth.link_ask, { name: link.name })}</h2>
        <p class="mt-0 text-secondary">{T.auth.link_note}</p>
        <div class="grid gap-2.5">
          <button class="btn btn-primary justify-center" onclick={() => link && withLink(link)}>{T.auth.link_yes}</button>
          <button class="btn justify-center" onclick={dropLink}>{T.auth.link_no}</button>
        </div>
      {:else}
        {#if moving}
          <div class="notice mb-5">
            <div>
              <p class="mt-0">{T.auth.moving}</p>
              <a href="/settings" onclick={() => setMoving(false)}>{T.auth.cancel_move}</a>
            </div>
          </div>
        {/if}

        <h2 class="mb-4 mt-0">{T.auth.heading}</h2>
        {#if recent}
          <p class="mb-2 mt-0 text-sm font-semibold text-secondary">{T.auth.recent}</p>
        {/if}
        <div class="grid">{@render option(first, true)}</div>
        {#if others.length}
          <p
            class="my-4 flex items-center gap-3 text-sm text-secondary before:h-px before:flex-1 before:bg-line after:h-px after:flex-1 after:bg-line">
            {recent ? T.auth.or_other : T.auth.or}
          </p>
          <!-- An odd one out at the end takes the whole row. -->
          <div class="grid grid-cols-2 gap-2.5">
            {#each others as p, i (p)}
              {@render option(p, false, others.length % 2 === 1 && i === others.length - 1)}
            {/each}
          </div>
        {/if}

        {#if passkeyOffer}
          <div class="notice mt-3">
            <div>
              <p class="mt-0">{T.auth.no_passkey}</p>
              <a href="/signup?passkey"><Icon name="key" /> {T.auth.passkey_signup}</a>
            </div>
          </div>
        {/if}

        <div class="mt-6 border-t border-line pt-5">
          <h3 class="mb-2 text-base">{T.auth.new_user}</h3>
          <p class="text-sm text-secondary">
            {T.auth.new_user_text}
            {#if botUsername}<a href="https://t.me/{botUsername}{botStart}" target="_blank" rel="noopener">{T.auth.in_bot}</a>{:else}{T.auth.in_bot}{/if}{#if passkeys}{T.auth.or_passkey_before}<a href="/signup?passkey">{T.auth.or_passkey}</a>{/if}.
          </p>
          {#if localAccounts && !session.local && !moving}
            <a class="btn w-full" href="/signup?local"><Icon name="monitor" /> {T.auth.local}</a>
            <p class="mb-0 mt-2 text-xs text-secondary">{T.auth.local_note}</p>
          {/if}
        </div>

        <!-- The bots' /web: a single-use sign-in link, in a private chat (on a Discord server it opens the group's page). -->
        <details class="mt-5 text-sm text-secondary">
          <summary class="cursor-pointer">{T.auth.trouble}</summary>
          <p class="mb-0 mt-2">
            {@html discordBot ? T.auth.trouble_discord_html : T.auth.trouble_html}
          </p>
        </details>
      {/if}
      {#if error}<ErrorToast message={error} />{/if}
    </section>

    <section class="card card-panel flex flex-col p-5 sm:p-7" aria-labelledby="overview-title">
      <h2 id="overview-title" class="mt-0 mb-3 text-xl">{T.auth.overview}</h2>
      <p class="mt-0 text-secondary">
        {T.auth.overview_text}
      </p>
      <ul class="m-0 grid gap-2.5 pl-5 text-secondary list-disc">
        {#each T.auth.points as point}<li>{point}</li>{/each}
      </ul>
      <p class="mb-0 mt-4 text-sm text-secondary">
        {T.auth.estimates} <a href="/help">{T.auth.help}</a>.
      </p>
      <!-- Signed out, the site follows the browser's languages; this switches it (remembered here). -->
      <p class="mb-0 mt-auto flex flex-wrap gap-x-4 pt-3 text-sm">
        {#each LOCALES.filter((l) => l !== lang.current) as l (l)}
          <button class="btn btn-ghost btn-sm px-0" lang={l} onclick={() => setLocale(l)}>🌐 {LANGUAGE_LINKS[l]}</button>
        {/each}
      </p>
    </section>
  </div>
</main>
