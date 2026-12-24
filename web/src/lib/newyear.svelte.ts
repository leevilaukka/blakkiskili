import { newYearAt, nextLook, type NewYear } from "./newyear.ts";

/** What New Year's Eve shows now (null the rest of the year), kept by the server's clock: call `sync` with each update's `now`. */
export class NewYearClock {
  now = $state<NewYear | null>(null);
  #ahead = 0;
  #timer: ReturnType<typeof setTimeout> | undefined;

  sync(serverNow: number) {
    this.#ahead = serverNow - Date.now();
    this.#look();
  }
  #look() {
    clearTimeout(this.#timer);
    const t = Date.now() + this.#ahead;
    this.now = newYearAt(t);
    this.#timer = setTimeout(() => this.#look(), nextLook(t));
  }
  stop() {
    clearTimeout(this.#timer);
    this.now = null;
  }
}
