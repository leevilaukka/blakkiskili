---
paths:
  - "src/lib/bac.ts"
  - "src/lib/calibration.ts"
  - "src/lib/alcomath.ts"
  - "src/services/calibration.ts"
  - "src/services/drinkwindows.ts"
  - "src/services/bacmodel.ts"
  - "src/services/research.ts"
  - "src/server/api/calibration.ts"
  - "scripts/calibration-sim.ts"
  - "web/src/routes/calibrate/**"
  - "web/src/lib/components/charts/CalibrationPlot.svelte"
  - "test/calibration.test.ts"
  - "test/modellifecycle.test.ts"
  - "test/querycounts.test.ts"
  - "test/alcomath.test.ts"
---

# Calibrate and the personal model

`/calibrate`, "Kalibrointi": breathalyzer readings next to the estimate at the same moment. Reached from the *Minä* menu (not for local accounts) and the home page's line about the personal model; the logbook no longer links to it.

## Algorithms and storage

- Algorithms are registered by id and version in `src/lib/bac.ts` (`blakkisvuohi@1` wraps `calculateEbac` unchanged over the 3 days of drinks strictly before the moment). A registered version is frozen, so a change is a new version, never an edit. `alcomath.ts` and the bot's own estimates don't go through it.
- Units, input checks, comparison, phase, session and statistics are pure functions in `src/lib/calibration.ts`; storage and evaluation in `src/services/calibration.ts` (table `calibration_observations`, body data snapshotted when added; the reading with its device (`sealReading`/`openReading` in `src/db/reading.ts`), the notes and the body data encrypted, comparisons computed on read from the drinks before `measured_at`); routes in `src/server/api/calibration.ts`.
- Never query drinks per reading (or per night, `src/services/hangovers.ts`): `readWindows` (`src/services/drinkwindows.ts`) reads many time windows in one query, and `overview` gives the readings and the model from the same evaluation. `test/querycounts.test.ts` holds the query counts; `bun run scripts/bench.ts calibrate mornings` measures.

## Personal model ("Oma kalibroitu malli", opt-in per account)

- The default calculation with two numbers fitted to the readings, a dose factor on drinks' alcohol and the burn rate (`PersonalParams` in `bac.ts`; `calculateEbac` takes the rate as an optional argument defaulting to `METABOLISM_RATE`).
- Fitting is `fitPersonalModel` in `calibration.ts`: shrunk towards the defaults by a prior, Huber loss, an evening's readings weigh together `EVENING_WEIGHT` (one: they share the evening's quirks), ranges tighter on the side that lowers estimates (`DOSE_RANGE` min 0.75, `BURN_RANGE` max 0.2), only readings `isFittable` says (falling, ≥ `MIN_FIT_ESTIMATE`, ≥ `MIN_FIT_MINUTES_AFTER_DRINK` after a drink).
- Ready only with `MIN_FIT_SAMPLES` from `MIN_FIT_SESSIONS` (2) evenings and if leave-evenings-out cross-validation beats the default by `MIN_IMPROVEMENT` and `MIN_IMPROVEMENT_ABS` (status `ready`, else `need_more`/`no_better`). Before that it can be used "anyway" (`canTry`, from `MIN_TRIAL_SAMPLES` readings; `users.bac_model_trial`, `/mittaus kokeile`, `anyway` in the API).
- The settings were chosen with `scripts/calibration-sim.ts` (simulated people, evening-to-evening variation); rerun it before changing them. It uses a fast copy of calculateEbac's loop (`fittedEstimate`; a test keeps it equal).
- `users.bac_model` is the choice; what is in force is the time-stamped history in `bac_model_history` (`src/services/bacmodel.ts`, with the fitting version): a new segment whenever the parameters in force change, so a change only affects estimates from then on.
- Profiles and group members carry it as `PersonBody.model`, and every estimate of an account goes through `estimateFor(body, drinks, now)`, which uses the segment in force at `now`, never `calculateEbac` directly; with no history it is exactly the default. Don't build a body from weight, height and gender by hand where the account's estimate is drawn, or the history is lost.
- `Calibration` refits on every `ChangeBus` event of the account (drinks, readings, imports), and remembers an account's last fit by a hash of what went into it, so the same readings aren't fitted again; comparisons in Calibrate are always against the default model.
- Choosing is `PUT /api/calibration/model` and `/mittaus oma` / `/mittaus oletus`. The history is kept until the account is deleted (privacy text says so).

## Rules

- Never show readings to groups, screens or admins, and never present a comparison as fitness to drive or the reading as ground truth.
- The research opt-in (`src/services/research.ts`, table `research_consents`, text `S.research_consent`) is only a consent record: nothing is collected (`RESEARCH_COLLECTING`). Changing the text means bumping `RESEARCH_CONSENT_VERSION`, and anything that ever collects must check `hasCurrentConsent` and the privacy text (`S.privacy_calibration`) must say so.
- Telegram: `/mittaus` (private only, `measurement` in `src/bot/commands.ts`) adds a reading now or at a typed Helsinki time (`parseReadingText`, `lastClockTime`) through the same service and shows the summary; editing, device and notes are web-only. No local-account version.
- The privacy paragraph is in every privacy text (bot pages and site), before the website part; the bots' summary says readings are shown only to the person.
