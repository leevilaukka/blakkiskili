// What the types of the API's routes promise (src/server/api/context.ts, guards.ts). The type check
// (`bun check`) is the test: each @ts-expect-error fails it if the mistake under it is let through.

import { expect, test } from "bun:test";
import type { Routes } from "../src/server/api/context.ts";
import { apiToken, confirmed, limitByAccount, limitByIp, open, signedIn, user, userOrVisitor, whileSuspended } from "../src/server/api/guards.ts";
import { json } from "../src/server/http.ts";

test("a route says who may call it, and its handler gets only what its guards found out", () => {
  const routes: Routes = {
    "/right": {
      GET: open(limitByIp("api")(() => json({}))),
      POST: user(whileSuspended(confirmed(limitByAccount("loginChange")((c) => json([c.user.id, c.session.accountId, c.sessionToken]))))),
      PUT: apiToken((c) => json([c.user.id, c.tokenRights.canLog])),
      PATCH: userOrVisitor(true)((c) => json(c.user?.id ?? null)),
      DELETE: signedIn((c) => json(c.session.accountId)),
    },
    "/no-access": {
      // @ts-expect-error a bare handler
      GET: () => json({}),
      // @ts-expect-error a limit isn't an answer to who may call
      POST: limitByIp("api")(() => json({})),
    },
    "/wrong-context": {
      // @ts-expect-error anyone: maybe no account
      GET: open((c) => json(c.user.id)),
      // @ts-expect-error a visitor has no account
      POST: userOrVisitor(true)((c) => json(c.user.id)),
      // @ts-expect-error a token has no session
      PUT: apiToken((c) => json(c.session.accountId)),
      // @ts-expect-error signedIn doesn't read the account
      PATCH: signedIn((c) => json(c.user.id)),
      // @ts-expect-error confirming needs a session
      DELETE: open(confirmed(() => json({}))),
    },
  };
  expect(Object.keys(routes)).toHaveLength(3);
});
