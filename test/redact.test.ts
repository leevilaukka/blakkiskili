import { describe, expect, test } from "bun:test";
import { GrammyError, HttpError } from "grammy";
import { describeError, installLogRedaction, redact } from "../src/lib/redact.ts";
import { ChangeBus } from "../src/services/changebus.ts";

const TOKEN = "123456:AAH-secret_token";

describe("keeping the bot token out of logs", () => {
  test("redact replaces the token and its URL-encoded form", () => {
    const url = `https://api.telegram.org/bot${TOKEN}/sendMessage`;
    expect(redact(url, [TOKEN])).toBe("https://api.telegram.org/bot<redacted>/sendMessage");
    expect(redact(`x=${encodeURIComponent(TOKEN)}`, [TOKEN])).toBe("x=<redacted>");
    expect(redact("a:b", ["a"])).toBe("a:b"); // too short to be a secret
  });

  test("errors are described without their URL", () => {
    const cause = Object.assign(new Error(`connect failed: https://api.telegram.org/bot${TOKEN}/getMe`), { code: "ECONNREFUSED" });
    const http = new HttpError("Network request for 'getMe' failed!", cause);
    expect(describeError(http)).toBe("getMe: network error (Error ECONNREFUSED)");
    const api = new GrammyError("Call to 'sendMessage' failed!", { ok: false, error_code: 403, description: "Forbidden: bot was blocked by the user" }, "sendMessage", {});
    expect(describeError(api)).toBe("sendMessage: 403 Forbidden: bot was blocked by the user");
  });

  test("a JSON error, which quotes its input, is described without it", () => {
    const thrown = (f: () => unknown) => {
      try {
        f();
      } catch (e) {
        return e;
      }
      throw new Error("did not throw");
    };
    const json = thrown(() => JSON.parse("secretnote"));
    expect(String(json)).toContain("secretnote"); // what Bun says, or this test proves nothing
    expect(describeError(json)).toBe("SyntaxError (message left out: it can quote the input)");
    expect(describeError(new TypeError("x is undefined"))).toBe("TypeError: x is undefined");
    expect(describeError("plain")).toBe("plain");
  });

  test("a failing change listener is logged without what it failed on", () => {
    const original = console.error;
    const lines: string[] = [];
    console.error = (...a: unknown[]) => lines.push(a.map((x) => (typeof x === "string" ? x : Bun.inspect(x))).join(" "));
    try {
      const bus = new ChangeBus();
      bus.subscribe(() => JSON.parse("secretnote"));
      bus.emit({ accountId: "a" });
    } finally {
      console.error = original;
    }
    expect(lines).toHaveLength(1);
    expect(lines[0]).toStartWith("Change listener failed: SyntaxError");
    expect(lines[0]).not.toContain("secretnote");
  });

  test("every console line has the token replaced, errors and objects too", () => {
    const lines: string[] = [];
    const sink = { log: (...a: unknown[]) => lines.push(a.join(" ")), info() {}, warn() {}, error: (...a: unknown[]) => lines.push(a.join(" ")), debug() {} };
    const restore = installLogRedaction([TOKEN], sink);
    sink.error("Could not reach Telegram:", new Error(`fetch https://api.telegram.org/bot${TOKEN}/getUpdates`));
    sink.log({ url: `https://api.telegram.org/file/bot${TOKEN}/docs/x` });
    restore();
    expect(lines.join("\n")).not.toContain(TOKEN);
    expect(lines.join("\n")).toContain("bot<redacted>/getUpdates");
    sink.log(TOKEN); // restored: the originals again
    expect(lines.at(-1)).toBe(TOKEN);
  });
});

describe("Discord", () => {
  test("interaction tokens are masked wherever they appear", () => {
    expect(redact("PATCH /webhooks/1/aW50ZXJhY3Rpb246MTIzOnNlY3JldA.x/messages/@original failed", [])).toBe(
      "PATCH /webhooks/1/<redacted>/messages/@original failed",
    );
  });
});
