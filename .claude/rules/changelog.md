---
paths:
  - "src/changelog.ts"
  - "test/changelog.test.ts"
  - "web/src/routes/changelog/**"
---

# Changelog (`src/changelog.ts`)

What's new for the people who use the service: dated posts, newest first, each with a few items (`new`, `better`, `fixed`) in Finnish, English and Swedish. Shown at `/changelog` (public, linked from the footer and beside the version in Settings) and in both bots' *Help → Mitä uutta* (node `hu`: the newest posts that fit). It reaches the site as one more doc page (`docsHtml`, `privacy-texts.md`).

- **Written by hand.** No commit, CI run or deploy fills it. Propose an entry when a change is one people notice, but add one only when the maintainer asks.
- **Nobody is notified.** To reach people, use an announcement (`src/announcements.ts`), which may link to `/changelog`.
- **What belongs:** what someone using the bots or the site notices, in one or two short sentences, with the names on the buttons in each language. Not refactors, tests, operations or the admin page.
- **Never mention** the Spotify test (`spotify-test.md`), anything behind a flag that is off in production (group events), or a security problem before its fix is live. Using the site without an account is deliberately kept quiet: ask before writing of it.
- **Markdown:** `[text](https://…)`, `[text](/log)` for a page of the site (the bots get the full address) and `**bold**`, turned into Telegram HTML by `changelogMarkdown` (`src/bot/context.ts`). Nothing else. Put the same links in all three languages; the test finds broken markup and pages that don't exist.
- **Dates, not versions:** the day it went live, one post a day at most.
- **Commits:** `commits` holds the short hashes behind an item; the site links each to GitHub (`REPO_URL`). A commit can't name itself, so an entry is written in a later commit than its change (`docs(changelog): …`). Use hashes that are on `main`: a rebase or squash changes them. `test/changelog.test.ts` checks that they are in the history, except in a shallow clone such as CI's, so run it before pushing.

## "Update the changelog"

1. List what has come since the newest post: `git log --no-merges --date=short --format='%h %ad %s' <its newest commit>..main` (`feat` and `fix` first, once messages have types).
2. Leave out what people don't notice, join commits about the same thing into one item, and draft it in all three languages.
3. Show the draft to the maintainer before it is pushed: pushing `main` publishes it.
