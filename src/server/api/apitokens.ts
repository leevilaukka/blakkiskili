// The account's personal API tokens, for Settings (services/apitokens.ts). What they open is v1.ts.

import { cleanTokenName } from "../../services/apitokens.ts";
import { fail, json } from "../http.ts";
import { createApiTokenRequest } from "../schemas.ts";
import type { Api, Routes } from "./context.ts";
import { confirmed, limitByAccount, user } from "./guards.ts";

export function apiTokenRoutes({ services }: Api): Routes {
  const { apiTokens } = services;
  return {
    "/api/account/tokens": {
      GET: user((c) => json({ tokens: apiTokens.list(c.user.id) })),

      // Confirmed, as it goes on opening the account's data long after a stolen session has ended.
      POST: user(confirmed(limitByAccount("loginChange")(async (c) => {
        const data = await c.parse(createApiTokenRequest);
        if (!data) return fail(400, "bad_request");
        const name = cleanTokenName(data.name);
        if (!name) return fail(422, "invalid_name");
        const created = apiTokens.create(c.user.id, name, data.days, data.canLog);
        return created === "limit" ? fail(409, "too_many_tokens") : json(created, 201);
      }))),
    },

    "/api/account/tokens/:ref": {
      DELETE: user((c) => {
        const ref = c.param("ref", /^[0-9a-f]{16}$/);
        return ref && apiTokens.revoke(c.user.id, ref) ? json({ ok: true }) : fail(404, "not_found");
      }),
    },
  };
}
