<script lang="ts">
  // What to print of a pikakutsu ("Tulosta"): the poster or a sheet of small cards, and in which
  // languages. The page itself is JamPoster.svelte.
  import type { Locale } from "#shared/api.ts";
  import Icon from "#lib/components/ui/Icon.svelte";
  import JamPoster from "#lib/components/groups/JamPoster.svelte";
  import Sheet from "#lib/components/ui/Sheet.svelte";
  import { lang, LANGUAGE_NAMES, LOCALES, T } from "#lib/i18n.svelte.ts";

  let { url, group, expiresAt, startsAt, open, onclose }: { url: string; group: string; expiresAt: number | null; startsAt: number | null; open: boolean; onclose: () => void } = $props();

  const LAYOUTS = ["poster", "cards"] as const;
  let layout = $state<(typeof LAYOUTS)[number]>("poster");
  let picked = $state<Locale[]>([lang.current]);
  /** The language on screen first, then the others in their usual order. */
  const locales = $derived([...LOCALES].filter((l) => picked.includes(l)).sort((a, b) => Number(b === lang.current) - Number(a === lang.current)));
  let intro = $state(false);
  let mono = $state(false);
  let printing = $state(false);

  function print(e: SubmitEvent) {
    e.preventDefault();
    onclose();
    printing = true;
  }
</script>

<Sheet {open} ondismiss={onclose} labelledby="jam-print-title">
  <form class="grid gap-4 px-5 pt-3 pb-5 min-[40rem]:pt-5" onsubmit={print}>
    <h2 class="m-0" id="jam-print-title">{T.group.print_title}</h2>
    <fieldset>
      <legend class="mb-1 font-medium">{T.group.print_what}</legend>
      {#each LAYOUTS as l (l)}
        <label class="flex items-center gap-2.5 py-1.25">
          <input type="radio" name="jam-print-layout" value={l} bind:group={layout} />
          <span>{T.group.print_layouts[l].label} <span class="text-secondary">– {T.group.print_layouts[l].hint}</span></span>
        </label>
      {/each}
    </fieldset>
    <fieldset>
      <legend class="mb-1 font-medium">{T.group.print_languages}</legend>
      {#each LOCALES as l (l)}
        <label class="flex items-center gap-2.5 py-1.25" lang={l}>
          <input type="checkbox" value={l} bind:group={picked} /> {LANGUAGE_NAMES[l]}
        </label>
      {/each}
    </fieldset>
    <label class="flex items-start gap-2.5">
      <input class="mt-1" type="checkbox" name="intro" bind:checked={intro} />
      <span class="grid">{T.group.print_intro} <span class="text-sm text-secondary">{layout === "cards" ? T.group.print_intro_cards : T.group.print_intro_poster}</span>
        {#if intro && layout === "cards"}<span class="mt-1 text-sm text-secondary">{T.group.print_flip}</span>{/if}</span>
    </label>
    <label class="flex items-start gap-2.5">
      <input class="mt-1" type="checkbox" name="mono" bind:checked={mono} />
      <span class="grid">{T.group.print_mono} <span class="text-sm text-secondary">{T.group.print_mono_hint}</span></span>
    </label>
    <p class="m-0 text-sm text-secondary">{T.group.print_note}</p>
    <div class="flex flex-col-reverse gap-2 min-[40rem]:flex-row min-[40rem]:justify-end">
      <button class="btn" type="button" onclick={onclose}>{T.parts.cancel}</button>
      <button class="btn btn-primary" type="submit" disabled={!locales.length}><Icon name="printer" /> {T.group.print_go}</button>
    </div>
  </form>
</Sheet>

{#if printing}
  <JamPoster {url} {group} {expiresAt} {startsAt} {layout} {locales} {intro} {mono} ondone={() => (printing = false)} />
{/if}
