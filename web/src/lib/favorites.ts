import type { FavoriteItem } from "../../../shared/api.ts";

/**
 * The favourite a logged drink is already pinned as, if any. The server pins the same description
 * and amount once (Favorites.add); both sides' standardDrinks come from the amount by the same
 * function, so comparing them is comparing the amounts.
 */
export const favoriteOf = (drink: { description: string; standardDrinks: number }, favorites: readonly FavoriteItem[]): FavoriteItem | null =>
  favorites.find((f) => f.description === drink.description && f.standardDrinks === drink.standardDrinks) ?? null;
