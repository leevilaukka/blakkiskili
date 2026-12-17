<script lang="ts">
  import { largeTitle } from "#lib/pagetitle.svelte.ts";
  import { ask } from "#lib/confirm.svelte.ts";
  import ErrorToast from "#lib/ErrorToast.svelte";
  import { goto } from "$app/navigation";
  import { onMount } from "svelte";
  import type { ChartName, Config, Gender, LoginPlatform, LoginProvider, LoginsView } from "../../../../shared/api.ts";
  import { api, ApiError, errorText, responseError } from "#lib/api.ts";
  import { cached, keep } from "#lib/cache.ts";
  import { date } from "#lib/format.ts";
  import Icon from "#lib/Icon.svelte";
  import { logout } from "#lib/logout.ts";
  import { addToHomeScreen, haptic, type HomeScreen, watchHomeScreen } from "#lib/miniapp.ts";
  import { installMethod, openPopup, separateStorage } from "#lib/install.svelte.ts";
  import { addPasskey, decodeTelegramResult, goToProvider, goToTelegram, LOGIN_NAMES, passkeysSupported } from "#lib/logins.ts";
  import { session } from "#lib/session.svelte.ts";
  import { moveToAccount, setMoving } from "#lib/local/migrate.ts";
  import { clearLocal, loadLocal } from "#lib/local/store.ts";
  import { disablePush, enablePush, pushState, pushSupported } from "#lib/push.ts";
  import type { LocalData } from "#lib/local/core.ts";
  import { chooseTheme, type ThemeChoice, themeChoice } from "#lib/theme.ts";
  import { flush, forgetOutbox, outbox } from "#lib/outbox.svelte.ts";
  import { badgeNeedsPermission, badgeOn, badgeSupported, chooseBadge, clearBadge } from "#lib/badge.ts";

  const me = session.me!;

  // Light or dark, or the device's (in the Mini App, Telegram's): this browser only, applied at once.
  let theme = $state<ThemeChoice>(themeChoice());
  const themes: { id: ThemeChoice; label: string }[] = [
    { id: "auto", label: session.miniApp ? "Telegramin mukaan" : "Laitteen mukaan" },
    { id: "light", label: "Vaalea" },
    { id: "dark", label: "Tumma" },
  ];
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
    else badgeError = "Ilmoitukset on estetty: salli ne Bläkkiskilille laitteen asetuksista, niin juomien määrä voi näkyä kuvakkeessa.";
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
    if (p === "passkey") return loginAction(addPasskey, "Pääsyavain lisätty.");
    loginBusy = true;
    goToProvider(p, true).catch((err) => {
      loginError = errorText(err);
      loginBusy = false;
    });
  }

  async function removeLogin(p: LoginPlatform) {
    if (!(await ask({ text: `Poistetaanko kirjautumistapa ${LOGIN_NAMES[p]}?`, ok: "Poista", danger: true }))) return;
    void loginAction(() => api.removeLogin(p), `${LOGIN_NAMES[p]} poistettu.`);
  }

  async function removePasskey(id: string) {
    if (!(await ask({ text: "Poistetaanko pääsyavain? Sillä ei voi enää kirjautua.", ok: "Poista", danger: true }))) return;
    void loginAction(() => api.removePasskey(id), "Pääsyavain poistettu.");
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
    if (linked === "discord" || linked === "google" || linked === "microsoft") loginMessage = `${LOGIN_NAMES[linked]} lisätty. Voit nyt kirjautua myös sillä.`;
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
      }, "Telegram lisätty. Botti käyttää nyt samaa tunnusta.");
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
      if (r) session.notice = `Tämän laitteen tiedot siirrettiin tunnukseen: ${r.inserted} juomaa${r.favorites ? ` ja ${r.favorites} suosikkia` : ""}.`;
    } catch (err) {
      moveError = errorText(err);
    } finally {
      moveBusy = false;
    }
  }

  async function dropLocal() {
    if (!(await ask({ text: "Poistetaanko tämän laitteen paikalliset tiedot? Niitä ei voi palauttaa.", ok: "Poista tiedot", danger: true }))) return;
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
    const waiting = outbox.waiting.length ? " Yhteyttä odottavat juomat poistetaan tältä laitteelta." : "";
    if (!(await ask({ text: `Kirjaudutaanko ulos kaikilta laitteilta, myös tältä?${waiting}`, ok: "Kirjaudu ulos", danger: true }))) return;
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
      const res = await fetch("/api/account/export", { credentials: "same-origin" });
      if (!res.ok) throw await responseError(res);
      const url = URL.createObjectURL(await res.blob());
      const a = document.createElement("a");
      a.href = url;
      a.download = /filename="([^"]+)"/.exec(res.headers.get("content-disposition") ?? "")?.[1] ?? "blakkiskili.zip";
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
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
      const res = await fetch("/api/account/gdpr-export", { credentials: "same-origin" });
      if (!res.ok) throw await responseError(res);
      const url = URL.createObjectURL(await res.blob());
      const a = document.createElement("a");
      a.href = url;
      a.download = /filename="([^"]+)"/.exec(res.headers.get("content-disposition") ?? "")?.[1] ?? "blakkiskili-tiedot.zip";
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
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
    const url = URL.createObjectURL(new Blob([json], { type: "application/json;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = "blakkiskili-tiedot.json";
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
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
        session.notice = "CSV-tiedostojen tuonti toimii tunnuksella, johon on lisätty Telegram (Asetukset, Kirjautumistavat).";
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
          importResults = [...importResults, { name: file.name, ok: false, message: "Tiedosto on liian suuri." }];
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

<svelte:head><title>Asetukset · Bläkkiskili</title></svelte:head>

<main class="page">
<div class="mx-auto max-w-[46rem]">
  <div class="mb-5">
    <h1 use:largeTitle>Asetukset</h1>
    <p class="mt-1.5 mb-0 text-lg text-secondary">Tunnus <strong>{me.name}</strong>. Painon, pituuden ja sukupuolen perusteella arvioidaan promillet.</p>
  </div>

  <form class="card card-panel" onsubmit={save}>
    {#if me.telegram}
      <fieldset class="mb-5">
        <legend class="mb-2 text-xl font-bold">Nimi kuvaajissa</legend>
        <label class="flex items-center gap-2.5 py-1.25"><input type="radio" bind:group={chartName} value="full" /> Koko nimi (Telegramin etu- ja sukunimi)</label>
        <label class="flex items-center gap-2.5 py-1.25"><input type="radio" bind:group={chartName} value="username" /> Käyttäjätunnus (@nimi)</label>
      </fieldset>
    {:else}
      <label class="mb-5 grid max-w-[22rem] gap-1.25">
        <span class="text-xl font-bold">Nimimerkki</span>
        <input type="text" bind:value={name} minlength="2" maxlength="32" autocomplete="nickname" required />
        <span class="text-sm text-secondary">{session.local ? "Näkyy kuvaajassa." : "Näkyy ryhmissä ja kuvaajissa muille."}</span>
      </label>
    {/if}

    <h2 class="mb-2.5">Promillearvion tiedot</h2>
    <div class="mb-5 grid grid-cols-[repeat(auto-fit,minmax(9rem,1fr))] gap-3">
      <label class="grid gap-1.25">Paino (kg)<input type="number" inputmode="numeric" bind:value={weight} min="20" max="250" required /></label>
      <label class="grid gap-1.25">Pituus (cm)<input type="number" inputmode="numeric" bind:value={height} min="120" max="240" required /></label>
      <label class="grid gap-1.25">Sukupuoli
        <select bind:value={gender}>
          <option value="mies">Mies</option>
          <option value="nainen">Nainen</option>
        </select>
      </label>
    </div>

    <div class="flex items-center gap-4">
      <button class="btn btn-primary" disabled={busy} type="submit"><Icon name="check" /> Tallenna</button>
      <div aria-live="polite">
        {#if message}<p class="m-0">{message}</p>{/if}
        {#if error}<ErrorToast message={error} />{/if}
      </div>
    </div>
  </form>

  <section class="card card-panel mt-4">
    <h2 id="theme-heading">Ulkoasu</h2>
    <p class="text-secondary">Vaalea tai tumma teema. Valinta koskee vain tätä selainta.</p>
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
      <h2>Tiedot vain tällä laitteella</h2>
      <p class="text-secondary">
        Käytät Bläkkiskiliä ilman tunnusta: {localData?.drinks.length ?? 0} juomaa ja {localData?.favorites.length ?? 0} suosikkia on tallennettu vain tähän selaimeen.
        Jos selaimen tiedot tyhjennetään tai laite vaihtuu, ne häviävät.
        {#if persisted === false}Selain voi myös poistaa ne itse, jos tila käy vähiin{#if separateStorage()}.{:else}: sovelluksena asennettuna ne säilyvät varmemmin.{/if}{/if}
      </p>
      <p class="text-secondary">
        Siirrä tiedot verkkoon, niin voit käyttää ryhmiä, Telegram-bottia ja muita laitteita. Kirjaudu tai luo tunnus, ja juomasi ja suosikkisi siirretään siihen.
      </p>
      <div class="flex flex-wrap items-center gap-2.5">
        <button class="btn btn-primary" onclick={startMove}><Icon name="upload" /> Siirrä tiedot verkkoon</button>
        <button class="btn" onclick={downloadLocalGdpr}><Icon name="download" /> Lataa kaikki tiedot</button>
      </div>
    </section>
  {:else}
  {#if localData}
    <section class="card card-panel mt-4">
      <h2>Tällä laitteella on paikallisia tietoja</h2>
      <p class="text-secondary">
        Tähän selaimeen on tallennettu ilman tunnusta {localData.drinks.length} juomaa ({localData.profile.name}). Voit siirtää ne tähän tunnukseen
        (samoja juomia ei lisätä kahdesti) tai poistaa ne laitteelta.
      </p>
      <div class="flex flex-wrap items-center gap-2.5">
        <button class="btn btn-primary" disabled={moveBusy} onclick={moveHere}><Icon name="upload" /> Siirrä tähän tunnukseen</button>
        <button class="btn btn-ghost" disabled={moveBusy} onclick={dropLocal}><Icon name="trash" /> Poista laitteelta</button>
      </div>
      {#if moveError}<ErrorToast message={moveError} />{/if}
    </section>
  {/if}

  <section class="card card-panel mt-4">
    <h2>Kirjautumistavat</h2>
    <p class="text-secondary">Näillä tavoilla pääset tunnukseesi. Kun tapoja on useampi, pääset sisään, vaikka yksi lakkaisi toimimasta.</p>
    {#if logins}
      {#if usableCount === 0}
        <p class="notice">Mikään tunnuksesi kirjautumistavoista ei ole nyt sivustolla käytössä. Lisää toinen tapa, ettet jää ulos, kun kirjaudut seuraavan kerran.</p>
      {:else if usableCount === 1 && addable.length}
        <p class="notice">Sinulla on vain yksi kirjautumistapa. Lisää toinen varalle.</p>
      {/if}
      <ul class="my-3 grid gap-2 p-0">
        {#each logins.logins as l (l.platform)}
          <li class="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-md border border-line px-3 py-2">
            <strong>{LOGIN_NAMES[l.platform]}</strong>
            {#if l.current}<span class="text-sm text-secondary">tämä selain</span>{/if}
            {#if !l.usable}<span class="text-sm text-secondary">ei käytössä sivustolla nyt</span>{/if}
            <span class="text-sm text-secondary">lisätty {date(l.createdAt)}</span>
            {#if l.platform !== "passkey" && !l.current && logins.logins.length > 1}
              <button class="btn btn-ghost btn-sm ml-auto" disabled={loginBusy} onclick={() => removeLogin(l.platform)}><Icon name="trash" /> Poista</button>
            {/if}
          </li>
          {#if l.platform === "passkey"}
            {#each logins.passkeys as k, i (k.id)}
              <li class="ml-5 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-md border border-line px-3 py-2">
                <Icon name="key" /> Pääsyavain {i + 1}
                <span class="text-sm text-secondary">
                  luotu {date(k.createdAt)}{#if k.lastUsedAt}, käytetty {date(k.lastUsedAt)}{/if}
                </span>
                <!-- the last one would take this browser's login with it: the server refuses, so no button -->
                {#if logins.passkeys.length > 1 || !l.current}
                  <button class="btn btn-ghost btn-sm ml-auto" disabled={loginBusy} onclick={() => removePasskey(k.id)}><Icon name="trash" /> Poista</button>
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
              {#if p === "passkey"}<Icon name="key" /> Lisää pääsyavain{:else}<Icon name="plus" /> Lisää {LOGIN_NAMES[p]}{/if}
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
    <h2>Kirjautumiset</h2>
    <p class="text-secondary">
      {#if sessions !== null}
        Sivustolle on kirjauduttu tällä tunnuksella {sessions === 1 ? "yhdellä selaimella (tällä)" : `${sessions} selaimella`}.
      {/if}
      Jos olet kirjautunut esimerkiksi kaverin puhelimella tai kadotit laitteen, voit kirjautua ulos kaikkialta. Ryhmien näyttölinkit eivät ole kirjautumisia, joten ne pysyvät voimassa: ne perutaan ryhmän sivulla.
    </p>
    <!-- On phones this is the only sign-out: the header has no button for it there. The Mini App
         has none: it signs in again whenever Telegram opens it. -->
    <div class="flex flex-wrap items-center gap-x-4 gap-y-2">
      {#if !session.local && !session.miniApp}
        <button class="btn" disabled={outBusy} onclick={logout}><Icon name="logout" /> Kirjaudu ulos</button>
      {/if}
      <button class="btn btn-danger" disabled={outBusy} onclick={logoutEverywhere}><Icon name="logout" /> Kirjaudu ulos kaikkialta</button>
      {#if outError}<ErrorToast message={outError} />{/if}
    </div>
  </section>

  {#if pushConfigured && pushSupported()}
    <section class="card card-panel mt-4">
      <h2>Ilmoitukset</h2>
      <p class="text-secondary">
        Saat tähän selaimeen ilmoituksen, kun tunnuksesi on vaarassa poistua käyttämättömänä tai kun julkaisemme ison tiedotteen.
      </p>
      {#if pushBlocked}
        <p class="notice">Selain estää ilmoitukset tältä sivustolta. Salli ne selaimen asetuksista, jos haluat ne käyttöön.</p>
      {:else}
        <div class="flex items-center gap-4">
          <button class={["btn", pushOn ? "btn-danger" : "btn-primary"]} disabled={pushBusy} onclick={togglePush}>
            <Icon name={pushOn ? "bell-off" : "bell"} /> {pushOn ? "Poista ilmoitukset käytöstä" : "Ota ilmoitukset käyttöön"}
          </button>
          {#if pushError}<ErrorToast message={pushError} />{/if}
        </div>
      {/if}
    </section>
  {/if}

  {#if installable}
    <section class="card card-panel mt-4">
      <h2>Sovellus</h2>
      <p class="text-secondary">
        Asenna Bläkkiskili {installable === "mac" ? "Dockiin" : installable === "prompt" ? "sovellukseksi" : "aloitusnäytölle"}, niin se aukeaa omaan ikkunaansa ilman selaimen palkkeja.
        {#if installable === "ios" && pushConfigured}iPhonessa ja iPadissa ilmoitukset toimivat vain asennetussa sovelluksessa.{/if}
      </p>
      {#if installable === "ios" && session.local}
        <p class="notice">Asennettu sovellus ei näe tämän Safarin tietoja: siirrä juomasi ensin verkkoon, niin ne ovat sovelluksessakin.</p>
      {/if}
      <button class="btn btn-primary" onclick={() => openPopup("settings")}><Icon name="download" /> {installable === "prompt" ? "Asenna sovellus" : "Näytä, miten asennetaan"}</button>
    </section>
  {/if}

  {#if badgeOffered}
    <section class="card card-panel mt-4">
      <h2>Sovelluksen kuvake</h2>
      <p class="text-secondary">
        Kuvakkeessa voi näkyä illan juomien määrä niin kauan kuin promillearviosi on yli nollan. Se näkyy kaikille, jotka näkevät aloitusnäyttösi. Määrä päivittyy, kun avaat sovelluksen
        tai kirjaat juoman, ja asetus koskee vain tätä laitetta.
        {#if badgeNeedsPermission() && !badge}iPhonessa kuvakkeen numero tarvitsee luvan ilmoituksiin.{/if}
      </p>
      <label class="flex items-center gap-2.5">
        <!-- `switch`: Safari draws an iOS switch, which ticks by itself; elsewhere a checkbox -->
        <input type="checkbox" switch checked={badge} disabled={badgeBusy} onchange={(e) => toggleBadge(e.currentTarget)} />
        Näytä juomien määrä kuvakkeessa
      </label>
      {#if badgeError}<ErrorToast message={badgeError} />{/if}
    </section>
  {/if}

  {#if homeScreen === "missed" || homeScreen === "unknown"}
    <section class="card card-panel mt-4">
      <h2>Aloitusnäyttö</h2>
      <p class="text-secondary">Lisää Bläkkiskili puhelimen aloitusnäytölle, niin se aukeaa sieltä suoraan Telegramissa kirjautuneena.</p>
      <button class="btn btn-primary" onclick={addToHomeScreen}><Icon name="home" /> Lisää aloitusnäytölle</button>
    </section>
  {/if}

  <!-- #tietosi: the inactivity warning's "Lataa tiedot" button opens here (src/bot/inactivity.ts) -->
  <section class="card card-panel mt-4" id="tietosi">
    <h2>Tietosi</h2>
    <p class="text-secondary">
      <strong>Täydellinen tietovienti</strong> sisältää kaikki tähän tunnukseen liittyvät tallennetut tiedot JSON-muodossa zip-paketissa.
      Se toimii kaikilla kirjautumistavoilla eikä vaadi Telegramia.
    </p>
    <div class="flex items-center gap-4">
      <button class="btn btn-primary" disabled={gdprExportBusy} onclick={downloadGdpr}><Icon name="download" /> Lataa kaikki tiedot</button>
    </div>

    <h3 class="mt-6 mb-1.5 text-lg">Vanhan Bläkkisvuohen tietojen vienti</h3>
    <p class="text-secondary">
      Tämä erillinen CSV-vienti on yhteensopiva botin /data-komennon ja vanhan Bläkkisvuohen tuonnin kanssa.
      Se ei sisällä kaikkia tallennettuja henkilökohtaisia tiedoja.
    </p>
    {#if !me.telegram}
      <p class="notice">Lataus ja tuonti käyttävät Telegram-tunnistetta, joten ne toimivat, kun tunnukseen on lisätty Telegram (Kirjautumistavat).</p>
    {/if}
    <div class="flex items-center gap-4">
      <button class="btn" disabled={exportBusy || !me.telegram} onclick={download}><Icon name="download" /> Lataa tietoni</button>
    </div>

    <h3 class="mt-6 mb-1.5 text-lg">Tuo tietoja</h3>
    <p class="text-secondary">
      Valitse tiedostot <code>user.csv</code>, <code>drinks.csv</code> ja halutessasi <code>groups.csv</code>. Tiedostot käyvät vain sille Telegram-tilille, jolla ne on ladattu.
      user.csv päivittää myös painon, pituuden ja sukupuolen. Tuotuja juomia ei lisätä kahdesti.
    </p>
    <label
      class={[
        "btn relative focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-brand-2",
        importBusy || !me.telegram ? "cursor-default opacity-55" : "cursor-pointer",
      ]}
    >
      <Icon name="upload" /> Valitse tiedostot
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
    <h2>Poista tunnus</h2>
    <p class="text-secondary">
      {#if session.local}
        Poistaa tältä laitteelta kaikki tiedot: juomat, suosikit ja kehon tiedot. Sitä ei voi perua.
      {:else}
        Tunnuksen poistaminen poistaa kaiken sinuun liittyvän tiedon heti: juomat, suosikit, ryhmäjäsenyydet ja kirjautumiset. Sitä ei voi perua. Lataa tietosi ensin talteen, jos haluat pitää ne.
      {/if}
    </p>
    <details>
      <summary class="cursor-pointer font-semibold">Haluan poistaa tunnukseni</summary>
      <form
        class="mt-3 grid max-w-[22rem] gap-3"
        onsubmit={(e) => {
          e.preventDefault();
          void deleteAccount();
        }}
      >
        <label class="grid gap-1.25">Kirjoita <strong>poista</strong> vahvistaaksesi
          <input type="text" bind:value={deleteText} autocomplete="off" />
        </label>
        <button class="btn btn-danger" type="submit" disabled={deleteBusy || deleteText.trim().toLowerCase() !== "poista"}>
          <Icon name="trash" /> Poista tunnus ja kaikki tietoni
        </button>
      </form>
      {#if deleteError}<ErrorToast message={deleteError} />{/if}
    </details>
  </section>

  {#if version}
    <p class="mt-4 text-center text-xs text-secondary">
      Bläkkiskili, versio
      {#if version.url}
        <a href={version.url} target="_blank" rel="noopener"><code>{version.commit.slice(0, 7)}</code></a>
      {:else}
        <code>{version.commit.slice(0, 7)}</code>
      {/if}
    </p>
  {/if}
</div>
</main>
