<script lang="ts">
  // The bot's Telegram Mini App opens here (RUNBOOK §12). In Telegram's apps the root layout has
  // signed in from the launch data by now, so this only moves on to the home page. Telegram Web
  // frames the page instead, where our cookie can't reach: it offers the site in a browser and
  // links nowhere inside the frame (this is the only page allowed in it, see MINI_APP_PATH).
  import { goto } from "$app/navigation";
  import { onMount } from "svelte";
  import { framed, postEvent } from "#lib/miniapp.ts";

  const site = location.origin;

  onMount(() => {
    if (!framed) goto("/", { replaceState: true });
  });
</script>

<svelte:head><title>Bläkkiskili</title></svelte:head>

{#if framed}
  <main class="page grid min-h-screen place-items-center text-center">
    <div class="max-w-[26rem]">
      <img class="mx-auto mb-4 block size-20 rounded-2xl" src="/kili-256.jpg" alt="" width="80" height="80" />
      <h1 class="mb-2 text-2xl">Avaa Bläkkiskili selaimessa</h1>
      <p class="text-secondary">
        Telegramin selainversiossa Bläkkiskili ei voi kirjata sinua sisään. Avaa se selaimessa tai Telegram-sovelluksessa puhelimella tai tietokoneella.
      </p>
      <button class="btn btn-primary" onclick={() => postEvent("web_app_open_link", { url: `${site}/` })}>Avaa selaimessa</button>
      <p class="mt-3 text-sm text-secondary">{site.replace(/^https:\/\//, "")}</p>
    </div>
  </main>
{/if}
