// The installed app going back to the page it was left on (web/src/lib/app/resume.ts).

import { describe, expect, test } from "bun:test";
import { RESUME_MS, resumePath } from "../web/src/lib/app/resume-core.ts";

const now = 1_800_000_000_000;
const noted = (path: string, ago = 60_000) => ({ path, at: now - ago });

describe("reopening the app", () => {
  test("a start at home soon after goes back to the page", () => {
    expect(resumePath(noted("/logbook?range=7"), "/", now)).toBe("/logbook?range=7");
    expect(resumePath(noted("/groups/abc"), "/", now)).toBe("/groups/abc");
  });

  test("not after a while, nor from a clock that went back", () => {
    expect(resumePath(noted("/logbook", RESUME_MS + 1), "/", now)).toBeNull();
    expect(resumePath(noted("/logbook", -60_000), "/", now)).toBeNull();
  });

  test("not when the app was opened somewhere on purpose", () => {
    for (const launched of ["/log", "/share?text=x", "/settings", "/?x=1", "/#a"]) expect(resumePath(noted("/logbook"), launched, now)).toBeNull();
  });

  test("never to home, sign-in, screens or another site", () => {
    for (const path of ["/", "/login", "/signup", "/liity/abc", "/jam", "/share", "/screen", "/cast", "/discord", "/tg", "//evil.test", "https://evil.test", "logbook"]) {
      expect(resumePath(noted(path), "/", now)).toBeNull();
    }
    expect(resumePath(null, "/", now)).toBeNull();
    expect(resumePath({ path: 5, at: now }, "/", now)).toBeNull();
  });
});
