# Failed answers

When an answer fails, the user sees a plain message and a Retry button, and can keep typing. The failed question stays in the conversation. Retrying replaces the failed answer and does not repeat the question.

## Sub-features

- `fail-first` shows the message for a first question, and a retry completes it.
- `fail-follow-up` does the same for a follow-up.
- `fail-reopen` keeps a failed question, and its Retry button, when the conversation is reopened.
- `fail-move-on` lets the user ask something else after a failure.
- `fail-connection` shows a message when the connection is lost, instead of waiting forever.

## How to get to it (user POV)

- Ask a question, or a follow-up, and have the search, the model or the connection fail.
- Open a conversation that has a failed answer.
- Click `Retry` under the message.

## Driving it with verify

Preconditions: signed in as the seeded user, baseline data, on `/`.

- **First question.** `verify fail midway`, `verify fill '#search-input' 'why do cats purr'`, `verify press Enter`. `verify expect '#btn-retry-0'`, then `verify expect 'main >> role=alert'`. `verify text main` shows the question, `STUB-PARTIAL`, and a message with no technical detail or tags. `verify gone '#followup-input[disabled]'` passes. `verify proof failed-first`.
- **Its retry.** `verify click '#btn-retry-0'`, `verify expect '#followup-0-0' 20000`. `verify gone 'main >> text=STUB-PARTIAL'` and `verify gone 'main >> role=alert'` pass, and `?query=` is gone from the URL. `verify proof failed-first-retried`. `verify sql 'select id, role, status, content from "Message" order by id'` shows one User row and one Completed Assistant row for the question.
- **Follow-up.** `verify click 'role=button[name="How do tides work"]'`, `verify expect 'main >> text=BRAVO-ANSWER'`. `verify fail search`, `verify fill '#followup-input' 'what about lakes'`, `verify press Enter`, `verify expect '#btn-retry-1'`, `verify proof failed-follow-up`. Then `verify click '#btn-retry-1'`, `verify expect '#followup-1-0' 20000`.
- **Reopen.** `verify fail model`, ask `what about rivers`, `verify expect '#btn-retry-2'`. `verify click 'role=button[name="Why is the sky blue"]'`, `verify expect 'main >> text=ALPHA-ANSWER'`, then `verify click 'role=button[name="How do tides work"]'`. `verify expect '#btn-retry-2'` and `verify expect 'main >> role=alert'` pass. `verify proof failed-reopened`.
- **Move on.** Without retrying, ask `what about ponds` and `verify expect '#followup-3-0' 20000`. The answer says `history turns: 5`: two answered questions with their answers, plus this one. The failed question is left out.
- **Retry an earlier question.** `verify click '#btn-retry-2'`, `verify gone '#btn-retry-2' 20000`, `verify gone '#followup-input[disabled]' 20000`. `verify text main` shows `what about rivers` once, answered, above `what about ponds`.
- **Lost connection.** Run `verify down`, then `ANSWER_STALL_MS=120000 verify up`, and sign in. On `/`, ask `why is the sea salty`, `verify expect 'main >> text=STUB-ANSWER'`. At once pause the backend with `kill -STOP <pid>`. The pid is `procs.backend.pid` in `$TMPDIR/verify-purplexity/<run>/state.json`. `verify expect '#btn-retry-0' 40000` passes after about 30 seconds and the message mentions the connection. `verify proof connection-lost`. Resume with `kill -CONT <pid>`. Wait until `verify sql` shows the answer as Completed. `verify click '#btn-retry-0'`, `verify expect '#followup-0-0' 20000`. `verify logs stubs` shows no new `/chat/completions` line, because the saved answer was sent again.

## Gotchas

- `verify fail` affects only the next matching call, so the retry succeeds. Run it again to make the retry fail too.
- Nothing else may ask a question between `verify fail` and the question you want to fail.
- Pausing the backend also uses up its own 30-second limit. Without the longer `ANSWER_STALL_MS` it marks the answer as failed when it resumes, and the retry asks the model again.
- Always `kill -CONT` the backend, including after a failed step. `verify down` waits 5 seconds and then force-kills a paused process.
- A page that gets no response at all waits 90 seconds, because a sleeping backend is slow to wake. Once the response has started, it waits 30 seconds.
- An answer sent again after a lost connection has no sources, because they are not saved.
- The technical cause is in `verify logs backend`, and must not appear on the page.
