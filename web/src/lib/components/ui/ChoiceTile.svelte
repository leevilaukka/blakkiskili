<!--
  One choice drawn as a tile with its name under it (ThemeTiles, AccentTiles). A radio in a form;
  with `button` a button instead, whose choice can be pressed again (the screens' remote).
-->
<script lang="ts">
  import type { Snippet } from "svelte";

  type Props = { label: string; checked: boolean; onpick: () => void; name: string; value: string; button?: boolean; tile?: string; dot?: string; children?: Snippet };
  let { label, checked, onpick, name, value, button = false, tile = "", dot, children }: Props = $props();
</script>

{#snippet inside()}
  <!-- the ring is the choice's; the keyboard's focus ring is on the tile too, as the radio itself is unseen -->
  <span
    class={[
      "relative block overflow-hidden rounded-(--radius-control) outline-offset-2 forced-color-adjust-none group-has-focus-visible/choice:outline-3 group-has-focus-visible/choice:outline-fg",
      checked && "outline-2 outline-accent",
      tile,
    ]}
    style:--dot={dot}
    aria-hidden="true">{@render children?.()}</span>
  <span class="wrap-anywhere">{label}</span>
{/snippet}

{#if button}
  <button type="button" class={["grid min-w-0 cursor-pointer content-start gap-1.5 rounded-(--radius-control) text-center text-sm outline-offset-4", checked && "font-semibold"]} aria-pressed={checked} onclick={onpick}>{@render inside()}</button>
{:else}
  <label class={["group/choice relative grid min-w-0 cursor-pointer content-start gap-1.5 text-center text-sm", checked && "font-semibold"]}>
    <input class="sr-only" type="radio" {name} {value} {checked} onchange={onpick} />
    {@render inside()}
  </label>
{/if}
