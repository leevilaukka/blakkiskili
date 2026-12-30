<!-- The accent colours as tiles in even columns: a new colour only fills the next
     place, as the hidden one does once found (`hidden`). -->
<script lang="ts">
  import { T } from "#lib/i18n.svelte.ts";
  import { type Accent, ACCENTS, HIDDEN_ACCENT } from "#lib/ui/accents.ts";
  import ChoiceTile from "./ChoiceTile.svelte";
  import Icon from "./Icon.svelte";

  let { value, onpick, label, button = false, hidden = false }: { value: Accent | undefined; onpick: (accent: Accent) => void; label: string; button?: boolean; hidden?: boolean } = $props();
</script>

<!-- the names are Finnish in every language (#lib/ui/accents.ts) -->
<div class="grid grid-cols-[repeat(auto-fill,minmax(6.6rem,1fr))] gap-x-2.5 gap-y-3" role={button ? "group" : "radiogroup"} aria-label={label} lang="fi">
  {#each hidden ? [...ACCENTS, HIDDEN_ACCENT] : ACCENTS as a (a.id)}
    <ChoiceTile {button} name="accent" value={a.id} label={T.accents[a.id]} checked={value === a.id} onpick={() => onpick(a.id)} tile={["grid h-10 place-items-center bg-(--dot) ring-1 ring-inset ring-line", "light" in a ? "text-[#18181b]" : "text-white"].join(" ")} dot={a.dot}>
      {#if value === a.id}<Icon name="check" />{/if}
    </ChoiceTile>
  {/each}
</div>
