<script lang="ts">
  import { largeTitle } from "#lib/ui/pagetitle.svelte.ts";
  import { around, fill, LANGUAGE_NAMES, lang, LOCALES, setLocale, T, type Locale } from "#lib/i18n.svelte.ts";
  import { ask } from "#lib/ui/confirm.svelte.ts";
  import ErrorToast from "#lib/components/ui/ErrorToast.svelte";
  import { goto } from "$app/navigation";
  import { onMount } from "svelte";
  import type { ChartName, Config, Gender, LoginPlatform, LoginProvider, LoginsView, TelegramReturn } from "#shared/api.ts";
  import { OLD_DRINKS_MONTHS, type OldDrinksMonths } from "#shared/olddrinks.ts";
  import { api, ApiError, errorText } from "#lib/api.ts";
  import { saveBlob, saveFile } from "#lib/app/download.ts";
  import { cached, keep } from "#lib/cache.ts";
  import { date } from "#lib/format.ts";
  import Icon from "#lib/components/ui/Icon.svelte";
  import { logout } from "#lib/auth/logout.ts";
  import { addToHomeScreen, haptic, type HomeScreen, watchHomeScreen } from "#lib/app/miniapp.ts";
  import { evictsUnused, installMethod, openPopup, separateStorage } from "#lib/app/install.svelte.ts";
  import { addPasskey, goToProvider, goToTelegram, isOAuthProvider, LOGIN_ICONS, loginName, passkeysSupported, signalPasskeyGone, telegramReturn } from "#lib/auth/logins.ts";
  import { session } from "#lib/session.svelte.ts";
  import ApiTokens from "#lib/components/pages/ApiTokens.svelte";
  import SettingRow from "#lib/components/ui/SettingRow.svelte";
  import { countsOf, movedText, moveToAccount, setMoving, things } from "#lib/local/migrate.ts";
  import { clearLocal, loadLocal } from "#lib/local/store.ts";
  import { disablePush, enablePush, pushState, pushSupported } from "#lib/app/push.ts";
  import type { LocalData } from "#lib/local/core.ts";
  import { type Accent, ACCENTS } from "#lib/ui/accents.ts";
  import { accentChoice, chooseAccent, chooseTheme, type ThemeChoice, themeChoice } from "#lib/ui/theme.ts";
  import { forgetOutbox, outbox, sendBeforeLeaving } from "#lib/drinks/outbox.svelte.ts";
  import { badgeNeedsPermission, badgeOn, badgeSupported, chooseBadge, clearBadge } from "#lib/app/badge.ts";

  const me = session.me!;

  // Light, dark or superdark, or the device's (in the Mini App, Telegram's): this browser only, applied at once.
  let theme = $state<ThemeChoice>(themeChoice());
  const themes: { id: ThemeChoice; label: string }[] = $derived([
    { id: "auto", label: session.miniApp ? T.settings.themes.auto_telegram : T.settings.themes.auto },
    { id: "light", label: T.settings.themes.light },
    { id: "dark", label: T.settings.themes.dark },
    { id: "superdark", label: T.settings.themes.superdark },
  ]);
  let accent = $state<Accent>(accentChoice());

  // The language: the account's, for the site and the bots (a local account's is this browser's).
  const LANGUAGES: { id: Locale; label: string }[] = LOCALES.map((id) => ({ id, label: LANGUAGE_NAMES[id] }));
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
  // The chat login the name follows, or typed here.
  const loginNames = $derived(session.me?.loginNames ?? []);
  let nameFrom = $state<"telegram" | "discord" | "own">(me.nameFollows ?? "own");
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
  let tokenCount = $state(0); // API tokens, which signing out everywhere deletes too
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
  // Installing the site as an app (#lib/app/install.svelte.ts); null once installed or where it can't be.
  // Not in the Mini App, whose home screen shortcut is Telegram's (Aloitusnäyttö below).
  const installable = $derived(session.miniApp ? null : installMethod());

  // The installed app's icon badge (#lib/app/badge.ts): this device only.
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
  // The groups' look: a quiet heading over each card, rows divided inside it, radio chips.
  const GROUP = "mt-7 mb-2 px-1 text-base font-semibold text-secondary";
  const CARD = "card card-panel divide-y divide-line-soft overflow-hidden p-0";
  const CHIP = "flex cursor-pointer items-center gap-2 rounded-(--radius-control) border border-line bg-raised px-2.5 py-1.5 has-checked:border-accent";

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

  async function togglePush(input: HTMLInputElement) {
    pushBusy = true;
    pushError = "";
    if (typeof navigator.vibrate === "function") haptic("selection"); // Safari's switch ticks by itself
    try {
      const s = pushOn ? await disablePush() : await enablePush();
      pushOn = s === "on";
      pushBlocked = s === "blocked";
    } catch (err) {
      pushError = errorText(err);
    } finally {
      input.checked = pushOn; // refused or blocked: the switch goes back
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
    if (p === "passkey") return loginAction(addPasskey, T.settings.passkey_added);
    loginBusy = true;
    // the browser leaves for the login's page: this ends if that failed, or its back button came back here
    (p === "telegram" ? goToTelegram(botId, "link") : goToProvider(p, "link"))
      .catch((err) => void (loginError = errorText(err)))
      .finally(() => (loginBusy = false));
  }

  async function removeLogin(p: LoginPlatform) {
    if (!(await ask({ text: fill(T.settings.remove_login_ask, { name: loginName(p) }), ok: T.settings.remove, danger: true }))) return;
    void loginAction(async () => {
      await api.removeLogin(p);
      // Its names went with it, and the account's may have followed them.
      const now = (session.me = await api.me());
      name = now.name;
      nameFrom = now.nameFollows ?? "own";
    }, fill(T.settings.login_removed, { name: loginName(p) }));
  }

  async function removePasskey(id: string) {
    if (!(await ask({ text: T.settings.remove_passkey_ask, ok: T.settings.remove, danger: true }))) return;
    void loginAction(async () => {
      await api.removePasskey(id);
      signalPasskeyGone(id);
    }, T.settings.passkey_removed);
  }

  // Back from adding a login: OAuth providers through the server (#linked=… or #error=…),
  // Telegram's page straight here (?state=…#tgAuthResult=…). Off the address bar right away.
  async function handleFragment() {
    const params = new URLSearchParams(location.hash.slice(1));
    if (![...params.keys()].length) return;
    const { search } = location;
    history.replaceState(null, "", location.pathname);
    const linked = params.get("linked");
    const failed = params.get("error");
    const telegram = params.get("tgAuthResult");
    if (isOAuthProvider(linked)) loginMessage = fill(T.settings.login_added, { name: loginName(linked) });
    if (failed) loginError = errorText(new ApiError(0, failed));
    if (telegram !== null) {
      let data: TelegramReturn;
      try {
        data = telegramReturn(telegram, search);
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
      session.notice = movedText(await moveToAccount());
    } catch (err) {
      moveError = errorText(err);
    } finally {
      localData = await loadLocal(); // what didn't go is still here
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
    await sendBeforeLeaving(); // drinks waiting for a connection: sent first if they can be
    const waiting = outbox.waiting.length ? T.settings.logout_all_waiting : "";
    if (!(await ask({ text: T.settings.logout_all_ask + (tokenCount ? T.settings.logout_all_tokens : "") + waiting, ok: T.settings.sign_out, danger: true }))) return;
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

  // Old drinks deleted automatically. Choosing an age deletes at once, so it says how much and asks.
  let oldBusy = $state(false);
  let oldError = $state("");
  let oldDone = $state("");
  const ageLabel = (m: OldDrinksMonths) => (m % 12 ? T.settings.old_drinks_months(m) : T.settings.old_drinks_years(m / 12));
  const countValues = (n: { drinks: number; readings: number; mornings: number }) => ({ drinks: String(n.drinks), readings: String(n.readings), mornings: String(n.mornings) });
  async function chooseOldDrinks(select: HTMLSelectElement) {
    const months = OLD_DRINKS_MONTHS.find((m) => String(m) === select.value) ?? null;
    oldBusy = true;
    oldError = oldDone = "";
    try {
      const due = months && (await api.oldDrinks()).due.find((d) => d.months === months);
      if (!due || (await ask({ text: fill(T.settings.old_drinks_ask, { age: ageLabel(due.months), ...countValues(due) }), ok: T.settings.old_drinks_ok, danger: true }))) {
        const { deleted } = await api.setOldDrinks(months);
        if (session.me) session.me = { ...session.me, deleteOldMonths: months };
        oldDone = months ? fill(T.settings.old_drinks_done, countValues(deleted)) : T.settings.old_drinks_stopped;
      }
    } catch (err) {
      oldError = errorText(err);
    }
    select.value = String(session.me?.deleteOldMonths ?? ""); // cancelled or refused: the choice goes back
    oldBusy = false;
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
  // The site's CSV export comes as a zip, which can be imported as it is.
  const isZip = (f: File) => f.name.toLowerCase().endsWith(".zip") || f.type === "application/zip";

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
      mixes: localData.mixes ?? [],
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
    // user.csv (or a zip, which holds one) first: it can create or update the body data the
    // others are checked against.
    const first = (f: File) => f.name.startsWith("user") || isZip(f);
    const files = [...chosen].sort((a, b) => Number(first(b)) - Number(first(a)));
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
        if (isZip(file)) {
          // One line per CSV file in it, or one for the zip when it couldn't be imported at all.
          const r = await api.importZip(file);
          const lines = r.files.length ? r.files.map((f) => ({ ...f, name: `${f.name} (${file.name})` })) : [{ name: file.name, ok: r.ok, message: r.message ?? "" }];
          importResults = [...importResults, ...lines];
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
        ...(loginNames.length ? { chartName } : {}),
        ...(nameFrom !== "own" ? { nameFollows: nameFrom } : session.local ? { name: name.trim() } : { name: name.trim(), nameFollows: null }),
        weight: Number(weight),
        height: Number(height),
        gender,
      });
      message = T.settings.saved;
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
  <div class="page-top page-top-low"><span class="page-red" aria-hidden="true"></span>
    <h1 use:largeTitle={T.settings.title}>{T.settings.title}</h1>
    <p class="mt-1.5 mb-0 text-lg text-white/80">{around(T.settings.intro, "name")[0]}<strong>{me.name}</strong>{around(T.settings.intro, "name")[1]}</p>
  </div>

  <!-- Grouped like a phone's settings: a heading over each card, a row a setting (#lib/components/ui/SettingRow.svelte). -->
  <section aria-labelledby="g-profile">
    <h2 id="g-profile" class={GROUP}>{T.settings.group_profile}</h2>
    <form class="card card-panel p-4" onsubmit={save}>
      {#if loginNames.length}
        <fieldset class="mb-3">
          <legend class="mb-2 font-semibold">{T.settings.nickname}</legend>
          {#each loginNames as l (l.platform)}
            <label class="flex items-center gap-2.5 py-1.25"><input type="radio" bind:group={nameFrom} value={l.platform} /> <span class="min-w-0 break-words">{fill(T.settings.name_follow, { platform: loginName(l.platform), name: l.name })}</span></label>
          {/each}
          <label class="flex items-center gap-2.5 py-1.25"><input type="radio" bind:group={nameFrom} value="own" /> {T.settings.name_own}</label>
        </fieldset>
      {/if}
      <div class="mb-5 grid max-w-[22rem] gap-1.25">
        {#if nameFrom === "own"}
          <label class="grid gap-1.25">
            <span class={loginNames.length ? "sr-only" : "font-semibold"}>{T.settings.nickname}</span>
            <input type="text" bind:value={name} minlength="2" maxlength="32" autocomplete="nickname" required />
          </label>
        {/if}
        <span class="text-sm text-secondary">{session.local ? T.settings.nickname_local : T.settings.nickname_shown}</span>
      </div>
      {#if loginNames.length}
        <fieldset class="mb-5">
          <legend class="mb-2 font-semibold">{T.settings.chart_name}</legend>
          <label class="flex items-center gap-2.5 py-1.25"><input type="radio" bind:group={chartName} value="full" /> {T.settings.full_name}</label>
          <label class="flex items-center gap-2.5 py-1.25"><input type="radio" bind:group={chartName} value="username" /> {T.settings.username}</label>
        </fieldset>
      {/if}

      <h3 class="mt-0 mb-2 text-base font-semibold">{T.settings.body}</h3>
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
  </section>

  <!-- data in this browser: a local account's, or one left behind by one (to move or drop) -->
  {#if session.local}
    <section class="card card-panel mt-4">
      <h2 class="text-lg">{T.settings.local_title}</h2>
      <p class="text-secondary">
        {#if localData}{fill(T.settings.local_text, { things: things(countsOf(localData)) })}{/if}{#if evictsUnused()}{T.settings.local_week}{:else if persisted === false}{separateStorage() ? T.settings.local_evict : T.settings.local_evict_app}{/if}
      </p>
      <p class="text-secondary">
        {T.settings.local_move}
      </p>
      <div class="flex flex-wrap items-center gap-2.5">
        <button class="btn btn-primary" onclick={startMove}><Icon name="upload" /> {T.settings.move_online}</button>
        <button class="btn" onclick={downloadLocalGdpr}><Icon name="download" /> {T.settings.download_all}</button>
      </div>
    </section>
  {:else if localData}
    <section class="card card-panel mt-4">
      <h2 class="text-lg">{T.settings.leftover_title}</h2>
      <p class="text-secondary">
        {fill(T.settings.leftover_text, { things: things(countsOf(localData)), name: localData.profile.name })}
      </p>
      <div class="flex flex-wrap items-center gap-2.5">
        <button class="btn btn-primary" disabled={moveBusy} onclick={moveHere}><Icon name="upload" /> {T.settings.move_here}</button>
        <button class="btn btn-ghost" disabled={moveBusy} onclick={dropLocal}><Icon name="trash" /> {T.settings.drop_local}</button>
      </div>
      {#if moveError}<ErrorToast message={moveError} />{/if}
    </section>
  {/if}

  <section aria-labelledby="g-app">
    <h2 id="g-app" class={GROUP}>{T.settings.group_app}</h2>
    <div class={CARD}>
      <SettingRow title={T.settings.language} hint={session.local ? T.settings.language_local : T.settings.language_text}>
        <div class="flex flex-wrap gap-1.5" role="radiogroup" aria-label={T.settings.language}>
          {#each LANGUAGES as l (l.id)}
            <label class={CHIP} lang={l.id}>
              <input type="radio" name="language" value={l.id} checked={lang.current === l.id} onchange={() => chooseLanguage(l.id)} /> {l.label}
            </label>
          {/each}
        </div>
      </SettingRow>
      {#if languageError}<div class="px-4 py-2"><ErrorToast message={languageError} /></div>{/if}
      <SettingRow title={T.settings.look} hint={T.settings.look_text}>
        <div class="flex flex-wrap gap-1.5" role="radiogroup" aria-label={T.settings.look}>
          {#each themes as t (t.id)}
            <label class={CHIP}>
              <input type="radio" name="theme" value={t.id} bind:group={theme} onchange={() => chooseTheme(t.id)} /> {t.label}
            </label>
          {/each}
        </div>
      </SettingRow>
      <SettingRow title={T.settings.accent} hint={T.settings.accent_text}>
        <!-- the names are Finnish in every language (#lib/ui/accents.ts) -->
        <div class="flex flex-wrap gap-1.5" role="radiogroup" aria-label={T.settings.accent} lang="fi">
          {#each ACCENTS as a (a.id)}
            <label class={CHIP}>
              <input type="radio" name="accent" value={a.id} bind:group={accent} onchange={() => chooseAccent(a.id)} />
              <span class="size-3 flex-none rounded-full bg-(--dot) forced-color-adjust-none" style:--dot={a.dot} aria-hidden="true"></span>{a.name}
            </label>
          {/each}
        </div>
      </SettingRow>
      {#if !session.local}
        <!-- `switch`: Safari draws an iOS switch, which ticks by itself; elsewhere app.css does -->
        <SettingRow label title={T.settings.announcements_messages} hint={T.settings.announcements_text}>
          <input type="checkbox" switch checked={session.me?.announcementMessages !== false} disabled={announceBusy} onchange={(e) => toggleAnnouncements(e.currentTarget)} />
        </SettingRow>
        {#if announceError}<div class="px-4 py-2"><ErrorToast message={announceError} /></div>{/if}
        {#if pushConfigured && pushSupported()}
          <SettingRow label title={T.settings.notifications} hint={pushBlocked ? T.settings.notifications_blocked : T.settings.notifications_text}>
            <input type="checkbox" switch checked={pushOn} disabled={pushBusy || pushBlocked} onchange={(e) => togglePush(e.currentTarget)} />
          </SettingRow>
          {#if pushError}<div class="px-4 py-2"><ErrorToast message={pushError} /></div>{/if}
        {/if}
        {#if badgeOffered}
          <SettingRow label title={T.settings.icon_count} hint={T.settings.icon_text + (badgeNeedsPermission() && !badge ? T.settings.icon_ios_permission : "")}>
            <input type="checkbox" switch checked={badge} disabled={badgeBusy} onchange={(e) => toggleBadge(e.currentTarget)} />
          </SettingRow>
          {#if badgeError}<div class="px-4 py-2"><ErrorToast message={badgeError} /></div>{/if}
        {/if}
        {#if installable}
          <SettingRow
            title={T.settings.install}
            hint={(installable === "mac" ? T.settings.install_mac : installable === "prompt" ? T.settings.install_prompt : T.settings.install_home) + (installable === "ios" && pushConfigured ? T.settings.install_ios_push : "")}
          >
            <button class="btn btn-sm" onclick={() => openPopup("settings")}><Icon name="download" /> {installable === "prompt" ? T.settings.install_short : T.settings.how_install}</button>
          </SettingRow>
        {/if}
        {#if homeScreen === "missed" || homeScreen === "unknown"}
          <SettingRow title={T.settings.add_home} hint={T.settings.home_screen_text}>
            <button class="btn btn-sm" onclick={addToHomeScreen}><Icon name="home" /> {T.settings.add_short}</button>
          </SettingRow>
        {/if}
      {/if}
    </div>
  </section>

  {#if !session.local}
    <section aria-labelledby="g-account">
      <h2 id="g-account" class={GROUP}>{T.settings.group_account}</h2>
      <div class={CARD}>
        <div class="px-4 py-3">
          <h3 class="m-0 text-base font-semibold">{T.settings.logins}</h3>
          <p class="mt-0.5 mb-0 text-sm text-secondary">{T.settings.logins_text}</p>
          {#if logins && usableCount === 0}
            <p class="notice mt-2.5 mb-0">{T.settings.no_usable}</p>
          {:else if logins && usableCount === 1 && addable.length}
            <p class="notice mt-2.5 mb-0">{T.settings.only_one}</p>
          {/if}
        </div>
        {#if logins}
          {#each logins.logins as l (l.platform)}
            <div class="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2.5">
              <strong class="inline-flex items-center gap-2"><Icon name={LOGIN_ICONS[l.platform]} /> {loginName(l.platform)}</strong>
              {#if l.current}<span class="text-sm text-secondary">{T.settings.this_browser}</span>{/if}
              {#if !l.usable}<span class="text-sm text-secondary">{T.settings.not_usable}</span>{/if}
              <span class="text-sm text-secondary">{fill(T.settings.added_on, { date: date(l.createdAt) })}</span>
              {#if l.platform !== "passkey" && !l.current && logins.logins.length > 1}
                <button class="btn btn-ghost btn-sm ml-auto" disabled={loginBusy} onclick={() => removeLogin(l.platform)}><Icon name="trash" /> {T.settings.remove}</button>
              {/if}
            </div>
            {#if l.platform === "passkey"}
              {#each logins.passkeys as k, i (k.id)}
                <div class="flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5 pr-4 pl-10">
                  <Icon name="key" /> {fill(T.settings.passkey_n, { n: i + 1 })}
                  <span class="text-sm text-secondary">
                    {fill(T.settings.passkey_dates, { created: date(k.createdAt) })}{#if k.lastUsedAt}{fill(T.settings.passkey_used, { used: date(k.lastUsedAt) })}{/if}
                  </span>
                  {#if k.current}<span class="text-sm text-secondary">{T.settings.this_browser}</span>{/if}
                  <!-- the one this browser signed in with, or the last one, would take its login along: the server refuses, so no button -->
                  {#if !k.current && (logins.passkeys.length > 1 || !l.current)}
                    <button class="btn btn-ghost btn-sm ml-auto" disabled={loginBusy} onclick={() => removePasskey(k.id)}><Icon name="trash" /> {T.settings.remove}</button>
                  {/if}
                </div>
              {/each}
            {/if}
          {/each}
          {#if addable.length}
            <div class="flex flex-wrap gap-2 px-4 py-3">
              {#each addable as p (p)}
                <button class="btn btn-sm" disabled={loginBusy || (p === "telegram" && !botId)} onclick={() => addLogin(p)}>
                  <Icon name={LOGIN_ICONS[p]} /> {#if p === "passkey"}{T.settings.add_passkey}{:else}{fill(T.settings.add_login, { name: loginName(p) })}{/if}
                </button>
              {/each}
            </div>
          {/if}
        {/if}
        {#if loginMessage || loginError}
          <div class="px-4 py-2.5" aria-live="polite">
            {#if loginMessage}<p class="m-0">{loginMessage}</p>{/if}
            {#if loginError}<ErrorToast message={loginError} />{/if}
          </div>
        {/if}
        <!-- On phones this is the only sign-out: the header has no button for it there. The Mini App
             has none: it signs in again whenever Telegram opens it. -->
        <SettingRow stack title={T.settings.sessions} hint={(sessions === null ? "" : (sessions === 1 ? T.settings.sessions_one : fill(T.settings.sessions_many, { n: sessions })) + " ") + T.settings.sessions_text}>
          <div class="flex flex-wrap gap-2">
            {#if !session.miniApp}
              <button class="btn btn-sm" disabled={outBusy} onclick={logout}><Icon name="logout" /> {T.settings.sign_out}</button>
            {/if}
            <button class="btn btn-sm btn-danger" disabled={outBusy} onclick={logoutEverywhere}><Icon name="logout" /> {T.settings.sign_out_everywhere}</button>
          </div>
        </SettingRow>
        {#if outError}<div class="px-4 py-2"><ErrorToast message={outError} /></div>{/if}
        <ApiTokens bind:count={tokenCount} {version} />
      </div>
    </section>
  {/if}

  <!-- #tietosi: the inactivity warning's "Lataa tiedot" button opens here (src/bot/inactivity.ts) -->
  <section aria-labelledby="tietosi-heading" id="tietosi">
    <h2 id="tietosi-heading" class={GROUP}>{T.settings.data}</h2>
    <div class={CARD}>
      {#if !session.local}
        <SettingRow title={T.settings.export_all} hint={T.settings.export_all_text}>
          <button class="btn btn-sm btn-primary" disabled={gdprExportBusy} onclick={downloadGdpr}><Icon name="download" /> {T.settings.download_short}</button>
        </SettingRow>
        <!-- the year review: here all year; the home page offers it only in January -->
        <a class="press flex items-center gap-3 px-4 py-3 text-fg no-underline hover:bg-surface-2" href="/year">
          <span class="grid min-w-0 flex-1 gap-0.5">
            <span class="font-medium">{T.year.settings_link}</span>
            <span class="text-sm text-secondary">{T.year.settings_text}</span>
          </span>
          <Icon name="chevron-right" class="shrink-0 text-muted" />
        </a>
        <SettingRow label title={T.settings.old_drinks} hint={T.settings.old_drinks_text}>
          <select class="w-auto" value={String(session.me?.deleteOldMonths ?? "")} disabled={oldBusy} onchange={(e) => chooseOldDrinks(e.currentTarget)}>
            <option value="">{T.settings.old_drinks_off}</option>
            {#each OLD_DRINKS_MONTHS as m (m)}<option value={String(m)}>{ageLabel(m)}</option>{/each}
          </select>
        </SettingRow>
        {#if oldDone}<p class="m-0 px-4 py-2 text-sm text-secondary" role="status">{oldDone}</p>{/if}
        {#if oldError}<div class="px-4 py-2"><ErrorToast message={oldError} /></div>{/if}
        <details class="group px-4 py-3">
          <summary class="cursor-pointer font-medium">{T.settings.legacy}</summary>
          <p class="text-sm text-secondary">{T.settings.legacy_text}</p>
          {#if !me.telegram}
            <p class="notice">{T.settings.legacy_needs_telegram}</p>
          {/if}
          <button class="btn btn-sm" disabled={exportBusy || !me.telegram} onclick={download}><Icon name="download" /> {T.settings.download}</button>

          <h3 class="mt-5 mb-1 text-base font-semibold">{T.settings.import}</h3>
          <p class="mt-0 text-sm text-secondary">
            {@html T.settings.import_html}
          </p>
          <label
            class={[
              "btn btn-sm relative focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-brand-2",
              importBusy || !me.telegram ? "cursor-default opacity-55" : "cursor-pointer",
            ]}
          >
            <Icon name="upload" /> {T.settings.choose_files}
            <!-- The real input stays in the page for keyboards and screen readers, but invisible. -->
            <input class="absolute inset-0 size-full cursor-[inherit] opacity-0" type="file" accept=".csv,text/csv,.zip,application/zip" multiple disabled={importBusy || !me.telegram} onchange={importFiles} />
          </label>
          {#if importResults.length}
            <ul class="mt-3" aria-live="polite">
              {#each importResults as r}
                <li class={["my-1.25", !r.ok && "text-danger"]}><strong>{r.name}</strong>: {r.message}</li>
              {/each}
            </ul>
          {/if}
          {#if dataError}<ErrorToast message={dataError} />{/if}
        </details>
      {/if}
      <!-- opening it is the first step; typing the word is the second -->
      <details class="px-4 py-3">
        <summary class="cursor-pointer font-medium text-danger">{T.parts.delete_account.title}</summary>
        <p class="text-sm text-secondary">{session.local ? T.settings.delete_local : T.settings.delete_account}</p>
        <form
          class="grid max-w-[22rem] gap-3"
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
    </div>
  </section>

  {#if version}
    <p class="mt-6 text-center text-xs text-secondary">
      {T.settings.version}
      {#if version.url}
        <a href={version.url} target="_blank" rel="noopener"><code>{version.commit.slice(0, 7)}</code></a>
      {:else}
        <code>{version.commit.slice(0, 7)}</code>
      {/if}
      · <a href="/changelog">{T.settings.changelog}</a>
    </p>
  {/if}
</div>
</main>
