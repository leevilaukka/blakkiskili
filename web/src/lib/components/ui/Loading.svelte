<script lang="ts" module>
  import LoadingGlass, { anyDrink, type Drink } from "#lib/components/ui/LoadingGlass.svelte";

  /** `animate-fade-in-late`'s wait: a card up for less than this hasn't been seen. */
  const LATE_MS = 400;
  /** When each card on the page now was drawn, and when one that had been seen last went away. */
  const up = new Set<{ since: number }>();
  let goneAt = -Infinity;
  let drink: Drink = "beer";
</script>

<script lang="ts">
  import { onDestroy } from "svelte";

  // A card holding the place of what is being fetched: a drink in motion and what is on its way
  // (`T.loading`). `bare` leaves the card out, for a place inside one. It fades in late,
  // so a quick answer never flashes it; but one that follows another at once (the opening frame's,
  // then the page's own) is there from the start with the same drink, or the card would blink between them.
  let { text, tall = false, bare = false, class: extra = "" }: { text: string; tall?: boolean; bare?: boolean; class?: string } = $props();

  const now = performance.now();
  const follows = now - goneAt < 100 || [...up].some((c) => now - c.since > LATE_MS);
  const me = { since: follows ? -Infinity : now };
  up.add(me);
  if (!follows) drink = anyDrink();
  const mine = drink;
  onDestroy(() => {
    up.delete(me);
    if (performance.now() - me.since > LATE_MS) goneAt = performance.now();
  });
</script>

<div class={["grid place-content-center justify-items-center gap-3 text-center text-secondary", !bare && "card", tall ? "min-h-64" : "min-h-32", !follows && "animate-fade-in-late", extra]}>
  <LoadingGlass drink={mine} />
  <p class="m-0">{text}</p>
</div>
