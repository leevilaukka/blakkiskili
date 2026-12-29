<!--
  A row of settings (Asetukset, the screens' remote, the Cast page) that is one line until opened: what it is, how it is set now
  and an arrow. Its choices open underneath in place, so what they change on the page stays in sight.
  `dot` is a colour drawn before the value; `valueLang` when the value isn't in the page's language.
-->
<script lang="ts">
  import type { Snippet } from "svelte";
  import Icon from "./Icon.svelte";

  let { title, value, valueLang, hint = "", dot, children }: { title: string; value: string; valueLang?: string; hint?: string; dot?: string; children: Snippet } = $props();
</script>

<details class="group">
  <summary class="press flex cursor-pointer list-none flex-wrap items-center gap-x-4 gap-y-0.5 px-4 py-3 hover:bg-surface-2 [&::-webkit-details-marker]:hidden">
    <span class="font-medium">{title}</span>
    <span class="ml-auto flex items-center gap-2 text-secondary">
      {#if dot}<span class="size-4 flex-none rounded-[4px] bg-(--dot) forced-color-adjust-none" style:--dot={dot} aria-hidden="true"></span>{/if}<span lang={valueLang}>{value}</span>
      <Icon name="chevron-right" class="shrink-0 text-muted transition-transform group-open:rotate-90" />
    </span>
  </summary>
  <div class="animate-fade-in px-4 pt-1 pb-4">
    {#if hint}<p class="mt-0 mb-3 text-sm text-secondary">{hint}</p>{/if}
    {@render children()}
  </div>
</details>
