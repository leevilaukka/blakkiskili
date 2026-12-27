/**
 * A key for each row of a screen's scoreboard, in the rows' order. A screen's rows carry no member
 * handle (groups.md), only a name, and two people may have the same one: Svelte stops the whole page
 * at a key used twice, so the second gets a number after the name.
 */
export function rowKeys(names: readonly string[]): string[] {
  const seen = new Map<string, number>();
  return names.map((name) => {
    const n = (seen.get(name) ?? 0) + 1;
    seen.set(name, n);
    return n === 1 ? name : `${name}\n${n}`; // no name has a line break
  });
}
