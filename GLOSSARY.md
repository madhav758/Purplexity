# Purplexity

An answer engine: people ask questions and get answers backed by cited sources.

## Language

**Conversation**:
A question and everything asked and answered after it, owned by one user.
_Avoid_: Thread, chat, session

**Source**:
A web page that was used to produce an answer, kept with that answer.
_Avoid_: Reference, result, link

**Citation**:
A numbered marker in an answer that ties one claim to one source.
_Avoid_: Footnote, reference

**Tool**:
A capability the model can choose to use while answering, such as searching the web or reading a page.
_Avoid_: Plugin, mode, skill

**Auto**:
The choice to let Purplexity pick the model for a question.
_Avoid_: Default model, smart mode

## Plans and usage

**Plan**:
The level of access a user has: Free or Pro.
_Avoid_: Tier, subscription level

**Credit**:
The unit of usage. Each question costs credits according to the model and tools it used.
_Avoid_: Token, point

**Allowance**:
The credits a plan gives a user for a fixed period.
_Avoid_: Quota, balance, limit

## Roadmap

Agreed on 2027-01-01. A paid answer engine for the public. Priorities, in order: answer quality (correct and cited), cost, speed.

### Done

- Backend request checks (#9).
- Version 1 (#10):
  - OpenRouter with one model, Claude Sonnet 5.6 (#12).
  - Numbered citations, with sources saved with each answer (#13). Older answers stay as they are, without sources.
  - Clear error messages with a retry (#14).
  - New conversations appear in the sidebar as soon as the first answer finishes (#15).
  - A Stop button (#16).
  - 5 questions a day for everyone, counted as questions (#17).

### Providers

- **Models: OpenRouter**, replacing Vercel AI Gateway completely.
  - Only use hosts that do not train on users' questions. Also require zero data retention if all the models above still work with it.
  - Use `@openrouter/ai-sdk-provider` 2.10.0, which supports the AI SDK version 6 used here. Version 3 needs AI SDK 7.
  - Keep the provider and the model list in one file.
  - Card purchases of OpenRouter credits carry a 5.5% fee ($0.80 minimum). Include it in cost and pricing.
- **Web search: Tavily**, so every model gets the same results and citations work the same way.
- **Payments: undecided.** Prefer a provider that is the legal seller and handles sales tax. Depends on the country we sell from.

### Later

- Credits, in place of the daily question count. See [ADR 0001](docs/adr/0001-count-usage-in-credits.md).
- Cost recording for every question, and a daily spending cap for the whole app: alert at 50%, pause Free questions at 100%.
- About 40 test questions to score answers on correctness, citation support, cost and time.
- Tools chosen by the model: web search, read page and calculator.
- Recent messages plus a summary of older ones, instead of the full history.
- Free and Pro plans, the model picker and Auto.
- Payments.
- Deleting conversations and accounts, a privacy policy and terms. Required before charging users.
- Zustand (#8), if state outgrows a single page.

#### Free and Pro

| | Free | Pro |
|---|---|---|
| Price | $0 | Monthly, set once real costs are recorded |
| Models | Claude Sonnet 5.6 | Auto, Claude Sonnet 5.6, GPT-6.2 Sol, Gemini 4 Neon |
| Allowance | Credits for about 5 typical questions a day | A larger monthly amount of credits |
| Tool uses per question | Up to 5 | Up to 10 |
| When the allowance runs out | Wait for the daily reset, or upgrade | Continue on Claude Haiku 5.5, with a fair-use cap |

- Auto starts with simple rules: Haiku for short, simple questions and Sonnet for the rest.
- A follow-up counts as a question.
- Failed answers cost no credits. Stopped answers cost what was used. See [ADR 0001](docs/adr/0001-count-usage-in-credits.md).
- If a user closes the tab, the answer still finishes, is saved and costs credits.

### Not planned yet

File uploads, running code, image generation, academic search, comparing models side by side, team accounts, sharing conversations, a mobile app and a public API.
