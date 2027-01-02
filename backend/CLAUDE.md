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

A "Perplexity-clone" backend. `index.ts` holds the Express routes: sign-in, checks, reading and saving conversations. `answer.ts` does the answering and knows nothing about Express. `questions.ts` counts questions against the daily limit.

`POST /purplexity_ask` takes `query`, `conversationId` and `questionId`, for first questions and follow-ups. The conversation is created when its first question is saved. `/purplexity_ask/follow_up` runs the same handler, for tabs still running an older frontend, which send no `questionId`. The handler runs `answer()`:

1. For a follow-up, ask the model to rewrite it as a standalone search query, using the earlier messages.
2. Call Tavily (`@tavily/core`) with `searchDepth: "advanced"` to gather web results.
3. Number the results that are web pages (`citations.ts`), and inject them + query into `PROMPT_TEMPLATE` from `prompt.ts`, after the earlier messages.
4. Stream the model's answer via Vercel AI SDK's `streamText` (`ai` package). `model.ts` names the provider (OpenRouter), the model, its privacy rules and its length cap. Every model call uses it.
5. Save the question and the answer together, then report that it is done.

If a step fails, or nothing arrives for 30 seconds (`ANSWER_STALL_MS`), the question is saved with whatever text arrived and the answer is marked `Failed`.

`questionId` names one question and its answer. Asking again with the same id:

- replaces a failed answer in place, without a second copy of the question
- sends a completed or stopped answer again, without a search or model call
- waits for an answer that is still running, then sends that one

Each user can ask `QUESTIONS_PER_DAY` questions, set in `questions.ts`. Days start at midnight UTC. Over the limit, the handler answers 429 before any search or model call. `GET /questions_left` returns `left`, `limit` and `resetsAt`, and the 429 body has them too.

- A question counts from when it starts. A row lock on the user stops several sent at once from going over.
- Completing or stopping an answer keeps its `AskedQuestion` row, and failing deletes it, in the transaction that saves the message.
- While an answer runs, its row is held for 30 seconds at a time. After a crash the hold runs out, and the question stops counting.
- Use `Date.now()` for the limit, not `new Date()`. Tests move only `Date.now()`.

Failed questions are never sent to the model as history. Stopped ones are, if any text arrived.

`POST /purplexity_ask/stop` takes `conversationId` and `questionId`, and ends that answer if the same user asked it, unless it is already being saved. It returns `stopped: false` when no such answer is running. Running answers are kept in memory, so this needs a single backend process. Closing the connection does not stop an answer.

Stopping cancels our request, but may not save money. `zdr: true` in `model.ts` leaves only Google and Amazon Bedrock for Claude Sonnet 5.6, and OpenRouter cannot cancel a call on either, so the full answer may still be charged (checked 2027-01-02). We chose privacy over that saving.

`answer()` yields typed events, and the route sends each one as `data: <json>` followed by a blank line:

- `text`: the next piece of the answer. Join the pieces. Citations look like `[1]` and always match a source.
- `sources`: the web pages given to the model, each with `number`, `url` and `title`. Sent before the text, so that citations work while it arrives.
- `followUps`: suggested questions.
- `done`: the question and answer are already saved.
- `stopped`: the user stopped the answer, and the text so far is already saved. It replaces `done`.
- `error`: a plain sentence for the user. It replaces `done`. The cause is only logged.

A `: ping` comment line is sent every 10 seconds, so the browser can tell a slow answer from a lost connection. The frontend gives up after 30 seconds of silence.

`AnswerEvent` is declared in `answer.ts`, and `Source` in `citations.ts`. Both are declared again in `frontend/src/lib/answer.ts`. Change both together.

The system prompt (`prompt.ts`) instructs the model to emit a structured envelope, and messages are saved in this form:

```
<ANSWER>...</ANSWER>
<FOLLOW_UPS><question>...</question></FOLLOW_UPS>
```

`cleanCitations` in `citations.ts` removes citations that match no source, before text is sent or saved. It leaves code in backticks alone. Citations are also removed from earlier answers sent to the model, because their numbers belong to other sources.

Sources are saved in `Message.sources`, with their answer. It is empty when the search failed or found no web pages, and for answers saved before it existed.

A stopped answer has no `<FOLLOW_UPS>`, and is empty if no text had arrived.

`parseAnswer` in `answer.ts` is the only code that reads these tags. `GET /conversation/:conversationId` uses it too, so clients get clean `content` and a `followUps` list on Assistant messages. A failed one also has `error`, the sentence to show.

Read messages in `id` order. The two rows of one save can share a `createdAt`.

## Database (Prisma + Postgres)

- Schema: `prisma/schema.prisma`. Models: `User` → `Conversation` → `Message`, and `User` → `AskedQuestion`. Enums `MessageRole` (User/Assistant), `MessageStatus` (Completed/Failed/Stopped) and `AuthProvider` (Github/Google).
- Generated client output is `./generated/prisma` (not the default `node_modules/.prisma`), and is configured with `runtime = "bun"` + `engineType = "client"` — meaning it uses Prisma's driver-adapter mode, not the binary query engine.
- The Postgres connection goes through `@prisma/adapter-pg` (`PrismaPg`) in `db.ts`, wired into `PrismaClient({ adapter })`. Import the client from `./db` (which imports from `./generated/prisma/client`), not directly from `@prisma/client`.
- After editing `schema.prisma`, regenerate with `bun --bun run prisma generate` so `generated/prisma` stays in sync.
- Apply new migrations with `bun --bun run prisma migrate deploy` before deploying a backend that needs them, and deploy the backend before the frontend. `20270101120000_add_message_status`, `20270101180000_add_asked_question` and `20270102120000_add_message_sources` only add to existing data, so the previous backend keeps working after them. `20270102150000_add_stopped_status` does too, but a backend from before it cannot read a conversation once it holds a stopped answer. Do not roll back past it without changing those rows to `Failed`.
- Every table needs `ENABLE ROW LEVEL SECURITY` in the migration that creates it. Supabase's public key is in the frontend bundle, and can otherwise read and change the table. Add no policies: the backend owns the tables and is not affected. An API test checks every table.
- `Message.status` matters only on Assistant messages. Messages saved before `questionId` existed have none, and are paired by position.

## Conventions

- Per `.cursor/rules/use-bun-instead-of-node-vite-npm-pnpm.mdc`: prefer Bun-native APIs (`Bun.serve`, `Bun.sql`, `bun:sqlite`, `Bun.redis`, `Bun.file`) over Node/npm equivalents in new code. The current code predates this and still uses Express + `pg` + `dotenv` — match the existing style when editing `index.ts`/`db.ts`, but lean toward Bun primitives for new modules.
