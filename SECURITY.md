# Security policy

## Reporting a vulnerability

Please report it privately through GitHub: [Report a vulnerability](https://github.com/leevilaukka/blakkiskili/security/advisories/new). Don't open a public issue or pull request for it.

Say what you found, how to reproduce it and what someone could do with it. Reports in Finnish, English or Swedish are all fine.

This is a hobby project: reports are handled as soon as possible, but there is no guaranteed response time and no bug bounty. Please give us a chance to fix the problem before you publish it.

## Scope

- the website at blakkiskili.party and its API
- the Telegram bot and Mini App
- the Discord bot and Activity
- the Cast receiver
- the code in this repository

Only the version running at blakkiskili.party, built from `main`, gets fixes. If you host your own copy, update to the latest `main`.

Problems in Telegram, Discord, GitHub, Cloudflare or other services we use belong to those services.

## Testing

- Use only your own accounts and data. If you come across someone else's data, stop, don't keep it, and tell us in the report.
- No denial of service, flooding, spam or social engineering.
- Prefer testing against your own local copy (see [README.md](README.md)).
