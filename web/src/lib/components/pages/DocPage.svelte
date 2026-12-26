<script lang="ts">
  import Loading from "#lib/components/ui/Loading.svelte";
  import ErrorToast from "#lib/components/ui/ErrorToast.svelte";
  import type { DocBlock, DocPage } from "#shared/api.ts";
  import { api, errorText } from "#lib/api.ts";
  import { lang, T } from "#lib/i18n.svelte.ts";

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
</script>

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
    {#each groups as g}
      {#if g.type === "section"}
        <h2 class="mt-8">{@render text(g.block)}</h2>
      {:else if g.type === "heading"}
        {#if nested}<h3 class="mt-5.5 mb-1.5 text-lg">{@render text(g.block)}</h3>{:else}<h2 class="mt-8">{@render text(g.block)}</h2>{/if}
      {:else if g.type === "paragraph"}
        <p class="my-3">{@render text(g.block)}</p>
      {:else if g.type === "list"}
        <ul class="my-[1em] list-disc pl-5">
          {#each g.items as item}<li class="my-1.5">{@render text(item)}</li>{/each}
        </ul>
      {/if}
    {/each}
  </article>
</main>

