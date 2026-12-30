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
  - "web/src/lib/groups/qr.ts"
  - "web/src/lib/components/ui/QrCode.svelte"
  - "web/src/lib/components/groups/JamCard.svelte"
  - "web/src/lib/components/groups/GroupsHelp.svelte"
  - "web/src/lib/components/groups/GroupsEdit.svelte"
  - "web/src/lib/groups/groupsort.ts"
  - "web/src/lib/groups/groupfilter.ts"
  - "web/src/lib/groups/qrimage.ts"
  - "web/src/lib/components/groups/JamBig.svelte"
  - "web/src/lib/components/groups/JamPoster.svelte"
  - "web/src/lib/components/groups/JamPrint.svelte"
  - "test/qr.test.ts"
  - "src/lib/groupyear.ts"
  - "web/src/lib/components/pages/YearStory.svelte"
  - "test/groupyear.test.ts"
  - "src/lib/eventrecap.ts"
  - "web/src/lib/newyear*.ts"
  - "web/src/lib/components/screen/ScreenRemote.svelte"
  - "web/src/lib/screen/remote.ts"
  - "web/src/lib/components/screen/NewYear.svelte"
  - "web/src/lib/components/groups/EventCard.svelte"
  - "web/src/lib/components/screen/EventClosing.svelte"
  - "web/src/lib/components/groups/NightCard.svelte"
  - "web/src/lib/components/ui/FoldRow.svelte"
  - "web/src/lib/components/groups/NoteCard.svelte"
  - "web/src/lib/components/groups/NoteText.svelte"
  - "web/src/lib/groups/notemark.ts"
  - "test/notemark.test.ts"
  - "test/groupextras.test.ts"
  - "test/groups.test.ts"
  - "test/groupsapi.test.ts"
  - "test/jams.test.ts"
---

# Groups, roles, pikakutsu, screens

## The groups list (`/groups`)

- The list comes first (the user's choice, 2026-12-25): *Luo ryhmä*, *Liity* and *Lisää botti* are buttons in the page top, each opening a `Sheet`; the intro shows only without groups or an account. A sheet's errors show inside it (`CodeReader`'s `inSheet` too): toasts are under the dialog.
- Search and the platform filter (`#lib/groups/groupfilter.ts`) show from `FILTER_FROM` (6) groups, and live in the address (`?q=&kind=`), so coming back from a group keeps them and the tab opens the whole list.
- Orders are in `#lib/groups/groupsort.ts`; the server always lists newest joined first. One's own order is `group_members.position` (`PUT /api/groups/order`, `Groups.setOrder`), the same on every device, in the data export and the privacy texts, seen by nobody else. A group joined since has none and comes first. Which order is on is this browser's (`kili-groups-sort`), and without a choice one's own once there is one. "Last opened" is from `#lib/groups/recentgroups.ts`, never sent. The Ryhmät tab's hold menu fills up in the same order.
- *Muokkaa* (from two groups up, `GroupsEdit.svelte`): tick to leave several, drag the handle or use the arrow keys on it to order. Handles go while a search or filter hides groups, and only ticked groups on screen are left. Dragging draws the rows aside without moving them in the page; the drop changes the order. Leaving asks once, names every group and says what ends (invites and screen links, the creator's rights, a web group whose only member one is), then calls the ordinary leave route for each; one that fails stays in the list.

## The group's page

- What is going on comes first, tools last (the user's choice, 2026-12-25): the note and a fresh recap link, the chart, the members, then the year review's link, *Näytä ruudulla*, last night, and one list of rows. On wide screens the note's part and everything after the members share the right column.
- While a web group has one member who may invite, `JamCard` with `first` is an open card at the top (under the note), asking only how long, and *Näytä ruudulla*'s button isn't green: a new group is no use alone. Settled once a visit (`inviteFirst`), so the QR code stays on screen when the first friend joins.
- *Näytä ruudulla* is used more than the event and pikakutsut, so it keeps a card with its buttons in view; how long and which QR code are behind one line. A regular member of a web group with no screens on gets a row instead (`screenCard`).
- The rest are rows that open in place (`#lib/components/ui/FoldRow.svelte`), each saying how it stands now while closed: `EventCard`, `JamCard` (also that the group is nearly full), one's visibility on screens, the group's settings (name, leaving, deleting). Without a note, the owner and admins write one from a row there too (`NoteCard`); once written it is the card at the top. A new tool goes there as a row, not a new card.
- A finished event's recap is linked under the note for a week (`RECAP_SHOWN_MS`), after that only from the event's row.

## Web group roles

`group_members.role`, `GroupRole` in `shared/api.ts`, `canManage`/`canInvite` in `src/services/groups.ts`.

- The owner (`ownerOf`: the creator while a member, else the earliest admin, else the earliest member; leaving clears `owner_id`) does everything and alone appoints admins and deletes the group.
- An admin renames, writes the note, sets the event, removes members and inviters (not the owner or other admins), makes members inviters and back, ends any jam and stops any screen link.
- An inviter starts jams and makes screen links (`canMakeScreens`: in Telegram and Discord groups any member makes them).
- `PATCH`/`DELETE /api/groups/:group/members/:member`. Every member sees everyone's role. Losing the right to invite ends the jams one started and revokes one's screen links (`setRole`).
- Telegram and Discord groups have only members.
- *Miten ryhmät toimivat?* in `/groups`' create sheet opens `GroupsHelp.svelte`, which compares web groups with Telegram and Discord ones (`T.groups.how`): starting, joining, roles, names, who makes screen links, size. A change to any of those updates it too.
- The privacy text (website part) says who can do what; keep it in step.

## Bigger groups for events

- A web group takes `MAX_WEB_GROUP_MEMBERS` (250). A site admin can raise one group's limit on `/admin` (*Isot ryhmät*, `groups.member_limit`, `Groups.setMemberLimit`) to one of `BIG_GROUP_LIMITS`; load test (`scripts/bench.ts live`) before adding a bigger one. Read the limit from `GroupInfo.memberLimit` or `Groups.memberLimit`, never the constant.
- Lowering it removes nobody. `limitSignUp` lets as many sign up behind one address as the group takes.
- The admin finds the group by a link its people sent (`POST /api/admin/groups/find`: its page or a pikakutsu) and sees only its name, size and limit, as the privacy text says; both actions are told to all admins without naming the group (`restrictions.md`).

## Web groups in the bots

- *Web → Ryhmät* in both bots' private menu (node `g` under `w`, `groupsView` in `src/bot/menu/web.ts`): the account's web groups, each with its `/promillet` listing (`src/bot/grouplisting.ts`) and a button to its page. It stays out of the start view (the user's choice, 2026-12-25). Telegram and Discord groups are left out: they have their listings in the chat, and the platform says who still belongs there. The bots never send anything about a web group unasked.
- The members' names and ‰ then pass through Telegram or Discord, which the privacy text (website part) says.

## Pikakutsu ("jam" in code)

`group_jams`, `Groups.startJam`…, routes in `src/server/api/groups.ts`, page `/liity/<code>` (the code in the path on purpose so link previews can show the group; `/liity#k=` and `/jam#j=` only redirect old links).

- A web group's join link, for an evening or an event: the owner, an admin or an inviter starts one, up to `MAX_JAMS_PER_GROUP` at once. It ends at the time chosen (30 min to a year ahead) or, with `expires_at` NULL, only when ended: every query for live jams has to allow for the NULL.
- An optional name tells them apart (`name_enc`, encrypted). Only those who may invite see it: never in the preview, the link's card, the poster or the shared message.
- Each is addressed by its `ref` (`/api/groups/:group/jams/:ref`, a prefix of the code's hash), never by its code.
- They may be on paper (event maps), so ending one by accident is costly, but a jam still goes when its starter leaves, loses the right to invite or deletes their account (`started_by` cascades): *Ei vanhene* says so in the form. The group page's questions about leaving, removing and making someone a member say how many invites would end (`JamInfo.startedByRef`). The owner or an admin can take one over first (*Ota nimiisi*, `takeOver`), which makes them its starter.
- `PATCH …/jams/:ref` (`updateJam`) changes the end and name of one that is going, by whoever may end it. The code never changes, as it may be printed. The form sends the end only when it was touched, because the server holds a new one to at least `JAM_MIN_MS` from now.
- `joins` counts who joined with it. Never store which member came with which.
- A full group (`JamPreview.full`) is said on `/liity` before anyone signs up, and the card tells those who may invite when a tenth or less of the room is left (`GroupView.memberLimit`).
- Someone signing up on the way to a jam sends its code (`invite`, from `keptJam()` in `#lib/session.svelte.ts`): past the usual sign-ups per address, `limitSignUp` (`api/guards.ts`) lets them on with a larger limit, since an event's Wi-Fi is one address.
- The row on the group's page is `#lib/components/groups/JamCard.svelte`; its *Lataa kuva* (`#lib/groups/qrimage.ts`) draws the code as a PNG for print, with the standard's full quiet zone.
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
- `GroupJoin.stillMember` asks Discord about a member who opens a server's group (every `/api/groups/:group/…` route on the `member` guard, at most every 5 minutes, waiting 3 s at most) and takes out one who has left. Telegram chats aren't checked so: `getChatMember` is only guaranteed about others when the bot is an admin, and then it hears of leavers anyway.
- It creates no groups. Both rate limited by `limits.join`. Keep the privacy text (website part) in step.

## The group's year (`/groups/<id>/year`)

- `GET /api/groups/:group/year/:year`, members only, all three kinds of group; worked out by `src/lib/groupyear.ts` when asked, never stored or counted. Linked from the group's page from three members up, only January 1-14 like the home page's card for one's own (`homeCardYear`; the user's choice), but also after it has been seen. The address works all year.
- Without names (the user's choice, 2026-12-24; named awards would need each member's opt-in). It must not tell of one person: `MIN_PEOPLE` (3) members with drinks for a year to exist (also in the year picker and the comparison), `SHARED_BY` (2) for a listed drink, the shared and the biggest night; the latest drink's name is never sent. No money, ‰ or energy. The texts never claim members were together, only that they drank on the same night. The privacy text says all this.
- Counts the present members' whole year, also from before they joined (the join dates of groups from the old bot start in November 2026). Nights are noon to noon as in `/yhteenveto`, and a drink belongs to its night's year; weekdays count each member's nights.
- The page is the personal review's (`YearStory.svelte` with `group`): `asReview` in `#lib/year/year.ts` puts the group's numbers in `YearReview`'s shape so the common cards and the sounds are the same code; the group's texts are `T.year.group`.

## Last night, the note and the event

- Events are behind `GROUP_EVENTS`, off for now (the user's choice, 2026-12-25). `Groups.extras` is the only reader of a group's event and finds none while it is off (`eventsOn`), so screens, casts, invites and the page show nothing; the event's routes answer 404 (`ifEvents`), `GroupView.events` hides its row, and the privacy text leaves out `privacy_group_events`. Stored events stay. New code reads the event through `extras`, never the columns.
- `NightCard.svelte` shows the morning after on the group's page (all three kinds), closed to one line: `GET /api/groups/:group/night`, null outside 5-18 (`isMorningAfter`), the numbers of `summarizeNight`, `sharedDrinks` and `buildChartData` with a history. The same drinks as `/yhteenveto` (`charts.md`). A request of its own, not part of `GroupView`, which goes to every open page at each tick.
- The note (`groups.note_enc`, `setNote`, at most `NOTE_MAX` characters) and the event (`event_from`, `event_to`, one at a time) are a web group's, set by the owner and admins, and in `GroupView`. Nobody is notified of either. The note is on screens only when `note_on_screen` was chosen: whoever sees a screen can read it.
- The note's formatting is a small Markdown of our own (`#lib/groups/notemark.ts`: bold, italic, links, lists), parsed in the browser to elements (`NoteText.svelte`), never `{@html}`; the server stores the text as written. Links are http(s) only, and a label that is itself an address shows the real one. The editor's buttons are `applyTool`. On screens it is one line, links as text.
- The event's recap (`src/lib/eventrecap.ts`, page `/groups/<id>/event`) follows the year review's rules: no names, `MIN_PEOPLE`, `SHARED_BY` (also for the busiest hour), no money or ‰, never stored. `validEvent` lets a start or end be at most a day back (`EVENT_BACK_MS`) unless unchanged: without that, whoever sets it could move the window over any past evening.
- Before the event its page says how long is left (`untilEvent`) and, for `COUNTDOWN_MS`, the screens and casts count down in the heading's corner (`ScreenView.startsAt`, `ScreenCountdown.svelte`; New Year's countdown goes first). Members can download it as a calendar file (`src/lib/ics.ts`, `/event/calendar`). `event_on_invites` is the setter's choice to show the times to anyone with a pikakutsu: `JamPreview.event` until it is over, and `JamPoster.svelte`; not in link previews.
- The screens' and casts' sound effects (`web/src/lib/screen/screensound.ts` on the parts in `synth.ts`, shared with the year review) are off until turned on: the footer's button (`kili-screen-sound`), the embed link's `sound=1`, the cast menu's switch (`LOOK.sounds`). A drink is one soft clink whoever and whatever it is, found by comparing two updates (`drankBetween`), so a person's own screen, which has no members, has none; the countdowns tick for ten seconds. Not in the Discord Activity, where everyone would hear it in the voice channel at a different moment.
- On `/screen` a countdown and the header's buttons share the corner: the buttons while the mouse moves, otherwise the countdown (`sharing`); without a mouse both stay.
- For `CLOSING_MS` after the event the group's screens and casts show the recap in the chart's place (`ScreenView.closing`, `EventClosing.svelte`), without members who are `absent` on screens. Not on a transparent overlay, nor the note or New Year.

## New Year on the screens

`#lib/screen/newyear.ts` (pure, tested), used by `/screen` and `/cast`: ten minutes of countdown in the heading, the last ten seconds big, a minute of greeting (`NewYear.svelte`). The display's own time zone but the server's clock (`NewYearClock.sync` with each update's `now`), as a TV's may be off.

## QR codes

- `#lib/components/ui/QrCode.svelte` draws every code (`#lib/groups/qr.ts`): dark red, joined round modules (the user's choice, 2026-12-24). `goat` puts the goat (`#lib/groups/qrgoat.ts`, built into the page: as a file it could fail to load alone and leave a broken image on the code) in the middle, with error correction Q: the pikakutsu's card, big view and poster. The event screen's and the receiver's go without it: they are small and read from afar. `plain` (black squares) only on a transparent overlay. `test/qr.test.ts` decodes the drawn code: run it after changing the shapes, colours or the goat's size.
- *Näytä isona* is `JamBig.svelte` (a dialog over the window, the display kept awake), *Tulosta* `JamPrint.svelte`, which asks for the layout (poster, or eight A7 table cards to cut out) and the languages and mounts `JamPoster.svelte`: an A4 page put into `<body>` only for printing, whose `landscape:` classes follow the print dialog's orientation (so `@page poster` must have no `size`; Firefox ignores that named page on the first pages, so the component also adopts a plain `@page { margin: 0 }` while it is mounted: check changes through Firefox's own printing, not only a WebDriver print), optionally with an introduction (`poster_intro`: on the poster itself, on the cards' backs as a second page for two-sided printing) and in black and white (`data-mono` and the `mono:` variant; Firefox's dialog switches it on by itself through `(monochrome)`, Chrome and Safari don't tell the page) (the print rules at the end of `app.css`), with the invite's end as a date. Not in the Mini App, whose webviews can't print.

## Reading an invite's QR code

- The join sheet on `/groups` reads a pikakutsu's or a screen's QR code: `#lib/components/ui/CodeReader.svelte` (camera or photo, decoded in the browser, shared with the barcode reader, `products-barcodes.md`), or Telegram's own reader in the Mini App.
- A read code and a pasted link both go through `invitePathFromUrl` (`src/lib/sharetarget.ts`): only invites and group pages open, never another page of the site (a sign-in link, say). Another code keeps the camera open and says so.

## Membership follows Telegram

`src/bot/groupmembers.ts`: imported `groups.csv` memberships are adopted only after `getChatMember` confirms the person is in the chat (the file proves only who uploaded it), and `left_chat_member` messages and `chat_member` updates (admin bots only; it's in `ALLOWED_UPDATES`) remove leavers. Discord servers check members their own way (`discord.md`).

A Telegram group's name is the chat's title, cut to `GROUP_NAME_MAX`: `Groups.setTitle` keeps it so on every command in the chat and on `new_chat_title` messages, and does nothing for a chat without a group.

## Screen links

- The screen's QR code opens the group's page, which in a web group only members can open. Its maker may choose a jam instead (`invite` in `POST …/screens`, `screen_tokens.jam_hash`; the answer's `ScreenView.invite` is its code), never by default: anyone who sees the screen can then join. It can be changed while the screen is on (`PATCH …/screens/:ref`, `Screens.setJam`: who may invite, on their own screens or, owner and admins, any): from the group's page, and on `/screen` and in the Cast menu by `ScreenQr.svelte`, which shows only when someone allowed is signed in to that browser (`ScreenView.ref` names the link; the token alone never can). When the jam ends, the screen goes back to the group's page by itself. Casting with one turns the TV's QR switch on (`qr=1` to the sender page).
- *Ohjaa* beside an open link on the group's page (`ScreenRemote.svelte`, loaded when first pressed) controls the screens it is open on, as the Cast menu does a TV: `PATCH …/screens/:ref/look` by the link's maker or a web group's owner and admins, never by the token, and not for a cast. The picks are in `screen_tokens.remote` (`ScreenRemote`: each with its time, not who) and reach the screen in `ScreenView.remote`.
  - What has a button on `/screen` (theme, colour, board, scrolling, sounds) follows each new pick once, as if that button were pressed (`newPicks` in `#lib/screen/remote.ts`, `kili-screen-remote`), so the screen's own buttons still work. Language, large text and hidden names are simply as last picked. The phone isn't told what is pressed on the screen: it shows only what was picked there (a switch nobody has touched is off, the user's choice over off/on buttons, 2026-12-29).
  - An embed view (OBS) ignores it: its link says how it looks. Full screen can't be offered, as browsers allow it only from a press on the screen itself. A new choice goes in `ScreenLook`, `screenLookRequest`, the sheet, the screen and the privacy text (*Näyttölinkit*).
- The event screen has the site's look in a scope of its own (`data-screen` on `<html>`, as `data-cast` in `cast.md`): red top, the chart and the board each on a card. `bg=transparent` (an OBS overlay) never gets it (`bare` in `routes/screen`): no red, cards or `card` line colours, so people's overlays stay as they were. Its accent colour is the screen's own (`data-screen-accent`, `kili-screen-accent` in its browser, or `color=` in the link), never the person's from Asetukset: others look at it. The QR codes stay dark red.
- Screen links are credentials their creator holds: when a membership ends (`Groups.leave`, `leaveGroup`) the leaver's links of that group are revoked, and so are the jams they started.
- On screens every line has its own handle (`screenRef` in `src/server/boards.ts`), never `memberRef`, which members see next to names on the group page: nothing about a "Nimetön n" line (its id, its colour, which is a public hash of its key, or its number's order) may be derivable from that.
- Telegram group admins (`src/server/groupadmins.ts`: `getChatAdministrators`, needs the group's recorded chat id, answers cached 5 min) may stop any of their group's screen links, as a web group's owner may. Not to be confused with site admins (`website-auth.md`).
