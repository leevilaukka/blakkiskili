// Downloads in the Telegram Mini App (see ../downloads.ts): a route that answers with a file
// on GET answers a POST with a link to the same file, held for Telegram's downloader:
//
//   "/api/account/export": { GET: user(h), POST: user(asDownloadLink(h)) }
//
// The POST runs under the same guards as the GET (signed in, suspended or not, a member, the chart
// limit), so the link carries nothing the person couldn't fetch themselves.

import { fail, json } from "../http.ts";
import type { AccountCtx, Handler, Routes } from "./context.ts";
import { limitByIp, open } from "./guards.ts";

/** A handler's file (when it answers 200) held for Telegram, answered as `{ url, fileName }`. */
export const asDownloadLink =
  <C extends AccountCtx>(h: Handler<C>): Handler<C> =>
  async (c) => {
    const res = await h(c);
    if (!res.ok) return res;
    const fileName = /filename="([^"]+)"/.exec(res.headers.get("content-disposition") ?? "")?.[1] ?? "blakkiskili";
    const type = res.headers.get("content-type") ?? "application/octet-stream";
    const token = c.api.downloads.hold(c.user.id, new Uint8Array(await res.arrayBuffer()), type, fileName);
    return json({ url: `${c.api.opts.origin}/api/download/${token}`, fileName });
  };

export function downloadRoutes(): Routes {
  return {
    // No session: Telegram fetches it. The token is the permission, and it expires in minutes.
    "/api/download/:token": {
      GET: open(limitByIp("api", "download:")((c) => {
        const token = c.param("token", /^[0-9a-f]{64}$/);
        const file = token ? c.api.downloads.get(token) : null;
        if (!file) return fail(404, "not_found");
        return new Response(file.body, {
          headers: {
            "content-type": file.type,
            "content-disposition": `attachment; filename="${file.fileName}"`,
            "cache-control": "no-store",
          },
        });
      })),
    },
  };
}
