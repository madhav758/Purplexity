# Open a conversation

A user opens a conversation by its address. Until its messages appear, the page says why it has none: it is loading, it failed to load, it was not found, or nobody is signed in.

## Sub-features

- `open-loading` shows that the conversation is loading, until it appears.
- `open-failed` shows a message and a Retry button that loads it again.
- `open-not-found` shows the same message for a conversation that does not exist and for another user's, and offers a new one.
- `open-signed-out` shows a message, a link to the sign-in page and a Retry button.
- `open-box` keeps the follow-up box disabled until the conversation has loaded.

## How to get to it (user POV)

- Open or reload `/conversation/<id>`, such as from a bookmark or a shared link.
- Click a title under `History`.

## Driving it with verify

Preconditions: launched with `verify up`, signed in as the seeded user, baseline data. The seeded conversation is `/conversation/bbbbbbbb-0000-4000-8000-000000000002`.

- **Loading.** `verify sleep 12000`, `verify goto /conversation/bbbbbbbb-0000-4000-8000-000000000002`, `verify expect '#conversation-loading'`, `verify expect '#followup-input[disabled]'`, `verify expect 'role=status' 8000`, `verify proof open-loading`. `verify expect 'main >> text=BRAVO-ANSWER' 30000` passes without a click. `verify gone '#conversation-loading'`, `verify gone '#followup-input[disabled]'`, `verify proof open-loaded`.
- **Failed.** `verify fail conversation`, `verify goto /conversation/bbbbbbbb-0000-4000-8000-000000000002`, `verify expect '#conversation-failed >> role=alert'`, `verify expect '#followup-input[disabled]'`, `verify proof open-failed`. `verify click '#btn-retry-conversation'`, `verify expect 'main >> text=BRAVO-ANSWER'`, `verify gone '#conversation-failed'`, `verify proof open-failed-retried`.
- **Signed out.** `verify click '#btn-logout'`, `verify expect '#btn-google-signin'`. `verify goto /conversation/bbbbbbbb-0000-4000-8000-000000000002`, `verify expect '#conversation-signed-out'`, `verify expect '#followup-input[disabled]'`, `verify proof open-signed-out`. `verify click '#link-sign-in'`, `verify expect '#btn-github-signin'`, and `verify url` ends in `/auth`.
- **Not found.** As the second user: `verify click '#btn-github-signin'`, `verify expect 'text=newcomer@verify.test'`. `verify goto /conversation/dddddddd-0000-4000-8000-000000000004`, `verify expect '#conversation-not-found'`, `verify expect '#followup-input[disabled]'`, `verify proof open-made-up`. `verify goto /conversation/bbbbbbbb-0000-4000-8000-000000000002`, which belongs to the seeded user, `verify expect '#conversation-not-found'`, `verify proof open-not-owned`. Apart from `url` and `at`, both `.aria.txt` files are the same. `verify click '#btn-new-conversation'`, `verify expect '#search-input'`, and `verify url` ends in `/`.

## Gotchas

- `verify fail conversation` affects only the next conversation that is opened, so the retry succeeds.
- `role=status` is the "Waking up the server" notice, not the loading indicator.
- The backend also answers 403 when it cannot reach Supabase. The page then looks signed out, which is why it has a Retry button. `bun test` in `frontend/` covers a 403 with a session.
- A new question, with `?query=` in the address, never shows the loading indicator.
