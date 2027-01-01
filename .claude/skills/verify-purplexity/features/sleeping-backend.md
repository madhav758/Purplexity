# Sleeping backend

The free host puts the backend to sleep when nobody uses it, and may refuse the requests that should wake it. The app wakes the backend when the page opens, says so when that is slow, and sends the user's request once the backend is awake.

## Sub-features

- `sleep-open` loads the conversation list after the backend wakes, without a reload.
- `sleep-first-question` answers a question asked while the backend was waking.
- `sleep-follow-up` answers a follow-up sent after the backend fell asleep behind an open page.
- `sleep-held` shows the notice when the host holds the request instead of refusing it.
- `sleep-never-wakes` gives up after about two minutes, with a Retry button.

## How to get to it (user POV)

- Open the site after it has been idle.
- Ask a follow-up in a tab left open for a while.

## Driving it with verify

Preconditions: signed in as the seeded user, baseline data.

- **Follow-up.** Open `How do tides work` and `verify expect 'main >> text=BRAVO-ANSWER'`. `verify sleep 25000`, `verify fill '#followup-input' 'what about lakes'`, `verify press Enter`. `verify expect 'role=status' 8000`, `verify proof waking-follow-up`. `verify expect '#followup-1-0' 60000` passes without a click, and `verify gone 'role=status'`. `verify sql` shows the question once. `verify logs backend` shows one refused `/purplexity_ask`, then `GET /` about every 10 seconds.
- **Open and ask.** `verify sleep 25000`, `verify goto /`, `verify expect 'role=status' 8000`. The sidebar does not say `No conversations yet.` Ask `why do cats purr`. `verify expect '#followup-0-0' 60000` and `verify expect 'role=button[name="How do tides work"]'` pass.
- **Held.** Pause the backend as in [Failed answers](./failed-answers.md), ask a follow-up, `verify expect 'role=status' 8000`, resume it, `verify expect '#followup-1-0' 30000`.
- **Never wakes.** `verify sleep 200000`, ask a follow-up, `verify expect '#btn-retry-1' 150000`. The message says the server could not be reached. `verify sleep 1`, `verify click '#btn-retry-1'`, `verify expect '#followup-1-0' 20000`.

## Gotchas

- This copies a refusal seen from the real host (429, `x-render-routing: hibernate-rate-limited`, no CORS headers). It does not prove how long the real host takes to wake, or that it accepts a request every 10 seconds.
- The notice appears after 4 seconds of waiting, so a short sleep may not show it.
