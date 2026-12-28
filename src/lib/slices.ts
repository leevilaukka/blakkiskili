/** Work done in one go before others get their turn. */
const SLICE_MS = 10;

/**
 * Runs long work to its end in slices of about 10 ms, with the event loop's other work in between:
 * the bots and the site share one thread. `work` yields where it can be interrupted, so it must not
 * be in a database transaction there: what others write meanwhile would be part of it.
 */
export async function inSlices<T>(work: Generator<void, T>): Promise<T> {
  let began = performance.now();
  for (;;) {
    const step = work.next();
    if (step.done) return step.value;
    if (performance.now() - began < SLICE_MS) continue;
    await new Promise<void>((resolve) => setImmediate(resolve));
    began = performance.now();
  }
}
