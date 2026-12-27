// The ages, in months, after which an account may have its old drinks deleted automatically
// (services/olddrinks.ts, Asetukset). None is under 14 months, so that the year review of the
// previous year is still whole when it is offered in January.
export const OLD_DRINKS_MONTHS = [14, 24, 36, 60] as const;
export type OldDrinksMonths = (typeof OLD_DRINKS_MONTHS)[number];
export const isOldDrinksMonths = (v: unknown): v is OldDrinksMonths => (OLD_DRINKS_MONTHS as readonly unknown[]).includes(v);

/** What an age deletes, or deleted, of one account. */
export interface OldDrinksCounts {
  drinks: number;
  /** Breathalyzer readings from the same time. */
  readings: number;
  /** Ratings of mornings after from the same time. */
  mornings: number;
}
