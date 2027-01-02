# Switch conversations

A user moves between past conversations in the sidebar. Each one shows only its own messages.

## Sub-features

- `switch-order` lists the conversation with the latest message first. Conversations without messages come last.
- `switch-open` opens a conversation from the dashboard.
- `switch-between` moves from one conversation straight to another.
- `switch-not-stale` leaves follow-ups and drafts behind when switching.
- `switch-midstream` stays clean when switching while a follow-up is streaming.
- `switch-new-midstream` stays clean when leaving a brand-new question while its answer is streaming.

## How to get to it (user POV)

- Click a title under `History` on `/`.
- Click a title under `History` inside a conversation.
- Open or reload `/conversation/<id>`.

## Driving it with verify

Preconditions: signed in as the seeded user, baseline data.

- **Order.** `How do tides work` is above `Why is the sky blue` in `verify text aside`. `verify click 'role=button[name="Why is the sky blue"]'`, `verify expect 'main >> text=ALPHA-ANSWER'`. The order is the same. `verify fill '#followup-input' 'what about sunsets'`, `verify press Enter`, `verify expect '#followup-1-0' 20000`. Without a reload, `verify text aside` now has `Why is the sky blue` first. `verify proof history-order`. It is still first after `verify goto /`. For the steps below, start again from baseline data.
- **Open.** `verify click 'role=button[name="Why is the sky blue"]'`, `verify expect 'main >> text=ALPHA-ANSWER'`.
- **Switch.** `verify click 'role=button[name="How do tides work"]'`, `verify expect 'main >> text=BRAVO-ANSWER'`, `verify gone 'main >> text=ALPHA-ANSWER'`.
- **Not stale.** Ask a follow-up here: `verify fill '#followup-input' 'what about lakes'`, `verify press Enter`, `verify expect '#followup-1-0' 20000`, `verify proof before-switch`. Then `verify click 'role=button[name="Why is the sky blue"]'`, `verify expect 'main >> text=ALPHA-ANSWER'`, `verify gone 'main >> text=what about lakes'`, `verify proof after-switch`.
- **Mid-stream.** Send another follow-up, `verify expect 'main >> text=STUB-ANSWER'`, and switch before it finishes. Wait for the answer to be saved (`verify sql` shows its Assistant row), then `verify gone` the question's text in `main`.
- **New question, mid-stream.** `verify click '#btn-new-thread'`, `verify fill '#search-input' 'why do cats purr'`, `verify press Enter`, `verify expect 'main >> text=STUB-ANSWER'`. At once `verify click 'role=button[name="How do tides work"]'` and `verify expect 'main >> text=BRAVO-ANSWER'`. `verify gone 'role=button[name="why do cats purr"]' 200` passes, which shows the answer is still running. Then `verify expect 'role=button[name="why do cats purr"]' 20000` passes without another click. After it, `verify url` still ends in the tides conversation's id, and `verify gone 'main >> text=why do cats purr'` passes. That text is in both the question and its answer. `verify proof switch-new-midstream`.

## Gotchas

- Plain switching between two saved conversations can pass even when stale state is broken, because saved messages are replaced. The follow-up step is the one that catches it.
- Always `expect` the new conversation's answer before `gone`. Otherwise a page that is still loading passes.
- Switching away does not cancel an answer. It still finishes, is saved, and updates the sidebar of the page you are on.
- If the answer finishes before you switch, start `verify up` with a larger `STUB_CHUNK_MS`, such as 400.
