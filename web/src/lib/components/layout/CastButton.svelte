<!--
  The header's cast button while a TV shows a screen cast from this browser, and its popup: the
  language on the TV, the OLED saver and ending the cast. The popup frames the sender page
  (routes/cast/send), as only that page may load Google's SDK, and only once it is opened. The frame
  sets its own height, and dispatches "dismiss" on the <iframe> when it is done (Esc, cast ended).
-->
<script lang="ts">
  import { CAST_CONTROLS, castLive } from "#lib/screen/cast.ts";
  import { T } from "#lib/i18n.svelte.ts";
  import Icon from "#lib/components/ui/Icon.svelte";
  import Sheet from "#lib/components/ui/Sheet.svelte";

  let { class: cls }: { class: string } = $props();

  let live = $state(castLive());
  let open = $state(false);
  // another page of this browser, the popup's frame included, started a cast or found none on
  const look = () => (live = castLive());

  function dismissable(frame: HTMLIFrameElement) {
    const close = () => (open = false);
    frame.addEventListener("dismiss", close);
    return () => frame.removeEventListener("dismiss", close);
  }
</script>

<svelte:window onstorage={look} onpageshow={look} />

{#if live}
  <button class={cls} onclick={() => (open = true)} aria-haspopup="dialog" aria-expanded={open} aria-label={T.screen.cast_send.live} title={T.screen.cast_send.live}>
    <Icon name="cast-on" />
  </button>
{/if}

<Sheet {open} ondismiss={() => (open = false)} labelledby="cast-title">
  <div class="px-5 pt-3 pb-5 text-left select-text min-[40rem]:pt-5">
    <h2 id="cast-title" class="mt-0 mb-3">{T.screen.cast_send.live}</h2>
    {#if open}
      <!-- 4px wider on each side, for the focus rings the frame leaves room for -->
      <iframe class="-mx-1 block h-64 w-[calc(100%+0.5rem)] border-0" src={CAST_CONTROLS} title={T.screen.cast_send.live} {@attach dismissable}></iframe>
    {/if}
    <button class="btn btn-ghost mt-3 w-full justify-center" onclick={() => (open = false)}>{T.layout.close}</button>
  </div>
</Sheet>
