// Takes the web app manifest's screenshots (web/static/screenshots/), which Chromium shows in its
// install dialog: the demo site (scripts/web-demo.ts, made-up people and drinks) in headless
// Chromium, on a phone and on a wide screen. Needs a built site and Chromium:
//
//   bun run web:build && bun scripts/pwa-screenshots.ts [--theme dark]
//
// The manifest lists the files with their sizes; test/pwa.test.ts checks they match.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const DEMO_PORT = 8093;
const DEBUG_PORT = 9233;
const OUT = "web/static/screenshots";
const theme = process.argv.includes("--theme") ? process.argv[process.argv.indexOf("--theme") + 1] : "light";
const chromium = process.env.CHROMIUM ?? Bun.which("chromium") ?? Bun.which("google-chrome") ?? Bun.which("chrome");
if (!chromium) throw new Error("Chromium not found (set CHROMIUM)");

const SHOTS = [
  { file: "home-narrow.png", path: "/", width: 390, height: 844, scale: 2, mobile: true },
  { file: "group-narrow.png", path: "group", width: 390, height: 844, scale: 2, mobile: true },
  { file: "home-wide.png", path: "/", width: 1280, height: 800, scale: 1, mobile: false },
  { file: "group-wide.png", path: "group", width: 1280, height: 800, scale: 1, mobile: false },
];

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// The demo prints its sign-in link once it is up.
const demo = Bun.spawn(["bun", "scripts/web-demo.ts"], { env: { ...process.env, DEMO_PORT: String(DEMO_PORT), DEMO_ADMIN: "0" }, stdout: "pipe", stderr: "inherit" });
const profile = mkdtempSync(join(tmpdir(), "kili-shots-"));
let browser: ReturnType<typeof Bun.spawn> | null = null;

try {
  let printed = "";
  const reader = demo.stdout.getReader();
  const decoder = new TextDecoder();
  while (!/\/login#t=\S+/.test(printed)) {
    const { value, done } = await reader.read();
    if (done) throw new Error(`The demo stopped:\n${printed}`);
    printed += decoder.decode(value);
  }
  const signIn = /(http:\/\/\S+\/login#t=\S+)/.exec(printed)![1]!;
  const origin = new URL(signIn).origin;

  browser = Bun.spawn([chromium, "--headless=new", `--remote-debugging-port=${DEBUG_PORT}`, `--user-data-dir=${profile}`, "--no-first-run", "--hide-scrollbars", "about:blank"], { stdout: "ignore", stderr: "ignore" });
  let targets: { type: string; webSocketDebuggerUrl: string }[] = [];
  for (let i = 0; i < 50 && !targets.some((t) => t.type === "page"); i++) {
    await sleep(200);
    targets = await fetch(`http://127.0.0.1:${DEBUG_PORT}/json/list`).then((r) => r.json() as Promise<typeof targets>).catch(() => []);
  }
  const ws = new WebSocket(targets.find((t) => t.type === "page")!.webSocketDebuggerUrl);
  await new Promise((r) => ws.addEventListener("open", r, { once: true }));
  let nextId = 1;
  const waiting = new Map<number, (result: Record<string, unknown>) => void>();
  ws.addEventListener("message", (e) => {
    const msg = JSON.parse(String(e.data)) as { id?: number; result?: Record<string, unknown>; error?: { message: string } };
    if (msg.id && waiting.has(msg.id)) {
      if (msg.error) throw new Error(msg.error.message);
      waiting.get(msg.id)!(msg.result ?? {});
      waiting.delete(msg.id);
    }
  });
  const send = (method: string, params: Record<string, unknown> = {}) =>
    new Promise<Record<string, unknown>>((resolve) => {
      const id = nextId++;
      waiting.set(id, resolve);
      ws.send(JSON.stringify({ id, method, params }));
    });
  const evaluate = async (expression: string) => ((await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true })).result as { value: unknown }).value;

  await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: theme }, { name: "prefers-reduced-motion", value: "reduce" }] });
  await send("Page.navigate", { url: signIn });
  // The link's page asks first whether to sign in: its yes is the primary button with the no after it
  // (routes/login), whatever the browser's language.
  let signedIn = false;
  for (let i = 0; i < 75 && !signedIn; i++) {
    await sleep(200);
    signedIn = (await evaluate(`(() => {
      if (location.pathname === "/") return true;
      document.querySelector(".btn-primary:enabled + .btn")?.previousElementSibling.click();
      return false;
    })()`)) === true;
  }
  if (!signedIn) throw new Error("Signing in with the demo's link didn't work: has /login changed?");
  const groups = (await evaluate("fetch('/api/groups').then(r => r.json())")) as { groups: { id: string }[] };
  const groupPath = `/groups/${groups.groups[0]!.id}`;

  mkdirSync(OUT, { recursive: true });
  for (const shot of SHOTS) {
    await send("Emulation.setDeviceMetricsOverride", { width: shot.width, height: shot.height, deviceScaleFactor: shot.scale, mobile: shot.mobile });
    await send("Emulation.setTouchEmulationEnabled", { enabled: shot.mobile });
    await send("Page.navigate", { url: origin + (shot.path === "group" ? groupPath : shot.path) });
    await sleep(3500); // the dashboard's stream and the chart's first frame
    const { data } = (await send("Page.captureScreenshot", { format: "png" })) as { data: string };
    writeFileSync(join(OUT, shot.file), Buffer.from(data, "base64"));
    console.log(`${OUT}/${shot.file}: ${shot.width * shot.scale}x${shot.height * shot.scale}`);
  }
  ws.close();
} finally {
  browser?.kill();
  demo.kill();
  await browser?.exited;
  rmSync(profile, { recursive: true, force: true });
}
process.exit(0);
