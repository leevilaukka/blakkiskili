// Browsers' error reports (src/server/api/errors.ts) name places in the minified build, like
// "/_app/immutable/nodes/3.CluKQqFd.js:1:4567". The build writes source maps next to the scripts
// without linking them ("hidden", web/vite.config.ts), and static.ts never serves them, so only
// the server reads them: here, to turn those places back into source lines
// ("web/src/lib/components/layout/JuoTab.svelte:84:12") before the admins see the report.
//
// A report from a page opened before a deploy names chunks the new build no longer has: those
// places stay as they were.

import { originalPositionFor, TraceMap } from "@jridgewell/trace-mapping";
import { join, posix, resolve, sep } from "node:path";

const FRAME = /^(\/_app\/[\w\-./]+\.js):(\d+):(\d+)$/;

export class SourceMaps {
  private readonly root: string;
  /** Parsed maps, most recently used last; null for a script without one. */
  private readonly cache = new Map<string, TraceMap | null>();

  constructor(
    /** The built site (Config.web.distDir). */
    root: string,
    private readonly maxMaps = 16,
  ) {
    this.root = resolve(root);
  }

  /** Each frame as a place in the repository, or as it was when it can't be mapped. Never throws. */
  async mapAll(frames: readonly string[]): Promise<string[]> {
    return Promise.all(frames.map((f) => this.map(f)));
  }

  async map(frame: string): Promise<string> {
    try {
      const m = FRAME.exec(frame);
      if (!m) return frame;
      const [, script, line, column] = m as unknown as [string, string, string, string];
      const map = await this.load(script);
      if (!map) return frame;
      // Lines count from 1 in both; columns from 1 in stack traces, from 0 in source maps.
      const pos = originalPositionFor(map, { line: Number(line), column: Number(column) - 1 });
      if (pos.source === null || pos.line === null || pos.column === null) return frame;
      return `${this.repoPath(script, pos.source)}:${pos.line}:${pos.column + 1}`;
    } catch {
      return frame;
    }
  }

  private async load(script: string): Promise<TraceMap | null> {
    if (this.cache.has(script)) {
      const map = this.cache.get(script)!;
      this.cache.delete(script);
      this.cache.set(script, map);
      return map;
    }
    const file = resolve(join(this.root, `${script}.map`));
    // Only maps of the build's own scripts (the report's path is checked, but not trusted).
    let map: TraceMap | null = null;
    if (file.startsWith(join(this.root, "_app") + sep)) {
      const f = Bun.file(file);
      if (await f.exists()) map = new TraceMap(await f.text());
    }
    this.cache.set(script, map);
    while (this.cache.size > this.maxMaps) this.cache.delete(this.cache.keys().next().value!);
    return map;
  }

  /**
   * A map's source, relative to the map's folder in web/build, as a path from the repository's
   * root: "../../../../src/lib/x.svelte" from _app/immutable/nodes is "web/src/lib/x.svelte", and
   * the bot's own code that the site imports ("../../../../../src/lib/alcomath.ts") is "src/lib/…".
   */
  private repoPath(script: string, source: string): string {
    const full = posix.resolve("/repo/web/build", posix.dirname(script.slice(1)), source);
    return full.startsWith("/repo/") ? full.slice("/repo/".length) : source.replace(/^(\.\.\/)+/, "");
  }
}
