# Daily question limit

Everyone can ask 5 questions a day. The user sees how many are left. When none are left, they see when they can ask again, and can still read their conversations. The count resets at midnight UTC.

## Sub-features

- `limit-count` shows the number left, and updates it after each question.
- `limit-failed` does not count a failed answer, and counts its retry once.
- `limit-none` shows the reset time in the user's time zone and blocks sending.
- `limit-history` keeps conversations readable when none are left.
- `limit-refused` explains a question that the backend refused, such as one from a stale tab.
- `limit-reset` allows questions again after midnight UTC.

- `limit-recheck` notices that questions are available again when the user clicks into the box or returns to the tab.

## How to get to it (user POV)

- The number is under the search box on `/` and under the follow-up box in a conversation.
- Ask 5 questions in one day to run out.

## Driving it with verify

Preconditions: launched with `TZ=Asia/Kolkata verify up`, signed in as the seeded user, baseline data, on `/`.

- **Count.** `verify expect 'text=5 of 5 questions left today'`. Ask `why do cats purr`, `verify expect '#followup-0-0' 20000`, `verify expect 'text=4 of 5 questions left today'`.
- **Failed.** `verify fail midway`, ask `and dogs`, `verify expect '#btn-retry-1' 20000`. It still says 4. `verify click '#btn-retry-1'`, `verify expect '#followup-1-0' 20000`, `verify expect 'text=3 of 5 questions left today'`.
- **Run out.** Ask three more, waiting for each to finish. `verify text '#questions-left'` says there are none left and gives a time of 5:30 AM, which is midnight UTC in India. `verify expect '#followup-4-0[disabled]'`. Type another question and press Enter: nothing is sent, and `verify expect '#btn-followup-submit[disabled]'` passes. `verify proof limit-none`.
- **History.** `verify click 'role=button[name="How do tides work"]'`, `verify expect 'main >> text=BRAVO-ANSWER'`, `verify proof limit-none-history`.
- **Home.** `verify click '#btn-new-thread'`, type a question and press Enter. `verify url` is still `/`.
- **Refused.** `verify goto '/conversation/cccccccc-0000-4000-8000-000000000003?query=sixth'` sends a question without the page's own check. `verify text 'main >> role=alert'` gives the reset time. `verify sql 'select count(*) from "Message"'` is 14: 4 seeded and 10 for the five answers.
- **Reset.** `verify clock <tomorrow>T00:00:01Z`, `verify click '#btn-retry-0'`, `verify expect '#followup-0-0' 20000`, `verify expect 'text=4 of 5 questions left today'`, `verify proof limit-reset`.

- **Recheck.** Run out again with five questions, then `verify clock` to the day after. The page still says none are left. `verify click '#followup-input'`, then `verify expect 'text=5 of 5 questions left today'` passes without a reload.

## Gotchas

- `verify clock` moves only the backend. The page reloads the number when a question ends, when it opens, and at the reset time by the browser's own clock. When none are left, it also does so when the user clicks into the box or returns to the tab.
- The time's format follows the browser's language, so it can read `5:30 AM` or `05:30`.
- Retry stays enabled when none are left, because an answer that was already counted can be fetched again.
- Sending several questions at once, and the same question twice at once, are covered by `bun test` in `backend/`.
