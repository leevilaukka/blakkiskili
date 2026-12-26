<script lang="ts" module>
  /** Chromium's Document Picture-in-Picture: a small always-on-top window (computers; not Android). */
  type PipApi = { requestWindow(options: { width: number; height: number }): Promise<Window> };
  const pipApi = (): PipApi | undefined => (globalThis as { documentPictureInPicture?: PipApi }).documentPictureInPicture;
</script>

<script lang="ts">
  // "Kelluva ikkuna": the chart in a small window that stays on top of the others, following the
  // live data (the page's own stream; the page keeps it), e.g. on a laptop at a party while it is
  // used for something else. Only where the browser can (Chromium on computers); it closes with
  // the page, whose data it shows.
  import { mount, onDestroy, unmount, untrack } from "svelte";
  import { T } from "#lib/i18n.svelte.ts";
  import type { ChartData } from "#shared/api.ts";
  import FloatView from "./FloatView.svelte";
  import Icon from "#lib/components/ui/Icon.svelte";

  let { data, title }: { data: ChartData; title: string } = $props();

  const supported = typeof window !== "undefined" && pipApi() !== undefined;
  let win = $state<Window | null>(null);
  // The window's component reads these, so it follows the page's data and the group's name.
  const shown = $state(untrack(() => ({ data, title })));
  $effect(() => {
    shown.data = data;
    shown.title = title;
    if (win) win.document.title = title;
  });

  async function toggle() {
    if (win) return win.close();
    const api = pipApi();
    if (!api) return;
    const w = await api.requestWindow({ width: 440, height: 300 });
    // The page's look: its stylesheets, and the root's theme and text size (data-*, CSSOM style:
    // the CSP, which the window shares, refuses style attributes).
    for (const link of document.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]')) w.document.head.append(link.cloneNode());
    for (const { name, value } of document.documentElement.attributes) if (name !== "style") w.document.documentElement.setAttribute(name, value);
    w.document.documentElement.style.cssText = document.documentElement.style.cssText;
    w.document.documentElement.classList.add("h-full");
    w.document.body.classList.add("m-0", "h-full", "bg-surface-1", "text-fg");
    w.document.title = title;
    const view = mount(FloatView, { target: w.document.body, props: shown });
    w.addEventListener("pagehide", () => {
      void unmount(view);
      win = null;
    });
    win = w;
  }

  onDestroy(() => win?.close());
</script>

{#if supported}
  <button class="btn btn-ghost btn-sm" onclick={toggle} aria-pressed={win !== null} title={T.parts.float.hint}>
    <Icon name="float" />
    {win ? T.parts.float.close : T.parts.float.open}
  </button>
{/if}
