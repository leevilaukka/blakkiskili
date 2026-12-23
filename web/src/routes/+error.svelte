<script lang="ts">
  import { T } from "#lib/i18n.svelte.ts";
  // Unknown addresses, and anything the router can't render. Signed out, the layout sends the
  // visitor to /login before this shows.
  import { page } from "$app/state";

  const notFound = $derived(page.status === 404);
</script>

<svelte:head><title>{notFound ? T.pages.error.not_found : T.pages.error.error} · Bläkkiskili</title></svelte:head>

<main class="page">
  <div class="mx-auto max-w-[46rem]">
    <div class="page-top page-top-low"><span class="page-red" aria-hidden="true"></span><h1>{notFound ? T.pages.error.not_found : T.pages.error.failed}</h1></div>
    <p class="text-secondary">
      {notFound ? T.pages.error.not_found_text : T.pages.error.failed_text}
    </p>
    <a class="btn btn-primary" href="/">{T.pages.error.home}</a>
  </div>
</main>
