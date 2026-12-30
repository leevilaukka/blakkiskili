<!-- The estimate in the header, on its way to the home page's big one (#lib/ui/headerestimate.svelte.ts). -->
<script lang="ts">
  import { page } from "$app/state";
  import { fly } from "svelte/transition";
  import { permille as text } from "#lib/format.ts";
  import { T } from "#lib/i18n.svelte.ts";
  import { reducedMotion, scrollToTop } from "#lib/ui/motion.ts";
  import CountTo from "#lib/components/ui/CountTo.svelte";

  let { permille }: { permille: number } = $props();

  const move = () => ({ y: 8, duration: reducedMotion() ? 0 : 200 });

  /** Already on the home page: up to the big number. */
  function tap(e: MouseEvent) {
    if (page.url.pathname !== "/" || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    scrollToTop();
  }
</script>

<a
  class="shrink-0 px-1 py-2 text-[1.45rem] leading-none font-bold tracking-tight whitespace-nowrap text-on-header tabular-nums no-underline"
  href="/"
  onclick={tap}
  aria-label={`${T.home.estimate} ${text(permille)} ‰`}
  title={T.home.estimate}
  transition:fly={move()}
>
  <CountTo value={permille} format={text} /><span class="ml-[0.15em] text-[0.65em] text-on-header/80">‰</span>
</a>
