// Saving a file the API serves (the data exports, a chart picture). In a browser the page fetches
// it and saves it itself; in the Telegram Mini App, whose webviews ignore <a download>, the server
// holds it for a few minutes behind a link (src/server/api/downloads.ts) and Telegram downloads it.

import { api, fetchConfirmed, responseError } from "../api.ts";
import { canDownload, downloadFile } from "./miniapp.ts";

/** The file at `path` (a GET route that also takes the POST of api/downloads.ts), saved on the device. */
export async function saveFile(path: string, fallbackName: string): Promise<void> {
  if (canDownload()) {
    const { url, fileName } = await api.downloadLink(path);
    downloadFile(url, fileName);
    return;
  }
  const res = await fetchConfirmed(() => fetch(path, { credentials: "same-origin" }));
  if (!res.ok) throw await responseError(res);
  saveBlob(await res.blob(), /filename="([^"]+)"/.exec(res.headers.get("content-disposition") ?? "")?.[1] ?? fallbackName);
}

/** A file made in the browser, saved by it (not in Telegram's apps: see saveFile). */
export function saveBlob(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}
