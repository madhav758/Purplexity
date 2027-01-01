# Switch conversations

A user moves between past conversations in the sidebar. Each one shows only its own messages.

## Sub-features

- `switch-open` opens a conversation from the dashboard.
- `switch-between` moves from one conversation straight to another.
- `switch-not-stale` leaves follow-ups and drafts behind when switching.
- `switch-midstream` stays clean when switching while an answer is streaming.

## How to get to it (user POV)

- Click a title under `History` on `/`.
- Click a title under `History` inside a conversation.
- Open or reload `/conversation/<id>`.

## Driving it with verify

Preconditions: signed in as the seeded user, baseline data.

- **Open.** `verify click 'role=button[name="Why is the sky blue"]'`, `verify expect 'main >> text=ALPHA-ANSWER'`.
- **Switch.** `verify click 'role=button[name="How do tides work"]'`, `verify expect 'main >> text=BRAVO-ANSWER'`, `verify gone 'main >> text=ALPHA-ANSWER'`.
- **Not stale.** Ask a follow-up here: `verify fill '#followup-input' 'what about lakes'`, `verify press Enter`, `verify expect '#followup-1-0' 20000`, `verify proof before-switch`. Then `verify click 'role=button[name="Why is the sky blue"]'`, `verify expect 'main >> text=ALPHA-ANSWER'`, `verify gone 'main >> text=what about lakes'`, `verify proof after-switch`.
- **Mid-stream.** Send another follow-up, `verify expect 'main >> text=STUB-ANSWER'`, and switch before it finishes. Wait for the answer to be saved (`verify sql` shows its Assistant row), then `verify gone` the question's text in `main`.

## Gotchas

- Plain switching between two saved conversations can pass even when stale state is broken, because saved messages are replaced. The follow-up step is the one that catches it.
- Always `expect` the new conversation's answer before `gone`. Otherwise an empty, still-loading page passes.
- Switching away does not cancel an answer. The backend still finishes and saves it.
