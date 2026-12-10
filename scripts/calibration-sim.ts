// Simulates the personal model (src/lib/calibration.ts fitPersonalModel) on made-up people, to
// choose its settings: each person has their own dose factor and burn rate, each evening varies
// around them (food, pace), and readings have device noise. A person fitted on a few evenings is
// then tested on ten new ones. Run: bun scripts/calibration-sim.ts [evenings…]
//
// Reported per setting, for people whose model gets offered:
//   offered  share of people the model is offered to
//   gain     mean change of the absolute error on new evenings (‰), own model vs default; negative is better
//   harm     share of those offered whose new-evening error is worse than the default's
//   under    mean of (own − default) estimate on new evenings (‰); negative means lower estimates

import { drinksBefore, estimateWith, type PersonalParams } from "../src/lib/bac.ts";
import { DEFAULT_TUNING, fitPersonalModel, type FitSample, type FitTuning } from "../src/lib/calibration.ts";
import { METABOLISM_RATE } from "../src/lib/units.ts";

const H = 3_600_000;
const D = 24 * H;
const body = { weight: 80, height: 180, gender: "mies" as const };
const NOISE = 0.05; // ‰, the device
const EVENING_DOSE_SD = 0.12; // log scale: how differently drinks act from one evening to the next
const EVENING_BURN_SD = 0.06;

let seed = 1;
const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const gauss = () => Math.sqrt(-2 * Math.log(rnd())) * Math.cos(2 * Math.PI * rnd());

function evening(start: number, truth: PersonalParams) {
  const n = 3 + Math.floor(rnd() * 4);
  const drinks = Array.from({ length: n }, (_, i) => ({ alcoholMg: 12000 + rnd() * 6000, createdAt: start + i * (0.5 + rnd() * 0.5) * H }));
  const last = drinks.at(-1)!.createdAt;
  const today = {
    doseFactor: truth.doseFactor * Math.exp(EVENING_DOSE_SD * gauss()),
    eliminationRate: truth.eliminationRate * Math.exp(EVENING_BURN_SD * gauss()),
  };
  const samples: FitSample[] = [];
  for (let j = 0, k = 2 + Math.floor(rnd() * 2); j < k; j++) {
    const at = last + (0.75 + j * (0.5 + rnd())) * H;
    const before = drinks.filter((d) => d.createdAt < at);
    if (estimateWith(body, before, at, null).permilles < 0.1) continue;
    const v = Math.max(0, estimateWith(body, before, at, today).permilles + NOISE * gauss());
    samples.push({ body, drinks: before, at, measured: Math.round(v * 100) / 100, session: start });
  }
  return samples;
}

const evenings = (truth: PersonalParams, n: number, offset = 0) => Array.from({ length: n }, (_, e) => evening(offset + e * 3 * D, truth)).flat();

function compare(samples: FitSample[], params: PersonalParams) {
  let gain = 0;
  let under = 0;
  for (const x of samples) {
    const drinks = drinksBefore(x.drinks, x.at, 3 * D);
    const d = estimateWith(body, drinks, x.at, null).permilles;
    const c = estimateWith(body, drinks, x.at, params).permilles;
    gain += Math.abs(c - x.measured) - Math.abs(d - x.measured);
    under += c - d;
  }
  return { gain: gain / samples.length, under: under / samples.length };
}

/** `anyway`: used whether or not it passed the check ("use anyway"). */
function run(tuning: Partial<FitTuning>, nEvenings: number, people = 300, anyway = false) {
  seed = 42; // the same people for every setting
  let offered = 0, gain = 0, harm = 0, under = 0, done = 0;
  while (done < people) {
    const truth = { doseFactor: Math.exp(0.15 * gauss()), eliminationRate: Math.min(0.25, Math.max(0.1, METABOLISM_RATE + 0.025 * gauss())) };
    const train = evenings(truth, nEvenings);
    if (train.length < (anyway ? 2 : 5) || new Set(train.map((s) => s.session)).size < nEvenings) continue;
    done++;
    const fit = fitPersonalModel(train, tuning);
    const fresh = evenings(truth, 10, 100 * D);
    if (!fit.better && !anyway) continue;
    offered++;
    const r = compare(fresh, fit.params);
    gain += r.gain;
    under += r.under;
    if (r.gain > 0) harm++;
  }
  const f = (x: number) => (offered ? x / offered : 0).toFixed(3).padStart(6);
  return `offered ${((offered / people) * 100).toFixed(0).padStart(3)} %  gain ${f(gain)}‰  harm ${((offered ? harm / offered : 0) * 100).toFixed(0).padStart(3)} %  under ${f(under)}‰`;
}

const SETTINGS: [string, Partial<FitTuning>][] = [
  ["current", {}],
  ["evening = 1 reading", { eveningWeight: 1 }],
  ["evening = 1, stronger prior", { eveningWeight: 1, doseSd: 0.1, burnSd: 0.02 }],
  ["evening = 1, sd 0.12", { eveningWeight: 1, readingSd: 0.12 }],
  ["evening = 1, sd 0.12, gate 0.02‰", { eveningWeight: 1, readingSd: 0.12, minImprovementAbs: 0.02 }],
  ["evening = 1, prior, gate 15 % + 0.02‰", { eveningWeight: 1, doseSd: 0.1, burnSd: 0.02, minImprovement: 0.15, minImprovementAbs: 0.02 }],
];

const counts = process.argv.slice(2).map(Number);
for (const n of counts.length ? counts : [2, 3, 5]) {
  console.log(`\n${n} evenings`);
  for (const [name, t] of SETTINGS) console.log(`  ${name.padEnd(40)} ${run(t, n)}`);
}
console.log("\nUsed anyway (everyone, whether or not it passed the check)");
for (const n of [1, 2]) console.log(`  ${`${n} evening${n === 1 ? "" : "s"}, defaults`.padEnd(40)} ${run({}, n, 300, true)}`);
console.log(`\nDefaults: ${JSON.stringify(DEFAULT_TUNING)}`);
