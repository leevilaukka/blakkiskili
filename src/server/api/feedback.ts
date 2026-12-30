// Problems and ideas from the website's settings (src/services/feedback.ts), and how to reach the
// maintainer directly, for what can't wait or concerns someone's own data.

import type { SiteContact } from "../../../shared/api.ts";
import { feedbackNotice } from "../../bot/admin.ts";
import { fail, json } from "../http.ts";
import { feedbackRequest } from "../schemas.ts";
import type { Api, Routes } from "./context.ts";
import { limitByIp, open, user } from "./guards.ts";

/** A message of 1,000 characters may take 4 bytes each. */
const BODY_MAX = 8 * 1024;

export function feedbackRoutes({ services, opts }: Api): Routes {
  return {
    // Asked when the popup opens, not in /api/config: that is written into every page, where
    // address collectors would find the email.
    "/api/contact": {
      GET: open(limitByIp("api", "contact:")(() => json((opts.contact ?? { email: null, telegram: null }) satisfies SiteContact))),
    },

    "/api/feedback": {
      POST: user(async (c) => {
        const data = await c.parse(feedbackRequest, BODY_MAX);
        if (!data) return fail(400, "bad_request");
        const r = services.feedback.send(c.user.id, data.kind, data.message, data.details);
        if (!r.ok) {
          if (r.reason === "restricted") return fail(403, "reports_restricted");
          return r.reason === "invalid" ? fail(422, "invalid_feedback") : fail(429, "too_many_reports");
        }
        void opts.notifyAdmins?.(feedbackNotice(data.kind, opts.origin));
        return json({ ok: true });
      }),
    },
  };
}
