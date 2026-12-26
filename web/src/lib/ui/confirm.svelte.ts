/**
 * Asking before something that can't be taken back, in the site's own sheet (#lib/components/ui/ConfirmSheet.svelte,
 * in the layout) rather than the browser's grey confirm() box:
 *
 *   if (!(await ask({ text: "Poistetaanko ryhmä?", ok: "Poista", danger: true }))) return;
 *
 * Dismissing the sheet (Peruuta, Esc, a tap beside it, a swipe down) answers false. A new question
 * while one is open answers the old one false.
 */
export interface Question {
  text: string;
  /** The button that does it: a verb, e.g. "Poista". */
  ok: string;
  /** Red, for what deletes or ends something. */
  danger?: boolean;
}

export const asking = $state<{ current: (Question & { resolve: (yes: boolean) => void }) | null }>({ current: null });

export function ask(question: Question): Promise<boolean> {
  asking.current?.resolve(false);
  return new Promise((resolve) => (asking.current = { ...question, resolve }));
}

export function answer(yes: boolean) {
  const open = asking.current;
  asking.current = null;
  open?.resolve(yes);
}
