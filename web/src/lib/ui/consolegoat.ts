// A goat for whoever opens the browser's console, with the way to the source code, the version and the usual
// warning about pasting what a stranger sent. Once per page load, not on the screens and casts.
import { version } from "$app/env";
import { configInPage } from "../api.ts";
import { fill, intlLocale, T } from "../i18n.svelte.ts";

const SOURCE = "https://github.com/leevilaukka/blakkiskili";

const GOAT = String.raw`
      /|  |\
      \ \/ /
  <'--/    \--'>
      | oo |
      |    |
       \../
        ""
`;

/**
 * "Versio d208f4e, koottu 30.12.2026 klo 4.39" and the commit's page. The commit is the server's (Config.version),
 * unknown outside the image; the time is this page's own build (SvelteKit's version is its milliseconds).
 */
function versionLine(): string {
  const build = configInPage?.version;
  const built = new Date(Number(version));
  const parts = [
    build && fill(T.layout.console_version, { commit: build.commit.slice(0, 7) }),
    !Number.isNaN(built.getTime()) && fill(T.layout.console_built, { time: built.toLocaleString(intlLocale(), { dateStyle: "short", timeStyle: "short" }) }),
  ].filter(Boolean);
  const text = parts.join(", ");
  return text.charAt(0).toUpperCase() + text.slice(1) + (build?.url ? `: ${build.url}` : "");
}

export function greetConsole() {
  console.log(`%c${GOAT}`, "font-family: monospace; line-height: 1.2");
  console.log(`%c${T.layout.console_hello}`, "font-size: 1.4em; font-weight: bold");
  console.log(fill(T.layout.console_source, { url: SOURCE }));
  const line = versionLine();
  if (line) console.log(line);
  // Last and in red, so that it stands out among the browser's own warnings. Its own colours, as the
  // console may be light or dark. The line break has no style: it would show as a piece of background.
  console.log(
    `%c${T.layout.console_stop}%c\n%c${T.layout.console_warning}`,
    "font: 900 2em/1.4 sans-serif; color: #fff; background: #c8102e; padding: 0 0.3em",
    "",
    "font: bold 1.2em/1.5 sans-serif; color: #fff; background: #c8102e; padding: 0.1em 0.5em",
  );
}
