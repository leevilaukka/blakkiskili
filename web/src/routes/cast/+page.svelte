<script lang="ts">
  // The Google Cast receiver: the page a TV or smart display opens when someone casts a screen. The
  // screen link's token arrives in a Cast message and is kept in memory only (Google's terms forbid
  // storing data on the receiver), so the updates are read with it as a Bearer token, as in the
  // Discord Activity. Registered in the Cast console as <origin>/cast (RUNBOOK §11).
  import { onMount } from "svelte";
  import type { ScreenView } from "../../../../shared/api.ts";
  import { watchScreen, type WatchStatus } from "#lib/activity.ts";
  import { CAST_NAMESPACE, loadScript } from "#lib/cast.ts";
  import Chart from "#lib/Chart.svelte";
  import { clock } from "#lib/format.ts";

  const SDK = "https://www.gstatic.com/cast/sdk/libs/caf_receiver/v3/cast_receiver_framework.js";
  /** Nothing to show for this long (no screen was sent, or it ended): give the TV back. */
  const WAIT_MS = 60_000;
  const ENDED_MS = 15_000;
  /** Against burn-in (Google's terms ask for it), the picture moves a little every minute. */
  const SHIFTS = [[0, 0], [6, 4], [0, 8], [-6, 4]] as const;

  let view = $state<ScreenView | null>(null);
  let status = $state<WatchStatus | "waiting" | "ended" | "failed">("waiting");
  let shift = $state(0);
  let innerWidth = $state(1280);
  let innerHeight = $state(720);
  const scale = $derived(Math.min(1 + Math.max(Math.min(innerWidth / 1280, innerHeight / 800) - 1, 0) / 2, 2));
  const host = typeof location === "undefined" ? "" : location.host;

  onMount(() => {
    document.documentElement.setAttribute("data-theme", "dark");
    let context: any;
    let stopWatching: (() => void) | undefined;
    let closing: ReturnType<typeof setTimeout> | undefined;
    const closeIn = (ms: number) => {
      clearTimeout(closing);
      closing = setTimeout(() => context?.stop(), ms);
    };

    function show(token: string) {
      stopWatching?.();
      clearTimeout(closing);
      view = null;
      status = "waiting";
      stopWatching = watchScreen(token, {
        update: (v) => (view = v),
        status: (s) => (status = s),
        end: () => {
          status = "ended";
          view = null;
          closeIn(ENDED_MS);
        },
      });
    }

    loadScript(SDK, () => (status = "failed"), () => {
      const { framework } = (window as any).cast;
      context = framework.CastReceiverContext.getInstance();
      context.addCustomMessageListener(CAST_NAMESPACE, (e: { data?: { type?: unknown; token?: unknown } }) => {
        const { type, token } = e.data ?? {};
        if (type === "screen" && typeof token === "string" && /^[A-Za-z0-9_-]{1,200}$/.test(token)) show(token);
      });
      const options = new framework.CastReceiverOptions();
      options.disableIdleTimeout = true; // no media plays, and the sender may leave
      options.skipPlayersLoad = true;
      options.customNamespaces = { [CAST_NAMESPACE]: framework.system.MessageType.JSON };
      context.start(options);
      closeIn(WAIT_MS);
    });

    const moving = setInterval(() => (shift = (shift + 1) % SHIFTS.length), 60_000);
    return () => {
      stopWatching?.();
      clearTimeout(closing);
      clearInterval(moving);
      document.documentElement.removeAttribute("data-theme");
    };
  });
</script>

<svelte:window bind:innerWidth bind:innerHeight />
<svelte:head><title>{view?.title ?? "Näyttö"} · Bläkkiskili</title></svelte:head>

<!-- Over the whole screen: on TVs Google's SDK adds a media controls overlay to the page, which our
     policy leaves unstyled, as plain text under the picture. -->
<div class="fixed inset-0 z-[2147483647] cursor-none overflow-hidden bg-surface-1">
<main
  class="flex h-full flex-col gap-4 p-[clamp(1rem,2.5vw,2rem)]"
  style:--k={scale}
  style:transform="translate({SHIFTS[shift]![0]}px, {SHIFTS[shift]![1]}px)"
>
  {#if view}
    <header>
      <h1 class="flex items-center gap-[0.4em] text-[clamp(1.8rem,4.5vw,calc(3.5rem*var(--k,1)))] tracking-normal wrap-anywhere">
        <img class="size-[0.9em] flex-none rounded-[0.1em]" src="/kili-256.jpg" alt="" width="48" height="48" />
        {view.title}
      </h1>
      <p class="mt-0.75 mb-0 text-[clamp(1rem,1.8vw,calc(1.4rem*var(--k,1)))] text-secondary">
        Arvioidut promillet · {clock(view.now)}{status === "reconnecting" ? " · yhteys katkesi, yritetään uudelleen…" : ""}
      </p>
    </header>
    <section class="min-h-0 flex-1">
      {#if view.chart.lines.length}
        <Chart data={view.chart} big legend fill {scale} mouseIdle />
      {:else}
        <p class="text-[calc(1.6rem*var(--k,1))] text-secondary">Ei juomia viimeisen vuorokauden aikana.</p>
      {/if}
    </section>
    <footer class="text-[clamp(0.85rem,1.1vw,calc(1rem*var(--k,1)))] text-secondary">
      Promillet ovat laskennallisia arvioita.
      {#if view.kind === "group"}
        Nimettömäksi pääsee lähettämällä botille yksityisviestinä <code>/nimeton</code> tai ryhmän sivulla ({host}).
      {/if}
    </footer>
  {:else}
    <div class="m-auto text-center">
      <img class="mx-auto size-32 rounded-md" src="/kili-256.jpg" alt="" width="128" height="128" />
      <h1 class="mt-4 tracking-normal">Bläkkiskili</h1>
      <p class="text-secondary">
        {status === "ended"
          ? "Näyttölinkki on päättynyt."
          : status === "failed"
            ? "Näytölle lähettäminen ei ole käytössä."
            : status === "reconnecting"
              ? "Yhteys palvelimeen ei toimi, yritetään uudelleen…"
              : "Odotetaan näytettävää…"}
      </p>
    </div>
  {/if}
</main>
</div>
