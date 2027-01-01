# Follow-up questions

Inside a conversation, a user asks another question that builds on the earlier messages.

## Sub-features

- `follow-type` asks a typed follow-up.
- `follow-suggested` asks a suggested follow-up with one click.
- `follow-context` sends the earlier messages along with the new question.
- `follow-saved` keeps the new messages when the conversation is reopened.

## How to get to it (user POV)

- Type in the `Ask a follow-up...` box, then press Enter or click the arrow.
- Click an item under `Suggested`.

## Driving it with verify

Preconditions: signed in as the seeded user, baseline data. Open a conversation with `verify click 'role=button[name="How do tides work"]'` and `verify expect 'main >> text=BRAVO-ANSWER'`.

- **Type and send.** `verify fill '#followup-input' 'what about lakes'`, `verify press Enter`. `verify expect '#followup-input[disabled]'` passes while it streams. Run `verify proof followup-streaming`.
- **Complete.** `verify expect '#followup-1-0' 20000`. The answer names `what about lakes`, and sources appear. Run `verify proof followup-done`.
- **Context.** `verify text main` contains `history turns: 3`: two earlier messages plus the new one.
- **Suggested.** In a freshly opened conversation, `verify click '#followup-0-0'` sends that suggestion. `verify expect '#followup-1-0' 20000` passes when it is answered, and `verify gone '#followup-0-0'` passes, because only the last answer shows suggestions.
- **Saved.** Click another conversation, then this one again. `verify expect 'main >> text=what about lakes'` passes.

## Gotchas

- Suggestion ids are `#followup-<turn>-<n>`. Turns count every question in the conversation from 0, so the first follow-up in a seeded conversation is turn 1 and the second is turn 2. Wait for the right one.
- For answers that fail, see [Failed answers](./failed-answers.md).
- A reopened conversation shows no sources, because they are not saved.
