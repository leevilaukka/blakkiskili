<script lang="ts">
  import Icon from "#lib/components/ui/Icon.svelte";
  import Loading from "#lib/components/ui/Loading.svelte";
  import ErrorToast from "#lib/components/ui/ErrorToast.svelte";
  import type { DocBlock, DocPage } from "#shared/api.ts";
  import { api, errorText } from "#lib/api.ts";
  import { lang, T } from "#lib/i18n.svelte.ts";
  import { session } from "#lib/session.svelte.ts";
  import { scrollToTop } from "#lib/ui/motion.ts";

  let { page }: { page: DocPage } = $props();
  const title = $derived(T.pages.docs[page]);

  let blocks = $state<DocBlock[]>([]);
  let error = $state("");
  let loaded = $state(false);

  // The page in the language on screen, again when it changes.
  $effect(() => {
    const locale = lang.current;
    let current = true;
    api
      .docs(page, locale)
      .then((r) => current && (blocks = r.blocks))
      .catch((e) => current && (error = errorText(e)))
      .finally(() => current && (loaded = true));
    return () => (current = false);
  });

  type Group = { type: "section" | "heading" | "paragraph"; block: DocBlock } | { type: "list"; items: DocBlock[] };

  // Consecutive "item" blocks form one list.
  const groups = $derived(
    blocks.reduce<Group[]>((out, b) => {
      const last = out[out.length - 1];
      if (b.type !== "item") out.push({ type: b.type, block: b });
      else if (last?.type === "list") last.items.push(b);
      else out.push({ type: "list", items: [b] });
      return out;
    }, []),
  );
  // Headings under sections are one level down; without sections they are the page's sections.
  const nested = $derived(blocks.some((b) => b.type === "section"));
  // The privacy text is long: links to its headings at the top, by their place in `groups`.
  const contents = $derived(
    page === "privacy" ? groups.flatMap((g, i) => (g.type === "heading" ? [{ id: `h-${i}`, text: g.block.inline.map((x) => x.text).join("") }] : [])) : [],
  );
  // Back to the top, once the contents are a screen behind.
  let scrollY = $state(0);
  let innerHeight = $state(0);
</script>

<svelte:window bind:scrollY bind:innerHeight />

<svelte:head><title>{title} · Bläkkiskili</title></svelte:head>

{#snippet text(block: DocBlock)}
  {#each block.inline as i}
    {#if i.href}<a href={i.href} rel="noopener">{i.text}</a>{:else if i.code}<code>{i.text}</code>{:else if i.bold}<strong>{i.text}</strong>{:else}{i.text}{/if}
  {/each}
{/snippet}

<main class="page">
  <article class="mx-auto max-w-[46rem]">
    <div class="page-top page-top-low"><span class="page-red" aria-hidden="true"></span><h1 class="tracking-normal">{title}</h1></div>
    {#if error}
      <ErrorToast message={error} />
    {:else if !loaded}
      <Loading text={T.loading.docs[page]} tall />
    {/if}
    {#if contents.length}
      <details class="group card my-4 overflow-hidden p-0">
        <summary class="press flex cursor-pointer list-none items-center justify-between gap-4 px-4 py-3 font-medium hover:bg-surface-2 [&::-webkit-details-marker]:hidden">
          {T.pages.contents}
          <Icon name="chevron-right" class="shrink-0 text-muted transition-transform group-open:rotate-90" />
        </summary>
        <nav class="animate-fade-in px-4 pb-3" aria-label={T.pages.contents}>
          <ul class="grid gap-2">
            {#each contents as c}<li><a href="#{c.id}">{c.text}</a></li>{/each}
          </ul>
        </nav>
      </details>
    {/if}
    {#each groups as g, i}
      {#if g.type === "section"}
        <h2 class="mt-8">{@render text(g.block)}</h2>
      {:else if g.type === "heading"}
        {#if nested}<h3 class="mt-5.5 mb-1.5 text-lg">{@render text(g.block)}</h3>{:else}<h2 id="h-{i}" class="mt-8">{@render text(g.block)}</h2>{/if}
      {:else if g.type === "paragraph"}
        <p class="my-3">{@render text(g.block)}</p>
      {:else if g.type === "list"}
        <ul class="my-[1em] list-disc pl-5">
          {#each g.items as item}<li class="my-1.5">{@render text(item)}</li>{/each}
        </ul>
      {/if}
    {/each}
  </article>
  {#if contents.length && scrollY > innerHeight}
    <button
      class={[
        "press animate-fade-in card fixed right-[calc(1rem+var(--inset-right))] bottom-[calc(1rem+var(--inset-bottom))] z-10 m-0 flex size-12 items-center justify-center p-0",
        session.me && "max-[40rem]:bottom-[calc(6rem+var(--inset-bottom))]",
      ]}
      aria-label={T.pages.to_top}
      title={T.pages.to_top}
      onclick={scrollToTop}
    >
      <Icon name="chevron-right" class="-rotate-90" />
    </button>
  {/if}
</main>

