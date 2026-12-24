<!--
  A row that opens in place: what it is and how it stands now, and underneath, once opened, the rest
  (the group page's rarely needed tools and last night). Its list is a `<ul class="card p-0">`,
  without overflow-hidden, which would cut the menus inside.
-->
<script lang="ts">
  import type { ComponentProps, Snippet } from "svelte";
  import Icon from "./Icon.svelte";

  let { icon, title, status, children }: { icon: ComponentProps<typeof Icon>["name"]; title: string; status: string; children: Snippet } = $props();
  let open = $state(false);
  const id = $props.id();
</script>

<li class="border-t border-line-soft first:border-t-0 first:[&>h2>button]:rounded-t-card last:[&>h2>button]:rounded-b-card">
  <h2 class="m-0 text-base font-medium">
    <button class="press flex w-full items-center gap-3 px-5 py-3 text-left" aria-expanded={open} aria-controls={open ? id : undefined} onclick={() => (open = !open)}>
      <span class="flex text-secondary"><Icon name={icon} /></span>
      <span class="grid min-w-0 flex-1 gap-0.5">
        <span class="wrap-anywhere">{title}</span>
        <span class="text-sm font-normal wrap-anywhere text-secondary">{status}</span>
      </span>
      <span class={["flex text-secondary transition-transform", open ? "rotate-90" : "rotate-0"]}><Icon name="chevron-right" /></span>
    </button>
  </h2>
  {#if open}<div {id} class="animate-fade-in px-5 pt-1 pb-5">{@render children()}</div>{/if}
</li>
