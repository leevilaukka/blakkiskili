# Bläkkiskili operations runbook

For the maintainers. The bot stores health-related personal data: alcohol use linked to Telegram accounts. Treat the server and its secrets accordingly.

## 0. People and secrets

At least **two maintainers**, so the bot never depends on one person. Keep everything below in a shared password manager vault (e.g. Bitwarden or 1Password) that only the maintainers can open:

| Secret | Where it's used | If lost | If leaked |
|---|---|---|---|
| `BOT_TOKEN` | `.env` | Get a new one from BotFather | `/revoke` in BotFather, update `.env`, then sign everybody out: §6 "Leaked `BOT_TOKEN`". Telegram signs website logins with it, so whoever has it can sign in as a Telegram user, not only post as the bot |
| `APP_SECRET` | `.env` | **All data unreachable, for good** | Data in a leaked DB/backup becomes readable. See §6 |
| `RESTIC_PASSWORD` | `backup.env` | **Backups can't be restored** | Rotate (`restic key add` / `key remove`) |
| Object storage key | `backup.env` | Create a new one | Delete it in the provider console |
| `DISCORD_BOT_TOKEN` (if the Discord bot is used) | `.env` | Developer Portal → the application → *Bot* → *Reset Token* | Reset it there, update `.env`. With it someone can post as the bot, read who is on the servers it is on and fetch its DMs, but not read our database |
| `GOOGLE_CLIENT_SECRET`, `MICROSOFT_CLIENT_SECRET`, `DISCORD_CLIENT_SECRET` (if used) | `.env` | Create a new secret in the provider's console | Delete it there, create a new one, update `.env`. Only our sign-in can be faked with it, not anyone's Google or Microsoft account |
| `VAPID_PRIVATE_KEY` (if Web Push used) | `.env` | Generate a new pair (`bun run scripts/vapid.ts`); existing subscriptions break, so people turn notifications on again | Delete the pair, generate a new one, update `.env`. Without the subscription endpoints (only in the DB) it lets someone sign pushes for our site, not read anything |
| `ALKOMETRIIKKA_API_TOKEN` | `.env`, and `LOOKUP_TOKEN` in Alkometriikka's API Worker | Set a new one on both sides: §6 "Every new barcode is "rate limited"" | The same. With it a script can look barcodes up through Alkometriikka, within the Worker's limits, and nothing of ours |
| SSH private keys | maintainers' laptops | Use the other maintainer's key | Remove it from `~/.ssh/authorized_keys` |

Turn on **2FA** for:
- **GitHub**, with a passkey or security key (whoever can push to `main` can deploy, §5),
- the hosting account,
- the object storage account,
- the password manager,
- the **Telegram account that owns the bot** in BotFather: Telegram → Settings → Privacy → Two-Step Verification.

Never put `APP_SECRET` in the same place as the backups: with it, the names, body data and everything else encrypted in them can be read. They aren't harmless without it either: whoever has the storage key and `RESTIC_PASSWORD` can read the drinks with their times, the favourites and who is in which group (by account ids). Guard those two as carefully.

## 1. Server

1. Create an Ubuntu 24.04 VPS in Finland or elsewhere in the EU (e.g. Hetzner Helsinki or UpCloud Helsinki). The smallest size is enough.
2. Paste [`cloud-init.yml`](cloud-init.yml) as user data, after replacing the SSH keys in it. It sets up:
   - a `kili` user with key-only SSH, and root login disabled,
   - a firewall that allows only SSH inbound,
   - automatic security updates, with reboots at 12:00 when an update needs one (midday is the quietest time for the bot),
   - fail2ban, Docker and Tailscale (installed, not yet joined),
   - a 2 GB swapfile (`/swapfile`, `vm.swappiness=10`). On a server set up without it: `sudo fallocate -l 2G /swapfile && sudo chmod 600 /swapfile && sudo mkswap /swapfile && sudo swapon /swapfile`, add `/swapfile none swap sw 0 0` to `/etc/fstab` and `vm.swappiness=10` to `/etc/sysctl.d/99-swap.conf`.
3. If the provider has a cloud firewall, allow only TCP 22 and UDP 41641 inbound there too. Outbound: default accept. If the firewall is **stateless** (UpCloud's is), it also has to let in the replies to the server's own connections, or DNS, apt, NTP, Telegram and the website tunnel break. UpCloud rules (inbound, accept, default drop; dest port 1024–65535 for the replies):
   - IPv4: TCP dest 22; UDP dest 41641; ICMP (all); UDP src 67 → dest 68 (DHCP); replies from TCP src 443, 80, 53 and UDP src 53, 123, 3478 (Tailscale STUN); TCP and UDP src 7844 from 198.41.192.0–198.41.192.255 and 198.41.200.0–198.41.200.255 (Cloudflare Tunnel edge, §7).
   - IPv6: TCP dest 22; UDP dest 41641; ICMP (all; IPv6 needs it for neighbour discovery); UDP src 547 → dest 546 (DHCPv6); replies from TCP src 443, 80, 53 and UDP src 53, 123, 3478.
   ufw behind it is stateful and drops anything the server didn't start, so the reply rules open nothing. UpCloud's trial mode can't edit the firewall: leave the trial first. Check from the server: `dig @94.237.127.9 api.telegram.org`, `sudo apt-get update`, `timedatectl` (synchronized), `timeout 5 bash -c '</dev/tcp/198.41.192.107/7844'`.
4. Check: `ssh kili@<ip>` works, while `ssh root@<ip>` and password login are refused, and `sudo ufw status` shows only OpenSSH and 41641/udp.
5. Join the tailnet with Tailscale SSH: `sudo tailscale up --ssh --hostname blakkiskili`, then open the printed link as a tailnet admin. Then:
   - `sudo tailscale set --auto-update` (unattended-upgrades only covers Ubuntu's own packages),
   - restrict Tailscale SSH to the maintainers and the `kili` user. Tailscale SSH bypasses sshd, so `AllowUsers kili` and the root login ban don't apply to it, and the default policy lets you in as `root`. In the tailnet policy file, add
     ```jsonc
     "tagOwners": { "tag:blakkiskili": ["autogroup:admin"] },
     // in "ssh": tagged machines aren't covered by the default autogroup:self rule
     { "action": "accept", "src": ["autogroup:admin"], "dst": ["tag:blakkiskili"], "users": ["kili"] },
     ```
     then on the machine in the admin console choose *Edit ACL tags* → `tag:blakkiskili`. A tagged machine has no key expiry, so it doesn't drop off the tailnet after 180 days. Without a tag, use *Disable key expiry* instead.
   - Check: `ssh kili@blakkiskili` from a tailnet device works, and `ssh root@blakkiskili` is refused.
6. Optional, once Tailscale SSH works for every maintainer: close public SSH with `sudo ufw delete allow OpenSSH`. Recovery is then through the provider's web console, which needs a password, so first set one for `kili` (`sudo passwd kili`) and store it in the vault. sshd still refuses passwords, so this only enables console login.

## 2. Off-site backup storage

1. Create an S3-compatible bucket **in the EU** (Hetzner Object Storage, UpCloud Object Storage, Backblaze B2 EU, …). Keep it private. Leave S3 versioning and object lock off: the lock is step 4.
2. Create an access key that can reach **only this bucket**.
3. Optional: create a free check at healthchecks.io with period 6 h and grace 12 h, and put its ping URL in `BACKUP_PING_URL`. You get an email when backups stop or fail.
4. **Lock the backups**, so that nobody holding the server's key can delete or overwrite them for 40 days. The backups go into two repositories that take turns of 43 days, `kili/` (the path in `RESTIC_REPOSITORY`) and `kili-b/` (`deploy/backup.sh` explains why). On Cloudflare R2, on your own computer, in bash:

   ```sh
   npx wrangler login
   bucket=backups   # the bucket's name
   for repo in kili kili-b; do for part in data/ snapshots/ index/ keys/ config; do
     npx wrangler r2 bucket lock add "$bucket" "$repo-${part%/}" "$repo/$part" --retention-days 40 --jurisdiction eu
   done; done
   npx wrangler r2 bucket lock list "$bucket" --jurisdiction eu   # ten rules
   ```

   - **Don't lock `locks/` or the whole bucket**: restic removes its own lock files after every command, and each would hang.
   - **If the repository was in use before 26 December 2026**, the script of that time deletes young files. First run `docker compose up -d --force-recreate backup` with the present one and wait for `backup ok` in `docker compose logs -f backup`.
   - **The days must stay below `TURN_DAYS` in `deploy/backup.sh`** (43), or emptying a repository is refused.
   - **The server's key must not be able to change the lock**: an R2 token with *Object Read & Write* for this bucket only, never an *Admin* one.
   - **Check it** with a snapshot nobody needs: `docker compose run --rm backup backup --host kili --tag test /backup.sh` prints its ID, and `docker compose run --rm backup forget <ID>` must say `The object is locked by the bucket policy`. Then press Ctrl-C, as restic would go on trying for 15 minutes.
   - Never run `forget` or `prune` by hand otherwise.

## 3. Deploy

`MAINTAINER` must be set: the privacy text names the controller with it (and `MAINTAINER_EMAIL` and `MAINTAINER_TELEGRAM`, when set, as the contacts for privacy matters; production's `tietosuoja@blakkiskili.party` is a Cloudflare Email Routing address forwarded to the maintainer, §7). The image runs with `NODE_ENV=production`, and the bot doesn't start without it.

```sh
ssh kili@<ip>
git clone <repo-url> ~/blakkiskili && cd ~/blakkiskili
cp .env.example .env && cp backup.env.example backup.env
chmod 600 .env backup.env
nano .env          # BOT_TOKEN, APP_SECRET (openssl rand -base64 48), ADMIN_IDS, MAINTAINER, COMPOSE_PROFILES=backup
nano backup.env    # RESTIC_REPOSITORY, keys, RESTIC_PASSWORD (openssl rand -base64 48), BACKUP_PING_URL
mkdir -m 700 data backups && sudo chown 1000:1000 data backups
docker compose up -d --build
docker compose logs -f
```

You should see:
- `@<bot> started (long polling)` in the `kili` logs,
- within about 6 h, `backup ok` in the `backup` logs.

To test right away, run `docker compose restart backup` after the first snapshot has been written. That happens about 10 s after start.

In BotFather, enable `/setinline` and `/setinlinefeedback` (see the README) so Alko search works as you type.

`ADMIN_IDS` (your numeric Telegram IDs) receive a DM when a backup snapshot or the inactivity job fails.

## 4. Restore drill: do it once now, then every semester

A backup you've never restored isn't a backup.

```sh
cd ~/blakkiskili
docker compose run --rm backup snapshots
mkdir -p restore && sudo chown 1000:1000 restore
docker compose run --rm -v ./restore:/restore backup restore latest --tag db --target /restore
sqlite3 restore/backups/kili-snapshot.sqlite "PRAGMA integrity_check; SELECT count(*) FROM users;"
```

These read the repository in use, and say which it is. For a backup from before the last switch, read the other one: `docker compose run --rm --entrypoint sh -v ./restore:/restore backup -c 'restic -r "$RESTIC_REPOSITORY-b" snapshots'` (without `-b` when that one is in use), and `restore <ID> --target /restore` the same way.

**If someone may have been at the storage:** replace the storage key first. Then look at both repositories, run `check --read-data`, and restore a snapshot from before the break-in: `latest` may be something the intruder wrote.

**Real restore** (e.g. a new server):
1. Set up §1–3 with the **same** `APP_SECRET` and `backup.env`.
2. `docker compose stop kili`
3. `rm -f data/kili.sqlite*` (the `-wal` and `-shm` files too: SQLite would write an old `-wal` into the restored file and break it, "database disk image is malformed")
4. `cp restore/backups/kili-snapshot.sqlite data/kili.sqlite && sudo chown 1000:1000 data/kili.sqlite`
5. `docker compose start kili`. With another `APP_SECRET` than the data was stored with, it stops at the start and says so. An older backup is fine: the missing migrations run by themselves.

`test/recovery.test.ts` does this with a made-up database on every CI run: a snapshot taken while the bot is writing, restored, with everything still there and working. Accounts deleted after the backup was taken come back with it: delete them again if you know of any.

Delete `restore/` when done. It contains the whole database.

## 5. Routine

- **Updates:** push to `main`, then on the server `cd ~/blakkiskili && deploy/deploy.sh`. It shows the incoming commits (and warns when they add a database migration or change `.env.example`, the compose file or the backup script), asks, pulls `main`, waits for CI's image of that commit (`:latest` labelled with it, so a failed CI never gets deployed; `DEPLOY_WAIT_MINUTES`, default 20), restarts, and checks that the bot logged its start and the website's `/healthz` answers, inside the container and then through Cloudflare and the tunnel (which it restarts once if it can't reach the new container; that fails the run but doesn't roll back, since the image isn't to blame). The tunnel logs a few seconds of errors around every restart, and open pages show "reconnecting" meanwhile: there is no zero-downtime deploy, since the old and new container can't overlap (one SQLite writer, one Telegram long poll). The image that ran before is kept as `:previous`, and the script prints how to go back to it (not after a migration: that needs a restore, §4). A deploy that adds a migration first snapshots the database to `backups/pre-deploy-<old commit>.sqlite` (kept 7 days, local only). `--build` builds on the server instead of waiting for CI, `--yes` doesn't ask. With automatic deploys on (below), this is only needed for held changes or to retry a failed commit. By hand it is `git pull && docker compose pull kili && docker compose up -d` (CI publishes `ghcr.io/leevilaukka/blakkiskili`; make the package public or `docker login ghcr.io` with a `read:packages` token first). The OS patches itself.
- **Automatic deploys:** the `kili-deploy` timer runs `deploy/deploy.sh --auto` every minute, so a push to `main` is live about a minute after CI goes green. The server pulls; nothing is open for GitHub or anyone else to call, and GitHub holds no server credentials. Whoever can push to `main` can deploy, as before: a ruleset on GitHub (*Settings* → *Rules*) blocks force pushes to `main` and deleting it; also require pull requests and the *Image* workflow's checks if more people get write access. Actions are pinned to commits and the base image to a digest, which Dependabot (`.github/dependabot.yml`) updates through pull requests; its branches publish no image. It raises no security alerts for Bun packages, so run `bun audit` (here and in `web/`) now and then. With several maintainers that alone isn't enough, since a workflow on any branch can push to GHCR; verifying build attestations would be the next step. `--auto`:
  - deploys only CI's image of `origin/main`; until it exists it does nothing and looks again next run,
  - holds any change to `.env.example`, `backup.env.example`, `docker-compose.yml`, `deploy/backup.sh` or `deploy/systemd/`: check what the server needs, then run `deploy/deploy.sh` by hand,
  - snapshots the database before a migration (as above),
  - if the new image doesn't start or `/healthz` doesn't answer, rolls back to `:previous` by itself, unless a migration ran (then the bot is left as it is and the snapshot is the way back, §4). The failed commit is written to `.deploy-failed` and not retried until a newer commit, or a deploy by hand,
  - pings `DEPLOY_PING_URL` after every run, `/fail` when a deploy failed or is held (a healthchecks.io check with a 5 min period and a 30 min grace works; it also notices when the timer stops running).

  Install, once, from `~/blakkiskili` (copied, not linked: root runs the unit files, so they shouldn't be editable as `kili`):

  ```sh
  sudo cp deploy/systemd/kili-deploy.service deploy/systemd/kili-deploy.timer /etc/systemd/system/
  sudo systemctl daemon-reload && sudo systemctl enable --now kili-deploy.timer
  umask 077; echo 'DEPLOY_PING_URL=https://hc-ping.com/<uuid>' > deploy.env   # optional
  ```

  Repeat the `cp` and `daemon-reload` when `deploy/systemd/` changes. Last runs: `journalctl -u kili-deploy -n 50`; next run: `systemctl list-timers kili-deploy`. Pause with `sudo systemctl stop kili-deploy.timer` (`start` to resume; it stays on across reboots unless `disable`d). The GHCR package must be public or `kili` logged in (`docker login ghcr.io`), as for `deploy.sh`.
- **SSH login alerts:** `kili-ssh-alert` (`deploy/sshalert.sh`) sends the Telegram admins a message of every SSH login, through sshd or Tailscale, with the user, the address and the key or the Tailscale login. The same one is told of once in ten minutes. It reads `BOT_TOKEN` and `ADMIN_IDS` from `.env`. Install, once, from `~/blakkiskili`:

  ```sh
  deploy/sshalert.sh --test   # the admins get a message
  sudo cp deploy/systemd/kili-ssh-alert.service /etc/systemd/system/
  sudo systemctl daemon-reload && sudo systemctl enable --now kili-ssh-alert
  ```

  Then sign in from another terminal and see that the message comes. After a new `BOT_TOKEN`, a change of `ADMIN_IDS` or a new version of the script: `sudo systemctl restart kili-ssh-alert`.
- **Telling users about an update:** add an entry to `src/announcements.ts` before deploying. Users see it once, privately, on their next interaction. With `push: true` it is sent within 5 minutes instead, by Telegram, else Discord DM, else Web Push.
- **Dependencies:** run `bun audit` and `bun outdated` now and then, and before deploys. `web/package.json` has `overrides` for `unzipper`, `uuid` and `zod`: `exceljs` 4.4.0 and `@discord/embedded-app-sdk` 2.5.0 ask for versions with known vulnerabilities. Drop each once its parent asks for a fixed one. They only change what is installed: both parents ship bundles with copies of their own (the SDK has zod 3 inside), which only a new release of theirs updates.
- **Who has access:** check `~/.ssh/authorized_keys` and the vault members when maintainers change, and remove people who have left.
- **Retention:** accounts are deleted after 24 months of inactivity, and every backup is kept for 43 to 86 days: two repositories take turns of 43 days, and one is emptied when its turn comes again. The privacy text promises "about 3 months" for backups. If you change the policy in `deploy/backup.sh`, update `src/strings.ts` too.

## 6. If something goes wrong

**Suspected compromise** (unknown SSH login, strange processes, leaked `.env`):
1. `docker compose down`. If the server itself is suspect, power it off from the provider console.
2. Revoke the bot token in BotFather and sign everybody out of the website ("Leaked `BOT_TOKEN`" below). Rotate the object storage key and `RESTIC_PASSWORD`.
3. Work out what leaked. If the database or a backup leaked **together with** `APP_SECRET`, names, body data (weight, height, gender), typed notes, mixed drinks, breathalyzer readings and platform user IDs (Telegram, and any linked platform) can be decrypted. Without it, drinks and favourites are readable but tied only to random account ids.
4. **GDPR:** a breach that risks people's rights must be reported to the Data Protection Ombudsman (tietosuoja.fi) **within 72 hours** of finding out, and users must be told when the risk is high. Write down what happened and when, even if you decide not to report.
5. Rebuild on a fresh server from §1 and restore from a backup taken before the compromise.

**🔑 "SSH-kirjautuminen" (admin DM)** that none of the maintainers made: "Suspected compromise" above, starting now. Whoever is on the server as `kili` can read everything, `.env` included.

**🛡 "Ylläpitäjä …" (admin DM)**: an admin looked an account up, restricted one, or changed someone else's product, on `/admin`, the barcode pages or in a bot. It says who and what, never whose account; what follows within a minute comes as one message. If that admin didn't do it, someone else has their account: take their ids out of `ADMIN_IDS` in `.env` and `docker compose up -d`, then have them sign out everywhere (Settings), remove logins they don't know and check their Telegram's *Devices*. If it may have been a leaked `BOT_TOKEN`, see below. Lifting restrictions made meanwhile is up to the others.

**"data downloads" (admin DM)**: ten or more accounts downloaded all their data within an hour, on the site and in the bots together (`src/services/exports.ts`; at most one message in 12 h). After an announcement about exports it is people. Otherwise look at `[traffic]` for `…/account/…` and `…/auth/…`: many sign-ins just before them point to someone else's hands, and to `BOT_TOKEN` (below).

**🐞 "error in the …" (admin DM)**: an error nothing handled, in the Telegram bot, the Discord bot, the website's API or a browser (`src/ops/errors.ts`). The message says where (a command, a menu node, an API route's pattern or a page's route), the error and its stack. The same bug is one message; if it keeps happening, the next one comes after 6 h with the count. At most 10 messages an hour, plus 3 for browsers, so during a flood read `docker compose logs kili | grep '\[error:'`, where every occurrence is. Browser reports are unverified (anyone can send one). Their places are mapped back to source lines with the build's source maps, which the image holds but the site never serves; a page opened before a deploy names scripts the new build no longer has, and those places stay minified. Losing the connection, a person blocking the bot and pages left open over a deploy aren't reported.

**How it has been doing lately**: `/admin` → Palvelin has the last three days as charts, in periods of ten minutes, with the limits below, the background jobs and the routes with trouble. It is kept in `load.json` next to the database (numbers only, not backed up; deleting it only empties the page). When the site is down, the same numbers are in the log:

**What the site's API has been doing** is one line in the log every ten minutes, in counts only (`src/ops/traffic.ts`: a route's pattern, the answers' statuses, times; never who): `docker compose logs --no-log-prefix kili | grep -F '[traffic]' | tail -6 | sed 's/.*\[traffic\] //' | jq`. `routes` has the drinks' and streams' routes always, others when something was refused, failed or slow (over 500 ms, in `slow`; a slow phone's upload counts too). What to look for:

| Signal | Means |
| --- | --- |
| `POST /api/drinks` 200 | a drink sent again with the same key (its answer was lost): a few are normal, many mean answers are getting lost |
| `POST /api/drinks` 410, 409 | sent after it was taken back; waiting for another account than the one signed in |
| `POST /api/drinks` 429, or ⚠️ "refused requests" to the admins (300 of one route in ten minutes) | a page stuck repeating (the outbox incident of 2026-12-17) |
| `DELETE /api/drinks/key/:key` not 200 | a drink's Kumoa that didn't go through; the page tries again |
| `GET …/events` 200 far above `streams.open` | pages reconnecting over and over; 429 there: the places for streams are full |
| `streams.stalled` | connections given up on after two minutes of nothing getting through |
| `…/auth/…` 401, 403, 429 | sign-ins that failed or were refused |
| `slow` with `/api/calibration` or `/api/hangovers` | a history that takes long to work out: `bun run scripts/bench.ts` has them |
| `loopMs` (how late the event loop was, ms) `p99` over 100, or `max` over 1,000 | something held up the bots and the site: `workMs` may say what. One long `max` can be the backup snapshot (every 6 h) or someone's imported history |
| `workMs.request` `p95` over 200 | the site is slow for people (a slow phone's upload counts too); `slow` has the routes |
| `workMs.board` | group boards read and built: `n` far above the changes and ticks, or `p95` over 100, means big groups are taking the CPU |
| `workMs.picture` `p95` over 10,000, or `/api/…chart.png` 429 | pictures waiting for each other: they are drawn one at a time (`src/lib/render.ts`) |
| `rssMb` near 350 | the memory limit (384 MB) is close: see Capacity (§7) |
| `botCpu` over 70, `cpu` over 80, `steal` over 10 (%) | the bot, the whole server, or the provider's other customers are taking the processor |
| `workMs.telegram` `p95` high while `telegramApi` is too | Telegram is slow, not the bot; `counts.telegramFailed`: calls it refused as too many, failed or never answered |
| `workMs.discord` `max` near 3,000 | Discord gives up on an answer after 3 s, and the person sees an error |
| `counts.errors` | errors nothing handled, repeated ones too: the 🐞 messages have what they were |

A page that can't reach the server at all (no network, DevTools' Offline) shows nowhere here. Jobs that fail, or are still running after five more of their turns, are admin messages (`[alert:` in the log); a Telegram update that came twice is logged as "came again".

**💥 "restarted after a crash" / "without a clean shutdown" (admin DM)**: the process died and Docker restarted it. A crash is written to `data/crashes.json` on the way out and told on the next start, with the error; a stop without a clean shutdown (out of memory, `docker kill`, a hung shutdown, the server going down) is noticed the same way. A crash loop gives one message an hour with the count. Look at `docker compose logs kili --since 2h` and `docker inspect $(docker compose ps -q kili) --format '{{.State.OOMKilled}}'`. Nothing in the process can report that it is down and stays down: `deploy.sh` checks `/healthz` after a deploy, and the backup check (§2), when set up, notices when snapshots stop.

**Sluggish or not answering** (the bot answers late, the site loads slowly or times out): run `deploy/perfcheck.sh` in `~/blakkiskili`. It changes nothing. It checks the server (CPU, including time stolen by the provider's host, memory, disk space), every container's CPU, memory, restarts and out-of-memory kills, the last 15 minutes of logs, and the site as the world reaches it through Cloudflare. Then it runs the bot's own check inside its container (`src/ops/perfcheck.ts`, also runnable alone with `docker compose exec kili bun src/ops/perfcheck.ts`), which reads the bot process's CPU and memory and its container's memory limit, times requests to the running bot, Telegram's and Discord's APIs, the disk's commits, the database (read-only) and the bot's heavier work (charts, product search). Whatever looks wrong is marked ⚠, with hints at the end. The limits are rules of thumb, so run `deploy/perfcheck.sh --save` once while all is well: the container's numbers are kept in `data/perfcheck-baseline.json`, and later runs show them next to the new ones. Reading it: the site slow through Cloudflare but fast inside the container points to the tunnel or Cloudflare; slow inside too with the bot's CPU high points to the bot (its logs); high steal or a slow disk with the bot idle points to the provider.

**The compiled bot misbehaving** (something works from source, in `bun test` or `bun run dev`, but not on the server): the image runs the bot compiled ahead of time (`/app/kili`, `bun compile`; the Dockerfile's `build` stage), which uses about half the memory of running the source. Bun's compiler is still experimental. To rule it out, run the same image from source: add `command: ["bun", "src/index.ts"]` to the `kili` service in `docker-compose.yml` and `docker compose up -d`. Remove the line again once the cause is fixed. The source, `node_modules` and `bun` stay in the image for this and for the commands in this runbook. `deploy/imagecheck.sh <image>` starts an image under the service's restrictions (read-only, noexec `/tmp`, no capabilities) with placeholder secrets and checks that the site answers and a chart renders; CI runs it before publishing, and `deploy.sh --build` before restarting.

**Leaked `BOT_TOKEN`** (in a log, a paste, a screenshot, someone else's hands): the Telegram login page and the Mini App prove who someone is with a signature made from this token, so treat it as a key to every account with a Telegram login, not only as the bot's voice.
1. BotFather → `/revoke` → the bot. The old token stops working at Telegram at once, but our server accepts signatures made with it until step 2.
2. Put the new token in `.env` and run `docker compose up -d` and `sudo systemctl restart kili-ssh-alert` (§5). Check that the bot answers and that `/login` signs you in with Telegram.
3. Sign everybody out (§7 Incidents): sessions opened with the old token live on otherwise.
4. Look for logins added while it was out, as one added then keeps working. This lists them by account since a given day, with no names: `docker compose exec kili bun -e 'import {Database} from "bun:sqlite"; const t = Date.parse("2026-01-31"); const db = new Database("/app/data/kili.sqlite", {readonly: true}); console.table(db.query("SELECT i.account_id, i.platform, i.created_at FROM identities i JOIN users u ON u.id = i.account_id WHERE i.created_at >= ? AND i.created_at > u.created_at + 60000").all(t)); console.table(db.query("SELECT i.account_id, k.created_at FROM passkeys k JOIN identities i ON i.id = k.identity_id WHERE k.created_at >= ?").all(t))'`. Most are people's own, so don't remove any on a guess: everyone sees their logins in Settings, so ask people with an announcement to check theirs.
5. If someone may have signed in as others, it is a breach of personal data: step 4 of "Suspected compromise".

**Someone asks for access to an account** (a lost phone, a new Telegram account, "I can't sign in", by email, Telegram or from someone you know): never add a login, move data or tell what an account holds because of a message, however convincing. We can't check who is writing, and a login added for the wrong person hands over their health data. The only way in is a login the account already has; the person adds others themselves in Settings. If none is left, the account can't be recovered: they can make a new one, and import a `/data` export if they have one. The same goes for a request to send or delete someone's data: point them to `/tiedot` and Settings → Delete account. Someone who can't sign in still gets an answer (GDPR gives a month), but we act only once we can tell the account is theirs (art. 12(6)).

**Backups failing** (healthchecks email or admin DM): check `docker compose logs backup`. Usual causes are an expired or rotated key, a full bucket, or the bot being down, which shows as "snapshot is older than…". `The object is locked by the bucket policy` means the storage refused to delete something: compare the bucket's lock rules with §2 step 4. Backups still go to the repository in use meanwhile.

**Every new barcode is "rate limited"**, on the site and in the bots, and products can't be added: Alkometriikka's API Worker answers 429 to every server without its token, not only over its limits (10 lookups a minute from us, 200 a day from everyone, until midnight UTC). To see which, on the server in `~/blakkiskili` (the token isn't printed):

```sh
curl -s -H @<(sed -n 's/^ALKOMETRIIKKA_API_TOKEN=/Authorization: Bearer /p' .env) https://api.alkometriikka.fi/gtin/4006381333931
```

`rate_limited` and `daily_limit` pass by themselves, and `not_found` or an `id` means that it works. `scripted_client` means that `ALKOMETRIIKKA_API_TOKEN` in `.env` is missing or isn't the Worker's `LOOKUP_TOKEN`. To set a new one on both sides, on your own computer, in bash, in Alkometriikka's checkout (nothing prints it):

```sh
token="$(openssl rand -hex 32)"
printf %s "$token" | bunx wrangler@4 secret put LOOKUP_TOKEN -c workers/api/wrangler.jsonc
printf 'ALKOMETRIIKKA_API_TOKEN=%s\n' "$token" | ssh kili@blakkiskili 'cd ~/blakkiskili && cp -p .env .env.new &&
  sed -i -e "/^ALKOMETRIIKKA_API_TOKEN=/d" -e "\$a\\" .env.new && cat >> .env.new && mv .env.new .env && docker compose up -d kili'
unset token
```

**A wrong or offensive user-added barcode product:** users add products for barcodes Alko doesn't know, and everyone sees them. As an admin (in `ADMIN_IDS`), send the barcode to the bot and press 🗑 Poista tuote (or ✏️ Muokkaa tuotetta). Additions and deletions are logged (`docker compose logs kili | grep "Custom barcode"`). To list them all: `docker compose exec kili bun -e 'import {Database} from "bun:sqlite"; console.table(new Database("/app/data/kili.sqlite").query("SELECT ean, kind, name, size_l, abv, created_at FROM custom_products ORDER BY created_at DESC").all())'`

**A misbehaving user:** on `/admin` → Rajoitukset, find the account by Telegram user id or `discord:<id>` (Discord: developer mode → Copy User ID; product adders also have a Rajoita button in their lists), pick what to restrict (the whole service, adding and changing barcode products, or reports) and for how long (1 h to 30 days, or until lifted). The person is told by the bot. A whole-service restriction leaves them only their data export (`/tiedot`, `/data`), the help and privacy texts, `/poistu` and deleting the account, on both bots and the website. Admins can't be restricted. Restrictions are stored per account without a reason, deleted when they end, and logged only as "Admin restricted an account: <scope>". Flooding needs nothing: the bots give repeat flooders an automatic cooldown (10 min, doubling up to a day; in memory, gone on restart). A restriction doesn't stop someone from deleting the account and registering again.

**Lost `APP_SECRET`:** the data can't be recovered, by design. Start fresh, and tell users they can re-import their `/data` exports.

## 7. Website (Cloudflare Tunnel)

The website runs inside the bot's process (`src/server/`) and is off unless `WEB_ENABLED=1`. It listens on port 8081 **inside the compose network only**. The `tunnel` container (cloudflared) connects out to Cloudflare and forwards requests to `http://kili:8081`, so nothing new is open on the server. It needs outbound TCP and UDP 7844 to Cloudflare, and on a stateless cloud firewall the inbound replies from source port 7844 (§1 step 3); if the logs say `Failed to dial a quic connection` and `Allow outbound TCP on port 7844`, that is what's missing. Never add a `ports:` entry for 8081: the server trusts the `CF-Connecting-IP` header for rate limiting, which is only safe because nothing but the tunnel can reach the port.

**Set up** (once):
1. Cloudflare dashboard → Zero Trust → Networks → Tunnels → create a tunnel (cloudflared, Docker). Copy its token. Under *Public hostname* add `blakkiskili.party` → service `HTTP` `kili:8081`. The `blakkiskili.party` zone must be on Cloudflare (same account as the tunnel); Cloudflare then creates the DNS record. Make sure no Worker route or Access policy on the zone covers that hostname, and that no zone-wide Transform Rule sets security headers (`Content-Security-Policy`, `X-Frame-Options`) on it: the app sets its own, and a rule that *sets* the header replaces ours.
2. On the server, in `~/blakkiskili`: `install -m 600 /dev/null tunnel.env && nano tunnel.env`, containing `TUNNEL_TOKEN=...`. Type or paste it yourself; it never needs to pass through a chat or a tool.
3. In `.env`: `WEB_ENABLED=1`, `WEB_ORIGIN=https://blakkiskili.party`, and `COMPOSE_PROFILES=backup,web`.
4. BotFather → `/setdomain` → the bot → `blakkiskili.party` (needed for the Telegram login button).
5. `git pull && docker compose pull kili && docker compose up -d`. The logs should show `Web: listening on :8081` and the tunnel `Registered tunnel connection`. The cloudflared and restic images are pinned in `docker-compose.yml` by tag and digest, and Dependabot's pull requests change both. To update cloudflared by hand, change the two together (with the old digest Docker keeps the old image, whatever the tag says), `docker compose up -d tunnel` and check that it registers again.
6. Check: `https://blakkiskili.party/healthz` says `ok`; `/web` in the bot gives a link that signs you in; `curl -sI https://blakkiskili.party/` shows **one** `content-security-policy` header that contains `default-src 'self'`, `script-src 'self' 'sha256-…'` and `frame-ancestors 'none'` (if it shows only a `frame-ancestors` line, a Cloudflare Transform Rule is overwriting the app's policy: exclude this hostname from zone-wide header rules); `ss -ltn` on the server shows nothing listening on 8081 or 8080.

**Zone settings** (blakkiskili.party, set 2026-12-11): Browser Cache TTL must stay *Respect Existing Headers*, or Cloudflare replaces the app's `cache-control` (the service worker's `no-cache` became 4 h). A Cache Rule (added 2026-12-17) never caches `/api/` at the edge: Cloudflare caches by file extension, and some API answers are per account at a URL shared by all (`/api/chart.png`), so it must not hang on each route remembering `no-store`. DNSSEC is on (the DS record is published by Cloudflare Registrar). The domain sends no mail: DMARC is `p=reject`. It receives mail only through Email Routing: `tietosuoja@blakkiskili.party` (the privacy contact, `MAINTAINER_EMAIL`) forwards to the maintainer, and the catch-all is off, so other addresses bounce. Email Routing owns the MX and SPF records; if it is ever disabled, put back a null MX (`MX 0 .`) and `v=spf1 -all`, and remove `MAINTAINER_EMAIL` from `.env` in the same change. A notification policy emails the maintainer when the `blakkiskili` tunnel goes down or recovers; it doesn't notice a crashed bot behind a healthy tunnel.

**Rate limit in front of the server** (Security rules → Rate limiting rules, added 2026-12-30): an address that sends more than 500 requests to `/api/` in 10 seconds is blocked by Cloudflare for 10 seconds (429), so a runaway page never reaches the server. `/api/discord/interactions` and `/api/discord/events` are left out, as Discord sends everyone's commands from its own addresses. The site treats the 429 as "try again later" and keeps waiting drinks. The free plan has one such rule, with 10 seconds as the only period. A whole venue can share one address: if many people at one place get errors at once, look at *Security → Events* and raise the number, or turn the rule off there. The app's own limits (per account and address) work without it.

**More sign-in methods** (optional; each is on only when configured, and the login page, `/api/config`, the routes and the privacy text all follow the configuration). Accounts made with them have no Telegram login until the person adds one in Settings, so they can't use data export or import. They are warned before deletion only if they turned notifications on (Web Push).
- **Google**: Google Cloud console → APIs & Services → Credentials → *Create credentials* → OAuth client ID → *Web application*. Authorised redirect URI: `https://blakkiskili.party/api/auth/google/callback`. On the OAuth consent screen ask for no scopes beyond the defaults (`openid` only is requested), then *Publish app*. Put the id and secret in `.env` as `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`.
- **Discord**: Discord Developer Portal → *Applications* → create an application → *OAuth2* → add `https://blakkiskili.party/api/auth/discord/callback` to the redirect URIs. Put its client ID and client secret in `.env` as `DISCORD_CLIENT_ID` and `DISCORD_CLIENT_SECRET`. Sign-in requests only the `identify` scope. The same application is the Discord bot (§9), so a Discord login and the bot's commands reach the same account.
- **Microsoft**: Microsoft Entra admin center (portal.azure.com) → App registrations → *New registration*. Supported account types: *Accounts in any organizational directory and personal Microsoft accounts*. Redirect URI (Web): `https://blakkiskili.party/api/auth/microsoft/callback`. Then *Certificates & secrets* → new client secret. `.env`: `MICROSOFT_CLIENT_ID` (the Application (client) ID) and `MICROSOFT_CLIENT_SECRET` (the secret's *value*). Secrets expire (at most 2 years): put the date in the calendar, since sign-in with Microsoft stops working that day.
- **GitHub**: github.com → *Settings* → *Developer settings* → *OAuth Apps* → *New OAuth App* (an OAuth app, not a GitHub App). Homepage URL `https://blakkiskili.party`, Authorization callback URL `https://blakkiskili.party/api/auth/github/callback`; leave *Enable Device Flow* off. Then *Generate a new client secret*. `.env`: `GITHUB_CLIENT_ID` and `GITHUB_CLIENT_SECRET`. Sign-in asks for no scope (public profile only) and keeps only the numeric user id, which survives a username change. The secret doesn't expire, but GitHub may revoke an app's secret it finds published.
- **Without an account**: `LOCAL_ACCOUNTS=1`. People can use the site with their data only in their browser, and move it to an account later. Signed-out visitors can then search the catalogue and load product photos (rate limited per address, like sign-in). Switching it off later hides the option, but people's local data stays in their browsers and can still be moved online (sign in from Settings).
- **Passkeys**: `PASSKEYS=1`. Nothing to register. Passkeys are bound to the host name in `WEB_ORIGIN`: **changing the domain makes every passkey stop working**, so those people need another login first.
- **The admin page and passkeys**: with `PASSKEYS=1`, `/admin` opens only after an admin has used a passkey in the last 10 minutes, and only one approved here on the server, so that someone who gets into an admin's account can't make their own.
  1. Add a passkey on the site: Asetukset → Kirjautumistavat. Open `/admin` and use it: the page shows its code.
  2. On the server, in `~/blakkiskili`: `docker compose exec kili bun src/ops/adminpasskeys.ts approve <code>`. Without arguments it lists the admins' passkeys and their codes.
  3. Add a second passkey from another device or a security key and approve it the same way: each one is approved separately, also one added while `/admin` is open.
  - A lost device: remove its passkey in Settings, or `adminpasskeys.ts revoke <code>` on the server. All lost: add a new one in Settings and approve it as in step 2.
  - The bots' admin commands don't ask for a passkey.
- Setting only one of a provider's two variables stops the bot at start with an error naming them. To switch a provider off, remove both and restart: its logins stay on their accounts and work again when it's back. **Tell its users first, and give them time to add another login**: once it is off, someone with no other login can't confirm, so they can only download their data and delete the account (Settings tells them so), and can't get back in after signing out. Nobody can remove their last working login.
- Check after enabling: the login page shows the button; signing in with a new account goes to "Luo tunnus"; `/privacy` names the provider.

**Web Push** (optional): so an account with no Telegram login can still be warned before it is deleted for inactivity. Generate a VAPID key pair once with `bun run scripts/vapid.ts` and put both lines in `.env`. Set both or neither; one alone stops the start. The public key is served to the settings page, which subscribes the browser (the endpoint and keys are stored encrypted; only the account can remove them). Changing the pair makes existing subscriptions stop working, so people have to turn notifications on again. The bot sends pushes to the browser's push service (normally Google's, Mozilla's or Apple's): the warning text goes to that service, so it sees that the address has a Bläkkiskili account, but nothing else from the database. Accounts with a Telegram login still get the private message first; a push is the fallback.

**Capacity** (1 vCPU, 1.8 GB, no swap): the bot has 384 MB and the tunnel 128 MB. Each watched screen is rendered once per update and shared by all its viewers, a group's page from one shared reading of the group; streams are capped at 5 per account or screen link and 2,000 in total (load tested 2026-12-28 at about this server's speed, without the tunnel and the bots' own work: two groups of 1,000 with everyone watching and two drinks a second took 28% of the CPU and 176 MB; three such groups, 3,000 streams, 80% and 272 MB). The tunnel's memory is untested at that size. A page that is refused fetches its data now and then and keeps trying. A web group takes 250 members (`MAX_WEB_GROUP_MEMBERS`), or 500 or 1,000 when an admin raises its limit for an event (`/admin` → Isot ryhmät); its page has everyone's line, but only the first message of a connection is whole (0.3 MB at 1,000 members), and later ones have what changed (6 kB). One group of 1,000 with 300 watching and a drink a second took 12% of the CPU in the same test, and 15% with everyone watching: raise a limit only for the event that needs it, and one at a time. Telegram and Discord groups have no limit, so changes in a big group are pushed less often: every second up to about 300 members, every 2 s at 1,000, at most the 15 s tick. A picture of a chart (/kuvaaja, "Jaa kuvana") takes up to about 150 MB for a moment in a group of 1,000 and 30 to 80 in a small one; they are drawn one at a time. Watch `docker stats` and `free -m` during the first busy event. A container that goes over its limit is killed, so raise `mem_limit` before a big event rather than after.

**Roll back** without touching data: set `WEB_ENABLED=` in `.env` and `docker compose up -d` (the site and `/web` disappear, the bot is unaffected), or just `docker compose stop tunnel`.

**Incidents.** Run these in the bot container (`sqlite3` isn't installed there):
- Sign everybody out (suspected session theft): `docker compose exec kili bun -e 'import {Database} from "bun:sqlite"; console.log(new Database("/app/data/kili.sqlite").run("DELETE FROM web_sessions"))'`
- Kill every screen link: same, with `DELETE FROM screen_tokens`; kill every invite with `DELETE FROM group_invites` and every pikakutsu with `DELETE FROM group_jams`. Pikakutsu codes are in the link's path (for link previews), so they appear in Cloudflare's request logs and reach the preview fetchers of the apps they're shared in. A leaked pikakutsu link lets anyone join that group (and see its members' promilles) until it ends; the group's page has "Peru kutsu", and removing a member is on the member list. Individual links can be revoked by members on the group page.
- A leaked **screen link** shows one group's names and promilles until it expires (at most 7 days) or is revoked. A leaked **session cookie** lets someone use the account until it has been unused for 30 days, and 90 days after the sign-in at most. Exports, deleting the account, changing logins and `/admin` ask for one of the account's logins again. Both are stored only as hashes, so a database leak alone yields neither.
- Sign-ins in progress (OAuth and Telegram state, passkey challenges, sign-up forms) are only in memory: a restart makes people mid-sign-in start over, nothing else.
- A leaked Discord, Google or Microsoft **client secret** lets someone run our sign-in flow as us, but every login still needs the person's own provider account; rotate the secret (§0).
- Cloudflare sees all website traffic (including IP addresses); the privacy text says so. The server itself keeps no access log and no IP addresses on disk.

## 8. Moving to a new server

For changing providers or replacing the VPS while the old one still works. If the old server is dead or compromised, use the real restore in §4 instead.

The only state on the server is `data/kili.sqlite` and the env files. Nothing else is tied to the server: the bot uses long polling, so it has no IP or DNS in Telegram, the website hostname follows the tunnel token (§7), and the backups and healthchecks.io are off-site. Expect 10–15 minutes of downtime; Telegram holds updates for 24 h, so no messages are lost.

**Never run both servers at once.** Two bots polling get `409 Conflict` and updates bounce between them, two `cloudflared` with the same token split web traffic between the servers, and two backup containers write to one restic repository. Everything on the old server stops before anything starts on the new one.

1. **Provision** the new server with §1 steps 1–4. Stay in the EU (§1 and the privacy text in `src/strings.ts` assume it). The privacy text names the provider and city ("Palvelin on Suomessa (UpCloud, Helsinki)") and the backup storage (Cloudflare R2, EU): change it in the same deploy if either changes. CI builds amd64 images only: an Arm server has to build its own (`deploy/deploy.sh --build`, no automatic deploys), or `linux/arm64` and `docker/setup-qemu-action` go back into `.github/workflows/image.yml`. Leave room for the `mem_limit`s in `docker-compose.yml` plus the OS (about 1.5 GB RAM); there is no swap.
2. **Tailscale:** rename the old machine first (admin console → *Edit machine name* → `blakkiskili-old`), otherwise the new one comes up as `blakkiskili-1`. Then follow §1 step 5 on the new server, including the `tag:blakkiskili` tag; the existing policy rules then cover it.
3. **Prepare, but don't start:**
   ```sh
   ssh kili@blakkiskili
   git clone <repo-url> ~/blakkiskili && cd ~/blakkiskili
   mkdir -m 700 data backups && sudo chown 1000:1000 data backups
   ```
   Copy the env files from your own machine. They go straight from one server to the other and are never printed. **Keep the same `APP_SECRET`**: a new one makes all data unreadable.
   ```sh
   for f in .env backup.env tunnel.env; do
     ssh kili@blakkiskili-old "cat ~/blakkiskili/$f" | ssh kili@blakkiskili "umask 077; cat > ~/blakkiskili/$f"
   done
   ```
4. **Cut over:**
   ```sh
   # old server: stop everything, then take a consistent single-file copy
   ssh kili@blakkiskili-old 'cd ~/blakkiskili && docker compose down && umask 077 && sudo sqlite3 data/kili.sqlite ".backup /home/kili/kili-move.sqlite" && sudo chown kili: ~/kili-move.sqlite'
   # copy it across
   ssh kili@blakkiskili-old 'cat ~/kili-move.sqlite' | ssh kili@blakkiskili 'umask 077; cat > ~/kili-move.sqlite'
   # new server: check, put in place, start
   ssh kili@blakkiskili
   sqlite3 ~/kili-move.sqlite "PRAGMA integrity_check; SELECT count(*) FROM users;"
   cd ~/blakkiskili && sudo install -o 1000 -g 1000 -m 600 ~/kili-move.sqlite data/kili.sqlite
   docker compose pull && docker compose up -d
   ```
   Don't migrate from the restic backup when the old server works: it is uploaded only every 6 h, so up to 6 h of drinks would be lost.
5. **Check:** the logs show `started (long polling)` and `Registered tunnel connection`; `https://blakkiskili.party/healthz` says `ok`; `/promillet` shows recent drinks; after the first snapshot, `docker compose restart backup` logs `backup ok`. Then do the §4 restore drill on the new server.
6. **Clean up:** `rm ~/kili-move.sqlite` on both servers (it is the whole database). Keep the old server powered off for a few days as a fallback, then delete it **with its disks and snapshots** in the provider console (it still holds the database and `APP_SECRET`), remove `blakkiskili-old` from the tailnet, and close the old hosting account if nothing else uses it.

## 9. Discord bot

The Discord bot (`src/discord/`) is part of the same process and uses the website: Discord sends every slash command, button and form to `https://blakkiskili.party/api/discord/interactions` (HTTP interactions, no gateway connection), signed with the application's Ed25519 key, and the bot answers through Discord's REST API. It is on only when `DISCORD_BOT_TOKEN` and `DISCORD_PUBLIC_KEY` are set, and needs `WEB_ENABLED` and the Discord sign-in (`DISCORD_CLIENT_ID`, `DISCORD_CLIENT_SECRET`) of the **same** application; anything missing stops the start with an error naming it.

**Set up** (once):
1. Discord Developer Portal → the application used for Discord sign-in (§7) → *Bot*: *Reset Token*, put it in `.env` as `DISCORD_BOT_TOKEN` (type it yourself, as with every secret). Turn **off** *Public Bot* if only the maintainers should add it to servers; leave every *Privileged Gateway Intent* off (none is used).
2. *General Information*: copy *Public Key* into `.env` as `DISCORD_PUBLIC_KEY`.
3. *Installation*: *Guild Install* with scopes `applications.commands` and `bot`, no bot permissions needed beyond the default (it only answers interactions and sends DMs). *User Install* only with `DISCORD_USER_INSTALL` (below).
4. `docker compose up -d`. The log shows `Discord: commands registered` once the commands are in (they are re-registered on every start, a bulk overwrite; `bun run scripts/discord-commands.ts --print` shows the payload without sending it).
5. *General Information* → *Interactions Endpoint URL*: `https://blakkiskili.party/api/discord/interactions`, *Save*. Discord sends a signed PING and a badly signed one first; saving succeeds only if the bot answers the first and refuses the second, so the bot must already be running with the new key.
6. Check: invite the bot to a test server with the portal's install link, run `/help` there (the answer is visible only to you) and in a DM with the bot. Right-click (long-press) a member → *Apps* → *Promillet* shows that member's line of the server's listing, only to you.
7. *Webhooks* (Webhook Events): *Endpoint URL* `https://blakkiskili.party/api/discord/events`, *Save* (Discord sends a signed PING first, so the bot must be running), then turn on *Events* and pick `APPLICATION_AUTHORIZED` and `APPLICATION_DEAUTHORIZED`. Installs are only counted (`discord_asennus_palvelin`, `discord_asennus_kayttaja` and `discord_poisto` among the command counts on `/admin`). When someone removes the app from *Authorized Apps*, the website sessions they signed in with that Discord login end. Optional: without it nothing else changes.

**Installed to people's own accounts** (optional, `DISCORD_USER_INSTALL=1`): the commands that don't need the server's group (all but `/moro`, `/poistu`, `/yhteenveto` and *Promillet*) can then be added to one's own Discord account and used on any server and in group DMs, answered only to the person. A server without the app is like a DM there: personal answers, no group. Set up: *Installation* → turn on *User Install* with scope `applications.commands`, then set `DISCORD_USER_INSTALL=1` and `docker compose up -d` (in this order: Discord refuses commands for an install type the application doesn't have, and the log shows `Discord: could not register commands`). The groups page of the website then links to adding it ("Lisää omaan Discord-tiliin"). Roll back: unset it and restart, then turn off *User Install*.

**Messages** are Components V2 (one container per message). A message sent before that keeps its embed when one of its buttons updates it.

**Emojis**: on start the bot uploads its own application emoji (`kili`, from the site's `kili-head-96.jpg`) if the application doesn't have it yet, and uses it for the 🐐 in texts and buttons. The log shows `Discord: emojis ready`. If it fails, the texts keep 🐐. To change the picture, delete the emoji in the portal (*Emojis*) and restart.

**Cloudflare**: the endpoints must not get a challenge page. Bot Fight Mode, Super Bot Fight Mode or a WAF rule that challenges non-browsers breaks the bot (Discord's requests come from Discord's servers): exclude `/api/discord/interactions` and `/api/discord/events` from such rules. Discord also fetches `/liity/<code>` pages for their previews (a Components V2 card, `discord:component-embed`), as other link previews do.

**Admins**: `ADMIN_IDS` takes Discord user ids as `discord:<id>` next to the Telegram ids (`ADMIN_IDS=12345,discord:80351110224678912`). Admin alerts, product reports and limit notices go to those admins by DM too. An account with an admin Telegram login is admin on Discord as well.

**Servers and groups**: a Discord server is a group of its own, like a Telegram chat: the first `/moro` there makes it, named after the server (no owner; on the website members can view and leave it). People join with `/moro` and leave with `/poistu`; whether they are still on the server is checked from Discord when the group is listed (at most every 5 minutes), and those who left are taken out.

**Messages to people**: inactivity warnings and `push: true` announcements go by Telegram, else Discord DM, else Web Push; admin messages by Telegram, else Discord DM. People who don't share a server with the bot or have closed DMs from server members can't be reached by DM; the job counts them as undeliverable and tries the next channel (Web Push).

**Roll back**: remove `DISCORD_BOT_TOKEN` and `DISCORD_PUBLIC_KEY` and `docker compose up -d`; the endpoint then answers 404, and Discord shows "interaction failed" until the URL is removed in the portal. Discord logins, links and memberships stay and work again when it's back.

**Incidents**:
- A leaked bot token: reset it (§0). Nothing in the database is reachable with it.
- A leaked public key is harmless (it only verifies). Replace it only if the portal makes you.
- The bot never logs interaction tokens, the bot token or raw Discord errors (`describeError`); if one ever shows up in the logs, the token is in the log line: reset it.

## 10. Discord Activity

The Activity shows the server's group's event screen inside a Discord voice channel (`web/src/routes/discord`). It needs the Discord bot (§9) and `DISCORD_ACTIVITY=1`. Discord serves the page from `https://<application id>.discordsays.com` through its own proxy, which forwards to our site. The page signs in with the Embedded App SDK (`identify` only), and `POST /api/discord/activity` checks with Discord, using the bot token, that the person is in that Activity instance and which server it runs on. It then answers with a one-hour screen token for that server's group. The token is held in the page's memory and sent as `Authorization: Bearer`, since our cookies aren't sent inside Discord's iframe. The same token lets its holder log drinks to their own account ("Lisää juoma", `/api/discord/activity/drinks`).

**Set up** (once, after §9):
1. Developer Portal → the application → *Activities* → *Settings*: turn on *Enable Activities*. Discord creates an Entry Point command ("Launch") for it.
2. *Activities* → *URL Mappings*: one mapping, prefix `/` → target `blakkiskili.party` (no scheme, no path). Discord opens the Activity at the mapping's root with its launch parameters (`frame_id`, `instance_id`…), and `src/server/static.ts` redirects that to `/discord` with the same query. Discord's proxy follows that redirect itself, so inside Discord the address stays `/?frame_id=…`, and the site renders the Activity's page for it (`web/src/hooks.ts`). If the Activity opens the sign-in page instead, the site was built without that. API calls (`/api/...`) and the app's files go through the same mapping.
3. *OAuth2*: nothing to add. The Activity's code exchange has no redirect URI.
4. In `.env`: `DISCORD_ACTIVITY=1`, then `docker compose up -d`. On start, the bot replaces the commands and includes its own Entry Point command (`näyttö`, which launches the Activity). (Without `DISCORD_ACTIVITY`, registration keeps whatever Entry Point command Discord has, since Discord refuses a command list that drops it.) Turn on `DISCORD_ACTIVITY` **after** step 1: before that, Discord refuses the Entry Point command, and the log shows `Discord: could not register commands`.
5. Check:
   - `curl -sI https://blakkiskili.party/discord` shows `frame-ancestors https://discord.com https://ptb.discord.com https://canary.discord.com https://<id>.discordsays.com`, and every other page still shows `frame-ancestors 'none'`.
   - On a test server where someone has said `/moro` (§9), join a voice channel → *Activities* (rocket button) → Bläkkiskili. Approve the sign-in once. The group's chart shows, and members who hide on screens are "Nimetön".
   - Check that it updates within a few seconds after someone logs a drink. If it takes about 10 s, the live stream doesn't get through Discord's proxy and the page has fallen back to polling. That works, but note it.
   - Try the Activity in picture-in-picture (leave the voice channel view) and on a phone.
   - On a server where nobody has said `/moro`, it says "Palvelimella ei ole vielä ryhmää".
   - The server's `/promillet` (also `/annokset`, `/kuvaaja`, `/yhteenveto` and *Promillet*) has an "Avaa näyttö" button that opens the Activity, and the Activity's "Kutsu" opens Discord's invite dialog.

**Local development**: use a second application in the Developer Portal for development, so the real one's URL mapping and commands are never pointed at a laptop.
1. Run `bun run web:build`, then run the bot with `WEB_ENABLED=1`, the development application's `DISCORD_*` variables and `DISCORD_ACTIVITY=1`.
2. Use a named tunnel with its own hostname, not a quick tunnel: a quick tunnel (`cloudflared tunnel --url …`, `*.trycloudflare.com`) holds back `text/event-stream` responses, so the website's group pages never load and the Activity only polls after about a minute. Once: `cloudflared tunnel login` (pick the zone), `cloudflared tunnel create kili-dev`, `cloudflared tunnel route dns kili-dev dev.<zone>`. Then each time: `cloudflared tunnel run --url http://localhost:8081 kili-dev`. Set `WEB_ORIGIN=https://dev.<zone>` and restart the bot.
3. Set the development application's URL mapping `/` → `dev.<zone>` and its *Interactions Endpoint URL* → `https://dev.<zone>/api/discord/interactions`. The hostname stays the same, so this is done once.
4. Vite's dev server (`:5173`) won't do here: the Activity needs the bot's server for the start redirect and the frame policy.

**Privacy**: everyone in the voice channel who opens the Activity sees the group's names and promilles, as on any screen (hidden members are "Nimetön"). Discord sees that the Activity is used and serves the page's traffic through its proxy. The privacy text says so (`src/strings.ts`).

**Roll back**: remove `DISCORD_ACTIVITY` and restart. The endpoint answers 404 and `/discord` can no longer be framed. The Entry Point command stays registered (Discord doesn't allow a bulk update to remove it), so also turn *Enable Activities* off in the portal, or launching it shows an error.

**Incidents**:
- Kill every Activity screen: same as §7's `DELETE FROM screen_tokens`, with `DELETE FROM activity_screens`.
- An Activity token is valid for an hour and only for the group of the server where the Activity runs. It is minted only after Discord confirms the person is in that instance. A leaked one shows that group's screen until it expires, and lets whoever has it see its holder's favourites, last drink and promilles, log drinks to that account and take back those under 15 minutes old.
- The endpoint accepts writes from exactly one other origin, `https://<application id>.discordsays.com`, still with the `X-Kili` header. No other endpoint accepts that origin.

## 11. Google Cast

Casting sends an event screen to a Chromecast, Google TV or Nest smart display. The TV opens our receiver page (`web/src/routes/cast`), and the sender page (`/cast/send`) passes it the screen link's token in a Cast message. It needs the website over https. Both pages load Google's Cast SDK, so only those two paths' content security policy allows Google's scripts.

1. Register at <https://cast.google.com/publish> (one-time $5; the account's email can't be changed later).
2. *Add New Application* → **Custom Receiver**, URL `https://blakkiskili.party/cast`. Note the application id.
3. *Add New Device* for each TV or display, by its Cast serial number: in Chrome, cast the console's tab to the device, and it shows and reads out the number (on Google TV it is also under Settings → System → Cast after enabling developer mode; not the hardware serial). Wait about 15 minutes until it says *Ready for Testing*, then unplug the device and plug it back in.
4. In `.env`: `CAST_APP_ID=<application id>`, then `docker compose up -d`.
5. Check: the group page shows **Lähetä näytölle** in Chrome; `curl -sI https://blakkiskili.party/cast` shows `https://www.gstatic.com` in `script-src`, and `curl -sI https://blakkiskili.party/` doesn't.

**Unpublished is enough** for your own devices. Publishing makes it work on anyone's, and binds the app to the Google Play content policies, which forbid favourable portrayal of excessive or competitive drinking: read the app's wording with that in mind first. The receiver deliberately shows no ranked list.

**Test on the real devices**: it stays up after the phone locks, for longer than 10 minutes (a smart display may return to its ambient screen); revoking the link ends it. It also closes itself after an hour with everyone at 0‰ (against burn-in; cast again after that). If the receiver stays on its splash, inspect it at `chrome://inspect` for a policy violation.

**Trying it from a development machine** needs an https address (a tunnel): Google's sender loader asks for its scripts with the page's scheme, so on `http://localhost` the policy blocks them and the page says the browser can't cast.

**Roll back**: remove `CAST_APP_ID` and restart. The buttons and Google's scripts are gone.


## 12. Telegram Mini App

The website opens inside Telegram from the bot, already signed in. Telegram opens `/tg` (`web/src/routes/tg`) with signed launch data in the address fragment; the page posts it to `/api/auth/telegram/miniapp`, which checks the signature with the bot token and signs in that Telegram login's account, as the login button does. Nothing to configure on the server: it needs only the website.

*Web → Avaa sivusto* in the /start menu opens it already (a `web_app` button, which needs no BotFather setup). BotFather adds it to more places:

1. BotFather → the bot → *Bot Settings* → *Configure Mini App* → *Enable Mini App*, URL `https://blakkiskili.party/tg`. Display mode **Fullsize**. This is the app on the bot's profile and in its chat header, and `https://t.me/<bot>?startapp=<page>` links open it at a page (`shared/startapp.ts`). Then **restart the bot** (`docker compose restart kili`): it reads whether it has a Main Mini App (`has_main_web_app`) from Telegram at start, and only then does `/web` in a group link to the group's page in the app, and the site offer *Jaa Telegramiin* for a pikakutsu.
   Loading screen (same menu, *Edit Loading Screen*): light `deploy/miniapp/loading-light.svg` (`#e51b15`) on `#ffffff`, dark `loading-dark.svg` (`#f87171`) on `#18181b`: the goat's silhouette, one path traced from `icon-512.png`, in the site's red and page colour of each theme. Header colour the same as the background (`#ffffff`, `#18181b`): the page paints Telegram's header, background and bottom bar in its page colour once it loads (`applyTheme` in `#lib/app/miniapp.ts`), so nothing changes colour. The `.webp` files are the same as transparent 512 px images, `logo-512.webp` the full picture.
   Preview media (same menu): screenshots or a short video of the app, shown on the bot's profile and in Telegram's app search. Optional; take them from a phone in both themes.
2. Optionally the chat's menu button as well: BotFather → `/setmenubutton` → the bot → URL `https://blakkiskili.party/tg`, title e.g. `Avaa`. (The menu button replaces the commands list button in private chats.)
3. Check on a phone: open the bot, tap *Open* (or the menu button). The home page appears signed in, in Telegram's light or dark theme; Telegram's back button appears on other pages; a `t.me` link opens in Telegram and an outside link in the browser. Settings has no *Kirjaudu ulos*, but offers *Lisää aloitusnäytölle* (Telegram's own dialog; gone once added). The ⋯ menu has *Settings*, which opens Asetukset. Holding Juo vibrates on an iPhone too. Typing into the sign-up or a new barcode product and then closing the app asks first. Asetukset → *Lataa tietoni* asks where to save and downloads the zip (Telegram fetches `/api/download/<token>`, held five minutes). *Jaa kuvana* under the chart opens Telegram's chat picker with the picture (a photo blinks into the chat with the bot and is deleted); if the bot may not message you it downloads the picture instead. *Ryhmät* → *Lue QR-koodi* opens Telegram's QR reader, and a pikakutsu's or a screen's code opens its page. Sending a form closes the keyboard (Telegram 9.1+).

**Telegram Web** (web.telegram.org) shows the app in a frame, where our session cookie can't reach (it is `SameSite=Lax`). `/tg` is the only page that frame may load (`MINI_APP_FRAME_ANCESTORS`); it shows *Avaa selaimessa* there and nothing else. `curl -sI https://blakkiskili.party/tg` shows `frame-ancestors https://web.telegram.org`; every other page says `'none'`.

**Someone without an account** gets the sign-up form (weight, height, gender, terms), named from Telegram as the bot would, and lands on the page the link was for. If they never started the bot, Telegram then asks whether the bot may message them. If the webview was signed in as someone else (a Telegram app with several accounts shares it), that session is ended.

**Roll back**: in BotFather turn the Mini App off (and the menu button back to commands, `/setmenubutton` → *Default*). The route stays, harmlessly: it only accepts launch data signed with our bot token.


## 13. Spotify test

A private test: a Spotify player on the event screen, at `/screen/music`, for the people you name. Everyone else gets "page not found".

1. At <https://developer.spotify.com/dashboard> (your account needs Premium): *Create app*, the **Web Playback SDK** ticked, redirect URI `https://blakkiskili.party/screen/music`. Note the client id; the secret isn't used.
2. In the app's *User Management*, add each tester's Spotify account (at most five besides you). They need Premium too.
3. In `.env`: `SPOTIFY_CLIENT_ID=<client id>` and `SPOTIFY_TESTERS=<Telegram user ids and discord:<id> entries, separated by commas>`, yourself included, then `docker compose up -d`.
4. Check: signed in as a tester, a group's page shows **Näyttö ja Spotify**, and `curl -sI https://blakkiskili.party/screen/music` (signed out) shows no `scdn.co`.

**Trying it from a development machine**: Spotify refuses `localhost`. The demo site needs no bot or `.env` (its user is Telegram id 1): add the redirect URI `http://127.0.0.1:8082/screen/music` in the dashboard, then `bun run web:build` and `SPOTIFY_CLIENT_ID=<client id> SPOTIFY_TESTERS=1 DEMO_HOST=127.0.0.1 bun run web:demo`. With the real bot, use an https address (a tunnel), or `WEB_ORIGIN=http://127.0.0.1:<port>` with the redirect URI `http://127.0.0.1:<port>/screen/music`.

**Roll back**: remove both variables and restart.


## 14. Numbers for Prometheus and Grafana

The bot serves its own numbers at `:9464/metrics` for Prometheus: the ones of `/admin` → Palvelin (§6), as totals since the start, and how much the bots and the site are used (accounts, groups, drinks, commands), read from the database at most every five minutes. Counts, times, route patterns, command and job names only, never who. The port asks for no password, so it is published on the server's `127.0.0.1` only and Tailscale hands it to the tailnet. The website and its tunnel don't lead to it, and the bot starts whether or not Tailscale is up.

**On the server**, once:

1. `curl -s http://127.0.0.1:9464/metrics | head` shows the numbers.
2. `sudo tailscale serve --bg --tcp 9464 tcp://127.0.0.1:9464`. It stays over restarts; `tailscale serve status` shows it. Never `tailscale funnel`, which is the open internet.
3. From another device of the tailnet: `curl -s http://blakkiskili:9464/metrics | head`. No answer: the tailnet policy has to let that device reach `tag:blakkiskili` on port 9464. Every device the policy lets in can read the numbers.

**In Prometheus** (a container on Grafana's Docker network needs no published port), in `prometheus.yml`:

```yaml
scrape_configs:
  - job_name: blakkiskili
    scrape_interval: 15s
    static_configs:
      - targets: ["100.64.143.114:9464"] # the server's Tailscale address: containers may not know the tailnet's names
```

Read it from one Prometheus only: the event loop's delay is that since the last reading.

**In Grafana**, whose Prometheus data source has the uid `prometheus`:

- `deploy/grafana/dashboard.json`: the dashboard. Copy it to the folder Grafana reads dashboards from; it appears by itself. Change it here and copy it again: what is saved in Grafana is lost at the next change of the file.
- `deploy/grafana/alert.yml`: five alerts. Copy it to `provisioning/alerting/blakkiskili.yml` and restart Grafana. They go to the default notification policy's contact point, which has to work: *Alerting → Contact points → Test*.
  - **Down:** no answer for two minutes. Quiet until the bot has answered once, and again a week after it last did.
  - **Memory:** over 90 % of the container's limit for ten minutes.
  - **Disk:** over 85 % of the server's disk in use for ten minutes.
  - **Backup snapshot:** the latest is over 12 hours old, for ten minutes.
  - **Pauses:** the event loop was held up for over 0.2 s at least 6 times in an hour, or over 0.5 s at least 3 times in a day. The early sign of a database grown so big that going through it is slow. The first two minutes after a start don't count.

  While the bot is down only the first one tells of it.

| To see | Query |
| --- | --- |
| The bot is down | `up{job="blakkiskili"} == 0` |
| Response time, p95 | `histogram_quantile(0.95, sum by (le) (rate(kili_work_duration_seconds_bucket{work="request"}[5m])))` |
| Requests a second by status | `sum by (code) (rate(kili_http_requests_total[5m]))` |
| Bot's processor, % | `100 * rate(process_cpu_seconds_total{job="blakkiskili"}[1m])` |
| Whole server's processor by use | `rate(kili_server_cpu_seconds_total[1m])` |
| Memory of its limit | `process_resident_memory_bytes{job="blakkiskili"} / on (instance) kili_container_memory_limit_bytes` |
| Event loop, p99 | `kili_event_loop_delay_seconds{stat="p99"}` |
| Accounts, and those with a drink in 7 days | `kili_accounts`, `kili_active_accounts{days="7"}` |
| New accounts in a week, deleted ones taken off | `delta(kili_accounts[7d])` |
| Groups by kind | `kili_groups` |
| Commands used in a day | `sort_desc(sum by (command) (increase(kili_commands_total[1d])))` |
| Errors in an hour | `increase(kili_errors_total[1h])` |
| Hours since the backup snapshot | `(time() - kili_backup_snapshot_timestamp_seconds) / 3600` |

**The usage counts' history** from before Prometheus collected them: `deploy/grafana/backfill.sh [days]`, once, on a computer that reaches both the server and the Pi, a day after the bot began to serve them (it leaves the latest four hours out, as they are still in Prometheus's memory). It works out accounts, groups, drinks and active accounts from the database, read-only, and adds them to the running Prometheus. What was deleted before isn't in them, imported drinks count on the day they were drunk, accounts on the day they joined Bläkkiskili, and Prometheus drops what is older than its retention.

The limits are §6's. `kili_work_duration_seconds` has the same kinds of work as `workMs` there.

**Roll back**: `sudo tailscale serve --tcp 9464 off`, and `METRICS_PORT: 0` in `docker-compose.yml` stops the bot from serving them.
