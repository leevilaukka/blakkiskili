// What the site's own Content-Security-Policy (src/server/static.ts) blocked, as an error report
// (#lib/app/errorreport.ts sends it): a missing entry in the policy otherwise breaks a feature
// without a trace outside the person's own console.
//
// Only what one of our own scripts asked for. Browser extensions add styles, scripts and pictures to
// every page, and the policy blocking those is no fault of ours: they name another source file, or
// the page itself or none. That leaves out what the page's own HTML holds (app.html), and anything
// blocked before this code runs. Plain functions, tested in test/policyreport.test.ts.

import type { ClientErrorReport } from "#shared/api.ts";

/** What is read of a SecurityPolicyViolationEvent. */
export interface Violation {
  blockedURI: string;
  effectiveDirective: string;
  disposition: "enforce" | "report";
  sourceFile: string;
  lineNumber: number;
  columnNumber: number;
}

export function violationReport(v: Violation, origin: string, route: string | null): ClientErrorReport | null {
  if (v.disposition === "report") return null; // tried out, not blocked
  const script = v.sourceFile?.startsWith(`${origin}/`) ? v.sourceFile.slice(origin.length).replace(/[?#].*$/, "") : "";
  if (!/^\/_app\/.+\.js$/.test(script)) return null;
  return {
    name: "SecurityPolicyViolation",
    message: `${v.effectiveDirective} blocked ${blocked(v.blockedURI, origin)}`,
    frames: [`${script}:${v.lineNumber || 0}:${v.columnNumber || 0}`],
    route,
  };
}

/** What was blocked: another site by its origin only, as an address may tell whose it is, or the browser's word for it ("inline", "eval", "data"). */
function blocked(uri: string, origin: string): string {
  if (/^[a-z-]{1,30}$/.test(uri)) return uri;
  try {
    const url = new URL(uri);
    if (!/^(https?|wss?):$/.test(url.protocol)) return url.protocol;
    return url.origin === origin ? "our own address" : `${url.protocol}//${url.host}`;
  } catch {
    return "something";
  }
}
