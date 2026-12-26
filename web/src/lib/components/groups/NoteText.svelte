<!-- A group's note with its formatting (#lib/groups/notemark.ts). `flat`: on one line for a screen, where nobody can press a link. -->
<script lang="ts">
  import { noteLines, parseNote, type Piece } from "#lib/groups/notemark.ts";

  let { text, flat = false }: { text: string; flat?: boolean } = $props();
</script>

{#if flat}
  {#each noteLines(text) as line, i (i)}{i ? " · " : ""}{@render pieces(line)}{/each}
{:else}
  <div class="grid gap-2 wrap-anywhere">
    {#each parseNote(text) as block, i (i)}
      {#if block.type === "p"}
        <p class="m-0">{#each block.lines as line, j (j)}{#if j}<br />{/if}{@render pieces(line)}{/each}</p>
      {:else}
        <svelte:element this={block.type} start={block.type === "ol" ? block.start : undefined} class={["m-0 grid gap-0.5 pl-[1.4em]", block.type === "ol" ? "list-decimal" : "list-disc"]}>
          {#each block.items as item, j (j)}<li>{@render pieces(item)}</li>{/each}
        </svelte:element>
      {/if}
    {/each}
  </div>
{/if}

{#snippet pieces(line: Piece[])}{#each line as p, i (i)}{#if p.href && !flat}<a href={p.href} title={p.href} target="_blank" rel="noopener noreferrer nofollow">{@render styled(p)}</a>{:else}{@render styled(p)}{/if}{/each}{/snippet}
{#snippet styled(p: Piece)}<span class={[p.bold && "font-bold", p.italic && "italic"]}>{p.text}</span>{/snippet}
