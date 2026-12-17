<script lang="ts">
  import ErrorToast from "#lib/ErrorToast.svelte";
  import { goto } from "$app/navigation";
  import { page } from "$app/state";
  import { onMount } from "svelte";
  import type { Gender, LoginPlatform } from "../../../../shared/api.ts";
  import { api, ApiError, errorText } from "#lib/api.ts";
  import Icon from "#lib/Icon.svelte";
  import { createSignupPasskey, goToTelegram, LOGIN_NAMES, passkeysSupported } from "#lib/logins.ts";
  import { rememberLogin } from "#lib/lastlogin.ts";
  import { askWriteAccess, holdClose } from "#lib/miniapp.ts";
  import { session, takeReturn } from "#lib/session.svelte.ts";
  import { checkProfile, LocalError, me as localMe, newLocalData } from "#lib/local/core.ts";
  import { finishMove, isMoving, localProfile } from "#lib/local/migrate.ts";
  import { askToPersist, localStorageWorks, saveLocal } from "#lib/local/store.ts";

  // Ways here: back from Google or Microsoft with a login that has no account yet (the server
  // holds it for the form, see GET /api/auth/signup), the Telegram Mini App opened by someone
  // without an account (the same, named by Telegram), or "Luo tunnus pääsyavaimella" (?passkey),
  // where the passkey is made when the form is sent, or "Käytä vain tällä laitteella" (?local): no
  // account on the server, everything in this browser (#lib/local/).
  const withPasskey = page.url.searchParams.has("passkey");
  const onlyHere = page.url.searchParams.has("local");
  let method = $state<LoginPlatform | "local" | null>(null);
  let loading = $state(true);
  let missing = $state(false);
  let botId = $state(0);

  let name = $state("");
  /** The name the login's platform gives, which the account takes (the Telegram Mini App); no field then. */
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
        else method = "local";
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

  async function submit(e: SubmitEvent) {
    e.preventDefault();
    if (!gender) return;
    busy = true;
    error = "";
    const profile = { name: name.trim(), weight: Number(weight), height: Number(height), gender, acceptTerms: true as const };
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
        await saveLocal(data);
        void askToPersist();
        session.local = true;
        session.me = localMe(data);
        goto("/", { replaceState: true });
        return;
      }
      if (method === "passkey") {
        const passkey = await createSignupPasskey(profile.name);
        if (!passkey) {
          busy = false; // closed the browser's dialog
          return;
        }
        await api.signup({ ...profile, passkey });
      } else {
        await api.signup(profile);
      }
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
        session.notice = `Tietojen siirto ei onnistunut: ${errorText(e)} Yritä uudelleen asetuksista.`;
      }
      let pending: string | null = null;
      try {
        pending = sessionStorage.getItem("kili-pikakutsu") ? `/liity/${sessionStorage.getItem("kili-pikakutsu")}` : sessionStorage.getItem("kili-invite") ? "/join" : null;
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

<svelte:head><title>Luo tunnus · Bläkkiskili</title></svelte:head>

<main class="page">
  <div class="mx-auto max-w-[30rem] pt-8">
    <h1>Luo tunnus</h1>
    {#if loading}
      <p class="animate-fade-in-late text-secondary">Ladataan…</p>
    {:else if missing}
      <section class="card card-panel mt-4">
        {#if session.miniApp}
          <!-- The sign-up the launch made is gone (expired): a new launch makes another. -->
          <p class="m-0">Tunnuksen luominen vanhentui. Sulje Bläkkiskili ja avaa se uudelleen botista.</p>
        {:else}
          <p>Aloita kirjautumalla: tunnus luodaan sille kirjautumistavalle, jolla tulit.</p>
          <a class="btn btn-primary" href="/login">Kirjautumiseen</a>
        {/if}
        {#if error}<ErrorToast message={error} />{/if}
      </section>
    {:else}
      <p class="mt-1.5 text-lg text-secondary">
        {#if method === "local"}
          Tiedot tallennetaan vain tähän selaimeen. Jos tyhjennät selaimen tiedot tai vaihdat laitetta, ne häviävät, ellet siirrä niitä ensin tunnukseen (Asetukset).
        {:else if method === "passkey"}
          Tunnukseen kirjaudutaan pääsyavaimella, jonka laitteesi luo, kun lähetät lomakkeen.
        {:else if method === "telegram" && givenName}
          Telegram-tililläsi ei ole vielä tunnusta. Täytä tiedot, niin tunnus luodaan: samalla tunnuksella käytät myös bottia.
        {:else if method}
          Kirjauduit palvelulla {LOGIN_NAMES[method]}, mutta sillä ei ole vielä tunnusta. Täytä tiedot, niin tunnus luodaan.
        {/if}
        Painon, pituuden ja sukupuolen perusteella arvioidaan promillet.
      </p>

      <!-- Accounts are never merged: someone who already uses the bot should add this login to that
           account in Settings, not make a second one. The waiting sign-up simply expires. -->
      {#if method !== "local" && method !== "telegram"}
      <div class="notice mt-4">
        <div>
        <p class="mt-0"><strong>Onko sinulla jo tunnus Telegram-botissa?</strong> Älä luo uutta: tunnuksia ei voi yhdistää jälkikäteen.
          Kirjaudu Telegramilla ja lisää {method === "passkey" || !method ? "pääsyavain" : LOGIN_NAMES[method]} asetuksista (Kirjautumistavat), niin käytät samaa tunnusta molemmilla.</p>
        <button class="btn" type="button" disabled={!botId || busy} onclick={() => goToTelegram(botId, "/login")}>Kirjaudu Telegramilla</button>
        </div>
      </div>
      {/if}

      <form class="card card-panel mt-4 grid gap-4" onsubmit={submit} oninput={() => (touched = true)}>
        {#if givenName}
          <p class="m-0">Nimimerkki: <strong>{givenName}</strong><br /><span class="text-sm text-secondary">Telegramista, kuten botissa. Näkyy ryhmissä ja kuvaajissa muille.</span></p>
        {:else}
          <label class="grid gap-1.25">Nimimerkki
            <input type="text" bind:value={name} minlength="2" maxlength="32" autocomplete="nickname" required />
            <span class="text-sm text-secondary">
              {method === "local" ? "Näkyy kuvaajassa." : "Näkyy ryhmissä ja kuvaajissa muille. Ei @-merkkiä alkuun."}
            </span>
          </label>
        {/if}
        <div class="grid grid-cols-[repeat(auto-fit,minmax(8rem,1fr))] gap-3">
          <label class="grid gap-1.25">Paino (kg)<input type="number" inputmode="numeric" bind:value={weight} min="20" max="250" required /></label>
          <label class="grid gap-1.25">Pituus (cm)<input type="number" inputmode="numeric" bind:value={height} min="120" max="240" required /></label>
          <label class="grid gap-1.25">Sukupuoli
            <select bind:value={gender} required>
              <option value="" disabled>Valitse</option>
              <option value="mies">Mies</option>
              <option value="nainen">Nainen</option>
            </select>
          </label>
        </div>
        <label class="flex items-start gap-2.5">
          <input class="mt-1" type="checkbox" bind:checked={accept} required />
          <span>Olen lukenut ja hyväksyn <a href="/terms" target="_blank">käyttöehdot</a> ja <a href="/privacy" target="_blank">tietosuojaselosteen</a>.</span>
        </label>
        <div class="flex flex-wrap items-center gap-4">
          <button class="btn btn-primary" type="submit" disabled={busy || !accept}>
            {#if method === "passkey"}<Icon name="key" />{:else}<Icon name="check" />{/if} {method === "local" ? "Aloita" : "Luo tunnus"}
          </button>
          <!-- In the Mini App /login would only send them back here; closing the app cancels. -->
          {#if !session.miniAppSignup}<a href="/login">Peruuta</a>{/if}
        </div>
        {#if error}<ErrorToast message={error} />{/if}
      </form>
    {/if}
  </div>
</main>
