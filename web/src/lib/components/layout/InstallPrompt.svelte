<script lang="ts">
  // The install popup (#lib/app/install.svelte.ts opens it): a sheet at the bottom on phones, a dialog
  // elsewhere. With Chromium's held install event its button opens the browser's own dialog;
  // other browsers install from their own menus, so it shows the steps there.
  import Icon from "#lib/components/ui/Icon.svelte";
  import InstallArt, { type InstallArtKind } from "#lib/components/layout/InstallArt.svelte";
  import { closePopup, install, installMethod, promptInstall, separateStorage } from "#lib/app/install.svelte.ts";
  import { session } from "#lib/session.svelte.ts";
  import { dimBars } from "#lib/ui/theme.ts";
  import { T } from "#lib/i18n.svelte.ts";
  import type { AppInstallMethod } from "#shared/api.ts";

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

  const STEPS: Partial<Record<AppInstallMethod, { art: InstallArtKind; text: keyof typeof T.install.steps }[]>> = {
    ios: [
      { art: "ios-share", text: "ios_share" },
      { art: "ios-add", text: "ios_add" },
      { art: "ios-confirm", text: "ios_confirm" },
    ],
    menu: [{ art: "menu", text: "menu" }],
    mac: [{ art: "mac", text: "mac" }],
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
      <h2 id="install-title" class="mt-0 mb-2">{T.install.title}</h2>
      <ul class="my-3 grid gap-1.5 p-0 [&_svg]:mt-0.5 [&_svg]:text-positive">
        {#if desktop}
          <li class="flex gap-2"><Icon name="check" /> {T.install.own_window}</li>
        {:else}
          <li class="flex gap-2"><Icon name="check" /> {T.install.one_tap}</li>
        {/if}
        {#if method === "prompt"}
          <!-- the manifest's shortcuts: Android and Chromium on computers show them -->
          <li class="flex gap-2"><Icon name="check" /> {desktop ? T.install.shortcuts_desktop : T.install.shortcuts_touch}</li>
        {/if}
        <li class="flex gap-2"><Icon name="check" /> {T.install.no_store}</li>
      </ul>

      {#if steps.length}
        <ol class="my-4 grid list-none gap-4 p-0">
          {#each steps as step, i (step.art)}
            <li class="grid gap-2">
              <div class="rounded-md border border-line-soft bg-surface-2 p-2"><InstallArt kind={step.art} class="mx-auto max-w-[22rem]" /></div>
              <p class="m-0 flex gap-2.5">
                {#if steps.length > 1}<span class="grid size-6 flex-none place-items-center rounded-full bg-brand-4 text-sm font-bold text-white">{i + 1}</span>{/if}
                <span>{T.install.steps[step.text]}</span>
              </p>
            </li>
          {/each}
        </ol>
      {/if}

      {#if method === "ios" && separateStorage()}
        <p class="notice text-sm">
          {#if session.local}
            {T.install.separate_local}
          {:else}
            {T.install.separate}
          {/if}
        </p>
      {/if}

      <div class="mt-4 flex flex-wrap items-center gap-2.5">
        {#if method === "prompt"}
          <button class="btn btn-primary" disabled={busy || !install.prompt} onclick={installNow}><Icon name="download" /> {T.install.install}</button>
        {:else}
          <button class="btn btn-primary" onclick={() => closePopup("done")}><Icon name="check" /> {T.install.ok}</button>
        {/if}
        <button class="btn btn-ghost" onclick={() => closePopup("later")}>{install.open === "settings" ? T.install.close : T.install.not_now}</button>
      </div>
    </div>
  {/if}
</dialog>
