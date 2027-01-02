# Stop an answer

While an answer is arriving, a Stop button takes the place of the send button. Stopping ends the work, keeps the text so far and lets the user ask something else. A stopped answer counts towards the daily limit. Closing the tab does not stop an answer.

## Sub-features

- `stop-first` stops a first question partway.
- `stop-follow-up` stops a follow-up.
- `stop-early` stops before any text arrives.
- `stop-then-ask` asks a follow-up straight after stopping.
- `stop-reopen` shows the stopped answer, as stopped, after reopening.
- `stop-closed-tab` finishes and saves an answer when the page is left.

## How to get to it (user POV)

- Ask a question or a follow-up, then click the square button at the right of the box.

## Driving it with verify

Preconditions: launched with `STUB_CHUNK_MS=400 verify up`, signed in as the seeded user, baseline data, on `/`.

- **First question.** Ask `why do cats purr`, `verify expect 'main >> text=STUB-ANSWER'`, then at once `verify proof stop-answering` and `verify click '#btn-stop'`. `verify expect 'main >> text=You stopped this answer.'`, `verify gone '#btn-stop'`, `verify gone '#followup-input[disabled]'`. `verify text main` shows partial text without `end of answer`, no Retry button, and `4 of 5 questions left today`. `?query=` is gone from the URL. `verify proof stop-stopped`. `verify logs stubs` shows `model call cancelled`.
- **Then ask.** `verify fill '#followup-input' 'and dogs'`, `verify press Enter`, `verify expect '#followup-1-0' 60000`. The answer says `history turns: 3`, so the model saw the stopped answer.
- **Follow-up.** Ask `and wolves`, `verify expect 'main >> text=STUB-ANSWER to "and wolves'`, `verify click '#btn-stop'`, `verify gone '#btn-stop'`. The page shows `You stopped this answer.` twice.
- **Before any text.** `verify fail silent`, ask `and lions`, `verify expect '#btn-stop'`, `verify click '#btn-stop'`, `verify gone '#btn-stop'`. The question stays, with only `You stopped this answer.` under it. `verify proof stop-early`.
- **Reopen.** `verify click 'role=button[name="How do tides work"]'`, `verify expect 'main >> text=BRAVO-ANSWER'`, `verify click 'role=button[name="why do cats purr"]'`, `verify expect 'main >> text=You stopped this answer.'`. `verify sql 'select id, role, status, content from "Message" order by id'` shows three `Stopped` rows.
- **Asleep.** `verify sleep 12000`, ask `and tigers`, `verify click '#btn-stop'`. Once the backend wakes, `verify gone '#btn-stop' 60000` passes and the answer is stopped.
- **Closed tab.** The steps above use all 5 questions, so first run `verify clock` with a time tomorrow. `verify goto /`, `verify expect 'text=5 of 5 questions left today'`. Ask `why is the sea salty`, `verify expect 'main >> text=STUB-ANSWER'`, then `verify goto /auth`. `verify sql` shows the answer as `Completed` a few seconds later.

## Gotchas

- Stopping does not prove that the provider stops charging. See `backend/CLAUDE.md`.
- To check that a stop does not carry over to a retry, the first stop request has to be answered with `stopped: false` just as the answer fails. `verify` has no command for that.
- Stop goes to the process that is writing the answer. This works because there is one backend process.
- The button stays, disabled, until the backend has saved the text. If Stop arrives before the question does, the page asks again every second.
- `verify fail stall` is an easy way to stop at a known place: the text ends and nothing more arrives.
