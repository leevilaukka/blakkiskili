<!--
  Controls an open event screen (/screen) from the group's page, as the Cast menu does a TV: the
  sheet behind a screen link's Ohjaa. The server passes each pick to the screens the link is open on
  (PATCH …/screens/:ref/look). A choice nobody has made here has nothing selected (a switch is
  off, as on a new screen), as the screen's own buttons then decide. Loaded when first opened: its texts are the screen's, not the group page's.
-->
<script lang="ts">
  import type { GroupView, ScreenLinkItem, ScreenLook } from "#shared/api.ts";
  import { api, errorText } from "#lib/api.ts";
  import { LANGUAGE_NAMES, LOCALES, T } from "#lib/i18n.svelte.ts";
  import { ACCENTS } from "#lib/ui/accents.ts";
  import Sheet from "#lib/components/ui/Sheet.svelte";

  let { open, group, link, onview, ondismiss }: { open: boolean; group: string; link: ScreenLinkItem; onview: (view: GroupView) => void; ondismiss: () => void } = $props();

  const id = $props.id();
  let error = $state("");
  /** Tapped, but not yet in the server's answer: shown at once. */
  let tapped = $state<Partial<ScreenLook>>({});
  const shown = <K extends keyof ScreenLook>(key: K): ScreenLook[K] | undefined => tapped[key] ?? link.remote[key]?.value;

  async function pick<K extends keyof ScreenLook>(key: K, value: ScreenLook[K]) {
    tapped[key] = value;
    error = "";
    try {
      onview(await api.setScreenLook(group, link.ref, { [key]: value }));
    } catch (e) {
      error = errorText(e);
    } finally {
      if (tapped[key] === value) delete tapped[key];
    }
  }

  const SWITCHES = $derived([
    { key: "board", title: T.screen.opt_board },
    { key: "scroll", title: T.screen.opt_scroll },
    { key: "large", ...T.screen.cast_send.look.large },
    { key: "hideNames", ...T.screen.cast_send.look.hideNames },
    { key: "sounds", title: T.screen.sound, text: T.screen.remote.sounds },
  ] as { key: "board" | "scroll" | "large" | "hideNames" | "sounds"; title: string; text?: string }[]);

  // Buttons, not radios: the same choice can be pressed again after someone changed it on the screen.
  const choice = "press flex items-center gap-2 rounded-(--radius-control) border border-line bg-raised px-2.5 py-1.5 aria-pressed:border-accent aria-pressed:bg-surface-2";
</script>

<Sheet {open} {ondismiss} labelledby={id}>
  <div class="grid gap-4 px-5 pt-3 pb-5 text-left min-[40rem]:pt-5">
    <div>
      <h2 {id} class="mt-0 mb-2">{T.screen.remote.title}</h2>
      <p class="m-0 text-secondary">{T.screen.remote.lead}</p>
    </div>
    <div role="group" aria-labelledby="{id}-language">
      <p class="mt-0 mb-2 font-medium" id="{id}-language">{T.screen.cast_send.language}</p>
      <div class="flex flex-wrap gap-1.5">
        {#each LOCALES as l (l)}
          <button class={choice} lang={l} aria-pressed={shown("locale") === l} onclick={() => pick("locale", l)}>{LANGUAGE_NAMES[l]}</button>
        {/each}
      </div>
    </div>
    <div role="group" aria-labelledby="{id}-theme">
      <p class="mt-0 mb-2 font-medium" id="{id}-theme">{T.screen.theme}</p>
      <div class="flex flex-wrap gap-1.5">
        {#each [["auto", T.screen.auto], ["dark", T.screen.dark], ["light", T.screen.light]] as const as [value, label] (value)}
          <button class={choice} aria-pressed={shown("theme") === value} onclick={() => pick("theme", value)}>{label}</button>
        {/each}
      </div>
    </div>
    <div role="group" aria-labelledby="{id}-accent">
      <p class="mt-0 mb-2 font-medium" id="{id}-accent">{T.screen.accent}</p>
      <div class="flex flex-wrap gap-1.5" lang="fi">
        {#each ACCENTS as a (a.id)}
          <button class={choice} aria-pressed={shown("accent") === a.id} onclick={() => pick("accent", a.id)}>
            <span class="size-3 flex-none rounded-full bg-(--dot) forced-color-adjust-none" style:--dot={a.dot} aria-hidden="true"></span>{a.name}
          </button>
        {/each}
      </div>
    </div>
    {#each SWITCHES as s (s.key)}
      <label class="flex cursor-pointer items-center justify-between gap-4">
        <span class="grid gap-0.5">
          <span class="font-medium">{s.title}</span>
          {#if s.text}<span class="text-sm text-secondary">{s.text}</span>{/if}
        </span>
        <input class="flex-none" type="checkbox" switch checked={shown(s.key) ?? false} onchange={(e) => pick(s.key, e.currentTarget.checked)} />
      </label>
    {/each}
    {#if error}<p class="m-0 text-danger" role="alert">{error}</p>{/if}
    <button class="btn justify-center" onclick={ondismiss}>{T.layout.close}</button>
  </div>
</Sheet>
