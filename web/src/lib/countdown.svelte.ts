import { nextCount, screenCountdown } from "./countdown.ts";

/** The countdown to a group's event on a screen, kept by the server's clock: call `sync` with each update. */
export class EventClock {
  now = $state<ReturnType<typeof screenCountdown>>(null);
  #ahead = 0;
  #from: number | null = null;
  #timer: ReturnType<typeof setTimeout> | undefined;

  sync(serverNow: number, from: number | null) {
    this.#ahead = serverNow - Date.now();
    this.#from = from;
    this.#look();
  }
  #look() {
    clearTimeout(this.#timer);
    const t = Date.now() + this.#ahead;
    // Never reads `now`: sync runs in an effect, which would then follow what it sets, for ever.
    const count = this.#from === null ? null : screenCountdown(this.#from, t);
    this.now = count;
    if (count && this.#from !== null) this.#timer = setTimeout(() => this.#look(), nextCount(this.#from, t));
  }
  stop() {
    clearTimeout(this.#timer);
    this.now = null;
  }
}
