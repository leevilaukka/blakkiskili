---
paths:
  - "src/services/restrictions.ts"
  - "src/bot/restricted.ts"
  - "src/bot/ratelimit.ts"
  - "src/server/api/admin.ts"
  - "src/services/adminactions.ts"
  - "src/bot/adminnotice.ts"
  - "src/server/api/guards.ts"
  - "web/src/lib/components/layout/Suspended.svelte"
  - "web/src/routes/admin/**"
  - "web/src/lib/components/pages/AdminRestrictions.svelte"
  - "test/restrictions.test.ts"
  - "test/alerts.test.ts"
---

# Restrictions and suspensions

`src/services/restrictions.ts`, table `account_restrictions`.

- Admins restrict an account on `/admin` (`/api/admin/accounts/*`, accounts named by an HMAC ref; found by Telegram id or `discord:<id>`; admins can't be restricted; the person is told with `messageAccount`).
- Scope `all` suspends: the bots' middleware (`index.ts`, Discord's `handle()`) answer `suspendedView` except for `SUSPENSION_EXEMPT_COMMANDS`/`_NODES` in `src/bot/restricted.ts` (data export, help and privacy, `/poistu`, deleting the account), and the website's `user` guard answers 403 `suspended` except for `whileSuspended` handlers (`/api/me`, exports, sign-out, deleting the account; the site shows `Suspended.svelte`).
- Keep those exits open: a suspended person must always be able to get and delete their data.
- Scopes `products` and `reports` are enforced in `CustomProducts.save`/`report`, `reports` also in `Feedback.send` (and checked at the start of the bot's flows).
- No reason is stored; ended rows are pruned; the privacy text says so.
- **Every use of an admin's rights is told to all admins** (`services.adminActions.record` → `src/bot/adminnotice.ts`): who and what, never whose account. Record a new admin action the same way; `CustomProducts` does it itself for someone else's product, from the bots too. Lookups are told found or not, and limited (`limits.adminFind`).
- Repeat floods get an automatic, in-memory cooldown in the bots' `RateLimiter` (`BOT_ESCALATION`).
