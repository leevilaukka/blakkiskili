/**
 * The note that says a drink was logged (or taken back, or a favourite changed), with Kumoa:
 * fixed above the phones' tab bar (#lib/components/layout/DrinkNote.svelte, in the layout), so it shows however far
 * down the page the drink was tapped. The tab bar's quick drinks and Lisää juoma share it.
 */
import { fill, T } from "../i18n.svelte.ts";
import { api, ApiError, errorText } from "../api.ts";
import { haptic } from "../app/miniapp.ts";
import { cancel } from "./outbox.svelte.ts";

export const NOTE_MS = 6000;

/**
 * `drink`: the one the note is about, which its Kumoa takes back: not the latest in the log, which is
 * another when this one was dated earlier or something was logged elsewhere meanwhile.
 * `queued`: the drink waits in the offline outbox (#lib/drinks/outbox.svelte.ts), so Kumoa takes it out of there.
 * `pending`: tapped and on its way (`pendingNote`): Kumoa waits for the answer, as it would take back the drink before.
 */
type Note = { id: number; text: string; undo: boolean; error: boolean; drink?: { id: number; description: string }; queued?: { key: string; label: string }; pending?: boolean };
type NoteOptions = { undo?: boolean; error?: boolean; drink?: Note["drink"]; queued?: Note["queued"] };

export const drinkNote = $state<{ current: Note | null; busy: boolean }>({ current: null, busy: false });

let nextId = 1;
let timer: ReturnType<typeof setTimeout> | undefined;

/** A new note, even with the same text: it pops up again, so a second drink is seen as one. */
export function showNote(text: string, { undo = false, error = false, drink, queued }: NoteOptions = {}): number {
  drinkNote.current = { id: nextId++, text, undo, error, drink, queued };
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
  drinkNote.current = { id, text, undo: options.undo ?? false, error: options.error ?? false, drink: options.drink, queued: options.queued };
  restartTimer();
}

/** While a drink is being logged: Kumoa would take back the one before it. */
export function hideNote() {
  clearTimeout(timer);
  drinkNote.current = null;
}

/**
 * Takes back the drink the note on show is about, or with none (Lisää juoma's own Kumoa) the latest
 * one, and says which; tells the rest with `kili:drinks` (detail "note").
 */
export async function undoLast() {
  if (drinkNote.busy) return; // a second tap before the answer would take back the drink before it too
  drinkNote.busy = true;
  haptic("light");
  const note = drinkNote.current?.undo ? drinkNote.current : null;
  try {
    let undone: string;
    if (note?.queued) {
      await cancel(note.queued);
      undone = note.queued.label;
    } else if (note?.drink) {
      const { id, description } = note.drink;
      await api.remove(id).catch((e) => {
        if (!(e instanceof ApiError && e.status === 404)) throw e; // gone already: taken back elsewhere, or by a try whose answer was lost
      });
      undone = description;
    } else {
      undone = (await api.undo()).description;
    }
    showNote(fill(T.parts.note.undone, { drink: undone }));
    window.dispatchEvent(new CustomEvent("kili:drinks", { detail: "note" }));
  } catch (e) {
    showNote(errorText(e), { error: true, undo: !!note, drink: note?.drink });
  } finally {
    drinkNote.busy = false;
  }
}
