---
paths:
  - "src/services/groups.ts"
  - "src/services/screens.ts"
  - "src/server/groupjoin.ts"
  - "src/server/groupadmins.ts"
  - "src/server/boards.ts"
  - "src/server/api/groups.ts"
  - "src/server/api/screens.ts"
  - "src/bot/groupmembers.ts"
  - "src/bot/moro.ts"
  - "web/src/routes/groups/**"
  - "web/src/routes/liity/**"
  - "web/src/routes/jam/**"
  - "web/src/routes/join/**"
  - "web/src/routes/screen/**"
  - "web/src/lib/qr.ts"
  - "web/src/lib/components/QrCode.svelte"
  - "web/src/lib/components/JamBig.svelte"
  - "web/src/lib/components/JamPoster.svelte"
  - "test/qr.test.ts"
  - "test/groups.test.ts"
  - "test/groupsapi.test.ts"
  - "test/jams.test.ts"
---

# Groups, roles, pikakutsu, screens

## Web group roles

`group_members.role`, `GroupRole` in `shared/api.ts`, `canManage`/`canInvite` in `src/services/groups.ts`.

- The owner (`ownerOf`: the creator while a member, else the earliest admin, else the earliest member; leaving clears `owner_id`) does everything and alone appoints admins and deletes the group.
- An admin renames, removes members and inviters (not the owner or other admins), makes members inviters and back, ends any jam and stops any screen link.
- An inviter starts jams and makes screen links (`canMakeScreens`: in Telegram and Discord groups any member makes them).
- `PATCH`/`DELETE /api/groups/:group/members/:member`. Every member sees everyone's role. Losing the right to invite ends the jam one started and revokes one's screen links (`setRole`).
- Telegram and Discord groups have only members.
- The privacy text (website part) says who can do what; keep it in step.

## Pikakutsu ("jam" in code)

`group_jams`, `Groups.startJam`…, routes in `src/server/api/groups.ts`, page `/liity/<code>` (the code in the path on purpose so link previews can show the group; `/liity#k=` and `/jam#j=` only redirect old links).

- A web group's join link of an evening: the owner, an admin or an inviter starts one (one per group, 30 min to 7 days).
- Those who may invite can show it again (code kept encrypted besides the hash; other members are never sent it, as they could pass it on).
- The starter, owner or an admin ends it, and members who joined stay.
- Anyone with the link sees a preview (`POST /api/jam/preview`; a starter hidden on screens isn't named).
- Joining always needs an account (signed out: sign in or sign up, then back to `/jam`; a local account is moved online on the way).
- The old owner-only invite links (`group_invites`, `/join`) still redeem but the site no longer makes them.

## Joining a Telegram or Discord group from the website

`src/server/groupjoin.ts`, `GET`/`POST /api/groups/:group/join`. The group page calls the GET when a non-member opens it, which is where a screen's QR code leads, and the button calls the POST.

- For an existing Telegram or Discord group whose chat or server is known (`rememberChat`, `guild_enc`), `GroupJoin.check` asks the platform about the account's own login (`getChatMember`, `WebAppOptions.discordMember` = `DiscordApi.guildMember`).
- The GET adds nobody and shows the group's name only on "in"; the POST re-checks and adds, as `/moro` does. "Unknown" never adds.
- Every answer but "in" is the same 404 as for a group that doesn't exist (web groups, chats the bot hasn't seen, not in the chat, no login on that platform): nothing about the group shows before the platform confirms the person is in it, and so is "couldn't ask" (Telegram or Discord down).
- The card shows the group's picture too: `/api/groups/:group/photo` also accepts an account `GroupJoin.confirmedIn` says the platform confirmed in the last 5 minutes (in memory, set by `check`; no extra platform call).
- It creates no groups. Both rate limited by `limits.join`. Keep the privacy text (website part) in step.

## QR codes

- `#lib/components/QrCode.svelte` draws every code (`#lib/qr.ts`): dark red, joined round modules (the user's choice, 2026-12-24). `goat` puts the goat in the middle, with error correction Q: the pikakutsu's card, big view and poster. The event screen's and the receiver's go without it: they are small and read from afar. `plain` (black squares) only on a transparent overlay. `test/qr.test.ts` decodes the drawn code: run it after changing the shapes, colours or the goat's size.
- *Näytä isona* is `JamBig.svelte` (a dialog over the window, the display kept awake), *Tulosta* `JamPoster.svelte`: an A4 page mounted into `<body>` only for printing (the print rules at the end of `app.css`), with the invite's end as a date. Not in the Mini App, whose webviews can't print.

## Reading an invite's QR code

- The join card on `/groups` reads a pikakutsu's or a screen's QR code: `#lib/components/CodeReader.svelte` (camera or photo, decoded in the browser, shared with the barcode reader, `products-barcodes.md`), or Telegram's own reader in the Mini App.
- A read code and a pasted link both go through `invitePathFromUrl` (`src/lib/sharetarget.ts`): only invites and group pages open, never another page of the site (a sign-in link, say). Another code keeps the camera open and says so.

## Membership follows Telegram

`src/bot/groupmembers.ts`: imported `groups.csv` memberships are adopted only after `getChatMember` confirms the person is in the chat (the file proves only who uploaded it), and `left_chat_member` messages and `chat_member` updates (admin bots only; it's in `ALLOWED_UPDATES`) remove leavers. Discord servers check members their own way (`discord.md`).

## Screen links

- The event screen has the site's look in a scope of its own (`data-screen` on `<html>`, as `data-cast` in `cast.md`): red top, the chart and the board each on a card. `bg=transparent` (an OBS overlay) never gets it (`bare` in `routes/screen`): no red, cards or `card` line colours, so people's overlays stay as they were.
- Screen links are credentials their creator holds: when a membership ends (`Groups.leave`, `leaveGroup`) the leaver's links of that group are revoked, and so is a jam they started.
- On screens every line has its own handle (`screenRef` in `src/server/boards.ts`), never `memberRef`, which members see next to names on the group page: nothing about a "Nimetön n" line (its id, its colour, which is a public hash of its key, or its number's order) may be derivable from that.
- Telegram group admins (`src/server/groupadmins.ts`: `getChatAdministrators`, needs the group's recorded chat id, answers cached 5 min) may stop any of their group's screen links, as a web group's owner may. Not to be confused with site admins (`website-auth.md`).
