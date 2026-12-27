/** How many of a long list of people are shown before "show all" (a group's members, the chart's names). */
export const PEOPLE_SHOWN = 12;

/**
 * The first `shown` of a list and one's own row, wherever it is. The whole list when it is no more
 * than two longer: a "show all" for one or two names would take the room they do.
 */
export function shortlist<T>(all: readonly T[], isMine: (item: T) => boolean, shown = PEOPLE_SHOWN): readonly T[] {
  return all.length <= shown + 2 ? all : all.filter((item, i) => i < shown || isMine(item));
}
