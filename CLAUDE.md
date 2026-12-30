# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

A private, phone-first dashboard for one Amazon seller account. Setup is in [README.md](README.md), how each part works is in [app/README.md](app/README.md), and design rules are in [DESIGN.md](DESIGN.md). Read the matching section before changing a part.

## Current status

Where the work stands and what comes next is in `CLAUDE.local.md`, if it exists. Read it before starting, instead of working it out from the git history. It is private and ignored by git.

Keep it current without being asked. Before you finish any turn that changed where the project stands (something built, fixed, committed, deployed, tested, decided, or found broken), update that file in the same turn:

- Read it again first, because another session may have changed it. Edit only the lines your work affects.
- Replace or remove lines that are no longer true instead of adding a log, and change the "Last updated" date.
- Write only what you did or checked. Never put keys or passwords in it.
- Skip it when nothing changed, such as after a question.

## Two separate programs

- **`app/`** is the live dashboard: a Node 22 server in Docker behind Traefik. New work goes here.
- **The root** (`fetch.mjs`, `lib/`, `dashboard.html`, `notify.ps1`, `install-task.ps1`) is an older Windows tool for reorder reminders, with its own settings (`env`, `config.mjs`). It shares no code with `app/`.

## Commands

There is no build step, linter or test suite. In `app/`:

```bash
npm ci
node --check server.js               # syntax only; repeat for each file you changed
node --env-file=.env server.js       # http://localhost:8500, but see the warning below
docker compose up -d --build         # on the server
docker compose logs --tail 50 dashboard
./deploy.sh                          # copies app/ to the server in deploy.env and rebuilds; needs rsync and ssh
```

Without rsync (Git Bash on Windows), `scp` the changed files to the same place, run `docker compose up -d --build` there, then check `/health`.

The older tool, in the root: `node fetch.mjs --no-notify`.

## Never run a second copy with real keys

Starting `server.js` starts every background job at once, including review requests, which message real customers. `REVIEW_AUTOSEND` counts as on when it is missing, and the pause button's saved value in the database overrides it.

To check a change locally, use a separate env file with fake keys, a test `DASH_BASIC_AUTH`, `REVIEW_AUTOSEND=off` and a `DATA_DIR` pointing at a temporary folder. Pages still render without Amazon data.

## Architecture of `app/`

`server.js` holds all routes and starts four independent loops. Pages are rendered on the server from stored data and never wait for Amazon.

| Loop | Source | Stored in |
|---|---|---|
| `fetch.js` | Selling Partner API: sales, orders, stock | `snapshot.json`, held in memory and passed to the renderers |
| `adsync.js` | Ads API reports | `ads.sqlite` |
| `economics.js` | Data Kiosk profit report | `ads.sqlite` |
| `reviews.js` | Orders, refunds, Solicitations API | `ads.sqlite` |

- **One database.** `adsdb.js` opens `ads.sqlite` (built-in `node:sqlite`) and exports `db`, `tx` and the `kv` helpers. Despite the name, it also holds profit, reviews, chat, sign-in sessions and the ad change log. Each module creates its own tables when it is imported.
- **Reports are asynchronous and get restated.** Ads reports are requested, polled and imported across ticks. Recent days are pulled again because Amazon revises them, so each import replaces its date range. Keep that, or numbers count twice.
- **Profit combines sources.** Amazon's report leaves out Sponsored Brands and Display ads and the monthly plan. `profit()` adds them.
- **Ad changes go through a card.** Chat's Claude can only read data or call `propose()`. Only a tap in the browser reaches `apply()` or `undo()` in `adsactions.js`, which re-read live values before writing. Never give Chat a tool that writes.
- **Products come from `shop.js`** through `settings.js`. `families.js` maps campaigns and ASINs to them. Never hardcode a product or brand name.
- **UI.** `ui.js` has the page shell, CSS tokens, chart and helpers. Escape anything from Amazon with `esc()`, or `json()` inside a script tag.
- **Routes.** Only `/health` is open. Every POST that changes something should check `sameOrigin()`.

## Gotchas

- Every `$` in `DASH_BASIC_AUTH` is written as `$$` for Docker Compose; `auth.js` turns it back.
- The Dockerfile copies only `app/*.js`. A new subfolder or other file type needs a Dockerfile change.
- `.gitignore` excludes every `*.json` except the two package files.

## Keep private details out of git

The repo is meant to be readable by strangers. Store names, products, server addresses, keys and ad plans belong only in the ignored files: `app/.env`, `app/shop.js`, `app/deploy.env`, `env`, `config.mjs`, `app/tools/` and `drafts/`. When a setting is added or renamed, update the matching example file and the README.
