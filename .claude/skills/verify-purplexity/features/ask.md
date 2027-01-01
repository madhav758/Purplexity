# Ask a question

A signed-in user asks a question and sees the answer stream in, followed by its sources and suggested follow-ups. The conversation is saved to their history.

## Sub-features

- `ask-stream` shows the answer while it is still arriving.
- `ask-complete` shows sources and suggestions when it finishes.
- `ask-saved` stores the question and answer before the page says it is finished.
- `ask-sidebar` lists the new conversation under History as soon as its answer finishes, without leaving the page.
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
- **Sidebar.** Stay on the page. `verify expect 'role=button[name="why do cats purr"]'` passes with no click, reload or navigation. `verify proof ask-sidebar`.
- **Saved.** `verify sql 'select id, role, content from "Message" order by id'` ends with exactly one User row and one Assistant row for the question. The saved answer keeps its `<ANSWER>` tags. The page never shows them.
- **Suggestion pill.** On `/`, `verify click 'role=button[name="Explain neural networks"]'`. The box is filled but nothing is sent until you submit.

## Gotchas

- Check the sidebar before you click anything. Opening another page reloads the list, so the check would pass even if the live update were broken.
- While the answer is streaming, the conversation is not in the sidebar yet.
- Each question makes one model call. `verify logs stubs` showing two `/chat/completions` lines for one first question means it was sent twice.
- To make an answer fail, put `FAIL-MODEL` in the question. The typing dots go away and the follow-up box unlocks, but no error is shown. Nothing is saved. The cause is in `verify logs backend`.
