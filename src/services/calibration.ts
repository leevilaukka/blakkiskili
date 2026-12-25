// Calibrate: an account's breathalyzer measurements and how the estimates compare with them.
// Private to the account. The comparisons are worked out when asked (src/lib/calibration.ts),
// from the drinks logged before each measurement and the body data stored with it, by every
// algorithm in src/lib/bac.ts.
//
// The personal model: an account may choose to have its estimates made with its own model
// (users.bac_model), fitted from its readings against the default algorithm (fitPersonalModel in
// src/lib/calibration.ts). Chosen "anyway" (users.bac_model_trial), it is used as soon as there is
// a fit at all, before it is ready. What is in force is the account's history in bac_model_history
// (services/bacmodel.ts): a new segment starts whenever the parameters in force change, so a
// change applies only to estimates from then on. Parameters are in force only while the model is
// chosen and the fit is ready (enough readings, and better than the default on evenings left out),
// otherwise the default model is. Refitted after any change to the account (readings here; drinks
// and body data through the bus, whose listener runs before the website's views, which subscribe
// later).

import type { BodyProfile, DrinkSample, Gender } from "../lib/alcomath.ts";
import { ALGORITHMS, DEFAULT_ALGORITHM, DEFAULT_PARAMS, PERSONAL_MODEL, type PersonalParams } from "../lib/bac.ts";
import {
  BREATH_RATIO,
  comparisonBy,
  compare,
  errorStats,
  BURN_RANGE,
  DOSE_RANGE,
  fitPersonalModel,
  isFittable,
  MAX_FIT_SAMPLES,
  MIN_FIT_ESTIMATE,
  MIN_FIT_MINUTES_AFTER_DRINK,
  MIN_FIT_SAMPLES,
  MIN_FIT_SESSIONS,
  MIN_IMPROVEMENT,
  MIN_IMPROVEMENT_ABS,
  MIN_TRIAL_SAMPLES,
  MIN_STATS_SAMPLE,
  sessionAt,
  toPermille,
  type BacUnit,
  type FitSample,
  type PersonalFit,
  type ObservationInput,
} from "../lib/calibration.ts";
import type { BacModelChoice, CalibrationSummary, ObservationItem, PersonalModelView } from "../../shared/api.ts";
import { modelHistory, startSegment } from "./bacmodel.ts";
import { ChangeBus } from "./changebus.ts";
import { readWindows, type DrinkWindow } from "./drinkwindows.ts";
import { SESSION_GAP_MS } from "./drinks.ts";
import { openBody, sealBody } from "../db/body.ts";
import type { Deps } from "./index.ts";

/** Most measurements one account keeps. */
export const MAX_OBSERVATIONS = 1000;

export interface Observation {
  id: number;
  measuredAt: number;
  value: number;
  unit: BacUnit;
  breathRatio: number | null;
  permille: number;
  deviceMaker: string | null;
  deviceModel: string | null;
  notes: string | null;
  body: BodyProfile;
  createdAt: number;
  updatedAt: number;
}

interface Row {
  id: number;
  measured_at: number;
  value: number;
  unit: BacUnit;
  breath_ratio: number | null;
  permille: number;
  device_maker: string | null;
  device_model: string | null;
  notes_enc: string | null;
  /** Body data when added, encrypted (src/db/body.ts). */
  body_enc: string;
  created_at: number;
  updated_at: number;
}

const WINDOW_MS = Math.max(...ALGORITHMS.map((a) => a.windowMs));

/** The drinks any algorithm may use for a measurement at `at`: those before it, within WINDOW_MS. */
const windowBefore = (at: number): DrinkWindow => ({ from: at - WINDOW_MS + 1, to: at });

/** How many readings the fit evaluates at a time, newest first: usually the first ones hold all it uses (MAX_FIT_SAMPLES). */
const FIT_BATCH = 2 * MAX_FIT_SAMPLES;
/** Accounts whose latest fit is remembered (see fitOf). */
const MAX_KEPT_FITS = 500;

/** A measurement's comparisons and session, with the drinks they were worked out from. */
interface Evaluated {
  item: ObservationItem;
  drinks: DrinkSample[];
}

/** The personal model's fit over an account's readings; `fit` null below the minimums. */
interface ModelFit {
  samples: number;
  sessions: number;
  /** Null below MIN_TRIAL_SAMPLES usable readings. */
  fit: PersonalFit | null;
  /** Enough readings and evenings, and better than the default on held-out evenings. */
  ready: boolean;
}

export class Calibration {
  /** Each account's latest fit, by a hash of the readings and drinks it was made from (fitOf). */
  private readonly fits = new Map<string, { of: string; fit: PersonalFit }>();

  constructor(
    private readonly deps: Deps,
    private readonly bus = new ChangeBus(),
  ) {
    // Drinks, body data or readings changed: the factor in use may change with them.
    bus.subscribe((change) => {
      if (change.accountId) this.refresh(change.accountId);
    });
  }

  private toObservation = (r: Row): Observation => ({
    id: r.id,
    measuredAt: r.measured_at,
    value: r.value,
    unit: r.unit,
    breathRatio: r.breath_ratio,
    permille: r.permille,
    deviceMaker: r.device_maker,
    deviceModel: r.device_model,
    notes: r.notes_enc === null ? null : this.deps.crypto.decrypt(r.notes_enc),
    body: openBody(this.deps.crypto, r.body_enc),
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  });

  /** The reading in ‰ and the ratio it was converted with (mg/l only). */
  private converted(input: ObservationInput) {
    const breathRatio = input.unit === "mg_l" ? BREATH_RATIO : null;
    return { breathRatio, permille: Math.round(toPermille(input.value, input.unit, breathRatio ?? undefined) * 1000) / 1000 };
  }

  count(userId: string): number {
    return (this.deps.db.query("SELECT count(*) AS n FROM calibration_observations WHERE user_id = ?").get(userId) as { n: number }).n;
  }

  /** Newest first. */
  list(userId: string): Observation[] {
    return (
      this.deps.db
        .query("SELECT * FROM calibration_observations WHERE user_id = ? ORDER BY measured_at DESC, id DESC")
        .all(userId) as Row[]
    ).map(this.toObservation);
  }

  get(userId: string, id: number): Observation | null {
    const row = this.deps.db.query("SELECT * FROM calibration_observations WHERE user_id = ? AND id = ?").get(userId, id) as Row | null;
    return row ? this.toObservation(row) : null;
  }

  /** Adds a measurement, with `body` (the account's body data now) kept for its comparisons. "full" at MAX_OBSERVATIONS. */
  add(userId: string, body: BodyProfile, input: ObservationInput): Observation | "full" {
    const result = this.deps.db.transaction(() => {
      if (this.count(userId) >= MAX_OBSERVATIONS) return "full" as const;
      const now = this.deps.now();
      const { breathRatio, permille } = this.converted(input);
      const row = this.deps.db
        .query(
          `INSERT INTO calibration_observations
             (user_id, measured_at, value, unit, breath_ratio, permille, device_maker, device_model, notes_enc, body_enc, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING *`,
        )
        .get(
          userId,
          input.measuredAt,
          input.value,
          input.unit,
          breathRatio,
          permille,
          input.deviceMaker,
          input.deviceModel,
          input.notes === null ? null : this.deps.crypto.encrypt(input.notes),
          sealBody(this.deps.crypto, body),
          now,
          now,
        ) as Row;
      return this.toObservation(row);
    })();
    if (result !== "full") this.changed(userId);
    return result;
  }

  /** Replaces what was entered; the body data stays as it was when the measurement was added. Null if it isn't the account's. */
  update(userId: string, id: number, input: ObservationInput): Observation | null {
    const { breathRatio, permille } = this.converted(input);
    const row = this.deps.db
      .query(
        `UPDATE calibration_observations
         SET measured_at = ?, value = ?, unit = ?, breath_ratio = ?, permille = ?, device_maker = ?, device_model = ?, notes_enc = ?, updated_at = ?
         WHERE user_id = ? AND id = ? RETURNING *`,
      )
      .get(
        input.measuredAt,
        input.value,
        input.unit,
        breathRatio,
        permille,
        input.deviceMaker,
        input.deviceModel,
        input.notes === null ? null : this.deps.crypto.encrypt(input.notes),
        this.deps.now(),
        userId,
        id,
      ) as Row | null;
    if (row) this.changed(userId);
    return row ? this.toObservation(row) : null;
  }

  /** False if it doesn't exist or belongs to someone else. */
  delete(userId: string, id: number): boolean {
    const deleted = this.deps.db.query("DELETE FROM calibration_observations WHERE user_id = ? AND id = ?").run(userId, id).changes > 0;
    if (deleted) this.changed(userId);
    return deleted;
  }

  /** Deletes all of the account's measurements; returns how many there were. */
  deleteAll(userId: string): number {
    const n = this.deps.db.query("DELETE FROM calibration_observations WHERE user_id = ?").run(userId).changes;
    if (n) this.changed(userId);
    return n;
  }

  /** Measurements with their comparisons (every algorithm, the default first) and sessions; their drinks are read in one query. */
  private evaluateAll(userId: string, observations: readonly Observation[]): Evaluated[] {
    const drinksIn = readWindows(this.deps.db, userId, observations.map((o) => windowBefore(o.measuredAt)));
    return observations.map((o) => {
      const drinks = drinksIn(windowBefore(o.measuredAt));
      const comparisons = ALGORITHMS.map((a) => compare(a, o.body, drinks, o.measuredAt, o.permille));
      const estimate = comparisonBy(comparisons, DEFAULT_ALGORITHM)?.estimate ?? null;
      return { item: { ...o, session: sessionAt(drinks, o.measuredAt, SESSION_GAP_MS, estimate), comparisons }, drinks };
    });
  }

  /** A measurement with its comparisons (every algorithm, the default first) and its session. */
  evaluate(userId: string, o: Observation): ObservationItem {
    return this.evaluateAll(userId, [o])[0]!.item;
  }

  /** The account's measurements, evaluated, newest first. */
  items(userId: string): ObservationItem[] {
    return this.evaluateAll(userId, this.list(userId)).map((e) => e.item);
  }

  /** `items` and `model` together, with the measurements evaluated once for both. */
  overview(userId: string): { items: ObservationItem[]; model: PersonalModelView } {
    const evaluated = this.evaluateAll(userId, this.list(userId));
    return { items: evaluated.map((e) => e.item), model: this.modelView(userId, this.fit(userId, evaluated)) };
  }

  // ---------- the personal model ----------

  /** The account's measurements, evaluated, newest first, FIT_BATCH at a time as they are asked for. */
  private *newestFirst(userId: string): Generator<Evaluated> {
    for (let offset = 0; ; offset += FIT_BATCH) {
      const rows = this.deps.db
        .query("SELECT * FROM calibration_observations WHERE user_id = ? ORDER BY measured_at DESC, id DESC LIMIT ? OFFSET ?")
        .all(userId, FIT_BATCH, offset) as Row[];
      yield* this.evaluateAll(userId, rows.map(this.toObservation));
      if (rows.length < FIT_BATCH) return;
    }
  }

  /** The usable readings (newest MAX_FIT_SAMPLES) and the model fitted to them, if there are enough. */
  private fit(userId: string, evaluated: Iterable<Evaluated> = this.newestFirst(userId)): ModelFit {
    const samples: FitSample[] = [];
    for (const { item, drinks } of evaluated) {
      const c = comparisonBy(item.comparisons, DEFAULT_ALGORITHM)!;
      if (!item.session || !isFittable(c, drinks, item.measuredAt)) continue;
      samples.push({ body: item.body, drinks, at: item.measuredAt, measured: item.permille, session: item.session.start });
      if (samples.length >= MAX_FIT_SAMPLES) break;
    }
    const sessions = new Set(samples.map((s) => s.session)).size;
    const fit = samples.length >= MIN_TRIAL_SAMPLES ? this.fitOf(userId, samples) : null;
    const ready = fit !== null && fit.better && samples.length >= MIN_FIT_SAMPLES && sessions >= MIN_FIT_SESSIONS;
    return { samples: samples.length, sessions, fit, ready };
  }

  /**
   * fitPersonalModel, or the account's latest one when nothing it was made from has changed: the
   * fit is asked for after every drink of someone using their own model, and a drink logged now is
   * after every reading, so it is nearly always the same one. Searching for it is what costs.
   */
  private fitOf(userId: string, samples: readonly FitSample[]): PersonalFit {
    const of = new Bun.CryptoHasher("sha256").update(JSON.stringify(samples)).digest("hex");
    const kept = this.fits.get(userId);
    const fit = kept?.of === of ? kept.fit : fitPersonalModel(samples);
    this.fits.delete(userId); // set again as the latest used: the first ones go when there are too many
    this.fits.set(userId, { of, fit });
    if (this.fits.size > MAX_KEPT_FITS) this.fits.delete(this.fits.keys().next().value!);
    return fit;
  }

  private choice(userId: string): { choice: BacModelChoice; trial: boolean } | null {
    const row = this.deps.db.query("SELECT bac_model, bac_model_trial FROM users WHERE id = ?").get(userId) as {
      bac_model: BacModelChoice;
      bac_model_trial: number;
    } | null;
    return row ? { choice: row.bac_model, trial: row.bac_model_trial === 1 } : null;
  }

  /** The segment in force now (the last one), if the account has any. */
  private current(userId: string) {
    return modelHistory(this.deps.db, userId).at(-1) ?? null;
  }

  /**
   * Brings the model in force in step with the readings and the choice: if the parameters that
   * should be in force differ from those that are, a new segment starts now. True if it did.
   * Fits only for accounts that chose their own model.
   */
  refresh(userId: string): boolean {
    const chosen = this.choice(userId);
    if (chosen === null) {
      this.fits.delete(userId); // the account was deleted
      return false;
    }
    const current = this.current(userId);
    if (chosen.choice === "default" && (current === null || current.params === null)) return false;
    let params: PersonalParams | null = null;
    if (chosen.choice === "calibrated") {
      const { fit, ready } = this.fit(userId);
      params = fit && (ready || chosen.trial) ? fit.params : null;
    }
    const now = current?.params ?? null;
    if (params === null ? now === null : now !== null && now.doseFactor === params.doseFactor && now.eliminationRate === params.eliminationRate) return false;
    startSegment(this.deps.db, userId, this.deps.now(), params, PERSONAL_MODEL.version);
    return true;
  }

  /** After a change to the readings: refit, and tell the live views if the estimates changed. */
  private changed(userId: string) {
    if (this.refresh(userId)) this.bus.emit({ accountId: userId });
  }

  /** What the account's own model would be, and whether it is in use. */
  model(userId: string): PersonalModelView {
    return this.modelView(userId, this.fit(userId));
  }

  private modelView(userId: string, { samples, sessions, fit, ready }: ModelFit): PersonalModelView {
    const { choice, trial } = this.choice(userId) ?? { choice: "default" as const, trial: false };
    const current = this.current(userId);
    const base = DEFAULT_ALGORITHM;
    const enough = samples >= MIN_FIT_SAMPLES && sessions >= MIN_FIT_SESSIONS;
    return {
      base: { id: base.id, version: base.version, name: base.name },
      model: { ...PERSONAL_MODEL },
      choice,
      trial: choice === "calibrated" && trial,
      status: ready ? "ready" : enough && fit?.cv ? "no_better" : "need_more",
      canTry: fit !== null,
      fitted: fit ? { ...fit.params } : null,
      bound: fit?.bound ?? null,
      inUse: current?.params ? { ...current.params, since: current.from } : null,
      defaults: { ...DEFAULT_PARAMS },
      ranges: { doseFactor: [DOSE_RANGE.min, DOSE_RANGE.max], eliminationRate: [BURN_RANGE.min, BURN_RANGE.max] },
      samples,
      sessions,
      minSamples: MIN_FIT_SAMPLES,
      minSessions: MIN_FIT_SESSIONS,
      minEstimate: MIN_FIT_ESTIMATE,
      minTrialSamples: MIN_TRIAL_SAMPLES,
      minMinutesAfterDrink: MIN_FIT_MINUTES_AFTER_DRINK,
      cv: fit?.cv ? { ...fit.cv } : null,
      minImprovement: MIN_IMPROVEMENT,
      minImprovementAbs: MIN_IMPROVEMENT_ABS,
    };
  }

  /**
   * Chooses the model for the account's estimates from now on. `anyway`: use the own model before
   * it is ready, as soon as there is a fit (MIN_TRIAL_SAMPLES usable readings). "not_ready": the
   * own model was chosen while it isn't ready (or, anyway, without a fit); nothing changes.
   * Choosing the default always works.
   */
  setModel(userId: string, choice: BacModelChoice, anyway = false): "ok" | "not_ready" {
    if (choice === "calibrated") {
      const { fit, ready } = this.fit(userId);
      if (!(ready || (anyway && fit))) return "not_ready";
    }
    const trial = choice === "calibrated" && anyway ? 1 : 0;
    this.deps.db.query("UPDATE users SET bac_model = ?, bac_model_trial = ? WHERE id = ?").run(choice, trial, userId);
    this.refresh(userId);
    this.bus.emit({ accountId: userId });
    return "ok";
  }

  /** Totals and error statistics of the default algorithm over evaluated measurements. */
  summary(items: readonly ObservationItem[], minSample = MIN_STATS_SAMPLE): CalibrationSummary {
    const a = DEFAULT_ALGORITHM;
    const comparable = items
      .map((i) => comparisonBy(i.comparisons, a))
      .filter((c) => c?.status === "ok" && c.difference !== null) as { difference: number; phase: "absorption" | "elimination" | null }[];
    const diffs = (phase?: "absorption" | "elimination") => comparable.filter((c) => !phase || c.phase === phase).map((c) => c.difference);
    return {
      algorithm: { id: a.id, version: a.version, name: a.name },
      observations: items.length,
      comparable: comparable.length,
      sessions: new Set(items.flatMap((i) => (i.session ? [i.session.start] : []))).size,
      all: errorStats(diffs(), minSample),
      absorption: errorStats(diffs("absorption"), minSample),
      elimination: errorStats(diffs("elimination"), minSample),
      minSample,
    };
  }
}
