<!--
  The other languages, for someone signed out (the sign-in page, an invite's page): the site starts in
  Finnish whatever the browser's languages are, so they come first on the page. The choice is
  remembered in this browser, and an account made after it gets the same language.
-->
<script lang="ts">
  import { LANGUAGE_LINKS, lang, LOCALES, setLocale } from "#lib/i18n.svelte.ts";

  let { class: cls = "" }: { class?: string } = $props();
</script>

<p class={["m-0 flex flex-wrap gap-x-4 text-sm", cls]}>
  {#each LOCALES.filter((l) => l !== lang.current) as l (l)}
    <button class="btn btn-ghost btn-sm px-0" lang={l} onclick={() => setLocale(l)}>🌐 {LANGUAGE_LINKS[l]}</button>
  {/each}
</p>
