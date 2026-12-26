<!-- A web group's note: everyone reads it, the owner and admins write it, with buttons for its formatting (#lib/groups/notemark.ts).
     A card at the top of the page; without a note, a row among the tools for those who may write one. -->
<script lang="ts">
  import type { GroupView } from "#shared/api.ts";
  import { api, errorText } from "#lib/api.ts";
  import ErrorToast from "#lib/components/ui/ErrorToast.svelte";
  import FoldRow from "#lib/components/ui/FoldRow.svelte";
  import Icon from "#lib/components/ui/Icon.svelte";
  import NoteText from "#lib/components/groups/NoteText.svelte";
  import { T } from "#lib/i18n.svelte.ts";
  import { scrollToTop } from "#lib/ui/motion.ts";
  import { applyTool, hasFormatting, type Tool } from "#lib/groups/notemark.ts";

  let { view, manages, onview }: { view: GroupView; manages: boolean; onview: (view: GroupView) => void } = $props();
  const MAX = 500; // NOTE_MAX in src/services/groups.ts
  let editing = $state(false);
  let text = $state("");
  let onScreen = $state(false);
  let busy = $state(false);
  let field = $state<HTMLTextAreaElement>();
  const TOOLS = [
    { tool: "bold", icon: "bold" },
    { tool: "italic", icon: "italic" },
    { tool: "ul", icon: "list" },
    { tool: "ol", icon: "list-numbers" },
    { tool: "link", icon: "link" },
  ] as const;
  let error = $state("");

  function edit() {
    text = view.note?.text ?? "";
    onScreen = view.note?.onScreen ?? false;
    editing = true;
  }
  function format(tool: Tool) {
    if (!field) return;
    const e = applyTool(tool, field.value, field.selectionStart, field.selectionEnd, T.party.note_link_text);
    if (field.value.length - (e.to - e.from) + e.insert.length > MAX) return;
    field.focus();
    if (e.from === e.to && !e.insert) return field.setSelectionRange(e.selectFrom, e.selectTo); // only moves the caret
    field.setSelectionRange(e.from, e.to);
    // The old command is the only way that keeps the field's own undo (Ctrl+Z); without it, set directly.
    const done = e.insert ? document.execCommand("insertText", false, e.insert) : document.execCommand("delete");
    if (!done) field.setRangeText(e.insert, e.from, e.to);
    text = field.value;
    field.setSelectionRange(e.selectFrom, e.selectTo);
  }
  function onkeydown(e: KeyboardEvent) {
    if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey) return;
    const tool = ({ b: "bold", i: "italic" } as const)[e.key.toLowerCase()];
    if (!tool) return;
    e.preventDefault();
    format(tool);
  }
  async function save(e: SubmitEvent) {
    e.preventDefault();
    busy = true;
    error = "";
    try {
      const added = !view.note;
      const next = await api.setGroupNote(view.group.id, { text, onScreen });
      editing = false;
      onview(next);
      if (added && next.note) scrollToTop(); // written in the row far below, shown at the top
    } catch (e) {
      error = errorText(e);
    } finally {
      busy = false;
    }
  }
</script>

{#if error}<ErrorToast message={error} />{/if}
{#if !view.note}
  {#if manages}<FoldRow icon="message" title={T.party.note} status={T.party.note_none}>{@render form()}</FoldRow>{/if}
{:else if editing}
  {@render form()}
{:else}
  <section class="card flex items-start gap-3" aria-label={T.party.note}>
    <span class="text-xl leading-snug" aria-hidden="true">📌</span>
    <div class="min-w-0 flex-1">
      <div class="text-lg leading-snug"><NoteText text={view.note.text} /></div>
      {#if manages && view.note.onScreen}<p class="mt-1 mb-0 text-sm text-secondary">{T.party.note_shown}</p>{/if}
    </div>
    {#if manages}
      <button class="btn btn-ghost btn-sm btn-icon" onclick={edit} aria-label={T.party.note_edit} title={T.party.note_edit}><Icon name="edit" /></button>
    {/if}
  </section>
{/if}

{#snippet form()}
  <form class={["grid gap-3", view.note && "card"]} onsubmit={save}>
    <div class="grid gap-1.25">
      <label class="font-bold" for="note-text">{T.party.note_label}</label>
      <div class="flex gap-1" role="group" aria-label={T.party.note_tools_label}>
        {#each TOOLS as { tool, icon } (tool)}
          <!-- the press leaves the field its focus and selection (and a phone its keyboard) -->
          <button class="btn btn-ghost btn-sm btn-icon" type="button" onpointerdown={(e) => e.preventDefault()} onmousedown={(e) => e.preventDefault()} onclick={() => format(tool)} aria-label={T.party.note_tools[tool]} title={T.party.note_tools[tool]}><Icon name={icon} /></button>
        {/each}
      </div>
      <textarea id="note-text" class="w-full" rows="5" maxlength={MAX} bind:this={field} bind:value={text} {onkeydown} placeholder={T.party.note_placeholder} aria-describedby="note-hint"></textarea>
      <span id="note-hint" class="text-sm text-secondary">{T.party.note_hint}</span>
    </div>
    {#if hasFormatting(text)}
      <div class="rounded-sm bg-surface-2 p-3">
        <p class="mt-0 mb-1 text-sm text-secondary">{T.party.note_preview}</p>
        <NoteText {text} />
      </div>
    {/if}
    <label class="flex items-start gap-2.5">
      <input type="checkbox" switch bind:checked={onScreen} />
      <span>{T.party.note_on_screen}<span class="block text-sm text-secondary">{T.party.note_on_screen_hint}</span></span>
    </label>
    <div class="flex flex-wrap gap-2">
      <button class="btn btn-primary" type="submit" disabled={busy}><Icon name="check" /> {T.party.save}</button>
      {#if view.note}<button class="btn btn-ghost" type="button" onclick={() => (editing = false)}>{T.party.cancel}</button>{/if}
    </div>
  </form>
{/snippet}
