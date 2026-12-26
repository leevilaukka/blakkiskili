/**
 * Error toasts: shown in a fixed overlay (#lib/components/ui/Toasts.svelte), so an error never moves the page.
 * The same message shown again only restarts its timer.
 */
export const toasts = $state<{ id: number; text: string }[]>([]);

export const TOAST_MS = 8000;
let nextId = 1;
const timers = new Map<number, ReturnType<typeof setTimeout>>();

export function dismissToast(id: number) {
  clearTimeout(timers.get(id));
  timers.delete(id);
  const i = toasts.findIndex((t) => t.id === id);
  if (i >= 0) toasts.splice(i, 1);
}

export function showError(text: string) {
  if (!text) return;
  let toast = toasts.find((t) => t.text === text);
  if (!toast) {
    toasts.push({ id: nextId++, text });
    toast = toasts[toasts.length - 1]!;
  }
  const id = toast.id;
  clearTimeout(timers.get(id));
  timers.set(id, setTimeout(() => dismissToast(id), TOAST_MS));
}
