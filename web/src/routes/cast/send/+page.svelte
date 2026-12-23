<script lang="ts">
  import ErrorToast from "#lib/components/ErrorToast.svelte";
  // Sends a screen link to a TV with Google Cast: /cast/send#t=<token>. A page of its own, reached
  // with a full page load, so Google's SDK (and the policy allowing it) is nowhere else on the site.
  import { onMount } from "svelte";
  import { api } from "#lib/api.ts";
  import { CAST_NAMESPACE, loadScript, type CastScreenMessage } from "#lib/cast.ts";
  import Icon from "#lib/components/Icon.svelte";
  import { fill, LANGUAGE_NAMES, lang, LOCALES, T, type Locale } from "#lib/i18n.svelte.ts";

  const SDK = "https://www.gstatic.com/cv/js/sender/v1/cast_sender.js?loadCastFramework=1";

  let status = $state<"loading" | "ready" | "casting" | "unavailable">("loading");
  let message = $state("");
  let device = $state("");
  let busy = $state(false);
  let token: string | null = null;
  let hasToken = $state(false);
  let context: any;
  // How the TV shows it. It has no account, so its language is sent too: this page's (the account's)
  // unless another is picked, which changes the TV only.
  let locale = $state<Locale>(lang.current);
  let oledSaver = $state(true);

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
      if (!config) return unavailable(T.screen.cast_send.no_server);
      if (!config.castAppId) return unavailable(T.screen.cast_receiver.off);
      w.__onGCastApiAvailable = (available: boolean) => {
        clearTimeout(timer);
        if (gone) return;
        // also when the framework script itself failed to load
        if (!available || !w.cast?.framework) return unavailable(T.screen.cast_send.unsupported);
        context = w.cast.framework.CastContext.getInstance();
        context.setOptions({ receiverApplicationId: config.castAppId, autoJoinPolicy: w.chrome.cast.AutoJoinPolicy.ORIGIN_SCOPED });
        context.addEventListener(w.cast.framework.CastContextEventType.SESSION_STATE_CHANGED, (e: { sessionState: string }) => {
          if (e.sessionState === w.cast.framework.SessionState.SESSION_ENDED) status = "ready";
        });
        status = "ready";
      };
      // Browsers without Cast may never call back.
      timer = setTimeout(() => unavailable(T.screen.cast_send.unsupported), 10_000);
      loadScript(SDK, () => unavailable(T.screen.cast_send.unsupported));
    })();
    return () => {
      gone = true;
      clearTimeout(timer);
    };
  });

  const sendScreen = (cast: any): Promise<void> =>
    cast.sendMessage(CAST_NAMESPACE, { type: "screen", token: token!, locale, oledSaver } satisfies CastScreenMessage);

  /** A choice changed: a TV already showing the screen follows at once. */
  async function changed() {
    if (status !== "casting") return;
    message = "";
    try {
      await sendScreen(context.getCurrentSession());
    } catch {
      message = T.screen.cast_send.change_failed;
    }
  }

  /** Asks which display (unless one is connected already) and sends it the screen. */
  async function send() {
    if (!token) return;
    busy = true;
    message = "";
    try {
      if (!context.getCurrentSession()) await context.requestSession();
      const cast = context.getCurrentSession();
      await sendScreen(cast);
      device = cast.getCastDevice().friendlyName;
      status = "casting";
    } catch (e) {
      if (e !== "cancel") message = T.screen.cast_send.failed;
    } finally {
      busy = false;
    }
  }

  function stop() {
    context.endCurrentSession(true);
    status = "ready";
  }
</script>

{#snippet options()}
  <fieldset class="m-0 grid gap-2 border-0 p-0">
    <legend class="mb-2 p-0 font-medium">{T.screen.cast_send.language}</legend>
    <div class="flex flex-wrap gap-1.5">
      {#each LOCALES as l (l)}
        <label class="flex cursor-pointer items-center gap-2 rounded-(--radius-control) border border-line bg-raised px-2.5 py-1.5 has-checked:border-accent" lang={l}>
          <input type="radio" name="language" value={l} bind:group={locale} onchange={changed} /> {LANGUAGE_NAMES[l]}
        </label>
      {/each}
    </div>
  </fieldset>
  <label class="flex cursor-pointer items-center justify-between gap-4">
    <span class="grid gap-0.5">
      <span class="font-medium">{T.screen.cast_send.oled_saver}</span>
      <span class="text-sm text-secondary">{T.screen.cast_send.oled_saver_text}</span>
    </span>
    <input type="checkbox" switch bind:checked={oledSaver} onchange={changed} />
  </label>
{/snippet}

<svelte:head>
  <title>{T.screen.cast_send.title} · Bläkkiskili</title>
  <meta name="referrer" content="no-referrer" />
</svelte:head>

<main class="page">
  <div class="page-top mx-auto max-w-[28rem]">
    <span class="page-red" aria-hidden="true"></span>
    <h1 class="flex items-center gap-2.5"><Icon name="cast" /> {T.screen.cast_send.title}</h1>
  </div>
  <section class="card card-panel mx-auto grid max-w-[28rem] gap-3">
    {#if status === "unavailable"}
      <p class="m-0" role="alert">{message}</p>
    {:else if status === "loading"}
      <p class="m-0 animate-fade-in-late text-center text-secondary">{T.layout.loading}</p>
    {:else if status === "casting"}
      <p class="m-0" role="status">{fill(T.screen.cast_send.showing, { device })}</p>
      {@render options()}
      {#if message}<ErrorToast message={message} />{/if}
      <button class="btn" onclick={stop}><Icon name="x" /> {T.screen.cast_send.stop}</button>
    {:else if hasToken}
      <p class="m-0 text-secondary">{T.screen.cast_send.choose_text}</p>
      {@render options()}
      <button class="btn btn-primary" disabled={busy} onclick={send}><Icon name="cast" /> {T.screen.cast_send.choose}</button>
      {#if message}<ErrorToast message={message} />{/if}
    {:else}
      <p class="m-0">{T.screen.cast_send.no_link}</p>
    {/if}
    <!-- a full page load: Google's script must not follow into the rest of the site -->
    <a class="btn btn-ghost" href="/groups" data-sveltekit-reload>{T.screen.cast_send.back}</a>
  </section>
</main>
