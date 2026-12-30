<script lang="ts">
  import { T } from "#lib/i18n.svelte.ts";
  // Unknown addresses, and anything the router can't render. Signed out, the layout sends the
  // visitor to /login before this shows. An unknown address was eaten by the goat, who looks over
  // the card with the bites in it (.bitten); a real error gets no jokes.
  import { page } from "$app/state";
  import goat from "#lib/assets/goat-cutout.webp";

  const notFound = $derived(page.status === 404);
</script>

<svelte:head><title>{notFound ? T.pages.error.not_found : T.pages.error.error} · Bläkkiskili</title></svelte:head>

<main class="page">
  <div class="mx-auto max-w-[46rem]">
    <div class="page-top flex items-end justify-between gap-4">
      <span class="page-red" aria-hidden="true"></span>
      <h1 class={[notFound && "mb-5"]}>{notFound ? T.pages.error.eaten : T.pages.error.failed}</h1>
      {#if notFound}
        <!-- down to the card, which covers the cut edge of its neck -->
        <img class="mr-18 -mb-6 h-auto w-28 shrink-0 sm:w-36" src={goat} alt="" width="320" height="360" />
      {/if}
    </div>
    <div class={[notFound && "bitten"]}>
      <div class="card">
        <p class={["mt-0 mb-4 text-secondary", notFound && "pr-14"]}>
          {notFound ? T.pages.error.not_found_text : T.pages.error.failed_text}
        </p>
        <a class="btn btn-primary" href="/">{T.pages.error.home}</a>
      </div>
    </div>
  </div>
</main>
