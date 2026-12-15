/**
 * The note that says a drink was logged (or taken back, or a favourite changed), with Kumoa:
 * fixed above the phones' tab bar (#lib/DrinkNote.svelte, in the layout), so it shows however far
 * down the page the drink was tapped. The tab bar's quick drinks and Lisää juoma share it.
 */
import { api, errorText } from "./api.ts";

export const NOTE_MS = 6000;

export const drinkNote = $state<{ current: { id: number; text: string; undo: boolean; error: boolean } | null; busy: boolean }>({ current: null, busy: false });

let nextId = 1;
let timer: ReturnType<typeof setTimeout> | undefined;

/** A new note, even with the same text: it pops up again, so a second drink is seen as one. */
export function showNote(text: string, { undo = false, error = false } = {}) {
  drinkNote.current = { id: nextId++, text, undo, error };
  clearTimeout(timer);
  timer = setTimeout(() => (drinkNote.current = null), NOTE_MS);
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
  try {
    const undone = await api.undo();
    showNote(`Peruttu: ${undone.description}`);
    window.dispatchEvent(new CustomEvent("kili:drinks", { detail: "note" }));
  } catch (e) {
    showNote(errorText(e), { error: true });
  } finally {
    drinkNote.busy = false;
  }
}
