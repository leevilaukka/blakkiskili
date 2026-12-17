/**
 * The note that says a drink was logged (or taken back, or a favourite changed), with Kumoa:
 * fixed above the phones' tab bar (#lib/DrinkNote.svelte, in the layout), so it shows however far
 * down the page the drink was tapped. The tab bar's quick drinks and Lisää juoma share it.
 */
import { api, errorText } from "./api.ts";
import { cancel } from "./outbox.svelte.ts";

export const NOTE_MS = 6000;

/** `queued`: the drink waits in the offline outbox (#lib/outbox.svelte.ts), so Kumoa takes it out of there. */
type Note = { id: number; text: string; undo: boolean; error: boolean; queued?: { key: string; label: string } };

export const drinkNote = $state<{ current: Note | null; busy: boolean }>({ current: null, busy: false });

let nextId = 1;
let timer: ReturnType<typeof setTimeout> | undefined;

/** A new note, even with the same text: it pops up again, so a second drink is seen as one. */
export function showNote(text: string, { undo = false, error = false, queued }: { undo?: boolean; error?: boolean; queued?: Note["queued"] } = {}) {
  drinkNote.current = { id: nextId++, text, undo, error, queued };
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
