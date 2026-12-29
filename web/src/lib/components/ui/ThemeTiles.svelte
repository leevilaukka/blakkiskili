<!-- Themes as small pictures of a page, its top in the accent chosen beside them. -->
<script lang="ts" generics="Id extends ThemeChoice">
  import { type Accent, accentOf } from "#lib/ui/accents.ts";
  import type { ThemeChoice } from "#lib/ui/theme.ts";
  import ChoiceTile from "./ChoiceTile.svelte";

  type Props = { themes: readonly { id: Id; label: string }[]; value: Id | undefined; accent: Accent | undefined; onpick: (theme: Id) => void; label: string; button?: boolean };
  let { themes, value, accent, onpick, label, button = false }: Props = $props();
  const top = $derived(accentOf(accent).top);

  // The small pages' own colours: each shows its theme whichever one is on (app.css, --color-page and a card's).
  const PAGES = {
    light: { page: "bg-[#eceef1]", card: "bg-[#ffffff]" },
    dark: { page: "bg-[#0d0d0f]", card: "bg-[#2a2a30]" },
    superdark: { page: "bg-[#000000]", card: "bg-[#1d1d21]" },
  };
  /** Auto is the light page with the dark one over its corner. */
  const pageOf = (id: ThemeChoice) => (id === "auto" ? "light" : id);
</script>

{#snippet page(look: keyof typeof PAGES)}
  <span class={["absolute inset-0", PAGES[look].page]}>
    {#if look !== "superdark"}<span class="absolute inset-x-0 top-0 h-1/3 bg-(--top)" style:--top={top[look]}></span>{/if}
    <span class={["absolute inset-x-[12%] top-[24%] h-[30%] rounded-[3px]", PAGES[look].card]}></span>
    <span class={["absolute inset-x-[12%] top-[64%] h-[22%] rounded-[3px]", PAGES[look].card]}></span>
  </span>
{/snippet}

<div class="grid auto-cols-fr grid-flow-col gap-2.5" role={button ? "group" : "radiogroup"} aria-label={label}>
  {#each themes as t (t.id)}
    <ChoiceTile {button} name="theme" value={t.id} label={t.label} checked={value === t.id} onpick={() => onpick(t.id)} tile="h-16 border border-line">
      {@render page(pageOf(t.id))}
      {#if t.id === "auto"}<span class="absolute inset-0 [clip-path:polygon(100%_0,100%_100%,0_100%)]">{@render page("dark")}</span>{/if}
    </ChoiceTile>
  {/each}
</div>
