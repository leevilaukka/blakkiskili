import type { Database } from "bun:sqlite";
import type { BodyProfile } from "../lib/alcomath.ts";
import type { MigrationCrypto } from "../lib/ids.ts";
import type { SealedColumn } from "../lib/sealed.ts";
import type { Reading } from "./reading.ts";

/**
 * A migration is SQL, or a function for the rare one that needs the app's keys (it encrypts
 * existing data, which SQL can't). A function migration runs in the same transaction and with
 * the same foreign key check as SQL ones, and the file is vacuumed afterwards, so the plaintext
 * it replaced doesn't linger in free pages.
 */
type Migration = string | ((db: Database, crypto: MigrationCrypto) => void);

// Append-only list of migrations. PRAGMA user_version tracks how many have run.
export const MIGRATIONS: Migration[] = [
  /* 1: initial schema */ `
  CREATE TABLE users (
    id                TEXT PRIMARY KEY,          -- HMAC of Telegram user id
    name_enc          TEXT NOT NULL,             -- AES-GCM encrypted display name
    weight            INTEGER NOT NULL,          -- kg
    height            INTEGER NOT NULL,          -- cm
    gender            TEXT NOT NULL CHECK (gender IN ('mies', 'nainen')),
    accepted_terms_at INTEGER,                   -- epoch ms
    created_at        INTEGER NOT NULL,          -- epoch ms
    tg_id_enc         TEXT,                      -- AES-GCM encrypted Telegram id, only for warning DMs
    last_active_at    INTEGER NOT NULL,          -- epoch ms, drives inactivity deletion
    inactivity_warned_at INTEGER                 -- epoch ms, set when the deletion warning was sent
  ) STRICT;
  CREATE INDEX users_last_active ON users (last_active_at);

  CREATE TABLE drinks (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    alcohol_mg  INTEGER NOT NULL CHECK (alcohol_mg >= 0),
    description TEXT NOT NULL,
    created_at  INTEGER NOT NULL,
    -- natural key: lets CSV imports be re-run without duplicating history
    UNIQUE (user_id, created_at, alcohol_mg, description)
  ) STRICT;
  CREATE INDEX drinks_user_time ON drinks (user_id, created_at);
  CREATE INDEX drinks_time ON drinks (created_at);

  CREATE TABLE groups (
    id         TEXT PRIMARY KEY,                 -- HMAC of Telegram chat id
    created_at INTEGER NOT NULL
  ) STRICT;

  CREATE TABLE group_members (
    user_id   TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    group_id  TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
    joined_at INTEGER NOT NULL,
    PRIMARY KEY (user_id, group_id)
  ) STRICT;
  CREATE INDEX group_members_group ON group_members (group_id);

  -- Group memberships imported from the original bot (sha256 of chat id). Converted to
  -- real memberships, and deleted, the first time the group uses the new bot.
  CREATE TABLE legacy_group_memberships (
    user_id         TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    legacy_group_id TEXT NOT NULL,
    PRIMARY KEY (user_id, legacy_group_id)
  ) STRICT;
  CREATE INDEX legacy_group_memberships_group ON legacy_group_memberships (legacy_group_id);

  -- In-progress multi-step input (registration, custom drink, ...). Not tied to users(id)
  -- because unregistered people have flows too.
  CREATE TABLE pending (
    user_id    TEXT PRIMARY KEY,
    state      TEXT NOT NULL,
    updated_at INTEGER NOT NULL
  ) STRICT;
  `,

  /* 2: announcements */ `
  -- Announcements published after this moment haven't been shown to the user yet.
  -- Existing users start from "now", so they don't get a backlog.
  ALTER TABLE users ADD COLUMN announcements_seen_at INTEGER NOT NULL DEFAULT 0;
  UPDATE users SET announcements_seen_at = CAST(unixepoch('subsec') * 1000 AS INTEGER);
  `,

  /* 3: full Telegram name for charts */ `
  -- AES-GCM encrypted first + last name; NULL until the user next uses the bot.
  ALTER TABLE users ADD COLUMN full_name_enc TEXT;
  `,

  /* 4: product catalogue (Alkometriikka) */ `
  -- Alko product number when the drink was picked from the catalogue; NULL for presets and
  -- custom drinks.
  ALTER TABLE drinks ADD COLUMN product_id TEXT;
  `,

  /* 5: energy */ `
  -- Estimated energy of the drink (kcal), set when it is logged: from Alko's data for catalogue
  -- drinks, a typical value for presets. NULL when unknown (custom drinks, old imports).
  ALTER TABLE drinks ADD COLUMN kcal INTEGER CHECK (kcal >= 0);
  `,

  /* 6: platform identities */ `
  -- One account can be used from several chat platforms. users.id is now an opaque account id:
  -- existing accounts keep theirs (the Telegram HMAC), new ones get a random id. Each platform
  -- login is an identity pointing at its account, at most one per platform.
  CREATE TABLE identities (
    id          TEXT PRIMARY KEY,                -- HMAC of the platform user id (Crypto.identityKey)
    account_id  TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    platform    TEXT NOT NULL,                   -- 'telegram', 'discord', ...
    contact_enc TEXT,                            -- AES-GCM encrypted platform user id, only for warning DMs
    created_at  INTEGER NOT NULL,                -- epoch ms
    UNIQUE (account_id, platform)
  ) STRICT;
  INSERT INTO identities (id, account_id, platform, contact_enc, created_at)
    SELECT id, id, 'telegram', tg_id_enc, created_at FROM users;
  ALTER TABLE users DROP COLUMN tg_id_enc;

  -- One-time codes for linking another platform to an account. pending.user_id is an
  -- identity id from now on (typed input belongs to one conversation).
  CREATE TABLE link_codes (
    code_hash  TEXT PRIMARY KEY,                 -- HMAC of the code (Crypto.linkCodeKey)
    account_id TEXT NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL                  -- epoch ms
  ) STRICT;
  `,

  /* 7: chart name choice */ `
  -- Which name /kuvaaja shows for the user: 'full' (Telegram first + last name, as the original
  -- bot did) or 'username' (the name shown in group listings: @username, else full name).
  ALTER TABLE users ADD COLUMN chart_name TEXT NOT NULL DEFAULT 'full' CHECK (chart_name IN ('full', 'username'));
  `,

  /* 8: website sessions */ `
  -- Browser sessions of the website. Only the HMAC of the random token is stored, so a leaked
  -- database can't be used to sign in. They end with the account (cascade) or when revoked.
  CREATE TABLE web_sessions (
    token_hash   TEXT PRIMARY KEY,               -- Crypto.webTokenKey
    account_id   TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    identity_id  TEXT REFERENCES identities(id) ON DELETE CASCADE,  -- the login it came from
    created_at   INTEGER NOT NULL,               -- epoch ms
    last_seen_at INTEGER NOT NULL,               -- epoch ms
    expires_at   INTEGER NOT NULL                -- epoch ms, slides forward while in use
  ) STRICT;
  CREATE INDEX web_sessions_account ON web_sessions (account_id);
  CREATE INDEX web_sessions_expires ON web_sessions (expires_at);

  -- Single-use links the bot's /web command sends, redeemed for a session.
  CREATE TABLE web_login_links (
    token_hash  TEXT PRIMARY KEY,                -- Crypto.webTokenKey
    account_id  TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    identity_id TEXT REFERENCES identities(id) ON DELETE CASCADE,
    expires_at  INTEGER NOT NULL                 -- epoch ms
  ) STRICT;
  CREATE INDEX web_login_links_expires ON web_login_links (expires_at);
  `,

  /* 9: web groups and screen links */ `
  -- Groups made on the website ('web') next to the Telegram chats ('telegram', id = HMAC of the
  -- chat id). The name is encrypted like other names; Telegram groups get theirs from the chat
  -- title when someone says /moro. owner_id is NULL when the owner's account was deleted: the
  -- earliest member then counts as the owner.
  ALTER TABLE groups ADD COLUMN name_enc TEXT;
  ALTER TABLE groups ADD COLUMN kind TEXT NOT NULL DEFAULT 'telegram' CHECK (kind IN ('telegram', 'web'));
  ALTER TABLE groups ADD COLUMN owner_id TEXT REFERENCES users(id) ON DELETE SET NULL;
  -- A member can appear as "Nimetön" on shared screens.
  ALTER TABLE group_members ADD COLUMN hide_on_screen INTEGER NOT NULL DEFAULT 0 CHECK (hide_on_screen IN (0, 1));

  -- Invite links of web groups: only the hash of the code is stored, one live invite per group.
  CREATE TABLE group_invites (
    code_hash  TEXT PRIMARY KEY,                 -- Crypto.webTokenKey
    group_id   TEXT NOT NULL UNIQUE REFERENCES groups(id) ON DELETE CASCADE,
    created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
    expires_at INTEGER NOT NULL                  -- epoch ms
  ) STRICT;

  -- Read-only links for event screens: show one group's (or one person's) live chart without
  -- signing in. Revocable, expiring, only the hash of the token is stored.
  CREATE TABLE screen_tokens (
    token_hash TEXT PRIMARY KEY,                 -- Crypto.webTokenKey
    group_id   TEXT REFERENCES groups(id) ON DELETE CASCADE,
    account_id TEXT REFERENCES users(id) ON DELETE CASCADE,
    created_by TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at INTEGER NOT NULL,                 -- epoch ms
    expires_at INTEGER NOT NULL,                 -- epoch ms
    CHECK ((group_id IS NULL) != (account_id IS NULL))
  ) STRICT;
  CREATE INDEX screen_tokens_group ON screen_tokens (group_id);
  CREATE INDEX screen_tokens_account ON screen_tokens (account_id);
  CREATE INDEX screen_tokens_expires ON screen_tokens (expires_at);
  `,

  /* 10: Telegram group photos on event screens */ `
  -- AES-GCM encrypted Telegram chat id, only so the website can ask Telegram for the group's photo.
  -- Recorded when someone says /moro or uses a command in the group; NULL for web groups.
  ALTER TABLE groups ADD COLUMN chat_enc TEXT;
  `,

  /* 11: user-added barcode products */ `
  -- Products outside Alko's catalogue (grocery-store beers, imports) that users have added for a
  -- barcode Alko doesn't know. Shared: every user scanning the barcode gets the product. Kept in
  -- the bot only, never sent to Alkometriikka. added_by lets the adder fix it; NULL once that
  -- account is deleted (admins can still edit).
  CREATE TABLE custom_products (
    ean        TEXT PRIMARY KEY,                 -- normalised EAN-13 or EAN-8
    kind       TEXT NOT NULL CHECK (kind IN ('olut', 'viini', 'kuohu', 'vakeva')),
    name       TEXT NOT NULL,
    size_l     REAL NOT NULL CHECK (size_l > 0), -- one container
    abv        REAL NOT NULL CHECK (abv > 0 AND abv < 100),
    kcal100    REAL CHECK (kcal100 >= 0),        -- energy per 100 ml, NULL when unknown
    added_by   TEXT REFERENCES users(id) ON DELETE SET NULL,
    created_at INTEGER NOT NULL,                 -- epoch ms
    updated_at INTEGER NOT NULL                  -- epoch ms
  ) STRICT;
  CREATE INDEX custom_products_added_by ON custom_products (added_by);
  `,

  /* 12: error reports on user-added products */ `
  -- "Ilmoita virheestä": a user tells the admins a user-added product is wrong. One open report per
  -- user and product (reporting again replaces the message). Gone when an admin marks it handled,
  -- the product is deleted, or the reporter's account is deleted. Admins see the message, not who sent it.
  CREATE TABLE custom_product_reports (
    ean         TEXT NOT NULL REFERENCES custom_products(ean) ON DELETE CASCADE,
    reported_by TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    message     TEXT NOT NULL,
    created_at  INTEGER NOT NULL,                -- epoch ms
    PRIMARY KEY (ean, reported_by)
  ) STRICT;
  CREATE INDEX custom_product_reports_by ON custom_product_reports (reported_by);
  `,

  /* 13: "muu" kind for user-added products (mixed drinks, RTDs) */ `
  -- The kind CHECK can't be altered, so the table is rebuilt. The reports are set aside first
  -- because dropping custom_products would cascade-delete them.
  CREATE TEMP TABLE reports_keep AS SELECT * FROM custom_product_reports;
  DROP TABLE custom_product_reports;
  ALTER TABLE custom_products RENAME TO custom_products_old;
  DROP INDEX custom_products_added_by;
  CREATE TABLE custom_products (
    ean        TEXT PRIMARY KEY,
    kind       TEXT NOT NULL CHECK (kind IN ('olut', 'viini', 'kuohu', 'vakeva', 'muu')),
    name       TEXT NOT NULL,
    size_l     REAL NOT NULL CHECK (size_l > 0),
    abv        REAL NOT NULL CHECK (abv > 0 AND abv < 100),
    kcal100    REAL CHECK (kcal100 >= 0),
    added_by   TEXT REFERENCES users(id) ON DELETE SET NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  ) STRICT;
  INSERT INTO custom_products SELECT * FROM custom_products_old;
  DROP TABLE custom_products_old;
  CREATE INDEX custom_products_added_by ON custom_products (added_by);
  CREATE TABLE custom_product_reports (
    ean         TEXT NOT NULL REFERENCES custom_products(ean) ON DELETE CASCADE,
    reported_by TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    message     TEXT NOT NULL,
    created_at  INTEGER NOT NULL,
    PRIMARY KEY (ean, reported_by)
  ) STRICT;
  CREATE INDEX custom_product_reports_by ON custom_product_reports (reported_by);
  INSERT INTO custom_product_reports SELECT * FROM reports_keep;
  DROP TABLE reports_keep;
  `,
  /* 14: favourite drinks (a snapshot of a logged drink, so they outlive it) */ `
  CREATE TABLE favorites (
    id          INTEGER PRIMARY KEY,
    user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    description TEXT NOT NULL,
    alcohol_mg  INTEGER NOT NULL,
    product_id  TEXT,
    kcal        INTEGER,
    created_at  INTEGER NOT NULL,
    UNIQUE (user_id, description, alcohol_mg)
  ) STRICT;
  `,

  /* 15: verified adders of barcode products */ `
  -- Accounts an admin has verified on /admin for adding good barcode products: they have no limit on
  -- how many they add (CustomProducts.save). Gone with the account.
  CREATE TABLE trusted_product_adders (
    user_id    TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    granted_at INTEGER NOT NULL                  -- epoch ms
  ) STRICT;
  `,

  /* 16: passkeys (website sign-in) */ `
  -- An account's passkeys hang off its one 'passkey' identity (identities.platform), so they are
  -- a login like any other: sessions point at that identity, and removing it removes them all.
  -- Only the public key is here; the private key never leaves the person's device.
  CREATE TABLE passkeys (
    id           TEXT PRIMARY KEY,               -- the credential id, base64url
    identity_id  TEXT NOT NULL REFERENCES identities(id) ON DELETE CASCADE,
    public_key   BLOB NOT NULL,                  -- COSE public key
    counter      INTEGER NOT NULL,               -- signature counter (0 for most synced passkeys)
    transports   TEXT,                           -- JSON array the browser reported, a hint for sign-in
    created_at   INTEGER NOT NULL,               -- epoch ms
    last_used_at INTEGER                         -- epoch ms
  ) STRICT;
  CREATE INDEX passkeys_identity ON passkeys (identity_id);
  `,

  /* 17: jams (shareable join links of web groups) */ `
  -- A jam is a web group's join link for an evening: any member starts it, everyone in the group
  -- can show its link and QR code again (so the code is kept encrypted as well as hashed), and it
  -- ends when it expires or the starter or owner ends it. Members who joined stay. One per group.
  CREATE TABLE group_jams (
    group_id   TEXT PRIMARY KEY REFERENCES groups(id) ON DELETE CASCADE,
    code_hash  TEXT NOT NULL UNIQUE,             -- Crypto.webTokenKey
    code_enc   TEXT NOT NULL,                    -- AES-GCM, for showing the link to members
    started_by TEXT REFERENCES users(id) ON DELETE SET NULL,
    started_at INTEGER NOT NULL,                 -- epoch ms
    expires_at INTEGER NOT NULL                  -- epoch ms
  ) STRICT;
  `,
  /* 18: anonymous command usage totals */ `
  -- One cumulative counter per command. No user, chat, arguments or event timestamps are stored.
  CREATE TABLE command_usage (
    command TEXT PRIMARY KEY,
    uses    INTEGER NOT NULL CHECK (uses > 0)
  ) STRICT;
  `,

  /* 19: Web Push subscriptions */ `
  -- A browser's Web Push subscription, so an inactive account that has no chat login (e.g. one
  -- made with Google or a passkey) can still be warned before deletion. The endpoint and keys are
  -- capabilities (the auth secret decrypts pushes), so they are stored encrypted; the HMAC only
  -- identifies the row for removal. Gone with the account.
  CREATE TABLE push_subscriptions (
    endpoint_hash TEXT PRIMARY KEY,              -- Crypto.webTokenKey(endpoint)
    account_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    endpoint_enc  TEXT NOT NULL,                 -- AES-GCM encrypted push service URL
    p256dh_enc    TEXT NOT NULL,                 -- AES-GCM encrypted subscription public key
    auth_enc      TEXT NOT NULL,                 -- AES-GCM encrypted subscription auth secret
    created_at    INTEGER NOT NULL,              -- epoch ms
    last_seen_at  INTEGER NOT NULL               -- epoch ms (last subscribe)
  ) STRICT;
  CREATE INDEX push_subscriptions_account ON push_subscriptions (account_id);
  `,

  /* 20: announcements seen, per channel */ `
  -- A row per announcement the account was served on any channel (bot, website banner, Web Push).
  -- users.announcements_seen_at stays as the signup floor ("no backlog for new accounts"); this
  -- table lets one channel mark only what it showed, so a Telegram-only announcement isn't
  -- swallowed by dismissing a website banner (and vice versa).
  CREATE TABLE announcement_seen (
    user_id         TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    announcement_id INTEGER NOT NULL,            -- Announcement.publishedAt in epoch ms (unique)
    seen_at         INTEGER NOT NULL,            -- epoch ms
    PRIMARY KEY (user_id, announcement_id)
  ) STRICT, WITHOUT ROWID;
  `,

  /* 21: Calibrate (breathalyzer measurements) and the research opt-in */ `
  -- A breathalyzer reading the account recorded, to compare with the estimate at that moment
  -- (services/calibration.ts). Private to the account: not shown to groups, screens or admins.
  -- The comparison itself is computed when asked, from the drinks before measured_at, with the
  -- body data as it was when the reading was added (weight..gender). Gone with the account.
  CREATE TABLE calibration_observations (
    id           INTEGER PRIMARY KEY,
    user_id      TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    measured_at  INTEGER NOT NULL,               -- epoch ms
    value        REAL NOT NULL CHECK (value >= 0),  -- as the device showed it, in unit
    unit         TEXT NOT NULL CHECK (unit IN ('permille', 'percent', 'mg_l')),
    breath_ratio INTEGER CHECK (breath_ratio > 0),  -- mg/l → ‰ conversion used; NULL for other units
    permille     REAL NOT NULL CHECK (permille >= 0),
    device_maker TEXT,
    device_model TEXT,
    notes_enc    TEXT,                           -- AES-GCM encrypted free text
    weight       INTEGER NOT NULL,               -- body data when added (kg, cm)
    height       INTEGER NOT NULL,
    gender       TEXT NOT NULL CHECK (gender IN ('mies', 'nainen')),
    created_at   INTEGER NOT NULL,               -- epoch ms
    updated_at   INTEGER NOT NULL                -- epoch ms
  ) STRICT;
  CREATE INDEX calibration_observations_user ON calibration_observations (user_id, measured_at);

  -- The research opt-in: which version of the consent text the account agreed to, and when.
  -- Withdrawing deletes the row. Only a record of consent: no measurement is copied anywhere.
  CREATE TABLE research_consents (
    user_id    TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    version    TEXT NOT NULL,
    granted_at INTEGER NOT NULL                  -- epoch ms
  ) STRICT;
  `,

  /* 22: the personal (calibrated) model */ `
  -- Which model the account's estimates use: the default calculation, or its own calibrated one
  -- (services/calibration.ts). bac_factor is the factor in use, fitted from the account's readings:
  -- NULL whenever the default model is in use, including when 'calibrated' is chosen but there
  -- aren't enough readings. Derived data, refitted after every change.
  ALTER TABLE users ADD COLUMN bac_model TEXT NOT NULL DEFAULT 'default' CHECK (bac_model IN ('default', 'calibrated'));
  ALTER TABLE users ADD COLUMN bac_factor REAL CHECK (bac_factor IS NULL OR (bac_factor >= 0.5 AND bac_factor <= 2));
  `,

  /* 23: the personal model's history */ `
  -- The parameters an account's estimates use, from from_at on (services/bacmodel.ts): a new row
  -- whenever they change (taken into use, refitted, back to the default), so a change applies only
  -- to estimates from then on and earlier ones stay as they were. NULL parameters: the default
  -- model. model_version is the fitting method (PERSONAL_MODEL in src/lib/bac.ts). Derived data,
  -- kept until the account is deleted. Replaces users.bac_factor (one factor, applied to all times).
  CREATE TABLE bac_model_history (
    user_id          TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    from_at          INTEGER NOT NULL,           -- epoch ms
    dose_factor      REAL,
    elimination_rate REAL,                       -- ‰ an hour
    model_version    TEXT,
    PRIMARY KEY (user_id, from_at),
    CHECK ((dose_factor IS NULL) = (elimination_rate IS NULL) AND (dose_factor IS NULL) = (model_version IS NULL))
  ) STRICT;
  ALTER TABLE users DROP COLUMN bac_factor;
  `,

  /* 24: trying the personal model before it is ready */ `
  -- 1: the account chose its own model "anyway", so it is in force as soon as there is a fit at all
  -- (MIN_TRIAL_SAMPLES readings), before it has beaten the default on held-out evenings.
  ALTER TABLE users ADD COLUMN bac_model_trial INTEGER NOT NULL DEFAULT 0 CHECK (bac_model_trial IN (0, 1));
  `,

  /* 25: Discord servers as groups */ `
  -- A Discord server is a group of its own, like a Telegram chat (src/discord/groups.ts): made on
  -- the first /moro there, with id Crypto.guildKey(server id), name_enc the server's name and
  -- guild_enc the AES-GCM encrypted server id, which the bot needs to ask Discord who is still in
  -- the server. The kind CHECK can't be altered, so the table is rebuilt; migrate() runs this with
  -- foreign keys off, so dropping the old table doesn't cascade to the tables that reference it.
  CREATE TABLE groups_new (
    id         TEXT PRIMARY KEY,                 -- HMAC of the Telegram chat or Discord server id; random for web groups
    created_at INTEGER NOT NULL,
    name_enc   TEXT,
    kind       TEXT NOT NULL DEFAULT 'telegram' CHECK (kind IN ('telegram', 'web', 'discord')),
    owner_id   TEXT REFERENCES users(id) ON DELETE SET NULL,
    chat_enc   TEXT,
    guild_enc  TEXT
  ) STRICT;
  INSERT INTO groups_new (id, created_at, name_enc, kind, owner_id, chat_enc)
    SELECT id, created_at, name_enc, kind, owner_id, chat_enc FROM groups;
  DROP TABLE groups;
  ALTER TABLE groups_new RENAME TO groups;
  `,

  /* 26: each login's own names */ `
  -- The names a login has on its platform (AES-GCM, like users.name_enc and full_name_enc),
  -- refreshed whenever it is used. A Telegram or Discord group shows its members by these, so a
  -- Discord server never sees the Telegram name of an account that has both (src/services/groups.ts);
  -- NULL falls back to the account's own names. Only the Discord bot writes them so far: the
  -- account's names already follow Telegram when it has a Telegram login.
  ALTER TABLE identities ADD COLUMN name_enc TEXT;
  ALTER TABLE identities ADD COLUMN full_name_enc TEXT;
  `,

  /* 27: event screens in Discord Activities */ `
  -- The Discord Activity (web/src/routes/discord) shows the server's group's screen in a voice
  -- channel. Each participant gets a short-lived screen token, bound to the Activity instance and
  -- to them (holder: Crypto.activityKey of both; a new one replaces theirs). Kept apart from
  -- screen_tokens: no account made them (anyone in the call may watch, member or not) and they
  -- don't count against a group's screen links.
  CREATE TABLE activity_screens (
    token_hash TEXT PRIMARY KEY,                 -- Crypto.webTokenKey
    group_id   TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
    holder     TEXT NOT NULL UNIQUE,             -- Crypto.activityKey(instance id, Discord user id)
    created_at INTEGER NOT NULL,                 -- epoch ms
    expires_at INTEGER NOT NULL                  -- epoch ms
  ) STRICT;
  CREATE INDEX activity_screens_group ON activity_screens (group_id);
  CREATE INDEX activity_screens_expires ON activity_screens (expires_at);
  `,
  `
  -- Who holds an Activity token, so that they can log drinks from the Activity: Crypto.identityKey
  -- of their Discord id. Not an account id: the account is looked up on every request, so a /moro
  -- after opening the Activity counts, and a removed login stops working at once.
  ALTER TABLE activity_screens ADD COLUMN identity TEXT;
  `,

  /* 29: staying off screens entirely */ `
  -- How a member appears on the group's screens (screen links, Cast, the Discord Activity): by
  -- name, as "Nimetön n", or not at all. Replaces hide_on_screen (1 = 'anonymous').
  ALTER TABLE group_members ADD COLUMN on_screen TEXT NOT NULL DEFAULT 'name' CHECK (on_screen IN ('name', 'anonymous', 'absent'));
  UPDATE group_members SET on_screen = 'anonymous' WHERE hide_on_screen = 1;
  ALTER TABLE group_members DROP COLUMN hide_on_screen;
  `,

  /* 30: restricting misbehaving accounts */ `
  -- An admin can stop an account from using the service ('all': only exporting and deleting its
  -- data still work) or from one shared thing ('products': adding or changing user-added barcode
  -- products; 'reports': reporting them). One row per account and scope; until NULL means until
  -- an admin lifts it. Ended ones are deleted (src/services/restrictions.ts), and all go with the
  -- account. No reason is stored.
  CREATE TABLE account_restrictions (
    user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    scope      TEXT NOT NULL CHECK (scope IN ('all', 'products', 'reports')),
    until      INTEGER,                          -- epoch ms; NULL = until lifted
    created_at INTEGER NOT NULL,                 -- epoch ms
    PRIMARY KEY (user_id, scope)
  ) STRICT;
  CREATE INDEX account_restrictions_until ON account_restrictions (until);
  `,
  /* 31: anonymous Alkometriikka feature usage */ `
  -- Daily counters for catalogue search and barcode lookups, by where they were made (surface)
  -- and what came of them (outcome). No user, query, barcode or event timestamp is stored.
  CREATE TABLE feature_usage (
    day     TEXT NOT NULL,                       -- Helsinki date, YYYY-MM-DD
    feature TEXT NOT NULL,                       -- 'search' | 'barcode'
    surface TEXT NOT NULL,                       -- 'telegram' | 'discord' | 'web' | 'inline'
    outcome TEXT NOT NULL,
    uses    INTEGER NOT NULL CHECK (uses > 0),
    PRIMARY KEY (day, feature, surface, outcome)
  ) STRICT;
  `,

  /* 32: web group roles */ `
  -- Roles in a web group besides its owner (groups.owner_id, not a role): 'admin' (appointed by the
  -- owner) renames the group, removes members who aren't admins, gives and takes 'inviter', ends
  -- any jam and stops any screen link; 'inviter' may start jams and make screen links; a 'member'
  -- may do neither. Unused for Telegram and Discord groups.
  ALTER TABLE group_members ADD COLUMN role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('member', 'inviter', 'admin'));
  `,

  /* 33: body data encrypted */ (db, crypto) => {
    // Weight, height and gender become one AES-GCM value (src/db/body.ts), in the account and in
    // the copy kept with each calibration reading. Pending typed input is encrypted whole, as
    // registration keeps the body data typed so far there. The columns' NOT NULLs and CHECKs can't
    // be altered, so both tables are rebuilt (foreign keys are off here, see migrate()).
    db.run(`
      CREATE TABLE users_new (
        id                    TEXT PRIMARY KEY,      -- random account id (HMAC of the Telegram id for old accounts)
        name_enc              TEXT NOT NULL,         -- AES-GCM encrypted display name
        full_name_enc         TEXT,                  -- AES-GCM encrypted full name
        chart_name            TEXT NOT NULL DEFAULT 'full' CHECK (chart_name IN ('full', 'username')),
        body_enc              TEXT NOT NULL,         -- AES-GCM encrypted weight, height and gender (src/db/body.ts)
        accepted_terms_at     INTEGER,               -- epoch ms
        created_at            INTEGER NOT NULL,      -- epoch ms
        last_active_at        INTEGER NOT NULL,      -- epoch ms, drives inactivity deletion
        inactivity_warned_at  INTEGER,               -- epoch ms, set when the deletion warning was sent
        announcements_seen_at INTEGER NOT NULL DEFAULT 0,
        bac_model             TEXT NOT NULL DEFAULT 'default' CHECK (bac_model IN ('default', 'calibrated')),
        bac_model_trial       INTEGER NOT NULL DEFAULT 0 CHECK (bac_model_trial IN (0, 1))
      ) STRICT`);
    db.run(`
      INSERT INTO users_new (id, name_enc, full_name_enc, chart_name, body_enc, accepted_terms_at, created_at,
        last_active_at, inactivity_warned_at, announcements_seen_at, bac_model, bac_model_trial)
      SELECT id, name_enc, full_name_enc, chart_name, '', accepted_terms_at, created_at,
        last_active_at, inactivity_warned_at, announcements_seen_at, bac_model, bac_model_trial FROM users`);
    sealAll(db, crypto, "users", "id");
    db.run("DROP TABLE users");
    db.run("ALTER TABLE users_new RENAME TO users");
    db.run("CREATE INDEX users_last_active ON users (last_active_at)");

    db.run(`
      CREATE TABLE calibration_observations_new (
        id           INTEGER PRIMARY KEY,
        user_id      TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        measured_at  INTEGER NOT NULL,               -- epoch ms
        value        REAL NOT NULL CHECK (value >= 0),  -- as the device showed it, in unit
        unit         TEXT NOT NULL CHECK (unit IN ('permille', 'percent', 'mg_l')),
        breath_ratio INTEGER CHECK (breath_ratio > 0),  -- mg/l → ‰ conversion used; NULL for other units
        permille     REAL NOT NULL CHECK (permille >= 0),
        device_maker TEXT,
        device_model TEXT,
        notes_enc    TEXT,                           -- AES-GCM encrypted free text
        body_enc     TEXT NOT NULL,                  -- AES-GCM encrypted body data when added (src/db/body.ts)
        created_at   INTEGER NOT NULL,               -- epoch ms
        updated_at   INTEGER NOT NULL                -- epoch ms
      ) STRICT`);
    db.run(`
      INSERT INTO calibration_observations_new (id, user_id, measured_at, value, unit, breath_ratio, permille,
        device_maker, device_model, notes_enc, body_enc, created_at, updated_at)
      SELECT id, user_id, measured_at, value, unit, breath_ratio, permille,
        device_maker, device_model, notes_enc, '', created_at, updated_at FROM calibration_observations`);
    sealAll(db, crypto, "calibration_observations", "id");
    db.run("DROP TABLE calibration_observations");
    db.run("ALTER TABLE calibration_observations_new RENAME TO calibration_observations");
    db.run("CREATE INDEX calibration_observations_user ON calibration_observations (user_id, measured_at)");

    const setState = db.query("UPDATE pending SET state = ? WHERE user_id = ?");
    for (const p of db.query("SELECT user_id, state FROM pending").all() as { user_id: string; state: string }[]) {
      setState.run(crypto.encrypt(p.state), p.user_id);
    }
  },

  /* 34: the website installed as an app */ `
  -- When the session was last used from the site installed as an app (a PWA in its own window),
  -- so admins can count the accounts that use the installed app. NULL: never. It goes with the
  -- session (expiry, sign-out).
  ALTER TABLE web_sessions ADD COLUMN app_seen_at INTEGER;  -- epoch ms

  -- Daily counters for the site's install prompt and for installs, by where the install was
  -- offered (source) and how (method). No user, session or event timestamp is stored.
  CREATE TABLE app_install_usage (
    day    TEXT NOT NULL,                        -- Helsinki date, YYYY-MM-DD
    event  TEXT NOT NULL,                        -- AppInstallEvent in shared/api.ts
    source TEXT NOT NULL,                        -- 'popup' | 'settings' | 'browser'
    method TEXT NOT NULL,                        -- 'prompt' | 'ios' | 'menu' | 'mac' | 'unknown'
    uses   INTEGER NOT NULL CHECK (uses > 0),
    PRIMARY KEY (day, event, source, method)
  ) STRICT;
  `,

  /* 35: drinks sent again by the website's offline outbox */ `
  -- A random key the website gives a drink it logs (web/src/lib/outbox.ts), so a drink sent again
  -- after a lost answer (a connection that dropped, the app sending its queue later) is recognised
  -- and not logged twice. NULL for drinks logged any other way.
  ALTER TABLE drinks ADD COLUMN client_key TEXT;
  CREATE UNIQUE INDEX drinks_client_key ON drinks (user_id, client_key) WHERE client_key IS NOT NULL;
  `,

  /* 36: the bots' language */ `
  -- The language the bots use with the account (src/i18n.ts). NULL: not chosen, so each platform's
  -- own language decides (Telegram's language_code, Discord's locale). Accounts from before English
  -- keep Finnish, so nobody's bot changes language by itself.
  ALTER TABLE users ADD COLUMN locale TEXT CHECK (locale IN ('fi', 'en'));
  UPDATE users SET locale = 'fi';
  `,

  /* 37: announcement messages opt-out */ `
  -- 1: "push: true" announcements are sent to the account (Telegram, Discord DM, Web Push).
  -- 0: they wait for the site's banner and the bots' next answer. Warnings before deletion still come.
  ALTER TABLE users ADD COLUMN announcement_messages INTEGER NOT NULL DEFAULT 1 CHECK (announcement_messages IN (0, 1));
  `,

  /* 38: announcements no channel could deliver */ `
  -- The newest "push: true" announcement (publishedAt, epoch ms) the job found no channel for
  -- (blocked bot, closed DMs, no push subscription). It doesn't send those again, even after a
  -- restart; they wait for the banner and the bots' next answer. 0: none.
  ALTER TABLE users ADD COLUMN announcements_unreachable_at INTEGER NOT NULL DEFAULT 0;
  `,

  /* 39: the year review's counts */ `
  -- Daily counters for the year review (routes/year): opened, watched to its last card, shared as
  -- a picture, by the year reviewed. No user, session or time is stored; the browser keeps
  -- (localStorage) that it already counted itself, so each browser counts once per year and event.
  CREATE TABLE year_review_usage (
    year  INTEGER NOT NULL,
    day   TEXT NOT NULL,                         -- Helsinki date, YYYY-MM-DD
    event TEXT NOT NULL CHECK (event IN ('opened', 'finished', 'shared')),
    uses  INTEGER NOT NULL CHECK (uses > 0),
    PRIMARY KEY (year, day, event)
  ) STRICT;
  `,

  /* 40: mixed drinks */ `
  -- A drink built from parts and saved by its maker (lib/mix.ts, services/mixes.ts): logging it adds
  -- one drink of alcohol_mg and kcal, worked out from the parts when saved. Gone with the account.
  CREATE TABLE mixes (
    id         INTEGER PRIMARY KEY,
    user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name       TEXT NOT NULL,
    parts      TEXT NOT NULL,                    -- JSON: [{name, cl, percent, kcal100, productId}]
    alcohol_mg INTEGER NOT NULL CHECK (alcohol_mg > 0),
    kcal       INTEGER,                          -- NULL when a part's energy is unknown
    created_at INTEGER NOT NULL,                 -- epoch ms
    updated_at INTEGER NOT NULL
  ) STRICT;
  CREATE INDEX mixes_user ON mixes (user_id, created_at);
  `,

  /* 41: the morning after */ `
  -- How a night felt the next day, rated by the person (lib/hangover.ts, services/hangovers.ts).
  -- Shown only to them. The night is named by the Helsinki date its noon-to-noon window begins on.
  CREATE TABLE hangovers (
    user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    night      TEXT NOT NULL,                    -- YYYY-MM-DD
    rating_enc TEXT NOT NULL,                    -- AES-GCM encrypted: 0 (fine) to 4 (awful)
    created_at INTEGER NOT NULL,                 -- epoch ms
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (user_id, night)
  ) STRICT;
  `,

  /* 42: Swedish */ `
  -- users.locale (migration 36) also takes 'sv'. A CHECK can't be altered, so the table is rebuilt
  -- (foreign keys are off while migrating, see migrate()); everything else stays as it was.
  CREATE TABLE users_new (
    id                    TEXT PRIMARY KEY,      -- random account id (HMAC of the Telegram id for old accounts)
    name_enc              TEXT NOT NULL,         -- AES-GCM encrypted display name
    full_name_enc         TEXT,                  -- AES-GCM encrypted full name
    chart_name            TEXT NOT NULL DEFAULT 'full' CHECK (chart_name IN ('full', 'username')),
    body_enc              TEXT NOT NULL,         -- AES-GCM encrypted weight, height and gender (src/db/body.ts)
    accepted_terms_at     INTEGER,               -- epoch ms
    created_at            INTEGER NOT NULL,      -- epoch ms
    last_active_at        INTEGER NOT NULL,      -- epoch ms, drives inactivity deletion
    inactivity_warned_at  INTEGER,               -- epoch ms, set when the deletion warning was sent
    announcements_seen_at INTEGER NOT NULL DEFAULT 0,
    bac_model             TEXT NOT NULL DEFAULT 'default' CHECK (bac_model IN ('default', 'calibrated')),
    bac_model_trial       INTEGER NOT NULL DEFAULT 0 CHECK (bac_model_trial IN (0, 1)),
    locale                TEXT CHECK (locale IN ('fi', 'en', 'sv')),
    announcement_messages INTEGER NOT NULL DEFAULT 1 CHECK (announcement_messages IN (0, 1)),
    announcements_unreachable_at INTEGER NOT NULL DEFAULT 0
  ) STRICT;
  INSERT INTO users_new (id, name_enc, full_name_enc, chart_name, body_enc, accepted_terms_at, created_at,
    last_active_at, inactivity_warned_at, announcements_seen_at, bac_model, bac_model_trial, locale,
    announcement_messages, announcements_unreachable_at)
  SELECT id, name_enc, full_name_enc, chart_name, body_enc, accepted_terms_at, created_at,
    last_active_at, inactivity_warned_at, announcements_seen_at, bac_model, bac_model_trial, locale,
    announcement_messages, announcements_unreachable_at FROM users;
  DROP TABLE users;
  ALTER TABLE users_new RENAME TO users;
  CREATE INDEX users_last_active ON users (last_active_at);
  `,

  /* 43: the account's name apart from its logins' */ splitNames,

  /* 44: several pikakutsus per group, with names, also without an end */ `
  -- A group may have several join links at once (one for each poster or event map, say), told apart
  -- by an optional name only those who may invite see. A NULL expires_at never ends by itself, so a
  -- link now goes with its starter's account (it used to stay, for a week at most).
  CREATE TABLE group_jams_new (
    code_hash  TEXT PRIMARY KEY,                 -- Crypto.webTokenKey
    group_id   TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
    code_enc   TEXT NOT NULL,                    -- AES-GCM, for showing the link to those who may invite
    name_enc   TEXT,                             -- AES-GCM
    started_by TEXT REFERENCES users(id) ON DELETE CASCADE,
    started_at INTEGER NOT NULL,                 -- epoch ms
    expires_at INTEGER                           -- epoch ms, NULL = until ended
  ) STRICT;
  INSERT INTO group_jams_new (code_hash, group_id, code_enc, started_by, started_at, expires_at)
    SELECT code_hash, group_id, code_enc, started_by, started_at, expires_at FROM group_jams;
  DROP TABLE group_jams;
  ALTER TABLE group_jams_new RENAME TO group_jams;
  CREATE INDEX group_jams_group ON group_jams (group_id);
  `,

  /* 45: screen links made by casting to a TV */ `
  -- Set for a link the group page made to cast it: when a TV last followed it, epoch ms (at first
  -- when it was made). Such a link ends with its cast (services/screens.ts); NULL for all others.
  ALTER TABLE screen_tokens ADD COLUMN cast_seen_at INTEGER;
  `,

  /* 46: how many joined with a pikakutsu, and pikakutsut on event screens */ `
  -- Only a count: which member came with which link is not kept.
  ALTER TABLE group_jams ADD COLUMN joins INTEGER NOT NULL DEFAULT 0;
  -- The join link whose QR code the screen shows instead of the group page's, when its maker chose
  -- one. When that link ends the screen goes back to the group's page.
  ALTER TABLE screen_tokens ADD COLUMN jam_hash TEXT REFERENCES group_jams(code_hash) ON DELETE SET NULL;
  `,

  /* 47: the yearly post to Telegram groups */ `
  -- The latest year whose review the group has been told of (src/bot/groupyearpost.ts), and whether
  -- somebody in it turned such messages off.
  ALTER TABLE groups ADD COLUMN year_post INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE groups ADD COLUMN posts_off INTEGER NOT NULL DEFAULT 0 CHECK (posts_off IN (0, 1));
  `,

  /* 48: a web group's note and event */ `
  -- The note its owner or an admin pinned on the group's page (encrypted), and whether its screens show it.
  ALTER TABLE groups ADD COLUMN note_enc TEXT;
  ALTER TABLE groups ADD COLUMN note_on_screen INTEGER NOT NULL DEFAULT 0 CHECK (note_on_screen IN (0, 1));
  -- When the group's event begins and ends, for its recap (src/lib/eventrecap.ts); both or neither.
  ALTER TABLE groups ADD COLUMN event_from INTEGER;
  ALTER TABLE groups ADD COLUMN event_to INTEGER;
  `,

  /* 49: the event's time on invites */ `
  -- Whether the group's join links (and what is printed of them) tell when its event is.
  ALTER TABLE groups ADD COLUMN event_on_invites INTEGER NOT NULL DEFAULT 0 CHECK (event_on_invites IN (0, 1));
  `,

  /* 50: where new people come from */ `
  -- Daily counters of known links to the site (?from=<source>): visits by signed-out people and
  -- the accounts made after one. No user, session or event timestamp is stored.
  CREATE TABLE signup_source_usage (
    day    TEXT NOT NULL,                        -- Helsinki date, YYYY-MM-DD
    source TEXT NOT NULL,                        -- SignupSource in shared/api.ts
    event  TEXT NOT NULL,                        -- 'visit' | 'account' | 'local'
    method TEXT NOT NULL,                        -- SignupMethod for 'account', otherwise ''
    uses   INTEGER NOT NULL CHECK (uses > 0),
    PRIMARY KEY (day, source, event, method)
  ) STRICT;
  `,

  /* 51: the website's keys of drinks taken back */ `
  -- drinks.client_key goes with its row, so a drink deleted while the website's offline outbox still
  -- waited for its answer was logged again by the next try (as was one whose Kumoa got here before
  -- the drink itself). Only the random key and the time, for as long as the outbox may send it again
  -- (Drinks.pruneDeletedKeys); nothing about the drink.
  CREATE TABLE deleted_drink_keys (
    user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    client_key TEXT NOT NULL,
    deleted_at INTEGER NOT NULL,                 -- epoch ms
    PRIMARY KEY (user_id, client_key)
  ) STRICT, WITHOUT ROWID;
  CREATE INDEX deleted_drink_keys_time ON deleted_drink_keys (deleted_at);
  `,

  /* 52: one's own order of the groups list */ `
  -- Where the group is in the member's own list on the website, from 0; null until they have
  -- arranged it (and for a group joined after that, which is listed first).
  ALTER TABLE group_members ADD COLUMN position INTEGER CHECK (position >= 0);
  `,

  /* 53: mixed drinks, error reports and imported group ids no longer readable */ sealTexts,

  /* 54: breathalyzer readings encrypted */ sealReadings,

  /* 55: confirming again with a login, sessions' longest life, admin passkeys */ `
  -- When the person last proved who they are in this session: signing in, or confirming again before
  -- an export, a deletion or a change of logins. 0: not since this was added.
  ALTER TABLE web_sessions ADD COLUMN verified_at INTEGER NOT NULL DEFAULT 0;  -- epoch ms
  -- The passkey (passkeys.id) that proof was made with, if it was one: /admin asks for it.
  ALTER TABLE web_sessions ADD COLUMN verified_passkey TEXT;
  -- The passkey the session was signed in with: removing it ends the session.
  ALTER TABLE web_sessions ADD COLUMN passkey_id TEXT;
  -- Since when this passkey opens /admin on an admin's account (src/ops/adminpasskeys.ts); null: it doesn't.
  ALTER TABLE passkeys ADD COLUMN admin_since INTEGER;  -- epoch ms
  -- No session outlives 90 days from its sign-in (SESSION_MAX_MS) from now on.
  UPDATE web_sessions SET expires_at = min(expires_at, created_at + 7776000000);
  `,
  /* 56: a place for the personal model's parameters encrypted */ `
  -- Sealed (src/lib/sealed.ts) dose factor, elimination rate and model version as JSON. When it is
  -- set, the three columns are NULL and this counts. Read already; written with format 1.
  ALTER TABLE bac_model_history ADD COLUMN params_enc TEXT;
  `,

  /* 57: a bigger web group, by an admin's decision */ `
  -- How many members a web group takes; null: the ordinary limit (MAX_WEB_GROUP_MEMBERS). Set on
  -- /admin (BIG_GROUP_LIMITS), for a big event.
  ALTER TABLE groups ADD COLUMN member_limit INTEGER CHECK (member_limit > 0);
  `,

  /* 58: every encrypted value sealed for its column and row, and padded; the personal model's parameters encrypted */ resealAll,

  /* 59: old drinks deleted automatically, for those who choose it */ `
  -- The age in months after which the account's drinks, readings and mornings' ratings are deleted
  -- (services/olddrinks.ts); null: never.
  ALTER TABLE users ADD COLUMN delete_old_months INTEGER CHECK (delete_old_months >= 12);
  `,

  /* 60: personal API tokens */ `
  -- For people's own scripts (services/apitokens.ts): they read, and may log drinks if their maker said so.
  CREATE TABLE api_tokens (
    token_hash   TEXT PRIMARY KEY,               -- Crypto.webTokenKey
    account_id   TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name_enc     TEXT NOT NULL,                  -- sealed (src/lib/sealed.ts): what the person calls it
    can_log      INTEGER NOT NULL CHECK (can_log IN (0, 1)),
    created_at   INTEGER NOT NULL,               -- epoch ms
    expires_at   INTEGER NOT NULL,               -- epoch ms
    last_used_at INTEGER                         -- epoch ms, to within a few minutes; null: never used
  ) STRICT;
  CREATE INDEX api_tokens_account ON api_tokens (account_id);
  CREATE INDEX api_tokens_expires ON api_tokens (expires_at);
  `,

  /* 61: a personal API token may change the favourites, if its maker said so */ `
  ALTER TABLE api_tokens ADD COLUMN can_edit_favorites INTEGER NOT NULL DEFAULT 0 CHECK (can_edit_favorites IN (0, 1));
  `,

  /* 62: a removed favourite's id is never given to another */ `
  -- Scripts keep these ids (/api/v1): without AUTOINCREMENT, the newest one's id went to the next
  -- favourite added, and a button would have logged a drink it wasn't made for.
  CREATE TABLE favorites_new (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    description TEXT NOT NULL,
    alcohol_mg  INTEGER NOT NULL,
    product_id  TEXT,
    kcal        INTEGER,
    created_at  INTEGER NOT NULL,
    UNIQUE (user_id, description, alcohol_mg)
  ) STRICT;
  INSERT INTO favorites_new (id, user_id, description, alcohol_mg, product_id, kcal, created_at)
    SELECT id, user_id, description, alcohol_mg, product_id, kcal, created_at FROM favorites;
  DROP TABLE favorites;
  ALTER TABLE favorites_new RENAME TO favorites;
  `,

  /* 63: a personal API token may show the estimate alone; a removed mix's id is never given to another */ `
  ALTER TABLE api_tokens ADD COLUMN can_read_drinks INTEGER NOT NULL DEFAULT 1 CHECK (can_read_drinks IN (0, 1));

  -- As the favourites' in 62: scripts log mixes by id too.
  CREATE TABLE mixes_new (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name_enc   TEXT NOT NULL,                    -- sealed (src/lib/sealed.ts)
    parts_enc  TEXT NOT NULL,                    -- sealed JSON: [{name, cl, percent, kcal100, productId}]
    alcohol_mg INTEGER NOT NULL CHECK (alcohol_mg > 0),
    kcal       INTEGER,                          -- NULL when a part's energy is unknown
    created_at INTEGER NOT NULL,                 -- epoch ms
    updated_at INTEGER NOT NULL
  ) STRICT;
  INSERT INTO mixes_new (id, user_id, name_enc, parts_enc, alcohol_mg, kcal, created_at, updated_at)
    SELECT id, user_id, name_enc, parts_enc, alcohol_mg, kcal, created_at, updated_at FROM mixes;
  DROP TABLE mixes;
  ALTER TABLE mixes_new RENAME TO mixes;
  CREATE INDEX mixes_user ON mixes (user_id, created_at);
  `,

  /* 64: a personal API token may add products for barcodes nobody knows, if its maker said so */ `
  ALTER TABLE api_tokens ADD COLUMN can_add_products INTEGER NOT NULL DEFAULT 0 CHECK (can_add_products IN (0, 1));
  `,

  /* 65: the owner is told once that a personal API token is about to expire */ `
  ALTER TABLE api_tokens ADD COLUMN expiry_warned_at INTEGER;   -- epoch ms; null: not told
  `,

  /* 66: anonymous use of the API for people's own scripts */ `
  -- Daily counters of /api/v1's requests by route. No user, token or event timestamp is stored.
  CREATE TABLE api_usage (
    day     TEXT NOT NULL,                       -- Helsinki date, YYYY-MM-DD
    route   TEXT NOT NULL,                       -- its pattern, 'GET /drinks'
    outcome TEXT NOT NULL CHECK (outcome IN ('ok', 'refused')),
    uses    INTEGER NOT NULL CHECK (uses > 0),
    PRIMARY KEY (day, route, outcome)
  ) STRICT;
  `,

  /* 67: how fast the site opens for real visitors */ `
  -- Daily counters of measured page loads by step (shared/pagespeed.ts). No user, address or single visit's numbers are stored.
  CREATE TABLE page_speed_usage (
    day    TEXT NOT NULL,                        -- Helsinki date, YYYY-MM-DD
    page   TEXT NOT NULL,                        -- the route the visit began on, '/groups/[id]' or 'other'
    device TEXT NOT NULL CHECK (device IN ('phone', 'wide')),
    metric TEXT NOT NULL CHECK (metric IN ('lcp', 'inp', 'cls')),
    step   INTEGER NOT NULL,                     -- the step's upper end, ms (cls: thousandths)
    uses   INTEGER NOT NULL CHECK (uses > 0),
    PRIMARY KEY (day, page, device, metric, step)
  ) STRICT;
  `,

  /* 68: how many use the website without an account */ `
  -- Daily counters for local accounts (LOCAL_ACCOUNTS), whose data is only in the browser: begun,
  -- used that day (each browser once a day; it remembers the date itself) and moved to an account.
  -- No user, browser or time is stored.
  CREATE TABLE local_account_usage (
    day   TEXT NOT NULL,                         -- Helsinki date, YYYY-MM-DD
    event TEXT NOT NULL CHECK (event IN ('started', 'used', 'moved')),
    uses  INTEGER NOT NULL CHECK (uses > 0),
    PRIMARY KEY (day, event)
  ) STRICT;
  `,

  /* 69: event screens controlled from a phone */ `
  -- What was picked for the screen on the group's page (shared/api.ts ScreenRemote, JSON): how it
  -- looks, when each was picked, never who picked it. NULL until something is.
  ALTER TABLE screen_tokens ADD COLUMN remote TEXT;
  `,

  /* 70: problems and ideas sent to the admins from the settings */ `
  -- Gone when an admin marks it handled, after 90 days, or with the account. Admins see the message,
  -- not who sent it. AUTOINCREMENT: an admin's page left open must not clear a newer one by an old id.
  CREATE TABLE feedback (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    kind        TEXT NOT NULL CHECK (kind IN ('problem', 'idea')),
    content_enc TEXT NOT NULL,                   -- sealed JSON (src/lib/sealed.ts): {message, details}
    created_at  INTEGER NOT NULL                 -- epoch ms
  ) STRICT;
  CREATE INDEX feedback_user ON feedback (user_id);
  `,

  /* 71: whether people and groups stay (src/services/growth.ts) */ `
  -- The evenings a group was itself used: a command in its chat or server, or its page or screen
  -- opened. One row however often, never who or what. That members drink on the same night can be
  -- chance in a big group; this tells they used Bläkkiskili together. Goes with the group.
  CREATE TABLE group_use_nights (
    group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
    night    TEXT NOT NULL,                      -- the Helsinki date the noon-to-noon night begins on, YYYY-MM-DD
    PRIMARY KEY (group_id, night)
  ) STRICT, WITHOUT ROWID;

  -- Deleted accounts by the month they joined, so that a month's newcomers don't seem to have been
  -- fewer, or to have stayed better, than they did. No user, and only months.
  CREATE TABLE account_deletions (
    joined  TEXT NOT NULL,                       -- Helsinki month, YYYY-MM
    deleted TEXT NOT NULL,                       -- Helsinki month, YYYY-MM
    uses    INTEGER NOT NULL CHECK (uses > 0),
    PRIMARY KEY (joined, deleted)
  ) STRICT;
  `,

  /* 72: how many open a group's year review */ `
  -- As year_review_usage (39) counts people's own. Neither the user nor the group is stored.
  CREATE TABLE group_year_review_usage (
    year  INTEGER NOT NULL,
    day   TEXT NOT NULL,                         -- Helsinki date, YYYY-MM-DD
    event TEXT NOT NULL CHECK (event IN ('opened', 'finished', 'shared')),
    uses  INTEGER NOT NULL CHECK (uses > 0),
    PRIMARY KEY (year, day, event)
  ) STRICT;
  `,
];

/** The encrypted columns when migration 58 was written, with what their rows are known by (as in SEALED, src/lib/sealed.ts). */
const SEALED_58 = [
  ["users", "name_enc", "id"],
  ["users", "full_name_enc", "id"],
  ["users", "body_enc", "id"],
  ["identities", "name_enc", "id"],
  ["identities", "full_name_enc", "id"],
  ["identities", "contact_enc", "id"],
  ["groups", "name_enc", "id"],
  ["groups", "chat_enc", "id"],
  ["groups", "guild_enc", "id"],
  ["groups", "note_enc", "id"],
  ["group_jams", "code_enc", "code_hash"],
  ["group_jams", "name_enc", "code_hash"],
  ["push_subscriptions", "endpoint_enc", "endpoint_hash"],
  ["push_subscriptions", "p256dh_enc", "endpoint_hash"],
  ["push_subscriptions", "auth_enc", "endpoint_hash"],
  ["calibration_observations", "reading_enc", "user_id"],
  ["calibration_observations", "notes_enc", "user_id"],
  ["calibration_observations", "body_enc", "user_id"],
  ["hangovers", "rating_enc", "user_id || ':' || night"],
  ["mixes", "name_enc", "user_id"],
  ["mixes", "parts_enc", "user_id"],
  ["custom_product_reports", "message_enc", "ean || ':' || reported_by"],
  ["pending", "state", "user_id"],
] as const;

/**
 * Migration 58: every value still in format 0 is written again in format 1 (src/lib/sealed.ts), and
 * the personal model's parameters, plain numbers until now, are encrypted. A value that doesn't open
 * is left as it is: it was unreadable before this too, and must not keep the bot from starting.
 */
function resealAll(db: Database, crypto: MigrationCrypto): void {
  for (const [table, name, key] of SEALED_58) {
    const column = `${table}.${name}` as SealedColumn;
    const set = db.query(`UPDATE ${table} SET ${name} = ? WHERE rowid = ?`);
    const rows = db.query(`SELECT rowid AS n, ${key} AS key, ${name} AS value FROM ${table} WHERE ${name} NOT LIKE 'v1.%'`).all() as { n: number; key: string; value: string }[];
    let unreadable = 0;
    for (const { n, key, value } of rows) {
      let plain: string;
      try {
        plain = crypto.open(column, key, value);
      } catch {
        unreadable += 1;
        continue;
      }
      const sealed = crypto.seal(column, key, plain);
      if (crypto.open(column, key, sealed) !== plain) throw new Error(`Migration 58: a value of ${column} changed when sealed again`);
      set.run(sealed, n);
    }
    if (unreadable) console.warn(`Migration 58: ${unreadable} of ${rows.length} value(s) of ${column} don't open, left as they were`);
  }

  // As src/services/bacmodel.ts writes them. The default model's rows have no parameters.
  const set = db.query("UPDATE bac_model_history SET dose_factor = NULL, elimination_rate = NULL, model_version = NULL, params_enc = ? WHERE user_id = ? AND from_at = ?");
  const segments = db
    .query("SELECT user_id AS userId, from_at AS at, dose_factor AS doseFactor, elimination_rate AS eliminationRate, model_version AS version FROM bac_model_history WHERE dose_factor IS NOT NULL")
    .all() as { userId: string; at: number; doseFactor: number; eliminationRate: number; version: string }[];
  for (const { userId, at, ...params } of segments) set.run(crypto.seal("bac_model_history.params_enc", `${userId}:${at}`, JSON.stringify(params)), userId, at);
}

/**
 * Migration 43: users.name_enc was both the person's name and a copy of Telegram's. Each chat login
 * now keeps its own names (Telegram's too), and users.name_follows says which login the account's
 * name is kept in step with; NULL is a name typed on the website, which no login changes.
 */
function splitNames(db: Database, crypto: MigrationCrypto): void {
  db.run("ALTER TABLE users ADD COLUMN name_follows TEXT CHECK (name_follows IN ('telegram', 'discord'))");
  type Login = { id: string; account_id: string; platform: string; name_enc: string | null; full_name_enc: string | null };
  const logins = new Map<string, Login[]>();
  for (const l of db.query("SELECT id, account_id, platform, name_enc, full_name_enc FROM identities ORDER BY created_at, rowid").all() as Login[]) {
    logins.set(l.account_id, [...(logins.get(l.account_id) ?? []), l]);
  }
  const follow = db.query("UPDATE users SET name_follows = ? WHERE id = ?");
  const typed = db.query("UPDATE users SET full_name_enc = NULL WHERE id = ?");
  const nameLogin = db.query("UPDATE identities SET name_enc = ?, full_name_enc = ? WHERE id = ?");
  for (const u of db.query("SELECT id, name_enc, full_name_enc FROM users").all() as { id: string; name_enc: string; full_name_enc: string | null }[]) {
    const own = logins.get(u.id) ?? []; // oldest first
    const telegram = own.find((l) => l.platform === "telegram");
    const discord = own.find((l) => l.platform === "discord");
    const isDiscords = !!discord?.name_enc && crypto.decrypt(discord.name_enc) === crypto.decrypt(u.name_enc);
    // Telegram was linked later to an account named elsewhere, and its bot hasn't renamed it yet:
    // the name is still Discord's, or typed on the site (which gives no full name).
    const elsewhere = own[0] !== telegram && (u.full_name_enc === null || (isDiscords && own.indexOf(discord!) < own.indexOf(telegram!)));
    if (telegram && !elsewhere) {
      nameLogin.run(u.name_enc, u.full_name_enc, telegram.id);
      follow.run("telegram", u.id);
    } else if (isDiscords && u.full_name_enc !== null) {
      follow.run("discord", u.id);
    } else {
      // Typed: a full name left behind is an older one of Discord's, or of a removed Telegram login.
      typed.run(u.id);
    }
  }
}

/**
 * Migration 53: what people typed into mixed drinks and product error reports is encrypted, and the
 * original bot's group ids, plain sha256 of a chat id that can be found by trying them all, are
 * keyed. As a function migration it also has the file rewritten, which clears what rows deleted
 * before openDatabase() turned secure_delete on had left in it.
 */
function sealTexts(db: Database, crypto: MigrationCrypto): void {
  db.run("ALTER TABLE mixes RENAME COLUMN name TO name_enc");
  db.run("ALTER TABLE mixes RENAME COLUMN parts TO parts_enc");
  const setMix = db.query("UPDATE mixes SET name_enc = ?, parts_enc = ? WHERE id = ?");
  for (const m of db.query("SELECT id, name_enc AS name, parts_enc AS parts FROM mixes").all() as { id: number; name: string; parts: string }[]) {
    setMix.run(crypto.encrypt(m.name), crypto.encrypt(m.parts), m.id);
  }

  db.run("ALTER TABLE custom_product_reports RENAME COLUMN message TO message_enc");
  const setReport = db.query("UPDATE custom_product_reports SET message_enc = ? WHERE rowid = ?");
  for (const r of db.query("SELECT rowid AS id, message_enc AS message FROM custom_product_reports").all() as { id: number; message: string }[]) {
    setReport.run(crypto.encrypt(r.message), r.id);
  }

  const setGroup = db.query("UPDATE legacy_group_memberships SET legacy_group_id = ? WHERE legacy_group_id = ?");
  for (const g of db.query("SELECT DISTINCT legacy_group_id AS id FROM legacy_group_memberships").all() as { id: string }[]) {
    setGroup.run(crypto.legacyGroupKey(g.id), g.id);
  }
}

/**
 * Migration 54: what the breathalyzer showed and the device become one AES-GCM value
 * (src/db/reading.ts). The columns' NOT NULLs can't be altered, so the table is rebuilt.
 */
function sealReadings(db: Database, crypto: MigrationCrypto): void {
  db.run(`
    CREATE TABLE calibration_observations_new (
      id          INTEGER PRIMARY KEY,
      user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      measured_at INTEGER NOT NULL,                -- epoch ms
      reading_enc TEXT NOT NULL,                   -- AES-GCM encrypted value, unit, permille and device (src/db/reading.ts)
      notes_enc   TEXT,                            -- AES-GCM encrypted free text
      body_enc    TEXT NOT NULL,                   -- AES-GCM encrypted body data when added (src/db/body.ts)
      created_at  INTEGER NOT NULL,                -- epoch ms
      updated_at  INTEGER NOT NULL                 -- epoch ms
    ) STRICT`);
  const insert = db.query(`
    INSERT INTO calibration_observations_new (id, user_id, measured_at, reading_enc, notes_enc, body_enc, created_at, updated_at)
    SELECT id, user_id, measured_at, ?, notes_enc, body_enc, created_at, updated_at FROM calibration_observations WHERE id = ?`);
  const rows = db
    .query("SELECT id, value, unit, breath_ratio AS breathRatio, permille, device_maker AS deviceMaker, device_model AS deviceModel FROM calibration_observations ORDER BY id")
    .all() as (Reading & { id: number })[];
  for (const r of rows) insert.run(crypto.encrypt(JSON.stringify({ value: r.value, unit: r.unit, breathRatio: r.breathRatio, permille: r.permille, deviceMaker: r.deviceMaker, deviceModel: r.deviceModel })), r.id);
  db.run("DROP TABLE calibration_observations");
  db.run("ALTER TABLE calibration_observations_new RENAME TO calibration_observations");
  db.run("CREATE INDEX calibration_observations_user ON calibration_observations (user_id, measured_at)");
}

/** Migration 33: fills `<table>_new.body_enc` from the old table's plaintext columns, row by row. */
function sealAll(db: Database, crypto: MigrationCrypto, table: string, key: string): void {
  const set = db.query(`UPDATE ${table}_new SET body_enc = ? WHERE ${key} = ?`);
  const rows = db.query(`SELECT ${key} AS k, weight, height, gender FROM ${table}`).all() as (BodyProfile & { k: string | number })[];
  for (const r of rows) set.run(crypto.encrypt(JSON.stringify({ weight: r.weight, height: r.height, gender: r.gender })), r.k);
  const left = db.query(`SELECT count(*) AS n FROM ${table}_new WHERE body_enc = ''`).get() as { n: number };
  if (left.n > 0) throw new Error(`Migration 33: ${left.n} row(s) of ${table} without body data`);
}
