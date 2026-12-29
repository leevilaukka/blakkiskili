<script lang="ts">
  import ErrorToast from "#lib/components/ui/ErrorToast.svelte";
  // Sends a screen link to a TV with Google Cast: /cast/send#t=<token>. A page of its own, reached
  // with a full page load, so Google's SDK (and the policy allowing it) is nowhere else on the site.
  // Opened again while the TV is on (with or without a token), it joins the cast and shows its controls:
  // so does the header's popup, which frames it (CastButton.svelte).
  import { onMount } from "svelte";
  import { api } from "#lib/api.ts";
  import { CAST_NAMESPACE, endCast, loadScript, noteCast, saveChoices, savedChoices } from "#lib/screen/cast.ts";
  import { screenWith } from "#lib/screen/activity.ts";
  import { accentIn, type CastMessage, type CastState, LOOK_KEYS, lookOf, type ShownScreen, shownScreen, themeIn } from "#lib/screen/cast-core.ts";
  import { accentOf } from "#lib/ui/accents.ts";
  import AccentTiles from "#lib/components/ui/AccentTiles.svelte";
  import Icon from "#lib/components/ui/Icon.svelte";
  import SettingFold from "#lib/components/ui/SettingFold.svelte";
  import ThemeTiles from "#lib/components/ui/ThemeTiles.svelte";
  import ScreenQr from "#lib/components/screen/ScreenQr.svelte";
  import { fill, isLocale, LANGUAGE_NAMES, lang, LOCALES, T, type Locale } from "#lib/i18n.svelte.ts";

  const SDK = "https://www.gstatic.com/cv/js/sender/v1/cast_sender.js?loadCastFramework=1";
  /** Opened without a token: how long Google's SDK may take to join a cast that is on. */
  const JOIN_MS = 8_000;

  let status = $state<"loading" | "ready" | "casting" | "unavailable">("loading");
  let message = $state("");
  let device = $state("");
  let busy = $state(false);
  let token: string | null = null;
  let hasToken = $state(false);
  /** The link was made for this cast: once cast, it is gone when the cast ends. */
  let once = false;
  let context: any;
  /** The group's screen being cast (the token's, or what the TV says it shows): its QR code can be changed here. */
  let showing = $state<ShownScreen | null>(null);
  // How the TV shows it. It has no account, so its language is sent too: this page's (the account's)
  // unless another is picked, which changes the TV only. This browser remembers the choices.
  const saved = savedChoices();
  let locale = $state<Locale>(isLocale(saved.locale) ? saved.locale : lang.current);
  let look = $state(saved.look);
  let accent = $state(saved.accent);
  let theme = $state(saved.theme);
  /** Picked here since the page opened: the TV's answer to "ask" no longer changes the controls. */
  let picked = false;
  /** The popup's <iframe> (same origin), when this is in it. */
  const frame = typeof window !== "undefined" && window.parent !== window ? (window.frameElement as HTMLIFrameElement | null) : null;
  const dismiss = () => frame?.dispatchEvent(new CustomEvent("dismiss"));
  let joining: ReturnType<typeof setTimeout> | undefined;

  function unavailable(text: string) {
    status = "unavailable";
    message = text;
  }

  onMount(() => {
    // The token leaves the address bar before Google's script is loaded.
    const hash = new URLSearchParams(location.hash.slice(1));
    token = hash.get("t");
    once = hash.has("once");
    if (hash.has("qr")) look.qr = true; // chosen for this cast, so not remembered
    if (hash.has("color")) accent = accentOf(hash.get("color")).id; // the event screen's, the same
    if (hash.has("theme")) theme = themeIn({ theme: hash.get("theme") });
    hasToken = !!token;
    if (token) {
      history.replaceState(history.state, "", location.pathname);
      screenWith(token).then(
        (v) => (showing = shownScreen(v.groupId, v.ref)),
        () => {}, // casting says what is wrong
      );
    }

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
          const { SESSION_ENDED, SESSION_RESUMED } = w.cast.framework.SessionState;
          if (e.sessionState === SESSION_ENDED) off();
          else if (e.sessionState === SESSION_RESUMED) join();
        });
        if (hasToken) status = "ready";
        else joining = setTimeout(off, JOIN_MS);
        join();
      };
      // Browsers without Cast may never call back.
      timer = setTimeout(() => unavailable(T.screen.cast_send.unsupported), 10_000);
      loadScript(SDK, () => unavailable(T.screen.cast_send.unsupported));
    })();
    return () => {
      gone = true;
      clearTimeout(timer);
      clearTimeout(joining);
    };
  });

  const post = (cast: any, message: CastMessage): Promise<unknown> => cast.sendMessage(CAST_NAMESPACE, message);

  function live(cast: any) {
    clearTimeout(joining);
    device = cast.getCastDevice().friendlyName;
    status = "casting";
    noteCast(true);
  }

  /** Nothing is cast (any more). */
  function off() {
    clearTimeout(joining);
    if (once && status === "casting") {
      token = null;
      hasToken = false;
      showing = null;
    }
    status = "ready";
    noteCast(false);
  }

  /** A cast that was on already: shows its controls, unless this page came with another screen to send. */
  function join() {
    const cast = context.getCurrentSession();
    if (!cast || status === "casting") return;
    if (!token) live(cast);
    cast.addMessageListener(CAST_NAMESPACE, (_: string, data: string) => {
      let state: Partial<CastState>;
      try {
        state = JSON.parse(data);
      } catch {
        return;
      }
      if (state.type !== "state") return;
      if (!picked) {
        if (isLocale(state.locale)) locale = state.locale;
        look = lookOf(state);
        accent = accentIn(state);
        theme = themeIn(state);
      }
      if (!token) showing = shownScreen(state.showing?.group, state.showing?.screen);
      if (state.same) live(cast);
    });
    post(cast, { type: "ask", ...(token ? { token } : {}) }).catch(() => {});
  }

  /** A choice changed: a TV already showing the screen follows at once. */
  async function changed() {
    picked = true;
    // the page's own language isn't a choice: the next cast follows the account's
    saveChoices({ ...look, accent, theme, ...(locale !== lang.current ? { locale } : {}) });
    if (status !== "casting") return;
    message = "";
    try {
      await post(context.getCurrentSession(), { type: "options", locale, accent, theme, ...look });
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
      await post(cast, { type: "screen", token, locale, accent, theme, ...look });
      live(cast);
    } catch (e) {
      if (e !== "cancel") message = T.screen.cast_send.failed;
    } finally {
      busy = false;
    }
  }

  function stop() {
    if (once && token) endCast(token); // the TV does too, unless it can't; before off() forgets the token
    try {
      context.endCurrentSession(true);
    } catch {
      // the connection to the TV has dropped already: there is nothing to stop, only the page to update
    }
    off();
    dismiss();
  }

  /** In the popup: the frame is as tall as what it shows. */
  function fit(content: HTMLElement) {
    const watch = new ResizeObserver(() => {
      if (frame) frame.style.height = `${Math.ceil(content.getBoundingClientRect().height)}px`;
    });
    watch.observe(content);
    return () => watch.disconnect();
  }
</script>

{#snippet options()}
  <div class="divide-y divide-line-soft overflow-hidden rounded-(--radius-control) border border-line">
    <SettingFold title={T.screen.cast_send.language} value={LANGUAGE_NAMES[locale]} valueLang={locale}>
      <div class="grid grid-cols-[repeat(auto-fit,minmax(6.6rem,1fr))] gap-2" role="radiogroup" aria-label={T.screen.cast_send.language}>
        {#each LOCALES as l (l)}
          <label class="flex cursor-pointer items-center gap-2 rounded-(--radius-control) border border-line bg-raised px-2.5 py-2 has-checked:border-accent" lang={l}>
            <input type="radio" name="language" value={l} bind:group={locale} onchange={changed} /> {LANGUAGE_NAMES[l]}
          </label>
        {/each}
      </div>
    </SettingFold>
    <SettingFold title={T.screen.theme} value={T.screen[theme]}>
      <ThemeTiles
        themes={[{ id: "light", label: T.screen.light }, { id: "dark", label: T.screen.dark }]}
        value={theme}
        {accent}
        label={T.screen.theme}
        onpick={(t) => {
          theme = t;
          changed();
        }}
      />
    </SettingFold>
    <SettingFold title={T.screen.accent} value={accentOf(accent).name} valueLang="fi" dot={accentOf(accent).dot}>
      <AccentTiles
        value={accent}
        label={T.screen.accent}
        onpick={(a) => {
          accent = a;
          changed();
        }}
      />
    </SettingFold>
  </div>
  {#each LOOK_KEYS as key (key)}
    <label class="flex cursor-pointer items-center justify-between gap-4">
      <span class="grid gap-0.5">
        <span class="font-medium">{T.screen.cast_send.look[key].title}</span>
        <span class="text-sm text-secondary">{T.screen.cast_send.look[key].text}</span>
      </span>
      <input type="checkbox" switch bind:checked={look[key]} onchange={changed} />
    </label>
    {#if key === "qr" && look.qr && showing}
      <ScreenQr class="grid grid-cols-[minmax(0,1fr)] gap-1.25" {...showing} onerror={(text) => (message = text)} note />
    {/if}
  {/each}
{/snippet}

<svelte:head>
  <title>{T.screen.cast_send.title} · Bläkkiskili</title>
  <meta name="referrer" content="no-referrer" />
</svelte:head>

{#snippet problem()}
  <!-- a toast would cover the popup's small frame -->
  {#if message && frame}<p class="m-0 text-danger" role="alert">{message}</p>{:else if message}<ErrorToast {message} />{/if}
{/snippet}

{#snippet body()}
  {#if status === "unavailable"}
    <p class="m-0" role="alert">{message}</p>
  {:else if status === "loading"}
    <p class="m-0 animate-fade-in-late text-center text-secondary">{T.layout.loading}</p>
  {:else if status === "casting"}
    <p class="m-0" role="status">{fill(frame ? T.screen.cast_send.showing_short : T.screen.cast_send.showing, { device })}</p>
    {@render options()}
    {@render problem()}
    <button class="btn" onclick={stop}><Icon name="x" /> {T.screen.cast_send.stop}</button>
  {:else if hasToken}
    <p class="m-0 text-secondary">{T.screen.cast_send.choose_text}</p>
    {@render options()}
    <button class="btn btn-primary" disabled={busy} onclick={send}><Icon name="cast" /> {T.screen.cast_send.choose}</button>
    {@render problem()}
  {:else}
    <p class="m-0">{T.screen.cast_send.no_link}</p>
  {/if}
{/snippet}

<svelte:window onkeydown={(e) => e.key === "Escape" && dismiss()} />

{#if frame}
  <main class="min-h-screen bg-surface-1">
    <!-- p-1: the controls' focus rings aren't cut off at the frame's edge -->
    <section class="grid gap-3 p-1" {@attach fit}>{@render body()}</section>
  </main>
{:else}
  <main class="page">
    <div class="page-top mx-auto max-w-[28rem]">
      <span class="page-red" aria-hidden="true"></span>
      <h1 class="flex items-center gap-2.5"><Icon name="cast" /> {T.screen.cast_send.title}</h1>
    </div>
    <section class="card card-panel mx-auto grid max-w-[28rem] gap-3">
      {@render body()}
      <!-- a full page load: Google's script must not follow into the rest of the site -->
      <a class="btn btn-ghost" href="/groups" data-sveltekit-reload>{T.screen.cast_send.back}</a>
    </section>
  </main>
{/if}
