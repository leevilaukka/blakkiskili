<script lang="ts">
  import Loading from "#lib/components/ui/Loading.svelte";
  import ErrorToast from "#lib/components/ui/ErrorToast.svelte";
  import { goto } from "$app/navigation";
  import { page } from "$app/state";
  import { onMount } from "svelte";
  import type { Gender, LoginPlatform } from "#shared/api.ts";
  import { api, ApiError, errorText } from "#lib/api.ts";
  import Icon from "#lib/components/ui/Icon.svelte";
  import { fill, LANGUAGE_NAMES, lang, LOCALES, setLocale, T, type Locale } from "#lib/i18n.svelte.ts";
  import { createSignupPasskey, goToTelegram, loginName, passkeysSupported } from "#lib/auth/logins.ts";
  import { forgetSource, signupSource } from "#lib/auth/signupsource.ts";
  import { rememberLogin } from "#lib/auth/lastlogin.ts";
  import { askWriteAccess, holdClose } from "#lib/app/miniapp.ts";
  import { keptJam, session, takeReturn } from "#lib/session.svelte.ts";
  import { ask } from "#lib/ui/confirm.svelte.ts";
  import { evictsUnused } from "#lib/app/install.svelte.ts";
  import { checkProfile, type LocalData, LocalError, me as localMe, newLocalData } from "#lib/local/core.ts";
  import { countsOf, finishMove, isMoving, localProfile, things } from "#lib/local/migrate.ts";
  import { askToPersist, clearLocal, createLocal, loadLocal, localStorageWorks } from "#lib/local/store.ts";

  // Ways here: back from Google or Microsoft with a login that has no account yet (the server
  // holds it for the form, see GET /api/auth/signup), Telegram's sign-in or its Mini App used by
  // someone without an account (the same, named by Telegram), or "Luo tunnus pääsyavaimella" (?passkey),
  // where the passkey is made when the form is sent, or "Käytä vain tällä laitteella" (?local): no
  // account on the server, everything in this browser (#lib/local/).
  const withPasskey = page.url.searchParams.has("passkey");
  const onlyHere = page.url.searchParams.has("local");
  let method = $state<LoginPlatform | "local" | null>(null);
  let loading = $state(true);
  let missing = $state(false);
  let botId = $state(0);
  /** A local account already on this device (left by signing in online): it is never written over. */
  let here = $state<LocalData | null>(null);

  let name = $state("");
  /** The name the login's platform gives, which the account takes (Telegram); no field then. */
  let givenName = $state<string | null>(null);
  let weight = $state("");
  let height = $state("");
  let gender = $state<Gender | "">("");
  let accept = $state(false);
  let busy = $state(false);
  let error = $state("");
  // Typed into: the Mini App asks before it is closed, until the account is made (the page goes).
  let touched = $state(false);
  $effect(() => {
    if (touched && !missing) return holdClose();
  });

  onMount(async () => {
    if (session.me && !(session.local && !onlyHere)) return goto("/", { replaceState: true });
    // Moving a local account online: its details fill the form.
    if (isMoving() && !onlyHere) {
      const p = await localProfile();
      if (p) {
        name = p.name;
        weight = String(p.weight);
        height = String(p.height);
        gender = p.gender;
      }
    }
    try {
      const config = await api.config();
      botId = config.botId;
      if (onlyHere) {
        if (!config.localAccounts) missing = true;
        else {
          here = await loadLocal();
          method = "local";
        }
      } else if (withPasskey) {
        if (!config.loginProviders.includes("passkey") || !passkeysSupported()) missing = true;
        else method = "passkey";
      } else {
        const info = await api.signupInfo();
        method = info.method;
        givenName = info.name;
      }
    } catch (e) {
      if (e instanceof ApiError && e.status === 404) missing = true;
      else error = errorText(e);
    }
    loading = false;
  });

  async function withTelegram() {
    busy = true;
    error = "";
    try {
      await goToTelegram(botId, "login"); // the browser leaves for Telegram's page
    } catch (e) {
      error = errorText(e);
    }
    busy = false; // it failed, or the browser's back button came back here
  }

  function openLocal(data: LocalData) {
    session.local = true;
    session.me = localMe(data);
    goto("/", { replaceState: true });
  }

  async function startOver() {
    if (!here || !(await ask({ text: fill(T.auth.signup.here_restart_ask, { things: things(countsOf(here)) }), ok: T.auth.signup.here_restart_ok, danger: true }))) return;
    await clearLocal();
    here = await loadLocal();
  }

  async function submit(e: SubmitEvent) {
    e.preventDefault();
    if (!gender) return;
    busy = true;
    error = "";
    const invite = keptJam() ?? undefined; // on the way to a group: the server allows more sign-ups from one address
    const source = signupSource();
    const profile = { name: name.trim(), weight: Number(weight), height: Number(height), gender, acceptTerms: true as const, locale: lang.current };
    try {
      if (method === "local") {
        if (!(await localStorageWorks())) throw new ApiError(0, "local_unavailable");
        let checked;
        try {
          checked = checkProfile(profile);
        } catch (e) {
          throw e instanceof LocalError ? new ApiError(e.status, e.code) : e;
        }
        const data = newLocalData(checked, Date.now());
        try {
          await createLocal(data);
        } catch (e) {
          if (!(e instanceof LocalError)) throw e;
          here = await loadLocal(); // made in another tab meanwhile
          throw new ApiError(e.status, e.code);
        }
        void askToPersist();
        api.countLocal("started").catch(() => {});
        if (source) api.countSource({ source, event: "local" }).catch(() => {});
        forgetSource();
        openLocal(data);
        return;
      }
      if (method === "passkey") {
        const passkey = await createSignupPasskey(profile.name, invite);
        if (!passkey) {
          busy = false; // closed the browser's dialog
          return;
        }
        await api.signup({ ...profile, invite, source, passkey });
      } else {
        await api.signup({ ...profile, invite, source });
      }
      forgetSource();
      rememberLogin(method);
      session.local = false;
      session.me = await api.me();
      if (session.miniApp) {
        session.miniAppSignup = false;
        askWriteAccess();
      }
      try {
        const moved = await finishMove();
        if (moved) session.notice = moved;
      } catch (e) {
        session.notice = fill(T.auth.move_failed, { error: errorText(e) });
      }
      let pending: string | null = null;
      try {
        pending = keptJam() ? `/liity/${keptJam()}` : sessionStorage.getItem("kili-invite") ? "/join" : null;
      } catch {}
      const back = takeReturn();
      goto(pending ?? back ?? "/", { replaceState: true });
    } catch (err) {
      error = errorText(err);
      busy = false;
      // The login this form was for is gone (expired or used): only signing in again helps.
      if (err instanceof ApiError && err.code === "no_signup") {
        missing = true;
        session.miniAppSignup = false;
      }
    }
  }
</script>

<svelte:head><title>{onlyHere ? T.auth.local : T.auth.signup.title} · Bläkkiskili</title></svelte:head>

<main class="page">
  <div class="mx-auto max-w-[30rem] pt-8">
    <h1>{onlyHere ? T.auth.local : T.auth.signup.title}</h1>
    {#if loading}
      <Loading text={T.loading.sign_up} class="mt-4" />
    {:else if missing}
      <section class="card card-panel mt-4">
        {#if session.miniApp}
          <!-- The sign-up the launch made is gone (expired): a new launch makes another. -->
          <p class="m-0">{T.auth.signup.expired_miniapp}</p>
        {:else}
          <p>{T.auth.signup.start}</p>
          <a class="btn btn-primary" href="/login">{T.auth.signup.to_login}</a>
        {/if}
        {#if error}<ErrorToast message={error} />{/if}
      </section>
    {:else if here}
      <section class="card card-panel mt-4">
        <h2 class="mt-0 text-lg">{T.auth.signup.here_title}</h2>
        <p class="text-secondary">{fill(T.auth.signup.here_text, { name: here.profile.name, things: things(countsOf(here)) })}</p>
        <div class="flex flex-wrap items-center gap-2.5">
          <button class="btn btn-primary" onclick={() => here && openLocal(here)}>{T.auth.signup.here_continue}</button>
          <button class="btn btn-ghost" onclick={startOver}><Icon name="trash" /> {T.auth.signup.here_restart}</button>
          <a href="/login">{T.auth.signup.cancel}</a>
        </div>
        {#if error}<ErrorToast message={error} />{/if}
      </section>
    {:else}
      <p class="mt-1.5 text-lg text-secondary">
        {#if method === "local"}
          {T.auth.signup.local}
        {:else if method === "passkey"}
          {T.auth.signup.passkey}
        {:else if method === "telegram" && givenName}
          {T.auth.signup.telegram}
        {:else if method}
          {fill(T.auth.signup.provider, { name: loginName(method) })}
        {/if}
        {T.auth.signup.body}
      </p>

      <!-- Accounts are never merged: someone who already uses the bot should add this login to that
           account in Settings, not make a second one. The waiting sign-up simply expires. -->
      {#if method !== "local" && method !== "telegram"}
      <!-- one line for the many who have never used the bot -->
      <details class="notice mt-4 block">
        <summary class="cursor-pointer font-bold">{T.auth.signup.has_bot}</summary>
        <p class="mt-2">{fill(T.auth.signup.has_bot_text, { name: method === "passkey" || !method ? T.auth.signup.passkey_lower : loginName(method) })}</p>
        <button class="btn" type="button" disabled={!botId || busy} onclick={withTelegram}>{T.auth.signup.telegram_button}</button>
      </details>
      {/if}

      {#if method === "local" && evictsUnused()}
        <div class="notice mt-4">
          <div>
            <p class="mt-0">{T.auth.signup.local_week}</p>
            <a href="/login">{T.auth.signup.local_week_account}</a>
          </div>
        </div>
      {/if}

      <form class="card card-panel mt-4 grid gap-4" onsubmit={submit} oninput={() => (touched = true)}>
        <!-- The account's language: Finnish unless chosen here or on the sign-in page. -->
        <label class="grid gap-1.25">{T.settings.language}
          <select value={lang.current} onchange={(e) => setLocale(e.currentTarget.value as Locale)}>
            {#each LOCALES as l (l)}
              <option value={l} lang={l}>{LANGUAGE_NAMES[l]}</option>
            {/each}
          </select>
        </label>
        {#if givenName}
          <p class="m-0">{T.auth.signup.nickname}: <strong>{givenName}</strong><br /><span class="text-sm text-secondary">{T.auth.signup.from_telegram}</span></p>
        {:else}
          <label class="grid gap-1.25">{T.auth.signup.nickname}
            <input type="text" bind:value={name} minlength="2" maxlength="32" autocomplete="nickname" required />
            <span class="text-sm text-secondary">
              {method === "local" ? T.auth.signup.nickname_local : T.auth.signup.nickname_shown}
            </span>
          </label>
        {/if}
        <div class="grid grid-cols-[repeat(auto-fit,minmax(8rem,1fr))] gap-3">
          <label class="grid gap-1.25">{T.auth.signup.weight}<input type="number" inputmode="numeric" bind:value={weight} min="20" max="250" required /></label>
          <label class="grid gap-1.25">{T.auth.signup.height}<input type="number" inputmode="numeric" bind:value={height} min="120" max="240" required /></label>
          <label class="grid gap-1.25">{T.auth.signup.gender}
            <select bind:value={gender} required>
              <option value="" disabled>{T.auth.signup.choose}</option>
              <option value="mies">{T.auth.signup.male}</option>
              <option value="nainen">{T.auth.signup.female}</option>
            </select>
          </label>
        </div>
        <label class="flex items-start gap-2.5">
          <input class="mt-1" type="checkbox" bind:checked={accept} required />
          <span>{T.auth.signup.accept_before} <a href="/terms" target="_blank">{T.auth.signup.terms}</a> {T.auth.signup.and} <a href="/privacy" target="_blank">{T.auth.signup.privacy}</a>.</span>
        </label>
        <div class="flex flex-wrap items-center gap-4">
          <button class="btn btn-primary" type="submit" disabled={busy || !accept}>
            {#if method === "passkey"}<Icon name="key" />{:else}<Icon name="check" />{/if} {method === "local" ? T.auth.signup.start_local : T.auth.signup.create}
          </button>
          <!-- In the Mini App /login would only send them back here; closing the app cancels. -->
          {#if !session.miniAppSignup}<a href="/login">{T.auth.signup.cancel}</a>{/if}
        </div>
        {#if error}<ErrorToast message={error} />{/if}
      </form>
    {/if}
  </div>
</main>
