<script lang="ts">
  import { largeTitle } from "#lib/pagetitle.svelte.ts";
  import { around, fill, lang, setLocale, T, type Locale } from "#lib/i18n.svelte.ts";
  import { ask } from "#lib/confirm.svelte.ts";
  import ErrorToast from "#lib/ErrorToast.svelte";
  import { goto } from "$app/navigation";
  import { onMount } from "svelte";
  import type { ChartName, Config, Gender, LoginPlatform, LoginProvider, LoginsView } from "../../../../shared/api.ts";
  import { api, ApiError, errorText } from "#lib/api.ts";
  import { saveBlob, saveFile } from "#lib/download.ts";
  import { cached, keep } from "#lib/cache.ts";
  import { date } from "#lib/format.ts";
  import Icon from "#lib/Icon.svelte";
  import { logout } from "#lib/logout.ts";
  import { addToHomeScreen, haptic, type HomeScreen, watchHomeScreen } from "#lib/miniapp.ts";
  import { installMethod, openPopup, separateStorage } from "#lib/install.svelte.ts";
  import { addPasskey, decodeTelegramResult, goToProvider, goToTelegram, isOAuthProvider, LOGIN_ICONS, loginName, passkeysSupported } from "#lib/logins.ts";
  import { session } from "#lib/session.svelte.ts";
  import { movedText, moveToAccount, setMoving } from "#lib/local/migrate.ts";
  import { clearLocal, loadLocal } from "#lib/local/store.ts";
  import { disablePush, enablePush, pushState, pushSupported } from "#lib/push.ts";
  import type { LocalData } from "#lib/local/core.ts";
  import { chooseTheme, type ThemeChoice, themeChoice } from "#lib/theme.ts";
  import { flush, forgetOutbox, outbox } from "#lib/outbox.svelte.ts";
  import { badgeNeedsPermission, badgeOn, badgeSupported, chooseBadge, clearBadge } from "#lib/badge.ts";

  const me = session.me!;

  // Light or dark, or the device's (in the Mini App, Telegram's): this browser only, applied at once.
  let theme = $state<ThemeChoice>(themeChoice());
  const themes: { id: ThemeChoice; label: string }[] = $derived([
    { id: "auto", label: session.miniApp ? T.settings.themes.auto_telegram : T.settings.themes.auto },
    { id: "light", label: T.settings.themes.light },
    { id: "dark", label: T.settings.themes.dark },
  ]);

  // The language: the account's, for the site and the bots (a local account's is this browser's).
  const LANGUAGES: { id: Locale; label: string }[] = [
    { id: "fi", label: "Suomi" },
    { id: "en", label: "English" },
  ];
  let languageError = $state("");
  async function chooseLanguage(locale: Locale) {
    const before = lang.current;
    setLocale(locale);
    languageError = "";
    if (session.local || !session.me) return;
    try {
      session.me = await api.patchMe({ locale });
    } catch (err) {
      setLocale(before);
      languageError = errorText(err);
    }
  }
  let name = $state(me.name);
  let chartName = $state<ChartName>(me.chartName);
  let weight = $state(String(me.weight));
  let height = $state(String(me.height));
  let gender = $state<Gender>(me.gender);
  let message = $state("");
  let error = $state("");
  let busy = $state(false);

  // Browsers signed in to this account (this one included); null until known.
  // As last seen until the fresh answers are in (#lib/cache.ts), so the page doesn't grow as they come.
  let sessions = $state<number | null>(cached("sessions") ?? null);
  let outBusy = $state(false);
  let outError = $state("");

  // Ways to sign in: the account's logins, and the site's methods it could add.
  let logins = $state<LoginsView | null>(cached("logins") ?? null);
  /** An action here answered with the logins: newer than the page's first answer. */
  let loginsChanged = false;
  const keptConfig = cached<Config>("config");
  let providers = $state<LoginProvider[]>(keptConfig?.loginProviders ?? []);
  let botId = $state(keptConfig?.botId ?? 0);
  let loginBusy = $state(false);
  let loginMessage = $state("");
  let loginError = $state("");
  const has = (p: LoginPlatform) => !!logins?.logins.some((l) => l.platform === p);
  const addable = $derived(
    providers.filter((p) => (p === "passkey" ? passkeysSupported() : !has(p))) as LoginProvider[],
  );
  const usableCount = $derived(logins?.logins.filter((l) => l.usable).length ?? 0);

  // Web Push: warn this browser before an inactive account is deleted, so a login without
  // Telegram is still warned. Only on when the server is configured and the browser can.
  let pushConfigured = $state(keptConfig?.push === true);
  // Installing the site as an app (#lib/install.svelte.ts); null once installed or where it can't be.
  // Not in the Mini App, whose home screen shortcut is Telegram's (Aloitusnäyttö below).
  const installable = $derived(session.miniApp ? null : installMethod());

  // The installed app's icon badge (#lib/badge.ts): this device only.
  const badgeOffered = badgeSupported();
  let badge = $state(badgeOn());
  let badgeBusy = $state(false);
  let badgeError = $state("");
  async function toggleBadge(input: HTMLInputElement) {
    badgeBusy = true;
    badgeError = "";
    if (typeof navigator.vibrate === "function") haptic("selection"); // Safari's switch ticks by itself
    const want = !badge;
    if (await chooseBadge(want)) badge = want;
    else badgeError = T.settings.badge_blocked;
    input.checked = badge; // refused: the box goes back
    badgeBusy = false;
  }
  // The Mini App's home screen shortcut (Telegram's own prompt): offered until it is there.
  let homeScreen = $state<HomeScreen | null>(null);
  onMount(() => watchHomeScreen((status) => (homeScreen = status)));

  // The commit the site and bots run, linked to its page: for bug reports. Local accounts too.
  let version = $state<Config["version"]>(null);
  onMount(() => {
    api.config().then((c) => (version = c.version), () => undefined);
  });
  // Big announcements as messages (Telegram, Discord DM, Web Push), or only on the next visit.
  let announceBusy = $state(false);
  let announceError = $state("");
  async function toggleAnnouncements(input: HTMLInputElement) {
    announceBusy = true;
    announceError = "";
    if (typeof navigator.vibrate === "function") haptic("selection"); // Safari's switch ticks by itself
    try {
      session.me = await api.patchMe({ announcementMessages: input.checked });
    } catch (err) {
      announceError = errorText(err);
    }
    input.checked = session.me?.announcementMessages !== false; // refused: the box goes back
    announceBusy = false;
  }
  let pushOn = $state(false);
  let pushBlocked = $state(false);
  let pushBusy = $state(false);
  let pushError = $state("");

  async function refreshPush() {
    const s = await pushState();
    pushOn = s === "on";
    pushBlocked = s === "blocked";
  }

  async function togglePush() {
    pushBusy = true;
    pushError = "";
    try {
      const s = pushOn ? await disablePush() : await enablePush();
      pushOn = s === "on";
      pushBlocked = s === "blocked";
    } catch (err) {
      pushError = errorText(err);
    } finally {
      pushBusy = false;
    }
  }

  async function loginAction(action: () => Promise<unknown>, done = "") {
    loginBusy = true;
    loginError = "";
    loginMessage = "";
    try {
      const r = await action();
      if (r === false) return; // cancelled in the browser's dialog
      logins = keep("logins", await api.logins());
      loginsChanged = true;
      loginMessage = done;
    } catch (err) {
      loginError = errorText(err);
    } finally {
      loginBusy = false;
    }
  }

  function addLogin(p: LoginProvider) {
    if (p === "telegram") return goToTelegram(botId, "/settings");
    if (p === "passkey") return loginAction(addPasskey, T.settings.passkey_added);
    loginBusy = true;
    goToProvider(p, true).catch((err) => {
      loginError = errorText(err);
      loginBusy = false;
    });
  }

  async function removeLogin(p: LoginPlatform) {
    if (!(await ask({ text: fill(T.settings.remove_login_ask, { name: loginName(p) }), ok: T.settings.remove, danger: true }))) return;
    void loginAction(() => api.removeLogin(p), fill(T.settings.login_removed, { name: loginName(p) }));
  }

  async function removePasskey(id: string) {
    if (!(await ask({ text: T.settings.remove_passkey_ask, ok: T.settings.remove, danger: true }))) return;
    void loginAction(() => api.removePasskey(id), T.settings.passkey_removed);
  }

  // Back from adding a login: OAuth providers through the server (#linked=… or #error=…),
  // Telegram's page straight here (#tgAuthResult=…). Off the address bar right away.
  async function handleFragment() {
    const params = new URLSearchParams(location.hash.slice(1));
    if (![...params.keys()].length) return;
    history.replaceState(null, "", location.pathname);
    const linked = params.get("linked");
    const failed = params.get("error");
    const telegram = params.get("tgAuthResult");
    if (isOAuthProvider(linked)) loginMessage = fill(T.settings.login_added, { name: loginName(linked) });
    if (failed) loginError = errorText(new ApiError(0, failed));
    if (telegram !== null) {
      let data: unknown;
      try {
        data = decodeTelegramResult(telegram);
      } catch {
        loginError = errorText(new ApiError(0, "cancelled"));
        return;
      }
      await loginAction(async () => {
        await api.linkTelegram(data);
        session.me = await api.me();
      }, T.settings.telegram_added);
    }
  }

  // A local account (this page then manages it), or one left on this device next to a server account.
  let localData = $state<LocalData | null>(null);
  let persisted = $state<boolean | null>(null);
  let moveBusy = $state(false);
  let moveError = $state("");

  function startMove() {
    setMoving(true);
    goto("/login");
  }

  async function moveHere() {
    moveBusy = true;
    moveError = "";
    try {
      const r = await moveToAccount(localData);
      localData = null;
      if (r) session.notice = movedText(r);
    } catch (err) {
      moveError = errorText(err);
    } finally {
      moveBusy = false;
    }
  }

  async function dropLocal() {
    if (!(await ask({ text: T.settings.drop_local_ask, ok: T.settings.drop_local_ok, danger: true }))) return;
    await clearLocal();
    localData = null;
  }

  onMount(async () => {
    // opened from a notification's button: SvelteKit's own jump to it came before the page was drawn
    if (location.hash === "#tietosi") requestAnimationFrame(() => document.getElementById("tietosi")?.scrollIntoView({ block: "start" }));
    localData = await loadLocal();
    if (session.local) {
      persisted = (await navigator.storage?.persisted?.().catch(() => null)) ?? null;
      return; // no server account: nothing else to load
    }
    void handleFragment();
    sessions = await api.sessions().then((r) => keep("sessions", r.count), () => null);
    const [view, config] = await Promise.all([api.logins().catch(() => null), api.config().catch(() => null)]);
    if (view && !loginsChanged) logins = keep("logins", view);
    if (config) keep("config", config);
    providers = config?.loginProviders ?? [];
    botId = config?.botId ?? 0;
    pushConfigured = config?.push === true;
    if (pushConfigured) await refreshPush().catch(() => undefined);
  });

  async function logoutEverywhere() {
    if (outbox.waiting.length) await flush("manual"); // drinks waiting for a connection: sent first if they can be
    const waiting = outbox.waiting.length ? T.settings.logout_all_waiting : "";
    if (!(await ask({ text: T.settings.logout_all_ask + waiting, ok: T.settings.sign_out, danger: true }))) return;
    outBusy = true;
    outError = "";
    try {
      await api.logoutEverywhere();
      await forgetOutbox();
      clearBadge();
      session.me = null;
      goto("/login");
    } catch (err) {
      outError = errorText(err);
      outBusy = false;
    }
  }

  // Download, import and delete the account's data.
  let exportBusy = $state(false);
  let gdprExportBusy = $state(false);
  let dataError = $state("");
  let importResults = $state<{ name: string; ok: boolean; message: string }[]>([]);
  let importBusy = $state(false);
  let deleteText = $state("");
  let deleteBusy = $state(false);
  let deleteError = $state("");
  const MAX_IMPORT_BYTES = 10 * 1024 * 1024;

  async function download() {
    exportBusy = true;
    dataError = "";
    try {
      await saveFile("/api/account/export", "blakkiskili.zip");
    } catch (err) {
      dataError = errorText(err);
    } finally {
      exportBusy = false;
    }
  }

  async function downloadGdpr() {
    gdprExportBusy = true;
    dataError = "";
    try {
      await saveFile("/api/account/gdpr-export", "blakkiskili-tiedot.zip");
    } catch (err) {
      dataError = errorText(err);
    } finally {
      gdprExportBusy = false;
    }
  }

  function downloadLocalGdpr() {
    if (!localData) return;
    const json = JSON.stringify({
      format: "blakkiskili-local-gdpr-export",
      exportedAt: new Date().toISOString(),
      profile: localData.profile,
      drinks: localData.drinks,
      favorites: localData.favorites,
    }, null, 2);
    saveBlob(new Blob([json], { type: "application/json;charset=utf-8" }), "blakkiskili-tiedot.json");
  }

  async function importFiles(e: Event) {
    const input = e.currentTarget as HTMLInputElement;
    try {
      await importList([...(input.files ?? [])]);
    } finally {
      input.value = "";
    }
  }

  // CSV files opened with the installed app on a computer (the manifest's file_handlers, Chromium):
  // the app opens here and imports them as if they were chosen above.
  type LaunchParams = { files?: readonly { kind: string; getFile(): Promise<File> }[] };
  onMount(() => {
    const queue = (window as Window & { launchQueue?: { setConsumer(consumer: (params: LaunchParams) => void): void } }).launchQueue;
    queue?.setConsumer(async (params) => {
      const handles = (params.files ?? []).filter((h) => h.kind === "file");
      if (!handles.length) return;
      if (session.local || !me.telegram) {
        session.notice = T.settings.import_needs_telegram;
        return;
      }
      const files = await Promise.all(handles.map((h) => h.getFile()));
      document.getElementById("tietosi")?.scrollIntoView({ block: "start" });
      await importList(files);
    });
  });

  async function importList(chosen: File[]) {
    // user.csv first: it can create or update the body data the others are checked against.
    const files = [...chosen].sort((a, b) => Number(b.name.startsWith("user")) - Number(a.name.startsWith("user")));
    if (!files.length || importBusy) return;
    importBusy = true;
    dataError = "";
    importResults = [];
    try {
      for (const file of files) {
        if (file.size > MAX_IMPORT_BYTES) {
          importResults = [...importResults, { name: file.name, ok: false, message: T.settings.too_big }];
          continue;
        }
        const r = await api.importFile(await file.text());
        importResults = [...importResults, { name: file.name, ...r }];
      }
      // user.csv may have changed the body data
      session.me = await api.me();
      weight = String(session.me.weight);
      height = String(session.me.height);
      gender = session.me.gender;
    } catch (err) {
      dataError = errorText(err);
    } finally {
      importBusy = false;
    }
  }

  async function deleteAccount() {
    deleteBusy = true;
    deleteError = "";
    try {
      await api.deleteAccount();
      await forgetOutbox(); // drinks still waiting to be sent go with the account
      clearBadge();
      session.local = false;
      session.me = null;
      goto("/login");
    } catch (err) {
      deleteError = errorText(err);
      deleteBusy = false;
    }
  }

  async function save(e: SubmitEvent) {
    e.preventDefault();
    busy = true;
    error = "";
    message = "";
    try {
      session.me = await api.patchMe({
        ...(me.telegram ? { chartName } : { name: name.trim() }),
        weight: Number(weight),
        height: Number(height),
        gender,
      });
      message = "Tallennettu.";
    } catch (err) {
      error = errorText(err);
    } finally {
      busy = false;
    }
  }
</script>

<svelte:head><title>{T.settings.title} · Bläkkiskili</title></svelte:head>

<main class="page">
<div class="mx-auto max-w-[46rem]">
  <div class="mb-5">
    <h1 use:largeTitle={T.settings.title}>{T.settings.title}</h1>
    <p class="mt-1.5 mb-0 text-lg text-secondary">{around(T.settings.intro, "name")[0]}<strong>{me.name}</strong>{around(T.settings.intro, "name")[1]}</p>
  </div>

  <form class="card card-panel" onsubmit={save}>
    {#if me.telegram}
      <fieldset class="mb-5">
        <legend class="mb-2 text-xl font-bold">{T.settings.chart_name}</legend>
        <label class="flex items-center gap-2.5 py-1.25"><input type="radio" bind:group={chartName} value="full" /> {T.settings.full_name}</label>
        <label class="flex items-center gap-2.5 py-1.25"><input type="radio" bind:group={chartName} value="username" /> {T.settings.username}</label>
      </fieldset>
    {:else}
      <label class="mb-5 grid max-w-[22rem] gap-1.25">
        <span class="text-xl font-bold">{T.settings.nickname}</span>
        <input type="text" bind:value={name} minlength="2" maxlength="32" autocomplete="nickname" required />
        <span class="text-sm text-secondary">{session.local ? T.settings.nickname_local : T.settings.nickname_shown}</span>
      </label>
    {/if}

    <h2 class="mb-2.5">{T.settings.body}</h2>
    <div class="mb-5 grid grid-cols-[repeat(auto-fit,minmax(9rem,1fr))] gap-3">
      <label class="grid gap-1.25">{T.settings.weight}<input type="number" inputmode="numeric" bind:value={weight} min="20" max="250" required /></label>
      <label class="grid gap-1.25">{T.settings.height}<input type="number" inputmode="numeric" bind:value={height} min="120" max="240" required /></label>
      <label class="grid gap-1.25">{T.settings.gender}
        <select bind:value={gender}>
          <option value="mies">{T.settings.male}</option>
          <option value="nainen">{T.settings.female}</option>
        </select>
      </label>
    </div>

    <div class="flex items-center gap-4">
      <button class="btn btn-primary" disabled={busy} type="submit"><Icon name="check" /> {T.settings.save}</button>
      <div aria-live="polite">
        {#if message}<p class="m-0">{message}</p>{/if}
        {#if error}<ErrorToast message={error} />{/if}
      </div>
    </div>
  </form>

  <section class="card card-panel mt-4">
    <h2 id="language-heading">{T.settings.language}</h2>
    <p class="text-secondary">{session.local ? T.settings.language_local : T.settings.language_text}</p>
    <fieldset aria-labelledby="language-heading">
      <div class="flex flex-wrap gap-2">
        {#each LANGUAGES as l (l.id)}
          <label class="flex cursor-pointer items-center gap-2 rounded-sm border border-line bg-raised px-2.75 py-1.75 has-checked:border-accent" lang={l.id}>
            <input type="radio" name="language" value={l.id} checked={lang.current === l.id} onchange={() => chooseLanguage(l.id)} /> {l.label}
          </label>
        {/each}
      </div>
    </fieldset>
    {#if languageError}<ErrorToast message={languageError} />{/if}
  </section>

  <section class="card card-panel mt-4">
    <h2 id="theme-heading">{T.settings.look}</h2>
    <p class="text-secondary">{T.settings.look_text}</p>
    <fieldset aria-labelledby="theme-heading">
      <div class="flex flex-wrap gap-2">
        {#each themes as t (t.id)}
          <label class="flex cursor-pointer items-center gap-2 rounded-sm border border-line bg-raised px-2.75 py-1.75 has-checked:border-accent">
            <input type="radio" name="theme" value={t.id} bind:group={theme} onchange={() => chooseTheme(t.id)} /> {t.label}
          </label>
        {/each}
      </div>
    </fieldset>
  </section>

  {#if session.local}
    <section class="card card-panel mt-4">
      <h2>{T.settings.local_title}</h2>
      <p class="text-secondary">
        {fill(T.settings.local_text, { drinks: localData?.drinks.length ?? 0, favorites: localData?.favorites.length ?? 0 })}{#if persisted === false}{separateStorage() ? T.settings.local_evict : T.settings.local_evict_app}{/if}
      </p>
      <p class="text-secondary">
        {T.settings.local_move}
      </p>
      <div class="flex flex-wrap items-center gap-2.5">
        <button class="btn btn-primary" onclick={startMove}><Icon name="upload" /> {T.settings.move_online}</button>
        <button class="btn" onclick={downloadLocalGdpr}><Icon name="download" /> {T.settings.download_all}</button>
      </div>
    </section>
  {:else}
  {#if localData}
    <section class="card card-panel mt-4">
      <h2>{T.settings.leftover_title}</h2>
      <p class="text-secondary">
        {fill(T.settings.leftover_text, { drinks: localData.drinks.length, name: localData.profile.name })}
      </p>
      <div class="flex flex-wrap items-center gap-2.5">
        <button class="btn btn-primary" disabled={moveBusy} onclick={moveHere}><Icon name="upload" /> {T.settings.move_here}</button>
        <button class="btn btn-ghost" disabled={moveBusy} onclick={dropLocal}><Icon name="trash" /> {T.settings.drop_local}</button>
      </div>
      {#if moveError}<ErrorToast message={moveError} />{/if}
    </section>
  {/if}

  <section class="card card-panel mt-4">
    <h2>{T.settings.logins}</h2>
    <p class="text-secondary">{T.settings.logins_text}</p>
    {#if logins}
      {#if usableCount === 0}
        <p class="notice">{T.settings.no_usable}</p>
      {:else if usableCount === 1 && addable.length}
        <p class="notice">{T.settings.only_one}</p>
      {/if}
      <ul class="my-3 grid gap-2 p-0">
        {#each logins.logins as l (l.platform)}
          <li class="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-md border border-line px-3 py-2">
            <strong class="inline-flex items-center gap-2"><Icon name={LOGIN_ICONS[l.platform]} /> {loginName(l.platform)}</strong>
            {#if l.current}<span class="text-sm text-secondary">{T.settings.this_browser}</span>{/if}
            {#if !l.usable}<span class="text-sm text-secondary">{T.settings.not_usable}</span>{/if}
            <span class="text-sm text-secondary">{fill(T.settings.added_on, { date: date(l.createdAt) })}</span>
            {#if l.platform !== "passkey" && !l.current && logins.logins.length > 1}
              <button class="btn btn-ghost btn-sm ml-auto" disabled={loginBusy} onclick={() => removeLogin(l.platform)}><Icon name="trash" /> {T.settings.remove}</button>
            {/if}
          </li>
          {#if l.platform === "passkey"}
            {#each logins.passkeys as k, i (k.id)}
              <li class="ml-5 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-md border border-line px-3 py-2">
                <Icon name="key" /> {fill(T.settings.passkey_n, { n: i + 1 })}
                <span class="text-sm text-secondary">
                  {fill(T.settings.passkey_dates, { created: date(k.createdAt) })}{#if k.lastUsedAt}{fill(T.settings.passkey_used, { used: date(k.lastUsedAt) })}{/if}
                </span>
                <!-- the last one would take this browser's login with it: the server refuses, so no button -->
                {#if logins.passkeys.length > 1 || !l.current}
                  <button class="btn btn-ghost btn-sm ml-auto" disabled={loginBusy} onclick={() => removePasskey(k.id)}><Icon name="trash" /> {T.settings.remove}</button>
                {/if}
              </li>
            {/each}
          {/if}
        {/each}
      </ul>
      {#if addable.length}
        <div class="flex flex-wrap gap-2.5">
          {#each addable as p (p)}
            <button class="btn" disabled={loginBusy || (p === "telegram" && !botId)} onclick={() => addLogin(p)}>
              <Icon name={LOGIN_ICONS[p]} /> {#if p === "passkey"}{T.settings.add_passkey}{:else}{fill(T.settings.add_login, { name: loginName(p) })}{/if}
            </button>
          {/each}
        </div>
      {/if}
    {/if}
    <div aria-live="polite">
      {#if loginMessage}<p class="mb-0">{loginMessage}</p>{/if}
      {#if loginError}<ErrorToast message={loginError} />{/if}
    </div>
  </section>

  <section class="card card-panel mt-4">
    <h2>{T.settings.sessions}</h2>
    <p class="text-secondary">
      {#if sessions !== null}
        {sessions === 1 ? T.settings.sessions_one : fill(T.settings.sessions_many, { n: sessions })}
      {/if}
      {T.settings.sessions_text}
    </p>
    <!-- On phones this is the only sign-out: the header has no button for it there. The Mini App
         has none: it signs in again whenever Telegram opens it. -->
    <div class="flex flex-wrap items-center gap-x-4 gap-y-2">
      {#if !session.local && !session.miniApp}
        <button class="btn" disabled={outBusy} onclick={logout}><Icon name="logout" /> {T.settings.sign_out}</button>
      {/if}
      <button class="btn btn-danger" disabled={outBusy} onclick={logoutEverywhere}><Icon name="logout" /> {T.settings.sign_out_everywhere}</button>
      {#if outError}<ErrorToast message={outError} />{/if}
    </div>
  </section>

  <section class="card card-panel mt-4">
    <h2>{T.settings.announcements}</h2>
    <p class="text-secondary">{T.settings.announcements_text}</p>
    <label class="flex items-center gap-2.5">
      <!-- `switch`: Safari draws an iOS switch, which ticks by itself; elsewhere a checkbox -->
      <input type="checkbox" switch checked={session.me?.announcementMessages !== false} disabled={announceBusy} onchange={(e) => toggleAnnouncements(e.currentTarget)} />
      {T.settings.announcements_messages}
    </label>
    {#if announceError}<ErrorToast message={announceError} />{/if}
  </section>

  {#if pushConfigured && pushSupported()}
    <section class="card card-panel mt-4">
      <h2>{T.settings.notifications}</h2>
      <p class="text-secondary">
        {T.settings.notifications_text}
      </p>
      {#if pushBlocked}
        <p class="notice">{T.settings.notifications_blocked}</p>
      {:else}
        <div class="flex items-center gap-4">
          <button class={["btn", pushOn ? "btn-danger" : "btn-primary"]} disabled={pushBusy} onclick={togglePush}>
            <Icon name={pushOn ? "bell-off" : "bell"} /> {pushOn ? T.settings.push_off : T.settings.push_on}
          </button>
          {#if pushError}<ErrorToast message={pushError} />{/if}
        </div>
      {/if}
    </section>
  {/if}

  {#if installable}
    <section class="card card-panel mt-4">
      <h2>{T.settings.app}</h2>
      <p class="text-secondary">
        {installable === "mac" ? T.settings.install_mac : installable === "prompt" ? T.settings.install_prompt : T.settings.install_home}
        {#if installable === "ios" && pushConfigured}iPhonessa ja iPadissa ilmoitukset toimivat vain asennetussa sovelluksessa.{/if}
      </p>
      {#if installable === "ios" && session.local}
        <p class="notice">{T.settings.install_safari}</p>
      {/if}
      <button class="btn btn-primary" onclick={() => openPopup("settings")}><Icon name="download" /> {installable === "prompt" ? T.settings.install : T.settings.how_install}</button>
    </section>
  {/if}

  {#if badgeOffered}
    <section class="card card-panel mt-4">
      <h2>{T.settings.icon}</h2>
      <p class="text-secondary">
        {T.settings.icon_text}
        {#if badgeNeedsPermission() && !badge}iPhonessa kuvakkeen numero tarvitsee luvan ilmoituksiin.{/if}
      </p>
      <label class="flex items-center gap-2.5">
        <!-- `switch`: Safari draws an iOS switch, which ticks by itself; elsewhere a checkbox -->
        <input type="checkbox" switch checked={badge} disabled={badgeBusy} onchange={(e) => toggleBadge(e.currentTarget)} />
        {T.settings.icon_count}
      </label>
      {#if badgeError}<ErrorToast message={badgeError} />{/if}
    </section>
  {/if}

  {#if homeScreen === "missed" || homeScreen === "unknown"}
    <section class="card card-panel mt-4">
      <h2>{T.settings.home_screen}</h2>
      <p class="text-secondary">{T.settings.home_screen_text}</p>
      <button class="btn btn-primary" onclick={addToHomeScreen}><Icon name="home" /> {T.settings.add_home}</button>
    </section>
  {/if}

  <section class="card card-panel mt-4">
    <h2>{T.year.settings_link}</h2>
    <p class="text-secondary">{T.year.settings_text}</p>
    <a class="btn" href="/year"><Icon name="calendar" /> {T.year.settings_link}</a>
  </section>

  <!-- #tietosi: the inactivity warning's "Lataa tiedot" button opens here (src/bot/inactivity.ts) -->
  <section class="card card-panel mt-4" id="tietosi">
    <h2>{T.settings.data}</h2>
    <p class="text-secondary">
      {@html T.settings.gdpr_html}
    </p>
    <div class="flex items-center gap-4">
      <button class="btn btn-primary" disabled={gdprExportBusy} onclick={downloadGdpr}><Icon name="download" /> {T.settings.download_all}</button>
    </div>

    <h3 class="mt-6 mb-1.5 text-lg">{T.settings.legacy}</h3>
    <p class="text-secondary">
      {T.settings.legacy_text}
    </p>
    {#if !me.telegram}
      <p class="notice">{T.settings.legacy_needs_telegram}</p>
    {/if}
    <div class="flex items-center gap-4">
      <button class="btn" disabled={exportBusy || !me.telegram} onclick={download}><Icon name="download" /> {T.settings.download}</button>
    </div>

    <h3 class="mt-6 mb-1.5 text-lg">{T.settings.import}</h3>
    <p class="text-secondary">
      {@html T.settings.import_html}
    </p>
    <label
      class={[
        "btn relative focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-brand-2",
        importBusy || !me.telegram ? "cursor-default opacity-55" : "cursor-pointer",
      ]}
    >
      <Icon name="upload" /> {T.settings.choose_files}
      <!-- The real input stays in the page for keyboards and screen readers, but invisible. -->
      <input class="absolute inset-0 size-full cursor-[inherit] opacity-0" type="file" accept=".csv,text/csv" multiple disabled={importBusy || !me.telegram} onchange={importFiles} />
    </label>
    {#if importResults.length}
      <ul class="mt-3" aria-live="polite">
        {#each importResults as r}
          <li class={["my-1.25", !r.ok && "text-danger"]}><strong>{r.name}</strong>: {r.message}</li>
        {/each}
      </ul>
    {/if}
    {#if dataError}<ErrorToast message={dataError} />{/if}
  </section>

  {/if}

  <section class="card card-panel mt-4">
    <h2>{T.parts.delete_account.title}</h2>
    <p class="text-secondary">
      {#if session.local}
        {T.settings.delete_local}
      {:else}
        {T.settings.delete_account}
      {/if}
    </p>
    <details>
      <summary class="cursor-pointer font-semibold">{T.parts.delete_account.open}</summary>
      <form
        class="mt-3 grid max-w-[22rem] gap-3"
        onsubmit={(e) => {
          e.preventDefault();
          void deleteAccount();
        }}
      >
        <label class="grid gap-1.25"><span>{T.parts.delete_account.type_before} <strong>{T.parts.delete_account.word}</strong> {T.parts.delete_account.type_after}</span>
          <input type="text" bind:value={deleteText} autocomplete="off" />
        </label>
        <button class="btn btn-danger" type="submit" disabled={deleteBusy || deleteText.trim().toLowerCase() !== T.parts.delete_account.word}>
          <Icon name="trash" /> {T.parts.delete_account.button}
        </button>
      </form>
      {#if deleteError}<ErrorToast message={deleteError} />{/if}
    </details>
  </section>

  {#if version}
    <p class="mt-4 text-center text-xs text-secondary">
      {T.settings.version}
      {#if version.url}
        <a href={version.url} target="_blank" rel="noopener"><code>{version.commit.slice(0, 7)}</code></a>
      {:else}
        <code>{version.commit.slice(0, 7)}</code>
      {/if}
    </p>
  {/if}
</div>
</main>
