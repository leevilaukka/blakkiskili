/**
 * Pull to refresh (#lib/components/layout/PullToRefresh.svelte, in the layout): a page that can fetch its data again
 * says how, from an effect, and the gesture is offered only on such a page:
 *
 *   $effect(() => onRefresh(load));
 */
const handlers = new Set<() => unknown>();
export const refreshing = $state({ pages: 0 });

/** Registers the page's refresh; returns its removal (an effect's cleanup). */
export function onRefresh(handler: () => unknown): () => void {
  handlers.add(handler);
  refreshing.pages = handlers.size;
  return () => {
    handlers.delete(handler);
    refreshing.pages = handlers.size;
  };
}

/** Fetches everything the open page shows again; never rejects. */
export async function refreshPage(): Promise<void> {
  await Promise.allSettled([...handlers].map(async (h) => h()));
}
