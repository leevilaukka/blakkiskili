<!-- A web group's note: everyone reads it, the owner and admins write it. -->
<script lang="ts">
  import type { GroupView } from "#shared/api.ts";
  import { api, errorText } from "#lib/api.ts";
  import ErrorToast from "#lib/components/ErrorToast.svelte";
  import Icon from "#lib/components/Icon.svelte";
  import { T } from "#lib/i18n.svelte.ts";

  let { view, manages, onview }: { view: GroupView; manages: boolean; onview: (view: GroupView) => void } = $props();
  const MAX = 300; // NOTE_MAX in src/services/groups.ts
  let editing = $state(false);
  let text = $state("");
  let onScreen = $state(false);
  let busy = $state(false);
  let error = $state("");

  function edit() {
    text = view.note?.text ?? "";
    onScreen = view.note?.onScreen ?? false;
    editing = true;
  }
  async function save(e: SubmitEvent) {
    e.preventDefault();
    busy = true;
    error = "";
    try {
      onview(await api.setGroupNote(view.group.id, { text, onScreen }));
      editing = false;
    } catch (e) {
      error = errorText(e);
    } finally {
      busy = false;
    }
  }
</script>

{#if error}<ErrorToast message={error} />{/if}
{#if editing}
  <form class="card grid gap-3" onsubmit={save}>
    <label class="grid gap-1.25"><span class="font-bold">{T.party.note_label}</span>
      <textarea class="w-full" rows="4" maxlength={MAX} bind:value={text} placeholder={T.party.note_placeholder}></textarea>
      <span class="text-sm text-secondary">{T.party.note_hint}</span>
    </label>
    <label class="flex items-start gap-2.5">
      <input type="checkbox" switch bind:checked={onScreen} />
      <span>{T.party.note_on_screen}<span class="block text-sm text-secondary">{T.party.note_on_screen_hint}</span></span>
    </label>
    <div class="flex flex-wrap gap-2">
      <button class="btn btn-primary" type="submit" disabled={busy}><Icon name="check" /> {T.party.save}</button>
      <button class="btn btn-ghost" type="button" onclick={() => (editing = false)}>{T.party.cancel}</button>
    </div>
  </form>
{:else if view.note}
  <section class="card flex items-start gap-3" aria-label={T.party.note}>
    <span class="text-xl leading-snug" aria-hidden="true">📌</span>
    <div class="min-w-0 flex-1">
      <p class="m-0 text-lg leading-snug wrap-anywhere whitespace-pre-line">{view.note.text}</p>
      {#if manages && view.note.onScreen}<p class="mt-1 mb-0 text-sm text-secondary">{T.party.note_shown}</p>{/if}
    </div>
    {#if manages}
      <button class="btn btn-ghost btn-sm btn-icon" onclick={edit} aria-label={T.party.note_edit} title={T.party.note_edit}><Icon name="edit" /></button>
    {/if}
  </section>
{:else if manages}
  <button class="btn justify-self-start" onclick={edit}><Icon name="plus" /> {T.party.note_add}</button>
{/if}
