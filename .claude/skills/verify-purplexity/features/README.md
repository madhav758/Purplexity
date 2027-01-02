# Purplexity verification map

The maintained source for verifying what users can do in Purplexity. Read this index, then follow the matching feature file.

## Baseline preconditions

- `verify up` printed `READY` and `verify doctor` prints `HEALTHY`. `verify` is defined in [SKILL.md](../SKILL.md).
- Google signs in `seeded@verify.test`, who has two conversations:
  - `Why is the sky blue`, whose answer contains `ALPHA-ANSWER`
  - `How do tides work`, whose answer contains `BRAVO-ANSWER`
- GitHub signs up `newcomer@verify.test`, who has none.
- New answers read `STUB-ANSWER to "<your question>"` with two citations, two sources and two suggestions. The stub also sends a citation and a source that must not appear. See [Citations](./citations.md).

## Driving conventions

- Signed-in recipes start with `verify goto /auth`, `verify click '#btn-google-signin'`, `verify expect 'text=seeded@verify.test'`.
- Recipes change the database. For a clean baseline, run `verify down` then `verify up`.
- Each user can ask 5 questions a day. If a recipe runs out, move to the next day with `verify clock`, or start from a clean baseline.
- Use `expect` and `gone`, not sleeps.

## Proof and skip reporting

- Save a `verify proof` for the action and for the result. Add `verify sql` output for anything that saves.
- Name the feature, sub-feature and entry point with each artifact.
- Report a path you could not reach, with the command and the reason. Do not count it as verified through another path.

## Feature entry contract

Each file has an H1, a one-paragraph description, then exactly four H2s: `Sub-features`, `How to get to it (user POV)`, `Driving it with verify`, `Gotchas`.

## Features

- [Sign in and out](./auth.md)
- [Ask a question](./ask.md)
- [Citations and sources](./citations.md)
- [Follow-up questions](./follow-up.md)
- [Failed answers](./failed-answers.md)
- [Daily question limit](./daily-limit.md)
- [Stop an answer](./stop.md)
- [Sleeping backend](./sleeping-backend.md)
- [Open a conversation](./open-conversation.md)
- [Switch conversations](./switch-conversations.md)
