/**
 * The year review's sound effects (routes/year), made in the browser with Web Audio: no files to
 * fetch or cache, nothing sent anywhere. Off until the person turns them on; the choice is kept in
 * this browser (`kili-year-sound`). Each card gets a cue timed to its own entrance animations (the
 * delays below follow the markup's `animation-delay`s and `CountUp`'s 150 ms + 1400 ms), so a change
 * to a card's timing there should be made here too.
 *
 * Browsers only start audio from a tap or a key, so `unlock()` is called from those; until then
 * the context stays suspended and nothing is heard. On iPhones the ring/silent switch mutes it,
 * as it does other web page sounds.
 */
import type { DrinkKind, YearReview } from "#shared/api.ts";
import { change, dayDate, holidayOf, pie, PIZZA_KCAL, type PersonaId, type SlideId } from "#lib/year.ts";

const STORAGE_KEY = "kili-year-sound";
const MASTER = 0.5;

/** A pitch in semitones from middle C. */
const hz = (semitones: number) => 261.63 * 2 ** (semitones / 12);
/**
 * Each card's harmony, in turn, so the cards walk through a progression instead of landing on the
 * same chord: I vi IV V ii iii IV V (C major). The intro and summary are home (I), the drinker
 * type the V that leads into it.
 */
const HOME = [0, 4, 7];
const LEAD = [7, 11, 14];
const PROGRESSION = [HOME, [9, 12, 16], [5, 9, 12], LEAD, [2, 5, 9], [4, 7, 11], [5, 9, 12], LEAD];
/** The chord's k-th note upwards (0 the root, 3 the root an octave up…), `octave` octaves up. */
const tone = (chord: number[], k: number, octave = 1) => hz(chord[k % chord.length]! + 12 * (Math.floor(k / chord.length) + octave));
/** `x` give or take `amount` (0.1: ±10%), so no sound plays twice quite alike. */
const vary = (x: number, amount: number) => x * (1 + (Math.random() * 2 - 1) * amount);
const pick = <T>(list: readonly T[]): T => list[Math.floor(Math.random() * list.length)]!;

export function soundWanted(): boolean {
  try {
    return localStorage.getItem(STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

function remember(on: boolean) {
  try {
    if (on) localStorage.setItem(STORAGE_KEY, "1");
    else localStorage.removeItem(STORAGE_KEY);
  } catch {
    // no storage: on for this visit only
  }
}

type ToneOptions = { type?: OscillatorType; gain?: number; to?: number; attack?: number; detune?: number };

export class YearSound {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private noise: AudioBuffer | null = null;
  /** This card's sounds go through it, so turning the card silences what it still had to play. */
  private bus: GainNode | null = null;
  private on = soundWanted();

  get enabled(): boolean {
    return this.on;
  }

  /** Turns the sounds on or off; call it from the tap, which is what lets the browser play. */
  set(on: boolean) {
    this.on = on;
    remember(on);
    if (on) {
      this.unlock();
      const t = this.now();
      if (t !== null) this.arpeggio(this.newBus(), t, HOME, [2, 3, 4], 0.07, 2);
    } else if (this.ctx) {
      this.newBus();
    }
  }

  /** From a tap or key: lets the context play (the browser allows it only then). */
  unlock() {
    if (!this.on || typeof AudioContext === "undefined") return;
    if (!this.ctx) {
      this.ctx = new AudioContext();
      this.master = this.ctx.createGain();
      this.master.gain.value = MASTER;
      this.master.connect(this.ctx.destination);
      const length = Math.floor(this.ctx.sampleRate * 0.5);
      this.noise = this.ctx.createBuffer(1, length, this.ctx.sampleRate);
      const data = this.noise.getChannelData(0);
      for (let i = 0; i < length; i++) data[i] = Math.random() * 2 - 1;
    }
    if (this.ctx.state === "suspended") void this.ctx.resume().catch(() => {});
  }

  /** The page went out of view (stops at once) or came back. */
  setHidden(hidden: boolean) {
    if (!this.ctx) return;
    if (hidden) void this.ctx.suspend().catch(() => {});
    else if (this.on) void this.ctx.resume().catch(() => {});
  }

  close() {
    void this.ctx?.close().catch(() => {});
    this.ctx = this.master = this.bus = null;
  }

  /**
   * A card came on screen: a swish (none for the first; downwards going back), then its own cue,
   * and a pop when its quip shows (2.1 s in). With less motion the cards have no entrance, so only
   * the card's chord. `index` picks the chord.
   *
   * The cues follow the card's numbers: the calendar plays the year, the drink types each have
   * their own sound, the latest drink's hour is struck as a clock strikes. A bigger number makes a
   * longer or fuller sound, never a more triumphant one: the review shouldn't cheer drinking on.
   * A group's year comes as `asReview` makes it; `tune` is the drinker type's (or group type's) motif.
   */
  card(slide: SlideId, review: YearReview, { index, back, still, quip, tune }: { index: number; back: boolean; still: boolean; quip: boolean; tune: PersonaId }) {
    const t = this.now();
    if (t === null) return;
    const bus = this.newBus();
    const chord = slide === "intro" || slide === "summary" ? HOME : slide === "persona" ? LEAD : PROGRESSION[index % PROGRESSION.length]!;
    if (index > 0) this.swish(bus, t, back);
    if (still) {
      this.strum(bus, t + 0.05, chord, 0.5);
      return;
    }
    const at = (ms: number) => t + ms / 1000;
    if (quip) this.pop(bus, at(2100), tone(chord, pick([3, 4, 5]), 1), 0.06);
    const r = review;
    switch (slide) {
      case "intro": {
        this.boom(bus, at(150));
        // a year still going ends on a suspended chord, unresolved; a finished one comes home
        const going = r.days < r.perDay.length;
        const end = going ? [0, 5, 7] : chord;
        this.pad(bus, at(400), end, 2.4, 0.035);
        this.arpeggio(bus, at(500), end, [0, 1, 2, 3], 0.09, 1);
        break;
      }
      case "empty":
        this.pad(bus, at(200), chord.map((s) => s - 12), 2.2, 0.03);
        break;
      case "drinks": {
        // as many ticks as the number has digits' worth of size (4 for a handful, 14 for hundreds),
        // slowing down as CountUp's cubic ease-out does, climbing the chord
        const n = Math.round(Math.min(14, Math.max(4, 3 * Math.log10(r.drinks + 1) + 3)));
        for (let k = 1; k <= n; k++) {
          const done = 1 - Math.cbrt(1 - k / n);
          this.pluck(bus, at(150 + done * 1200), tone(chord, Math.round((k / n) * 6), 0), 0.03 + (k / n) * 0.04);
        }
        this.strum(bus, at(1350), chord, 0.7);
        break;
      }
      case "nights":
        this.calendar(bus, at(400), r, chord);
        break;
      case "sober": {
        // the quiet card: a swell as long as the longest break was (of the year's days), the more
        // sober days the higher its bell
        const share = (r.days - r.drinkingDays) / Math.max(1, r.days);
        const pause = r.longestBreak ? 1.2 + 2.4 * Math.min(1, r.longestBreak.days / 120) : 1.6;
        this.pad(bus, at(150), chord, pause, 0.045);
        this.bell(bus, at(1100), tone(chord, 1 + Math.round(share * 4), 1), 0.04);
        break;
      }
      case "months":
        this.bars(bus, at(350), r.months, 0.07, chord, (b, a, f, g) => this.pluck(b, a, f, g));
        break;
      case "week":
        this.bars(bus, at(350), r.weekdays, 0.09, chord, (b, a, f, g) => this.bell(b, a, f, g));
        break;
      case "kinds": {
        // each slice as it draws, in its drink type's own voice, held as long as its share
        const slices = pie(r.kinds, 1);
        slices.forEach((s, i) => this.kind(bus, at(450 + i * 220), s.kind, s.share));
        break;
      }
      case "top": {
        const first = r.top[0];
        this.pop(bus, at(150), tone(chord, 0, 0), 0.1);
        // the runners-up's bars: each note as loud and long as its bar is wide
        r.top.slice(1).forEach((d, i) => {
          const w = first ? d.count / first.count : 0.5;
          this.osc(bus, at(1000 + i * 180), tone(chord, 3 - i, 0), 0.15 + w * 0.5, { type: "triangle", gain: 0.02 + w * 0.05 });
        });
        break;
      }
      case "big": {
        // the drop goes deeper the bigger the night; on a holiday a little confetti after it
        const night = r.biggestNight;
        const depth = night ? Math.min(1, Math.log10(night.standardDrinks + 1) / 1.5) : 0.5;
        this.boom(bus, at(150), depth);
        this.strum(bus, at(200), chord.map((s) => s - 12), 0.6 + depth);
        if (night && holidayOf(night.date)) this.confetti(bus, at(700), chord);
        break;
      }
      case "late": {
        // the owl hoots as it appears (900 ms), lower the later it was; then the hour is struck as
        // a clock strikes it (23 → eleven)
        const hour = r.latest ? Number(r.latest.time.slice(0, 2)) : 0;
        const lateness = (hour + 24 - 20) % 24; // 20:00 → 0, 07:00 → 11
        this.pluck(bus, at(150), tone(chord, 0, 0), 0.05);
        this.hoot(bus, at(900), 1 - Math.min(11, lateness) * 0.025);
        const strikes = hour % 12 || 12;
        const step = Math.min(0.22, 2.2 / strikes);
        for (let k = 0; k < strikes; k++) this.bell(bus, at(1750) + k * step, hz(chord[0]! + 12), 0.04);
        break;
      }
      case "energy": {
        // a sizzle as long as the kcal are many, then each pizza (up to a dozen) popping in
        const size = Math.min(1, Math.log10(r.kcal + 1) / 5);
        const sizzles = Math.round(6 + size * 16);
        for (let k = 0; k < sizzles; k++) this.noiseBurst(bus, at(150 + Math.random() * size * 1100), 0.03, 5000, 3000, 0.025, "highpass");
        // the pizzas appear 30 ms apart from 1300 ms (at most 60 drawn): a pop for each, or for
        // a dozen spread over them when there are more
        const shown = Math.min(60, Math.max(1, Math.round(r.kcal / PIZZA_KCAL)));
        const pops = Math.min(12, shown);
        for (let k = 0; k < pops; k++) this.pop(bus, at(1300 + Math.floor((k * shown) / pops) * 30), tone(chord, Math.floor(Math.random() * 5), 1), 0.04);
        break;
      }
      case "compare": {
        // a note bending as far as the change: a semitone for a few per cent, an octave for double
        const pct = r.previous ? change(r.standardDrinks, r.previous.standardDrinks) : null;
        if (pct === null) {
          this.osc(bus, at(150), tone(chord, 1, 0), 1, { type: "triangle", gain: 0.06, attack: 0.05 });
        } else {
          const semitones = Math.max(1, Math.min(12, Math.round(12 * Math.log2(1 + Math.abs(pct) / 100))));
          this.glide(bus, at(150), tone(chord, 1, 0), pct < 0 ? -semitones : semitones);
        }
        this.strum(bus, at(1300), chord, 0.6);
        break;
      }
      case "persona":
        this.drumroll(bus, t, 0.2);
        this.motif(bus, at(220), tune, chord);
        break;
      case "summary":
        this.fanfare(bus, at(100), chord);
        break;
    }
  }

  /** The calendar's squares filling, two weeks to a note: silent where nothing, higher for more. */
  private calendar(bus: AudioNode, at: number, r: YearReview, chord: number[]) {
    const offset = (dayDate(`${r.year}-01-01`).getUTCDay() + 6) % 7;
    const chunks: { day: number; sum: number }[] = [];
    for (let d = 0; d < r.days; d += 14) chunks.push({ day: d, sum: r.perDay.slice(d, Math.min(d + 14, r.days)).reduce((a, b) => a + b, 0) });
    const most = Math.max(...chunks.map((c) => c.sum), 0.001);
    for (const c of chunks) {
      if (c.sum <= 0) continue;
      const level = c.sum / most;
      // the markup's delay for a square: 400 ms + 2.5 ms a square, blanks before 1 January included
      this.bell(bus, at + ((offset + c.day) * 2.5) / 1000, tone(chord, Math.round(level * 6), 1), 0.015 + level * 0.03);
    }
  }

  /** A drink type's own sound, held as long as its share of the drinks. */
  private kind(bus: AudioNode, at: number, kind: DrinkKind, share: number) {
    const dur = 0.25 + share * 1.2;
    const gain = 0.04 + share * 0.04;
    switch (kind) {
      case "beer": // low and round
        this.osc(bus, at, hz(-12 + 7), dur, { type: "triangle", gain: gain * 1.4, attack: 0.02 });
        break;
      case "cider": // a bright pluck
        this.pluck(bus, at, hz(16), gain);
        this.osc(bus, at, hz(16), dur, { gain: gain * 0.5 });
        break;
      case "longdrink": // a pluck and its fifth
        this.pluck(bus, at, hz(12), gain);
        this.pluck(bus, at + 0.05, hz(19), gain * 0.7);
        break;
      case "wine": // a glass struck
        this.bell(bus, at, hz(19), gain);
        break;
      case "sparkling": // a glass and its bubbles
        this.bell(bus, at, hz(24), gain * 0.8);
        for (let k = 0; k < 6; k++) this.noiseBurst(bus, at + Math.random() * dur, 0.02, 7000, 6000, 0.02, "highpass");
        break;
      case "spirits": // short and low
        this.osc(bus, at, hz(-12), 0.2 + share * 0.4, { gain: gain * 2, to: hz(-17), detune: 0 });
        break;
      default:
        this.pop(bus, at, hz(14), gain);
    }
  }

  /** The drinker type's own little tune. */
  private motif(bus: AudioNode, at: number, id: PersonaId, chord: number[]) {
    switch (id) {
      case "rare": // a glissando of bells upwards, magic
        for (let k = 0; k < 9; k++) this.bell(bus, at + k * 0.05, tone(chord, k, 1), 0.03);
        break;
      case "loyal": // the same note, three times, warm
        for (let k = 0; k < 3; k++) this.pluck(bus, at + k * 0.22, tone(chord, 0, 0), 0.07);
        this.pad(bus, at + 0.5, chord, 1.8, 0.03);
        break;
      case "explorer": // wandering about the chord, a different way each time
        for (let k = 0; k < 7; k++) this.pluck(bus, at + k * 0.12, tone(chord, Math.floor(Math.random() * 7), 0), 0.05);
        break;
      case "weekend": // a party popper and a quick run up
        this.noiseBurst(bus, at, 0.08, 3000, 1200, 0.12);
        this.confetti(bus, at + 0.1, chord);
        break;
      case "owl":
        this.hoot(bus, at, 0.9);
        break;
      case "early": // a sunrise: a swell rising
        this.glide(bus, at, tone(chord, 0, 0), 12);
        this.pad(bus, at + 0.4, chord.map((s) => s + 12), 1.8, 0.025);
        break;
      case "steady": // slow and even, tick-tock
        for (let k = 0; k < 4; k++) this.pluck(bus, at + k * 0.3, tone(chord, k % 2 === 0 ? 0 : 2, 0), 0.05);
        break;
    }
    this.pad(bus, at + 0.4, chord, 2, 0.025);
  }

  /** Quick high notes scattered: a celebration. */
  private confetti(bus: AudioNode, at: number, chord: number[]) {
    for (let k = 0; k < 8; k++) this.bell(bus, at + Math.random() * 0.4, tone(chord, 3 + Math.floor(Math.random() * 5), 1), 0.025);
  }

  // ---------------------------------------------------------------- building blocks

  private now(): number | null {
    if (!this.on || !this.ctx || this.ctx.state === "closed") return null;
    return this.ctx.currentTime;
  }

  private newBus(): GainNode {
    const ctx = this.ctx!;
    const old = this.bus;
    if (old) {
      old.gain.setTargetAtTime(0, ctx.currentTime, 0.02);
      setTimeout(() => old.disconnect(), 200);
    }
    this.bus = ctx.createGain();
    this.bus.connect(this.master!);
    return this.bus;
  }

  private osc(bus: AudioNode, at: number, freq: number, dur: number, { type = "sine", gain = 0.15, to, attack = 0.005, detune = 8 }: ToneOptions = {}) {
    const ctx = this.ctx!;
    const osc = ctx.createOscillator();
    const env = ctx.createGain();
    osc.type = type;
    osc.detune.value = (Math.random() * 2 - 1) * detune;
    osc.frequency.setValueAtTime(freq, at);
    if (to) osc.frequency.exponentialRampToValueAtTime(to, at + dur);
    env.gain.setValueAtTime(0, at);
    env.gain.linearRampToValueAtTime(vary(gain, 0.15), at + attack);
    env.gain.exponentialRampToValueAtTime(0.0001, at + dur);
    osc.connect(env).connect(bus);
    osc.start(at);
    osc.stop(at + dur + 0.02);
  }

  private noiseBurst(bus: AudioNode, at: number, dur: number, from: number, to: number, gain: number, type: BiquadFilterType = "bandpass") {
    const ctx = this.ctx!;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    const filter = ctx.createBiquadFilter();
    filter.type = type;
    filter.Q.value = 1.2;
    filter.frequency.setValueAtTime(from, at);
    filter.frequency.exponentialRampToValueAtTime(to, at + dur);
    const env = ctx.createGain();
    env.gain.setValueAtTime(0, at);
    env.gain.linearRampToValueAtTime(gain, at + dur * 0.3);
    env.gain.exponentialRampToValueAtTime(0.0001, at + dur);
    src.connect(filter).connect(env).connect(bus);
    // from a random point of the half second of noise, so no two bursts are the same
    src.start(at, Math.random() * 0.4);
    src.stop(at + dur + 0.02);
  }

  /** The card turning: a breath of noise, up going on and down going back, never quite the same. */
  private swish(bus: AudioNode, at: number, back: boolean) {
    const low = vary(700, 0.3);
    const high = vary(3200, 0.35);
    this.noiseBurst(bus, at, vary(0.2, 0.25), back ? high : low, back ? low : high, vary(0.07, 0.2));
  }

  /** Short and woody: a triangle with an octave over it. */
  private pluck(bus: AudioNode, at: number, freq: number, gain = 0.06) {
    this.osc(bus, at, freq, vary(0.25, 0.2), { type: "triangle", gain });
    this.osc(bus, at, freq * 2, 0.1, { gain: gain * 0.4 });
  }

  /** Glassy: a sine with the inharmonic partial a struck bar has. */
  private bell(bus: AudioNode, at: number, freq: number, gain = 0.05) {
    this.osc(bus, at, freq, vary(0.9, 0.2), { gain, attack: 0.002 });
    this.osc(bus, at, freq * 2.76, 0.25, { gain: gain * 0.35, attack: 0.002 });
  }

  private pop(bus: AudioNode, at: number, freq: number, gain = 0.1) {
    this.osc(bus, at, freq * 1.5, 0.14, { gain, to: freq });
  }

  /** The chord's notes a few milliseconds apart, as a hand strums. */
  private strum(bus: AudioNode, at: number, chord: number[], dur: number) {
    const ks = pick([[0, 1, 2], [1, 2, 3], [2, 3, 4]]);
    ks.forEach((k, i) => this.osc(bus, at + i * vary(0.025, 0.4), tone(chord, k, 0), dur, { type: "triangle", gain: 0.045, attack: 0.008 }));
    this.osc(bus, at, hz(chord[0]! - 12), dur, { gain: 0.05, attack: 0.01 });
  }

  /** Held notes that swell in and fade: under a quiet card. */
  private pad(bus: AudioNode, at: number, chord: number[], dur: number, gain: number) {
    const ctx = this.ctx!;
    const filter = ctx.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.value = 1200;
    filter.connect(bus);
    for (const s of chord) {
      for (const cents of [-7, 7]) {
        const osc = ctx.createOscillator();
        const env = ctx.createGain();
        osc.type = "sawtooth";
        osc.frequency.value = hz(s);
        osc.detune.value = cents;
        env.gain.setValueAtTime(0, at);
        env.gain.linearRampToValueAtTime(gain / 2, at + dur * 0.35);
        env.gain.linearRampToValueAtTime(0, at + dur);
        osc.connect(env).connect(filter);
        osc.start(at);
        osc.stop(at + dur + 0.05);
      }
    }
  }

  private arpeggio(bus: AudioNode, at: number, chord: number[], ks: number[], step: number, octave: number) {
    ks.forEach((k, i) => this.bell(bus, at + i * step, tone(chord, k, octave), 0.035));
  }

  /** One note a bar as the bars grow, higher for a taller bar, the tallest a little louder; none for an empty one. */
  private bars(bus: AudioNode, at: number, values: readonly number[], step: number, chord: number[], play: (bus: AudioNode, at: number, freq: number, gain: number) => void) {
    const most = Math.max(...values, 0.001);
    values.forEach((v, i) => {
      if (v > 0) play(bus, at + i * step, tone(chord, Math.round((v / most) * 5), 0), v === most ? 0.09 : 0.045);
    });
  }

  /** A note bending up (more than last year) or down (less) by `semitones`. */
  private glide(bus: AudioNode, at: number, freq: number, semitones: number) {
    this.osc(bus, at, freq, 1.1, { type: "triangle", gain: 0.07, to: freq * 2 ** (semitones / 12), attack: 0.05 });
  }

  /** A big number lands: a low drop, deeper and longer with `depth` (0-1). */
  private boom(bus: AudioNode, at: number, depth = 0.5) {
    this.osc(bus, at, vary(140, 0.1), 0.35 + depth * 0.4, { gain: 0.25 + depth * 0.12, to: vary(60 - depth * 25, 0.1), detune: 0 });
    this.noiseBurst(bus, at, 0.3, 400, 120, 0.1, "lowpass");
  }

  /** The owl on the latest-drink card. */
  private hoot(bus: AudioNode, at: number, pitch = 1) {
    const f = vary(430 * pitch, 0.05);
    this.osc(bus, at, f, 0.22, { gain: 0.1, to: f * 0.92, attack: 0.04 });
    this.osc(bus, at + 0.3, f * 0.92, 0.4, { gain: 0.1, to: f * 0.78, attack: 0.05 });
  }

  private drumroll(bus: AudioNode, at: number, dur: number) {
    for (let x = 0; x < dur; x += vary(0.035, 0.2)) this.noiseBurst(bus, at + x, 0.05, 2000, 1500, 0.02 + (x / dur) * 0.05);
  }

  /** The summary: up the chord to a held one, home. */
  private fanfare(bus: AudioNode, at: number, chord: number[]) {
    [0, 1, 2, 3].forEach((k, i) => this.pluck(bus, at + i * 0.11, tone(chord, k, 0), 0.07));
    this.strum(bus, at + 0.45, chord, 1.6);
    this.pad(bus, at + 0.45, chord, 2.4, 0.03);
    this.arpeggio(bus, at + 0.55, chord, [3, 4, 5], 0.08, 1);
  }
}
