// Reading a request's body with a limit that holds while it arrives. A Content-Length can be
// missing (a chunked body), so checking only the header would let anyone make the bot hold as much
// as Bun.serve allows, which the data import needs to be megabytes.

/** The body, or null when it is over `max` bytes: then the rest is not read. */
export async function readBytes(req: Request, max: number): Promise<Uint8Array<ArrayBuffer> | null> {
  if (Number(req.headers.get("content-length") ?? 0) > max) return null;
  const chunks: Uint8Array[] = [];
  let size = 0;
  // Returning from the loop cancels the stream.
  for await (const chunk of req.body ?? []) {
    size += chunk.byteLength;
    if (size > max) return null;
    chunks.push(chunk);
  }
  const bytes = new Uint8Array(size);
  let at = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, at);
    at += chunk.byteLength;
  }
  return bytes;
}

/** The same as text (UTF-8), as `req.text()` would give it. */
export async function readText(req: Request, max: number): Promise<string | null> {
  const bytes = await readBytes(req, max);
  return bytes && new TextDecoder().decode(bytes);
}
