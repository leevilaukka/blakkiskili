// Sounds made in the browser with Web Audio: no files to fetch or cache, nothing sent anywhere. The
// year review (yearsound.ts) and the event screens (screensound.ts) build theirs from these parts.
//
// Browsers only start audio from a tap or a key, so `unlock()` is called from those; until then the
// context stays suspended and nothing is heard. On iPhones the ring/silent switch mutes it, as it
// does other web page sounds.

const MASTER = 0.5;

/** A pitch in semitones from middle C. */
export const hz = (semitones: number) => 261.63 * 2 ** (semitones / 12);
/** The chord's k-th note upwards (0 the root, 3 the root an octave up…), `octave` octaves up. */
export const tone = (chord: number[], k: number, octave = 1) => hz(chord[k % chord.length]! + 12 * (Math.floor(k / chord.length) + octave));
/** `x` give or take `amount` (0.1: ±10%), so no sound plays twice quite alike. */
export const vary = (x: number, amount: number) => x * (1 + (Math.random() * 2 - 1) * amount);
export const pick = <T>(list: readonly T[]): T => list[Math.floor(Math.random() * list.length)]!;

type ToneOptions = { type?: OscillatorType; gain?: number; to?: number; attack?: number; detune?: number };

export class Synth {
  protected ctx: AudioContext | null = null;
  protected master: GainNode | null = null;
  protected noise: AudioBuffer | null = null;
  /** What plays now goes through it, so that a new one silences what the last still had to play. */
  protected bus: GainNode | null = null;
  protected on = false;
  /** Told when the browser lets the sound play, or stops it. */
  onstate: (() => void) | undefined;

  get enabled(): boolean {
    return this.on;
  }

  /** From a tap or key: lets the context play (the browser allows it only then). */
  unlock() {
    if (!this.on || typeof AudioContext === "undefined") return;
    if (!this.ctx) {
      this.ctx = new AudioContext();
      this.ctx.onstatechange = () => this.onstate?.();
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

  /** On, but the browser is still waiting for a tap. */
  get blocked(): boolean {
    return this.on && this.ctx?.state !== "running";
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

  /** Quick high notes scattered: a celebration. */
  protected confetti(bus: AudioNode, at: number, chord: number[]) {
    for (let k = 0; k < 8; k++) this.bell(bus, at + Math.random() * 0.4, tone(chord, 3 + Math.floor(Math.random() * 5), 1), 0.025);
  }

  // ---------------------------------------------------------------- building blocks

  protected now(): number | null {
    if (!this.on || !this.ctx || this.ctx.state === "closed") return null;
    return this.ctx.currentTime;
  }

  protected newBus(): GainNode {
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

  protected osc(bus: AudioNode, at: number, freq: number, dur: number, { type = "sine", gain = 0.15, to, attack = 0.005, detune = 8 }: ToneOptions = {}) {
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

  protected noiseBurst(bus: AudioNode, at: number, dur: number, from: number, to: number, gain: number, type: BiquadFilterType = "bandpass") {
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

  /** Short and woody: a triangle with an octave over it. */
  protected pluck(bus: AudioNode, at: number, freq: number, gain = 0.06) {
    this.osc(bus, at, freq, vary(0.25, 0.2), { type: "triangle", gain });
    this.osc(bus, at, freq * 2, 0.1, { gain: gain * 0.4 });
  }

  /** Glassy: a sine with the inharmonic partial a struck bar has. */
  protected bell(bus: AudioNode, at: number, freq: number, gain = 0.05) {
    this.osc(bus, at, freq, vary(0.9, 0.2), { gain, attack: 0.002 });
    this.osc(bus, at, freq * 2.76, 0.25, { gain: gain * 0.35, attack: 0.002 });
  }

  protected pop(bus: AudioNode, at: number, freq: number, gain = 0.1) {
    this.osc(bus, at, freq * 1.5, 0.14, { gain, to: freq });
  }

  /** The chord's notes a few milliseconds apart, as a hand strums. */
  protected strum(bus: AudioNode, at: number, chord: number[], dur: number) {
    const ks = pick([[0, 1, 2], [1, 2, 3], [2, 3, 4]]);
    ks.forEach((k, i) => this.osc(bus, at + i * vary(0.025, 0.4), tone(chord, k, 0), dur, { type: "triangle", gain: 0.045, attack: 0.008 }));
    this.osc(bus, at, hz(chord[0]! - 12), dur, { gain: 0.05, attack: 0.01 });
  }

  /** Held notes that swell in and fade: under a quiet card. */
  protected pad(bus: AudioNode, at: number, chord: number[], dur: number, gain: number) {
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

  protected arpeggio(bus: AudioNode, at: number, chord: number[], ks: number[], step: number, octave: number) {
    ks.forEach((k, i) => this.bell(bus, at + i * step, tone(chord, k, octave), 0.035));
  }
}
