# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Runtime

This is a Bun project (not Node.js). Per `.cursor/rules`, default to Bun for everything:

- `bun install` — install deps
- `bun run index.ts` — start the Express server on port 3000
- `bun --bun run prisma <cmd>` — run Prisma CLI (e.g. `migrate dev`, `generate`). The `--bun` flag is required; `prisma.config.ts` was generated under that assumption.
- `bun run seed.ts` — seed a test User against the configured DB (currently hardcoded sample data — see `seed.ts`)
- `bun test` — API tests in `test/`. They run the real app with a throwaway Postgres and local stand-ins for outside services, using the harness in `.claude/skills/verify-purplexity`. They need Postgres binaries and `node` on `PATH`, and no `.env`.

Bun auto-loads `.env`, but `index.ts` still calls `import 'dotenv/config'`. Required env vars: `OPENROUTER_API_KEY`, `TAVILY_API_KEY`, `DATABASE_URL` and `DIRECT_URL` (Supabase-hosted Postgres), `SUPABASE_URL`, `SUPABASE_URL_SECRET` and `SUPABASE_WEBHOOK_SECRET`.

## Architecture

A "Perplexity-clone" backend. `index.ts` holds the Express routes: sign-in, checks, reading and saving conversations. `answer.ts` does the answering and knows nothing about Express.

First questions (`/purplexity_ask`) and follow-ups (`/purplexity_ask/follow_up`) both run `answer()`:

1. For a follow-up, ask the model to rewrite it as a standalone search query, using the earlier messages.
2. Call Tavily (`@tavily/core`) with `searchDepth: "advanced"` to gather web results.
3. Inject results + query into `PROMPT_TEMPLATE` from `prompt.ts`, after the earlier messages.
4. Stream the model's answer via Vercel AI SDK's `streamText` (`ai` package). `model.ts` names the provider (OpenRouter), the model, its privacy rules and its length cap. Every model call uses it.
5. Save the question and the answer together, then report that it is done.

`answer()` yields typed events, and the route sends each one as `data: <json>` followed by a blank line:

- `text`: the next piece of the answer. Join the pieces.
- `sources`: the web pages found.
- `followUps`: suggested questions.
- `done`: the question and answer are already saved.
- `error`: a plain sentence for the user. It replaces `done`, and nothing is saved. The cause is logged.

`AnswerEvent` is declared in `answer.ts` and again in `frontend/src/lib/answer.ts`. Change both together.

The system prompt (`prompt.ts`) instructs the model to emit a structured envelope, and messages are saved in this form:

```
<ANSWER>...</ANSWER>
<FOLLOW_UPS><question>...</question></FOLLOW_UPS>
```

`parseAnswer` in `answer.ts` is the only code that reads these tags. `GET /conversation/:conversationId` uses it too, so clients get clean `content` and a `followUps` list on Assistant messages.

Read messages in `id` order. The two rows of one save can share a `createdAt`.

## Database (Prisma + Postgres)

- Schema: `prisma/schema.prisma`. Models: `User` → `Conversation` → `Message`. Enums `MessageRole` (User/Assistant) and `AuthProvider` (Github/Google).
- Generated client output is `./generated/prisma` (not the default `node_modules/.prisma`), and is configured with `runtime = "bun"` + `engineType = "client"` — meaning it uses Prisma's driver-adapter mode, not the binary query engine.
- The Postgres connection goes through `@prisma/adapter-pg` (`PrismaPg`) in `db.ts`, wired into `PrismaClient({ adapter })`. Import the client from `./db` (which imports from `./generated/prisma/client`), not directly from `@prisma/client`.
- After editing `schema.prisma`, regenerate with `bun --bun run prisma generate` so `generated/prisma` stays in sync.

## Conventions

- Per `.cursor/rules/use-bun-instead-of-node-vite-npm-pnpm.mdc`: prefer Bun-native APIs (`Bun.serve`, `Bun.sql`, `bun:sqlite`, `Bun.redis`, `Bun.file`) over Node/npm equivalents in new code. The current code predates this and still uses Express + `pg` + `dotenv` — match the existing style when editing `index.ts`/`db.ts`, but lean toward Bun primitives for new modules.
