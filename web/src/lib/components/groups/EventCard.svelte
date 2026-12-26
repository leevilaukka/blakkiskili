<!-- The group page's row of a web group's event: when it is, set by the owner and admins, and once it is over the way to its recap. -->
<script lang="ts">
  import type { GroupView } from "#shared/api.ts";
  import { api, errorText } from "#lib/api.ts";
  import { ask } from "#lib/ui/confirm.svelte.ts";
  import ErrorToast from "#lib/components/ui/ErrorToast.svelte";
  import FoldRow from "#lib/components/ui/FoldRow.svelte";
  import Icon from "#lib/components/ui/Icon.svelte";
  import { untilEvent } from "#lib/screen/countdown.ts";
  import { saveFile } from "#lib/app/download.ts";
  import { dayClock } from "#lib/format.ts";
  import { T } from "#lib/i18n.svelte.ts";
  import { canDownload } from "#lib/app/miniapp.ts";
  import { fieldOf } from "#lib/ui/timefield.ts";

  let { view, manages, onview }: { view: GroupView; manages: boolean; onview: (view: GroupView) => void } = $props();
  const id = $derived(view.group.id);
  const event = $derived(view.event);
  const over = $derived(!!event && view.now >= event.to);
  let editing = $state(false);
  let from = $state("");
  let to = $state("");
  let onInvites = $state(false);
  const until = $derived(event && untilEvent(event.from, view.now));
  const calendar = $derived(`/api/groups/${id}/event/calendar`);
  let busy = $state(false);
  let error = $state("");

  async function run(action: () => Promise<GroupView>) {
    busy = true;
    error = "";
    try {
      onview(await action());
      editing = false;
    } catch (e) {
      error = errorText(e);
    } finally {
      busy = false;
    }
  }
  function edit() {
    // A new one: this evening from six until four in the morning.
    const d = new Date();
    from = fieldOf(event ? new Date(event.from) : new Date(d.getFullYear(), d.getMonth(), d.getDate(), 18));
    to = fieldOf(event ? new Date(event.to) : new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1, 4));
    onInvites = event?.onInvites ?? false;
    editing = true;
  }
  function save(e: SubmitEvent) {
    e.preventDefault();
    // A time that wasn't touched goes back exactly as it was: the server lets only that one be long past.
    const ms = (field: string, was: number | undefined) => (was !== undefined && field === fieldOf(new Date(was)) ? was : new Date(field).getTime());
    void run(() => api.setGroupEvent(id, { from: ms(from, event?.from), to: ms(to, event?.to), onInvites }));
  }
  /** Telegram's apps don't follow a file link: Telegram downloads it instead. */
  async function saveCalendar(e: MouseEvent) {
    if (!canDownload()) return;
    e.preventDefault();
    error = "";
    try {
      await saveFile(calendar, T.party.calendar_file);
    } catch (e) {
      error = errorText(e);
    }
  }
  const remove = async () => {
    if (await ask({ text: T.party.event_remove_ask, ok: T.party.event_remove, danger: true })) void run(() => api.removeGroupEvent(id));
  };
</script>

{#if event || manages}
  {#if error}<ErrorToast message={error} />{/if}
  <FoldRow icon="calendar" title={T.party.event} status={event ? `${dayClock(event.from, view.now)} – ${dayClock(event.to, view.now)}` : T.party.event_none}>
    {#if event}
      {#if over}
        <a class="btn btn-primary mt-3" href="/groups/{id}/event"><Icon name="star" /> {T.party.recap_link}</a>
      {:else}
        <p class="mt-1 mb-0">{until ? T.party.event_in[until.unit](until.n) : T.party.event_on}</p>
        <p class="mt-1 mb-0 text-secondary">{T.party.event_coming}</p>
        {#if manages && event.onInvites}<p class="mt-1 mb-0 text-sm text-secondary">{T.party.event_shown}</p>{/if}
        <!-- a plain link: an iPhone then offers to add it to the calendar, instead of saving a file -->
        <a class="btn mt-3" href={calendar} data-sveltekit-reload onclick={saveCalendar}><Icon name="calendar" /> {T.party.calendar_add}</a>
      {/if}
    {:else}
      <p class="m-0 text-secondary">{T.party.event_intro}</p>
    {/if}
    {#if manages && editing}
      <form class="mt-3 grid gap-3" onsubmit={save}>
        <div class="flex flex-wrap gap-3">
          <label class="grid min-w-0 flex-[1_1_13rem] grid-cols-[minmax(0,1fr)] gap-1.25">{T.party.event_from}
            <input class="min-w-0" type="datetime-local" bind:value={from} required />
          </label>
          <label class="grid min-w-0 flex-[1_1_13rem] grid-cols-[minmax(0,1fr)] gap-1.25">{T.party.event_to}
            <input class="min-w-0" type="datetime-local" bind:value={to} min={from} required />
          </label>
        </div>
        <label class="flex items-start gap-2.5">
          <input class="mt-1" type="checkbox" bind:checked={onInvites} />
          <span class="grid">{T.party.event_on_invites} <span class="text-sm text-secondary">{T.party.event_on_invites_hint}</span></span>
        </label>
        <p class="m-0 text-sm text-secondary">{T.party.event_limits} {T.party.event_screen_note}</p>
        <div class="flex flex-wrap gap-2">
          <button class="btn btn-primary" type="submit" disabled={busy}><Icon name="check" /> {T.party.save}</button>
          <button class="btn btn-ghost" type="button" onclick={() => (editing = false)}>{T.party.cancel}</button>
        </div>
      </form>
    {:else if manages}
      <div class="mt-3 flex flex-wrap gap-2">
        <button class="btn" onclick={edit}><Icon name={event ? "edit" : "plus"} /> {event ? T.party.event_edit : T.party.event_add}</button>
        {#if event}<button class="btn btn-ghost" disabled={busy} onclick={remove}><Icon name="trash" /> {T.party.event_remove}</button>{/if}
      </div>
    {/if}
  </FoldRow>
{/if}
