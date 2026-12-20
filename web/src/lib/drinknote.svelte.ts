/**
 * The note that says a drink was logged (or taken back, or a favourite changed), with Kumoa:
 * fixed above the phones' tab bar (#lib/components/DrinkNote.svelte, in the layout), so it shows however far
 * down the page the drink was tapped. The tab bar's quick drinks and Lisää juoma share it.
 */
import { api, errorText } from "./api.ts";
import { haptic } from "./miniapp.ts";
import { cancel } from "./outbox.svelte.ts";

export const NOTE_MS = 6000;

/**
 * `queued`: the drink waits in the offline outbox (#lib/outbox.svelte.ts), so Kumoa takes it out of there.
 * `pending`: tapped and on its way (`pendingNote`): Kumoa waits for the answer, as it would take back the drink before.
 */
type Note = { id: number; text: string; undo: boolean; error: boolean; queued?: { key: string; label: string }; pending?: boolean };
type NoteOptions = { undo?: boolean; error?: boolean; queued?: Note["queued"] };

export const drinkNote = $state<{ current: Note | null; busy: boolean }>({ current: null, busy: false });

let nextId = 1;
let timer: ReturnType<typeof setTimeout> | undefined;

/** A new note, even with the same text: it pops up again, so a second drink is seen as one. */
export function showNote(text: string, { undo = false, error = false, queued }: NoteOptions = {}): number {
  drinkNote.current = { id: nextId++, text, undo, error, queued };
  restartTimer();
  return drinkNote.current.id;
}

function restartTimer() {
  clearTimeout(timer);
  timer = setTimeout(() => (drinkNote.current = null), NOTE_MS);
}

/**
 * The drink as it is tapped, before the server has answered, as a phone's own apps show what was
 * done at once: `settleNote` then says how it went, in the same note. Its Kumoa waits meanwhile.
 */
export function pendingNote(text: string): number {
  const id = showNote(text, { undo: true });
  drinkNote.current!.pending = true;
  clearTimeout(timer); // it stays until the answer (the outbox gives up waiting after 12 s)
  return id;
}

/**
 * How the drink of `pendingNote` went: the note changes in place (no new pop) while it is still
 * showing; if it went meanwhile (a slow answer, or another note), a new one tells it. `null`
 * takes the note away (the page shows the error itself).
 */
export function settleNote(id: number, text: string | null, options: NoteOptions = {}) {
  const note = drinkNote.current;
  if (note?.id !== id) {
    if (text !== null) showNote(text, options);
    return;
  }
  if (text === null) return hideNote();
  drinkNote.current = { id, text, undo: options.undo ?? false, error: options.error ?? false, queued: options.queued };
  restartTimer();
}

/** While a drink is being logged: Kumoa would take back the one before it. */
export function hideNote() {
  clearTimeout(timer);
  drinkNote.current = null;
}

/** Takes back the latest drink and says which; tells the rest with `kili:drinks` (detail "note"). */
export async function undoLast() {
  if (drinkNote.busy) return; // a second tap before the answer would take back the drink before it too
  drinkNote.busy = true;
  haptic("light");
  const queued = drinkNote.current?.queued;
  try {
    // still waiting to be sent: it only has to leave the outbox (if it went meanwhile, the server takes it back)
    if (queued && (await cancel(queued.key))) {
      showNote(`Peruttu: ${queued.label}`);
      return;
    }
    const undone = await api.undo();
    showNote(`Peruttu: ${undone.description}`);
    window.dispatchEvent(new CustomEvent("kili:drinks", { detail: "note" }));
  } catch (e) {
    showNote(errorText(e), { error: true });
  } finally {
    drinkNote.busy = false;
  }
}
