// An error's name and message for the log and the admins, without what someone typed. Free of
// grammY, so the services can use it; everything else calls describeError (redact.ts), which
// also knows the Bot API's and Discord's errors.

/** "TypeError: x is not a function". A SyntaxError gives only its name. */
export function errorText(e: unknown): string {
  if (!(e instanceof Error)) return String(e);
  // JSON.parse: `JSON Parse error: Unexpected identifier "whatever was in the text"`
  if (e instanceof SyntaxError) return `${e.name} (message left out: it can quote the input)`;
  return `${e.name}: ${e.message}`;
}
