<!-- The keyboard shortcuts, as a desktop app's help lists them: ? opens it (the layout's onShortcut). -->
<script lang="ts">
  import Sheet from "#lib/components/ui/Sheet.svelte";
  import { T } from "#lib/i18n.svelte.ts";

  let { open, pages, ondismiss }: { open: boolean; pages: { key: string; label: string }[]; ondismiss: () => void } = $props();

  // ⌘ on Apple's computers, Ctrl elsewhere
  const mod = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform) ? "⌘" : "Ctrl";
  const rows = $derived([
    ...pages.map((p) => ({ keys: [p.key], label: p.label })),
    { keys: ["N"], label: T.parts.shortcuts.add },
    { keys: ["/"], label: T.parts.shortcuts.search },
    { keys: [mod, "Z"], label: T.parts.shortcuts.undo },
    { keys: ["?"], label: T.parts.shortcuts.help },
    { keys: ["Esc"], label: T.parts.close },
  ]);
</script>

<Sheet {open} {ondismiss} labelledby="shortcut-help">
  <div class="px-5 pt-3 pb-5 min-[40rem]:pt-5">
    <h2 id="shortcut-help" class="mt-0 mb-3">{T.parts.shortcuts.title}</h2>
    <dl class="m-0 grid grid-cols-[auto_1fr] items-center gap-x-4 gap-y-2">
      {#each rows as row (row.label)}
        <dt class="flex gap-1">
          {#each row.keys as k (k)}<kbd class="min-w-[1.75rem] rounded-sm border border-line bg-surface-2 px-1.5 py-0.5 text-center font-sans text-sm">{k}</kbd>{/each}
        </dt>
        <dd class="m-0">{row.label}</dd>
      {/each}
    </dl>
    <div class="mt-5 flex justify-end"><button class="btn" onclick={ondismiss}>{T.parts.close}</button></div>
  </div>
</Sheet>
