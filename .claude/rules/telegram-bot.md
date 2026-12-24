---
paths:
  - "src/bot/**"
  - "src/index.ts"
  - "src/announcements.ts"
  - "test/bot.test.ts"
  - "test/concurrency.test.ts"
---

# Telegram bot

- Menu nodes live in `NODES` in `src/bot/menu.ts`. Callback data is `m:<node>[:<arg>]`, max 64 bytes. Any navigation clears the pending typed-input state unless the node is in `KEEPS_PENDING`.
- Menu nodes (`pressNode`/`routeNode` in `menu.ts`) and typed-input steps (`flowStep` in `flows.ts`) run on `MenuCtx` and are shared with the Discord bot, and so are the exported `*Text` functions in `src/bot/commands.ts`. A change there reaches both bots; keep anything grammY-specific out of them (see `discord.md`).
- Updates are handled concurrently (`src/bot/polling.ts`, `@grammyjs/runner`), one user's updates in order (`sequentialize` in `createBot`). Never block on slow I/O assuming nothing else runs, but also never assume two handlers of the same user overlap. `test/concurrency.test.ts` guards this; don't switch back to `bot.start()`, which handles one update at a time and froze the bot during a `/data` upload.
- Notifications try Telegram, then Discord DM, then Web Push (`src/bot/notify.ts`); `push: true` announcements go the same way (`src/bot/announcements.ts`), except to accounts that turned announcement messages off (`users.announcement_messages`, node `ai`, the site's Settings), which see them on their next use. The job reads only the accounts `announcements.pushCandidates()` returns (one query), and an account no channel reaches is marked in `users.announcements_unreachable_at`, so it isn't retried, even after a restart, until a newer announcement.
- Announcements live in `src/announcements.ts` (Telegram HTML, newest last; `textEn` and `textSv` for English and Swedish accounts). Optional `buttons` (https `url` or menu `node`, max 5, validated when `Announcements` is built) become an inline keyboard on the on-use message, the pushed Telegram message and the Discord DM (`announcementKeyboard`); `miniapp: "/year"` next to a `url` makes Telegram open that page in the Mini App (`appLink`, only where the bot has a Main Mini App), while Discord keeps the `url`. The site's banner shows the link buttons (`announcementLinks`, a `miniapp` page as its path), not menu ones; Web Push has no buttons, and a tap opens the first button's page of the site (`announcementPage`: `miniapp`, or a `url` on `WEB_ORIGIN`), else `/`.
- The bot's only unasked message to a group is the yearly post that its review is ready (`src/bot/groupyearpost.ts`, job in `src/index.ts`): 1 January from 15:00, retried until the 3rd between 12 and 21, silent, Finnish, no numbers, only to groups whose review exists and whose chat id is known (`groups.year_post`, marked before sending so none gets it twice). Its button (`gp:off`/`gp:on`, anyone in the group) sets `groups.posts_off`. The user wants no product news in groups. Not on Discord: no channel is known.
- Each update runs in its language (`withLocale` in the middleware; groups are Finnish), and the "/" menus are Finnish by default, English and Swedish for their Telegram, with a chat's own list for those whose choice differs (`personalmenus.ts`); see `languages.md`.
- `/moro` without an account (or accepted terms) answers with a registration button, and finishing registration joins that chat (`src/bot/moro.ts`, hook `platform.joinWaitingGroups`) after `getChatMember` says the person is still in it. The waiting chats are in memory only, for a day. Telegram only.
- Group membership following Telegram (`src/bot/groupmembers.ts`) is in `groups.md`; `/mittaus` in `calibration.md`; `/kuvaaja` and `/yhteenveto` in `charts.md`; inline mode and barcode photos in `products-barcodes.md`; suspended accounts and cooldowns in `restrictions.md`; admin alerts and `bot.catch` in `ops.md`; the Mini App button and `startapp` links in `telegram-miniapp.md`.
