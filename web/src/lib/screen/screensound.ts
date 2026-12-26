// Sound effects of an event screen (routes/screen) and a cast (routes/cast), off until turned on: a
// drink logged, the last ten seconds before midnight on New Year's Eve and before the group's event,
// and both when they come. A drink is a soft clink, the same for everyone and however strong or many:
// the screen tells that something happened, and doesn't cheer drinking on.

import type { NewYear } from "./newyear.ts";
import { type Count, countdownCue, drankBetween, type Members } from "./screencues.ts";
import { hz, Synth, vary } from "../ui/synth.ts";

/** Drinks logged closer together than this share a clink. */
const CLINK_GAP_MS = 3000;

const CHORD = [0, 4, 7];

export class ScreenSound extends Synth {
  #members: Members | null = null;
  #clinked = 0;
  #shown: Parameters<typeof countdownCue>[0] = { year: null, event: null };

  /** Turns the sounds on or off; heard at once, so whoever does it knows. */
  set(on: boolean) {
    if (on === this.on) return;
    this.on = on;
    if (!on) return void this.setHidden(true);
    this.unlock();
    const hello = () => this.play((bus, t) => this.arpeggio(bus, t, CHORD, [0, 1, 2], 0.09, 1));
    if (!this.blocked) hello();
    else void this.ctx?.resume().then(hello, () => {});
  }

  /** Each update of the screen. */
  update(members: Members) {
    const before = this.#members;
    this.#members = members;
    if (!before || !drankBetween(before, members) || Date.now() - this.#clinked < CLINK_GAP_MS) return;
    this.#clinked = Date.now();
    this.play((bus, t) => this.clink(bus, t));
  }

  /** Another screen is shown: its people aren't compared with the last one's. */
  forget() {
    this.#members = null;
  }

  /** Whenever a countdown moves. */
  count(year: NewYear | null, event: Count) {
    const now = { year, event };
    const cue = countdownCue(this.#shown, now);
    this.#shown = now;
    if (!cue) return;
    this.play((bus, t) => {
      if (cue === "midnight") {
        // twelve strokes would take too long: three, then sparks
        for (let k = 0; k < 3; k++) this.bell(bus, t + k * 0.45, hz(-5), 0.12);
        this.strum(bus, t + 1.3, CHORD, 2);
        this.pad(bus, t + 1.3, CHORD, 4, 0.05);
        for (let k = 0; k < 4; k++) this.confetti(bus, t + 1.4 + k * 0.6, CHORD);
      } else if (cue === "begins") {
        this.arpeggio(bus, t, CHORD, [0, 1, 2, 3], 0.12, 1);
        this.strum(bus, t + 0.5, CHORD, 1.6);
        this.pad(bus, t + 0.5, CHORD, 2.4, 0.04);
      } else {
        // the last three higher
        this.pluck(bus, t, hz(cue.tick <= 3 ? 12 : 7), 0.14);
      }
    });
  }

  /** Two glasses touching. */
  private clink(bus: AudioNode, at: number) {
    this.bell(bus, at, hz(vary(28, 0.03)), 0.07);
    this.bell(bus, at + 0.07, hz(vary(33, 0.03)), 0.05);
  }

  /** Nothing is saved up while the browser holds the sound back: it would all come out at the first tap. */
  private play(make: (bus: AudioNode, at: number) => void) {
    const t = this.now();
    if (t !== null && !this.blocked) make(this.master!, t + 0.02);
  }
}
