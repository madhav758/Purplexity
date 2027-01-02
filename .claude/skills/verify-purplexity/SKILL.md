---
name: verify-purplexity
description: Drives the real Purplexity web app (React frontend, Express backend, Postgres) in an isolated local instance and captures proof. Use to verify or reproduce UI or backend behavior, such as sign-in, asking a question, streaming answers, citations and sources, follow-ups, failed answers and retries, stopping an answer, the daily question limit, a sleeping backend, and switching conversations, or before claiming a change works.
---

# Verify Purplexity

Runs the working tree's own frontend and backend against a throwaway Postgres and a headless browser. All commands run from the repo root through one helper, called `verify` below:

```bash
verify() { .claude/skills/verify-purplexity/scripts/verify.mjs "$@"; }
```

**Never verify with plain `bun dev`.** `frontend/config.ts` hardcodes the production backend and `backend/.env` points at the hosted database, so that drives production. The helper overrides both without editing app source.

## Launch

```bash
bun install --cwd .claude/skills/verify-purplexity   # once per checkout
verify up                                            # about 15 seconds; prints READY <url>
```

`READY` means migrations and seed data are in, the frontend bundle compiled, and the browser is up. Needs `bun`, `node` 22+, `initdb`/`postgres`/`psql` on `PATH`, `bun install` done in `backend/` and `frontend/`, and Chromium or Chrome. No `.env` files are needed.

Ports are picked at launch. For a second instance side by side, set `VERIFY_RUN=<name>` on every command. Each run has its own ports, database, browser profile and evidence folder. Do not drive a run you did not start.

`verify up --api` starts only the database, stand-ins and backend. The backend's automated tests use it: run `bun test` in `backend/`. In `frontend/`, `bun test` uses the full `verify up`.

Frontend edits hot reload. Backend edits need `verify down` then `verify up`.

## Doctor

```bash
verify doctor
```

Read-only. Needs a full `verify up`, not `--api`. Checks process and port ownership, seed data, backend auth, that the bundle targets the local backend, and that the backend source has not changed since launch. Run it first when anything looks off, then `verify logs <stubs|backend|frontend|postgres|browser>`. Browser console output appears in the `frontend` log.

## Drive

Selectors are Playwright selectors. Prefer roles and the app's ids. Scope answer text with `main >>`, because titles also appear in the sidebar.

```bash
verify goto /auth
verify click '#btn-google-signin'
verify expect 'text=seeded@verify.test'
verify click 'role=button[name="How do tides work"]'
verify expect 'main >> text=BRAVO-ANSWER'
```

`opens <selector>` clicks a link and prints the address it opens in a new tab.

`tab <n>` switches to tab n of the same browser, and opens it if needed. Later commands use that tab.

`expect` and `gone` wait, and exit 1 on failure. Use them instead of sleeps. Run `verify` with no arguments for every command.

Read [features/README.md](features/README.md), then the feature file you need.

## Evidence

```bash
verify proof <name>     # .claude/skills/verify-purplexity/evidence/<run>/<name>.png and .aria.txt
verify sql 'select id, role, content from "Message" order by id'
```

- Use the real user path: click and type. Do not open a deep link when the claim is about clicking to it.
- Capture the action and the state after it, not only the last screen.
- For anything that saves, check the rows with `verify sql` as well as the screen.
- For a bug fix, show the same steps failing without the fix. Use a scratch copy of the repo, not the user's working tree.

**What is not real.** `scripts/stubs.mjs` stands in for Supabase Auth, Tavily and OpenRouter. It proves the app's handling of their responses. It does not prove real OAuth consent screens, search quality, model output, vendor errors, or the production database webhook. Say so in any report. The backend and browser refuse all non-local hosts.

To make something fail, run `verify fail <kind>` just before doing it. Only the next matching call misbehaves:

- `search`: the search returns an error.
- `silent-search`: the search never answers.
- `silent`: the next model call never answers. In a follow-up, that call is the search rewrite.
- `model`: the next model call is refused before any text. In a follow-up, that call is the search rewrite.
- `midway`: the model sends some text, then an error.
- `logout`: signing out returns an error.
- `silent-logout`: signing out never answers.
- `conversation`: the backend answers 500 when a conversation is opened.
- `stall`: the model sends some text, then nothing. The backend gives up after 30 seconds. Set `ANSWER_STALL_MS` on `verify up` to shorten that.

To act like a host that put the backend to sleep, run `verify sleep <ms>`. Every backend request is refused for that long, and the browser sees a network error.

To move the backend's clock, run `verify clock <time>`, such as `verify clock 2027-02-01T23:59:00Z`. Only the daily limit uses it. The browser and timers keep real time.

To slow or speed up streaming, set `STUB_CHUNK_MS` (default 150) on `verify up`.

## Cleanup

```bash
verify down
```

Stops only the processes `up` started, by recorded pid and start time, and deletes that run's database and browser profile. Evidence is kept and is gitignored. Always run it, including after a failed `up`.
