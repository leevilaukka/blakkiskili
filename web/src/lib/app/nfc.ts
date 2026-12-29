// Writing a link to an NFC tag (Web NFC: Chrome on Android only). Reading one needs nothing of ours:
// the phone opens the link by itself.

interface TagWriter {
  write(message: { records: { recordType: "url"; data: string }[] }, options: { signal: AbortSignal }): Promise<void>;
}
type WithNfc = { NDEFReader?: new () => TagWriter };

export const canWriteTags = (): boolean => typeof window !== "undefined" && window.isSecureContext && typeof (window as WithNfc).NDEFReader === "function";

/** Writes `url` to the next tag held to the phone, over what was on it. Call it from a tap: the browser may ask for permission. */
export const writeTag = (url: string, signal: AbortSignal): Promise<void> =>
  new (window as WithNfc).NDEFReader!().write({ records: [{ recordType: "url", data: url }] }, { signal });

/** Why a write failed: refused in the browser, NFC off or missing, or the tag itself (moved away, locked, too small). */
export function tagProblem(e: unknown): "blocked" | "off" | "failed" {
  const name = e instanceof DOMException ? e.name : "";
  return name === "NotAllowedError" ? "blocked" : name === "NotReadableError" || name === "NotSupportedError" ? "off" : "failed";
}
