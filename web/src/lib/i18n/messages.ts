// The website's texts, one module per area, Finnish, English and Swedish side by side. Plain TypeScript (no
// runes), so bun's tests can check both languages have the same keys and placeholders.

/**
 * One area's texts: the Finnish table defines the shape, and the English and Swedish ones must match it exactly.
 * A text is a string with `{name}` placeholders (`fill` in #lib/i18n.svelte.ts) or, where words
 * change with a number, a function of it.
 */
export const messages = <F extends object>(fi: F, en: NoInfer<F>, sv: NoInfer<F>): { fi: F; en: F; sv: F } => ({ fi, en, sv });
