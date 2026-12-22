// Calibrate: breathalyzer measurements next to the estimate (services/calibration.ts), the choice
// of the account's own calibrated model, and the separate research opt-in (services/research.ts).
// Everything is the session's own account.

import { algorithmDescription, ALGORITHMS } from "../../lib/bac.ts";
import { BREATH_RATIO, parseObservation, type ObservationError } from "../../lib/calibration.ts";
import { MAX_OBSERVATIONS } from "../../services/calibration.ts";
import { RESEARCH_COLLECTING, RESEARCH_CONSENT_VERSION } from "../../services/research.ts";
import { currentLocale } from "../../i18n.ts";
import { S } from "../../strings.ts";
import type { CalibrationView, ResearchConsentView } from "../../../shared/api.ts";
import { fail, json } from "../http.ts";
import type { Api, Ctx, Routes } from "./context.ts";
import { user } from "./guards.ts";
import { confirmRequest } from "../schemas.ts";

export function calibrationRoutes({ services }: Api): Routes {
  const { calibration, research } = services;
  const now = () => services.deps.now();

  const researchView = (userId: string): ResearchConsentView => {
    const consent = research.get(userId);
    return {
      version: RESEARCH_CONSENT_VERSION,
      text: [...S.research_consent],
      consented: consent?.version === RESEARCH_CONSENT_VERSION,
      consentedVersion: consent?.version ?? null,
      consentedAt: consent?.grantedAt ?? null,
      collecting: RESEARCH_COLLECTING,
    };
  };

  const view = (userId: string): CalibrationView => {
    const observations = calibration.items(userId);
    return {
      now: now(),
      observations,
      summary: calibration.summary(observations),
      algorithms: ALGORITHMS.map((a) => ({ id: a.id, version: a.version, name: a.name, description: algorithmDescription(a, currentLocale()) })),
      breathRatio: BREATH_RATIO,
      max: MAX_OBSERVATIONS,
      research: researchView(userId),
      model: calibration.model(userId),
    };
  };

  /** The checked body of a POST or PUT, or the error response. */
  async function input(c: Ctx) {
    const data = await c.body();
    if (!data) return fail(400, "bad_request");
    const parsed = parseObservation(data, now());
    return typeof parsed === "string" ? fail(422, parsed satisfies ObservationError) : parsed;
  }

  const id = (c: Ctx) => {
    const v = c.param("id", /^\d{1,15}$/);
    return v === null ? null : Number(v);
  };

  return {
    "/api/calibration": {
      GET: user((c) => json(view(c.user.id))),

      POST: user(async (c) => {
        const parsed = await input(c);
        if (parsed instanceof Response) return parsed;
        const added = calibration.add(c.user.id, c.user, parsed);
        if (added === "full") return fail(409, "too_many_measurements");
        return json(calibration.evaluate(c.user.id, added), 201);
      }),

      // Deletes all of the account's measurements. The body must confirm. The research opt-in is separate.
      DELETE: user(async (c) => {
        if (!(await c.parse(confirmRequest))) return fail(400, "bad_request");
        return json({ ok: true, deleted: calibration.deleteAll(c.user.id) });
      }),
    },

    // Which model the account's estimates use: { model: "calibrated" | "default" }.
    "/api/calibration/model": {
      PUT: user(async (c) => {
        const data = await c.body();
        const choice = data?.model;
        const anyway = data?.anyway ?? false;
        if ((choice !== "default" && choice !== "calibrated") || typeof anyway !== "boolean") return fail(400, "bad_request");
        if (calibration.setModel(c.user.id, choice, anyway) === "not_ready") return fail(409, "calibration_not_ready");
        return json(calibration.model(c.user.id));
      }),
    },

    "/api/calibration/:id": {
      PUT: user(async (c) => {
        const observationId = id(c);
        if (observationId === null) return fail(404, "not_found");
        const parsed = await input(c);
        if (parsed instanceof Response) return parsed;
        const updated = calibration.update(c.user.id, observationId, parsed);
        return updated ? json(calibration.evaluate(c.user.id, updated)) : fail(404, "not_found");
      }),

      DELETE: user((c) => {
        const observationId = id(c);
        return observationId !== null && calibration.delete(c.user.id, observationId) ? json({ ok: true }) : fail(404, "not_found");
      }),
    },

    // The research opt-in: { consent: true, version } with the version whose text was shown, or { consent: false } to withdraw.
    "/api/research/consent": {
      GET: user((c) => json(researchView(c.user.id))),
      PUT: user(async (c) => {
        const data = await c.body();
        if (!data || typeof data.consent !== "boolean") return fail(400, "bad_request");
        if (data.consent) {
          if (typeof data.version !== "string" || !research.consent(c.user.id, data.version)) return fail(409, "consent_outdated");
        } else {
          research.withdraw(c.user.id);
        }
        return json(researchView(c.user.id));
      }),
    },
  };
}
