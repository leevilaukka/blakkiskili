---
paths:
  - "src/strings.ts"
  - "src/strings.en.ts"
  - "src/bot/context.ts"
  - "src/server/api/docs.ts"
  - "web/src/lib/components/pages/DocPage.svelte"
  - "web/src/routes/privacy/**"
  - "web/src/routes/help/**"
  - "web/src/routes/terms/**"
  - "deploy/RUNBOOK.md"
---

# Privacy, help and terms texts

## Keep them in step

Update the privacy texts in `src/strings.ts` when you change data retention, the backup policy, the server's provider or location, or what a platform stores, and whenever one of these changes (each area's rule file says the same):

- what is sent to Alkometriikka's Worker (`products-barcodes.md`), what Google gets for Cast (`S.privacy_cast`), what Telegram passes to the Mini App;
- who can do what in web groups, joining from the website, the drinks groups see in `/yhteenveto`, a web group's note and event recap (`groups.md`);
- the website's sign-in providers (`webPrivacyText` follows `Api.auth.providers`), browser error reports (and what the security policy blocked), app-usage counting, loading times (`shared/pagespeed.ts`), the year review's counts, where new people come from (`SIGNUP_SOURCES`), the growth tab's totals, the evenings a group was used and the count of deleted accounts (`charts.md`);
- mixed drinks and the mornings-after ratings (stored encrypted, shown only to the person, asked only on the home page, never by notification; the summary says ratings are shown only to the person);
- restrictions (no reason stored, ended rows pruned), Calibrate and the personal model's history (`S.privacy_calibration`), research consent.

## English and Swedish

The same texts exist in English (`src/strings.en.ts`) and Swedish (`src/strings.sv.ts`, `languages.md`), for the bots and the site's help, terms and privacy pages: change all three. The English and Swedish terms say the Finnish version is the one that applies.

## Structure

- The privacy text (`privacyHtml`) starts with the controller (`MAINTAINER`, required with `NODE_ENV=production`) and keeps the legal basis and the right to complain before the optional paragraphs (calibration, Discord, website).
- The calibration paragraph is in every privacy text (bot pages and site), before the website part; the bots' summary says readings are shown only to the person.
- It is the website's `/privacy` page. With the website on, the bots show a summary (`S.help.privacy.summary`, `privacySummaryHtml`: controller, the key points, legal basis, rights and complaint, then the link), and without it the whole text in pages (`privacyPages`, node `hp:<page>`).
- Keep paragraphs short (a few sentences on one subject, `\n\n` between them), and the website part under its `<b>` subheadings: put a new sentence under the one it belongs to, at the same place in all three languages. Optional parts put into a text (`{logins}`, `{events}`, `{activity}`…) start with their own `\n\n`.
- The summary must say nothing the whole text doesn't, so keep it in step.

## On the website

Help, terms and privacy pages (`/help`, `/terms`, `/privacy`, public) are the bot's own texts from `src/strings.ts`, built by `docsHtml` in `src/bot/context.ts` (so bot and site can't drift apart), turned into blocks by `src/server/api/docs.ts` (`GET /api/docs/:page`) and drawn by `web/src/lib/components/pages/DocPage.svelte`; no HTML reaches the browser. Help opens with the site's own part (`S.help.site`, with the site's button names: change it with them) and the questions true of both (`faq.juominen.text`); then comes the bot's (`bot_title`, `web_note`, general, `faq.juominen.bot`, the rest).
