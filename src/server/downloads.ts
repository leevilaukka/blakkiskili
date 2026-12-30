// Files waiting for Telegram's downloader. Inside the Telegram Mini App a page can't save a file
// itself (the apps' webviews ignore <a download>), so it asks Telegram to download it
// (web_app_request_file_download, web/src/lib/app/miniapp.ts). Telegram fetches the address on its own,
// without our session cookie, so the file is made while the person is signed in and held here for
// a few minutes under a random token: GET /api/download/<token> (api/downloads.ts).
//
// Only in memory: a restart forgets them, and the page just asks again. Held for the account that
// made them, dropped with it (DELETE /api/account), and capped so they can't fill the memory.

import { randomBytes } from "node:crypto";
import { MINUTE_MS } from "../lib/units.ts";

export interface HeldFile {
  accountId: string;
  body: Uint8Array;
  type: string;
  fileName: string;
  expiresAt: number;
}

/** Long enough for Telegram to start (and retry) the download, short for a link that holds personal data. */
export const DOWNLOAD_TTL_MS = 5 * MINUTE_MS;
/** One person has a couple of downloads going at most; a new one pushes out their oldest. */
const PER_ACCOUNT = 3;
/** All files held at once; the oldest go first. */
const MAX_BYTES = 64 * 1024 * 1024;

export class Downloads {
  readonly #files = new Map<string, HeldFile>();
  #bytes = 0;

  constructor(private readonly now: () => number) {}

  /** Holds a file and returns its token (64 hex digits). */
  hold(accountId: string, body: Uint8Array, type: string, fileName: string): string {
    this.#prune();
    const mine = [...this.#files].filter(([, f]) => f.accountId === accountId);
    for (const [token] of mine.slice(0, Math.max(0, mine.length - PER_ACCOUNT + 1))) this.#delete(token);
    for (const token of this.#files.keys()) {
      if (this.#bytes + body.byteLength <= MAX_BYTES) break;
      this.#delete(token);
    }
    const token = randomBytes(32).toString("hex");
    this.#files.set(token, { accountId, body, type, fileName, expiresAt: this.now() + DOWNLOAD_TTL_MS });
    this.#bytes += body.byteLength;
    return token;
  }

  /** The file, as often as asked until it expires (a downloader may retry), or null. */
  get(token: string): HeldFile | null {
    const file = this.#files.get(token);
    if (!file) return null;
    if (file.expiresAt <= this.now()) {
      this.#delete(token);
      return null;
    }
    return file;
  }

  /** Forgets an account's files (it was deleted, or signed out everywhere). */
  drop(accountId: string) {
    for (const [token, f] of this.#files) if (f.accountId === accountId) this.#delete(token);
  }

  #delete(token: string) {
    const file = this.#files.get(token);
    if (!file) return;
    this.#bytes -= file.body.byteLength;
    this.#files.delete(token);
  }

  #prune() {
    const now = this.now();
    for (const [token, f] of this.#files) if (f.expiresAt <= now) this.#delete(token);
  }
}
