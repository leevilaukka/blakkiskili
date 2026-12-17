<script lang="ts">
  // The install popup (#lib/install.svelte.ts opens it): a sheet at the bottom on phones, a dialog
  // elsewhere. With Chromium's held install event its button opens the browser's own dialog;
  // other browsers install from their own menus, so it shows the steps there.
  import Icon from "#lib/Icon.svelte";
  import InstallArt, { type InstallArtKind } from "#lib/InstallArt.svelte";
  import { closePopup, install, installMethod, promptInstall, separateStorage } from "#lib/install.svelte.ts";
  import { session } from "#lib/session.svelte.ts";
  import { dimBars } from "#lib/theme.ts";
  import type { AppInstallMethod } from "../../../shared/api.ts";

  let dialog = $state<HTMLDialogElement>();
  // Fixed while open: the held event is used up by the button, which would switch the view.
  let method = $state<AppInstallMethod | null>(null);
  let busy = $state(false);

  $effect(() => {
    const open = install.open !== null;
    if (!dialog) return;
    if (open && !dialog.open) {
      method = installMethod();
      dialog.showModal();
      dimBars(true); // the browser's bars dim with the page (theme.ts)
    } else if (!open && dialog.open) {
      dialog.close();
      dimBars(false);
    }
  });

  const STEPS: Partial<Record<AppInstallMethod, { art: InstallArtKind; text: string }[]>> = {
    ios: [
      { art: "ios-share", text: "Napauta Safarissa osoiterivin vieressä ⋯ ja valitse Jaa. Vanhemmissa iOS-versioissa Jaa-painike on suoraan alapalkissa." },
      { art: "ios-add", text: "Valitse Lisää Koti-valikkoon. Vieritä tarvittaessa alaspäin." },
      { art: "ios-confirm", text: "Napauta Lisää. Bläkkiskili on nyt aloitusnäytölläsi." },
    ],
    menu: [{ art: "menu", text: "Avaa selaimen valikko ⋮ ja valitse Lisää aloitusnäytölle tai Asenna. Napauta sitten Lisää." }],
    mac: [{ art: "mac", text: "Valitse valikkoriviltä Arkisto → Lisää Dockiin ja sitten Lisää. Bläkkiskili aukeaa Dockista omaan ikkunaansa." }],
  };
  const steps = $derived(method ? (STEPS[method] ?? []) : []);
  const desktop = $derived(method === "mac" || (method === "prompt" && !matchMedia("(pointer: coarse)").matches));

  async function installNow() {
    busy = true;
    try {
      await promptInstall();
    } finally {
      busy = false;
    }
  }
</script>

<dialog
  bind:this={dialog}
  class="m-auto max-h-[calc(100dvh-2rem)] w-[min(30rem,calc(100%-2rem))] overflow-y-auto overscroll-contain rounded-lg border border-line bg-surface-1 p-0 text-fg shadow-[0_12px_40px_rgb(0_0_0/35%)] backdrop:bg-black/55 max-[40rem]:mb-0 max-[40rem]:max-h-[calc(100dvh-1rem)] max-[40rem]:w-full max-[40rem]:max-w-none max-[40rem]:rounded-b-none max-[40rem]:border-x-0 max-[40rem]:border-b-0"
  aria-labelledby="install-title"
  oncancel={(e) => {
    e.preventDefault();
    closePopup("later");
  }}
>
  {#if method}
    <div class="bg-surface-2 px-4 pt-4 pb-2">
      <!-- smaller when the steps' own pictures follow, so the sheet stays short -->
      <InstallArt kind="hero" class={["mx-auto", (STEPS[method]?.length ?? 0) > 1 ? "max-w-[15rem]" : "max-w-[24rem]"]} />
    </div>
    <div class="px-5 pt-4 pb-[calc(1.25rem+var(--inset-bottom))]">
      <h2 id="install-title" class="mt-0 mb-2">Asenna Bläkkiskili sovellukseksi</h2>
      <ul class="my-3 grid gap-1.5 p-0 [&_svg]:mt-0.5 [&_svg]:text-positive">
        {#if desktop}
          <li class="flex gap-2"><Icon name="check" /> Aukeaa omaan ikkunaansa Dockista tai tehtäväpalkista, ilman selaimen välilehtiä.</li>
        {:else}
          <li class="flex gap-2"><Icon name="check" /> Aukeaa aloitusnäytöltä yhdellä napautuksella, koko näytölle ilman selaimen palkkeja.</li>
        {/if}
        {#if method === "prompt"}
          <!-- the manifest's shortcuts: Android and Chromium on computers show them -->
          <li class="flex gap-2"><Icon name="check" /> {desktop ? "Kuvakkeen valikosta (hiiren oikea painike)" : "Kun pidät kuvaketta pohjassa,"} pääset suoraan lisäämään juoman, päiväkirjaan tai ryhmiin.</li>
        {/if}
        <li class="flex gap-2"><Icon name="check" /> Ei sovelluskauppaa eikä latausta: sovellus on tämä sama sivusto ja päivittyy itsestään.</li>
      </ul>

      {#if steps.length}
        <ol class="my-4 grid list-none gap-4 p-0">
          {#each steps as step, i (step.art)}
            <li class="grid gap-2">
              <div class="rounded-md border border-line-soft bg-surface-2 p-2"><InstallArt kind={step.art} class="mx-auto max-w-[22rem]" /></div>
              <p class="m-0 flex gap-2.5">
                {#if steps.length > 1}<span class="grid size-6 flex-none place-items-center rounded-full bg-brand-4 text-sm font-bold text-white">{i + 1}</span>{/if}
                <span>{step.text}</span>
              </p>
            </li>
          {/each}
        </ol>
      {/if}

      {#if method === "ios" && separateStorage()}
        <p class="notice text-sm">
          {#if session.local}
            Asennettu sovellus ei näe tämän Safarin tietoja: tällä laitteella olevat juomasi eivät siirry sinne. Siirrä ne ensin verkkoon Asetuksissa.
          {:else}
            Sovellus aukeaa ensimmäisellä kerralla kirjautumattomana: kirjaudu siinä kerran samalla tavalla kuin täällä.
          {/if}
        </p>
      {/if}

      <div class="mt-4 flex flex-wrap items-center gap-2.5">
        {#if method === "prompt"}
          <button class="btn btn-primary" disabled={busy || !install.prompt} onclick={installNow}><Icon name="download" /> Asenna</button>
        {:else}
          <button class="btn btn-primary" onclick={() => closePopup("done")}><Icon name="check" /> Selvä</button>
        {/if}
        <button class="btn btn-ghost" onclick={() => closePopup("later")}>{install.open === "settings" ? "Sulje" : "Ei nyt"}</button>
      </div>
    </div>
  {/if}
</dialog>
