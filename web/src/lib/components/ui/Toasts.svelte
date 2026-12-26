<script lang="ts">
  import Icon from "./Icon.svelte";
  import { T } from "#lib/i18n.svelte.ts";
  import { dismissToast, toasts } from "#lib/ui/toasts.svelte.ts";
</script>

<!-- At the top, clear of the phones' bottom tab bar and Juo's note. Fixed, so it never moves the page. -->
<div class="pointer-events-none fixed inset-x-3 top-[calc(0.75rem+var(--inset-top))] z-40 flex flex-col items-center gap-2 navigating:[view-transition-name:toasts]" role="alert">
  {#each toasts as toast (toast.id)}
    <p class="pointer-events-auto m-0 flex w-full max-w-[28rem] items-center gap-2 rounded-sm border border-danger bg-surface-1 py-2 pr-2 pl-3 text-danger shadow-[0_3px_10px_rgb(0_0_0/25%)]">
      <span class="min-w-0 flex-1">{toast.text}</span>
      <button class="btn btn-ghost btn-sm shrink-0" onclick={() => dismissToast(toast.id)} aria-label={T.parts.close}><Icon name="x" /></button>
    </p>
  {/each}
</div>
