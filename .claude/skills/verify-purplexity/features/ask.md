# Ask a question

A signed-in user asks a question and sees the answer stream in, followed by its sources and suggested follow-ups. The conversation is saved to their history.

## Sub-features

- `ask-stream` shows the answer while it is still arriving.
- `ask-complete` shows sources and suggestions when it finishes.
- `ask-saved` stores the conversation and lists it under History.
- `ask-suggestion` fills the search box from a suggestion pill.

## How to get to it (user POV)

- Type in the search box on `/`, then press Enter or click the arrow.
- Click a suggestion pill on `/`, then submit.
- Click `New Thread` in a conversation to get back to `/`.

## Driving it with verify

Preconditions: signed in as the seeded user, on `/`.

- **Submit.** `verify fill '#search-input' 'why do cats purr'`, then `verify press Enter`, or `verify click '#btn-search-submit'`. The URL becomes `/conversation/<id>?query=...`.
- **Streaming.** `verify expect 'main >> text=STUB-ANSWER'`, then at once `verify proof ask-streaming`. Text is partial, with no Sources yet.
- **Complete.** `verify expect '#followup-init-0' 20000`. Sources `example.com` and `docs.example.org` appear, `**bold text**` renders as bold, and `?query=` is gone from the URL. Run `verify proof ask-done`.
- **Saved.** `verify click '#btn-new-thread'`. `verify expect 'role=button[name="why do cats purr"]'` passes. `verify sql 'select role, content from "Message" order by id desc limit 2'` shows one User row and one Assistant row.
- **Suggestion pill.** On `/`, `verify click 'role=button[name="Explain neural networks"]'`. The box is filled but nothing is sent until you submit.

## Gotchas

- The new conversation is not in the sidebar while you stay on its page. It appears after you navigate.
- React StrictMode runs the request twice in development, so the stub log shows two model calls per question. Check the number of saved rows, not the number of calls.
- If the request fails, the page shows only the question, with no error. Check `verify logs backend`.
