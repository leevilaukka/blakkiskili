import { describe, expect, test } from "bun:test";
import { parseClientError } from "../src/server/api/errors.ts";
import { type Violation, violationReport } from "../web/src/lib/app/policyreport.ts";

const ORIGIN = "https://kili.test";
const SCRIPT = `${ORIGIN}/_app/immutable/chunks/abc.js`;
const violation = (over: Partial<Violation> = {}): Violation => ({
  blockedURI: "inline",
  effectiveDirective: "style-src-attr",
  disposition: "enforce",
  sourceFile: SCRIPT,
  lineNumber: 2,
  columnNumber: 311,
  ...over,
});
const report = (over?: Partial<Violation>) => violationReport(violation(over), ORIGIN, "/log");

describe("what the site's security policy blocked", () => {
  test("is reported with the rule and the place in our script, and the server takes it as it is", () => {
    const r = report();
    expect(r).toEqual({ name: "SecurityPolicyViolation", message: "style-src-attr blocked inline", frames: ["/_app/immutable/chunks/abc.js:2:311"], route: "/log" });
    expect(parseClientError({ ...r })).toEqual(r);
  });

  test("names another site by its origin only", () => {
    const message = (blockedURI: string) => report({ effectiveDirective: "img-src", blockedURI })?.message;
    expect(message("https://pics.example/u/someone.jpg?token=abc#x")).toBe("img-src blocked https://pics.example");
    expect(message("wss://live.example:8443/room/1")).toBe("img-src blocked wss://live.example:8443");
    expect(message(`${ORIGIN}/groups/0123?x=1`)).toBe("img-src blocked our own address");
    expect(message("blob:https://kili.test/5b2c")).toBe("img-src blocked blob:");
    expect(message("data")).toBe("img-src blocked data");
    expect(message("")).toBe("img-src blocked something");
  });

  test("leaves out what isn't our scripts' doing", () => {
    for (const sourceFile of ["", "chrome-extension", "moz-extension://1b2c/content.js", `${ORIGIN}/log`, "https://www.gstatic.com/cv/js/sender/v1/cast_sender.js", `${ORIGIN}.evil.test/_app/x.js`]) {
      expect(report({ sourceFile })).toBeNull();
    }
    expect(report({ sourceFile: null as unknown as string })).toBeNull();
    expect(report({ disposition: "report" })).toBeNull();
  });
});
