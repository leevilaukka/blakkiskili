<script lang="ts">
  import ErrorToast from "#lib/ErrorToast.svelte";
  // Sends a screen link to a TV with Google Cast: /cast/send#t=<token>. A page of its own, reached
  // with a full page load, so Google's SDK (and the policy allowing it) is nowhere else on the site.
  import { onMount } from "svelte";
  import { api } from "#lib/api.ts";
  import { CAST_NAMESPACE, loadScript, type CastScreenMessage } from "#lib/cast.ts";
  import Icon from "#lib/Icon.svelte";

  const SDK = "https://www.gstatic.com/cv/js/sender/v1/cast_sender.js?loadCastFramework=1";
  const UNSUPPORTED = "Tämä selain ei voi lähettää näytölle. Käytä Chromea tietokoneella tai Android-puhelimella, tai avaa näyttölinkki suoraan näytön selaimessa.";

  let status = $state<"loading" | "ready" | "casting" | "unavailable">("loading");
  let message = $state("");
  let device = $state("");
  let busy = $state(false);
  let token: string | null = null;
  let hasToken = $state(false);
  let context: any;

  function unavailable(text: string) {
    status = "unavailable";
    message = text;
  }

  onMount(() => {
    // The token leaves the address bar before Google's script is loaded.
    token = new URLSearchParams(location.hash.slice(1)).get("t");
    hasToken = !!token;
    if (token) history.replaceState(history.state, "", location.pathname);

    const w = window as any;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let gone = false;
    (async () => {
      const config = await api.config().catch(() => null);
      if (gone) return;
      if (!config) return unavailable("Yhteys palvelimeen ei toimi. Päivitä sivu hetken päästä.");
      if (!config.castAppId) return unavailable("Näytölle lähettäminen ei ole käytössä.");
      w.__onGCastApiAvailable = (available: boolean) => {
        clearTimeout(timer);
        if (gone) return;
        // also when the framework script itself failed to load
        if (!available || !w.cast?.framework) return unavailable(UNSUPPORTED);
        context = w.cast.framework.CastContext.getInstance();
        context.setOptions({ receiverApplicationId: config.castAppId, autoJoinPolicy: w.chrome.cast.AutoJoinPolicy.ORIGIN_SCOPED });
        context.addEventListener(w.cast.framework.CastContextEventType.SESSION_STATE_CHANGED, (e: { sessionState: string }) => {
          if (e.sessionState === w.cast.framework.SessionState.SESSION_ENDED) status = "ready";
        });
        status = "ready";
      };
      // Browsers without Cast may never call back.
      timer = setTimeout(() => unavailable(UNSUPPORTED), 10_000);
      loadScript(SDK, () => unavailable(UNSUPPORTED));
    })();
    return () => {
      gone = true;
      clearTimeout(timer);
    };
  });

  /** Asks which display (unless one is connected already) and sends it the screen. */
  async function send() {
    if (!token) return;
    busy = true;
    message = "";
    try {
      if (!context.getCurrentSession()) await context.requestSession();
      const cast = context.getCurrentSession();
      await cast.sendMessage(CAST_NAMESPACE, { type: "screen", token } satisfies CastScreenMessage);
      device = cast.getCastDevice().friendlyName;
      status = "casting";
    } catch (e) {
      if (e !== "cancel") message = "Lähetys ei onnistunut: näyttöä ei löytynyt tai yhteys katkesi.";
    } finally {
      busy = false;
    }
  }

  function stop() {
    context.endCurrentSession(true);
    status = "ready";
  }
</script>

<svelte:head>
  <title>Lähetä näytölle · Bläkkiskili</title>
  <meta name="referrer" content="no-referrer" />
</svelte:head>

<main class="page">
  <section class="card card-panel mx-auto grid max-w-[28rem] gap-3">
    <h1 class="flex items-center gap-2 text-xl"><Icon name="cast" /> Lähetä näytölle</h1>
    {#if status === "unavailable"}
      <p class="m-0" role="alert">{message}</p>
    {:else if status === "loading"}
      <p class="m-0 animate-fade-in-late text-secondary">Ladataan…</p>
    {:else if status === "casting"}
      <p class="m-0" role="status">Näytetään: {device}. Voit sulkea tämän sivun, näyttö jatkaa itsestään. Lähetys päättyy, kun linkki vanhenee tai kaikki ovat olleet tunnin ajan nollassa.</p>
      <button class="btn" onclick={stop}><Icon name="x" /> Lopeta lähetys</button>
    {:else if hasToken}
      <p class="m-0 text-secondary">Valitse tv tai näyttö. Sen katsojat näkevät näyttölinkin nimet ja promillet.</p>
      <button class="btn btn-primary" disabled={busy} onclick={send}><Icon name="cast" /> Valitse näyttö</button>
      {#if message}<ErrorToast message={message} />{/if}
    {:else}
      <p class="m-0">Näyttölinkki puuttuu. Aloita lähetys uudelleen ryhmän sivulta.</p>
    {/if}
    <!-- a full page load: Google's script must not follow into the rest of the site -->
    <a class="btn btn-ghost" href="/groups" data-sveltekit-reload>Takaisin ryhmiin</a>
  </section>
</main>
