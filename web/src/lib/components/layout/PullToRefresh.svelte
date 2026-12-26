<!--
  Pull to refresh, as phone apps have: at the top of a page that can refresh (#lib/ui/refresh.svelte.ts),
  pulling down brings a circle out from under the header; let go past the line and the page fetches
  its data again. Only in the installed app and the Telegram Mini App: a browser tab has the
  browser's own. A sideways move is left to what is under the finger (the chart's scrub, a row's
  swipe), and so is anything in the tab bar or an open dialog.
-->
<script lang="ts">
  import { onMount } from "svelte";
  import Icon from "#lib/components/ui/Icon.svelte";
  import { standalone } from "#lib/app/install.svelte.ts";
  import { haptic } from "#lib/app/miniapp.ts";
  import { refreshing, refreshPage } from "#lib/ui/refresh.svelte.ts";
  import { session } from "#lib/session.svelte.ts";

  /** px from the top of the window to the header's bottom edge, where the circle comes out. */
  let { top }: { top: number } = $props();

  const LINE = 64; // px the circle must come down to refresh on release
  const REST = 52; // where it waits while the page refreshes
  const MIN_SPIN_MS = 450; // a quick answer still shows that something happened

  let pull = $state(0);
  let dragging = $state(false);
  let busy = $state(false);
  let app = $state(false);

  const enabled = $derived(app && refreshing.pages > 0);

  // The page itself mustn't bounce or glow at the top while the circle is pulled (app.css).
  $effect(() => {
    document.documentElement.toggleAttribute("data-pull", enabled);
    return () => document.documentElement.removeAttribute("data-pull");
  });

  /** The finger's distance in px, slowing down past the line. */
  const resist = (dy: number) => (dy < LINE * 2 ? dy / 2 : Math.min(LINE + (dy - LINE * 2) / 5, LINE * 1.8));

  onMount(() => {
    app = matchMedia("(pointer: coarse)").matches && (standalone() || session.miniApp);
    let start: { x: number; y: number } | null = null;
    let past = false;

    const begin = (e: TouchEvent) => {
      start = null;
      if (!enabled || busy || e.touches.length !== 1 || window.scrollY > 0) return;
      const target = e.target as Element | null;
      if (target?.closest("nav.fixed, dialog, input, textarea, select, [data-no-pull]") || document.querySelector("dialog[open]")) return;
      start = { x: e.touches[0]!.clientX, y: e.touches[0]!.clientY };
      past = false;
    };
    const move = (e: TouchEvent) => {
      if (!start) return;
      const dx = e.touches[0]!.clientX - start.x;
      const dy = e.touches[0]!.clientY - start.y;
      if (!dragging) {
        if (Math.abs(dx) > 10 && Math.abs(dx) > dy) return void (start = null); // sideways: not ours
        if (dy < -4 || window.scrollY > 0) return void (start = null); // scrolling down the page
        if (dy < 10) return;
        dragging = true;
      }
      pull = Math.max(0, resist(dy));
      if ((pull >= LINE) !== past) {
        past = pull >= LINE;
        if (past) haptic("selection");
      }
    };
    const end = async () => {
      if (!start) return;
      start = null;
      if (!dragging) return;
      dragging = false;
      if (pull < LINE) {
        pull = 0;
        return;
      }
      busy = true;
      pull = REST;
      await Promise.all([refreshPage(), new Promise((r) => setTimeout(r, MIN_SPIN_MS))]);
      haptic("light");
      busy = false;
      pull = 0;
    };

    window.addEventListener("touchstart", begin, { passive: true });
    window.addEventListener("touchmove", move, { passive: true });
    window.addEventListener("touchend", end);
    window.addEventListener("touchcancel", end);
    return () => {
      window.removeEventListener("touchstart", begin);
      window.removeEventListener("touchmove", move);
      window.removeEventListener("touchend", end);
      window.removeEventListener("touchcancel", end);
    };
  });
</script>

{#if enabled}
  <!-- Under the header (z-20), over the page; hidden above its own height until pulled. -->
  <div class="pointer-events-none fixed inset-x-0 z-10 flex justify-center" style:top="{top}px" aria-hidden="true">
    <span
      class={[
        "flex size-10 items-center justify-center rounded-full border border-line bg-raised text-link shadow-[0_2px_8px_rgb(0_0_0/25%)] [&_svg]:size-5",
        dragging ? "transition-none" : "transition-[translate,opacity] duration-[400ms] ease-spring",
      ]}
      style:translate="0 {pull - 48}px"
      style:opacity={Math.min(1, pull / 40)}
    >
      <span class={["flex", busy && "animate-spin"]} style:rotate={busy ? undefined : `${(pull / LINE) * 270}deg`}><Icon name="refresh" /></span>
    </span>
  </div>
{/if}
