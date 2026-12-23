---
paths:
  - "src/server/oidc.ts"
  - "src/server/authflows.ts"
  - "src/server/api/auth.ts"
  - "src/server/api/logins.ts"
  - "src/server/api/passkeys.ts"
  - "src/server/api/admin.ts"
  - "src/server/api/me.ts"
  - "src/services/websessions.ts"
  - "src/services/identities.ts"
  - "src/services/passkeys.ts"
  - "src/services/accounts.ts"
  - "web/src/routes/login/**"
  - "web/src/routes/signup/**"
  - "web/src/routes/admin/**"
  - "web/src/lib/logins.ts"
  - "test/logins.test.ts"
  - "test/identities.test.ts"
---

# Website: sign-in, sessions, admin

- Sign-in is `/web` (single-use link, token in the URL fragment) or a redirect to Telegram's login page (oauth.telegram.org, back to `/login#tgAuthResult=…`; not the widget script, whose `eval` the CSP forbids). The Mini App's sign-in is in `telegram-miniapp.md`, the Activity's in `discord-activity.md`.
- Sessions are in `src/services/websessions.ts` (token hashes only).
- Discord, Google, Microsoft, GitHub and passkeys are optional sign-in methods, each on only when configured (`Config.auth`, from `DISCORD_CLIENT_*`, `GOOGLE_*`, `MICROSOFT_*`, `GITHUB_*`, `PASSKEYS`). `Api.auth.providers` is the one list the login page (`Config.loginProviders`), the routes (unconfigured ones aren't registered) and the privacy text (`webPrivacyText`) follow.
- They are identities like Telegram (`google`, `microsoft`, `github`, `passkey` in `PLATFORMS`, no contact stored; Discord keeps one for the bot's DMs). OIDC is `src/server/oidc.ts` (only `sub` is used, never email); Discord and GitHub are plain OAuth (`src/server/discord.ts`, `src/server/github.ts`: no scope beyond `identify` / none, only the numeric user id is kept, the access token is dropped), routes in `src/server/api/logins.ts` and `passkeys.ts` (credentials in table `passkeys` under the account's one passkey identity), in-flight state in memory (`src/server/authflows.ts`).
- A login with no account goes to `/signup`.
- `/login` puts the method this browser last signed in with first, under "Viimeksi käytetty" (`#lib/lastlogin.ts`, localStorage only). Telegram and passkeys are known on `/login`; Discord, Google, Microsoft and GitHub are noted in sessionStorage before the redirect and taken by `/login#signedin` or a finished `/signup`. The bot's `/web` link changes nothing.
- Never link by email or merge accounts (`Identities.link`), and never let the last working login be removed.
- An account's name (`users.name_enc`) is apart from its logins' names (`identities.name_enc`). `users.name_follows` (`Profile.nameFollows`) says which chat login it is kept in step with (`Identities.setNames` renames both); null is a name the person typed (`webName`), which linking or using a login never changes. They choose in the site's Settings (`PATCH /api/me`: `nameFollows`, or `name` with `nameFollows: null`) or in the bots (nodes `amn`, `amo`). Unlinking deletes the login's names (`Identities.unlink`).
- Accounts without Telegram have no export/import.
- Admin (`/admin`, `/api/admin/*`) is decided per session by `isAdmin` (built in `app.ts`, checked by the `admin` guard): the session's Telegram identity key must be one of `ADMIN_IDS`'s and still belong to the account; `Me.admin` only shows the nav link. Not to be confused with Telegram group admins (`groups.md`).
