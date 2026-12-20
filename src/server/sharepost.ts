// The manifest's share target posts what Android's share sheet hands the installed app (text, a
// link, a photo) to /share as multipart/form-data. The service worker answers it in the browser
// (web/src/service-worker/index.ts): a photo never leaves the phone. This is only for a share that
// reached the server because no worker was running yet: text and links go on to the /share page as
// GET parameters, and a photo is not read (nor stored), the page says to share it again.

import { withSecurityHeaders } from "./static.ts";

/** A body this small holds only text; a photo's is larger and isn't read at all. */
const TEXT_ONLY_BYTES = 16 * 1024;

export async function sharePost(req: Request): Promise<Response> {
  const to = new URLSearchParams();
  const size = Number(req.headers.get("content-length") ?? NaN);
  if (Number.isFinite(size) && size <= TEXT_ONLY_BYTES) {
    try {
      const form = await req.formData();
      for (const name of ["title", "text", "url"]) {
        const value = form.get(name);
        if (typeof value === "string" && value) to.set(name, value.slice(0, 2000));
      }
      if ([...form.values()].some((v) => typeof v !== "string")) to.set("kuva", "lost");
    } catch {
      // not a form: the page says nothing was recognised
    }
  } else {
    to.set("kuva", "lost");
  }
  const query = to.toString();
  return withSecurityHeaders(new Response(null, { status: 303, headers: { location: `/share${query ? `?${query}` : ""}` } }));
}
