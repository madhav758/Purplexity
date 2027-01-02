# Citations and sources

Claims from the web carry a small number that opens the page they came from. Each answer lists its sources with number, title and site. Both are still there when the conversation is reopened.

## Sub-features

- `cite-open` opens a citation's source in a new tab.
- `cite-streaming` makes citations work while the answer is still arriving.
- `cite-list` shows each source's number, title and site as soon as the search finishes, before the first word.
- `cite-reopen` keeps citations and sources after reopening.
- `cite-unknown` hides citations that match no source, and addresses that are not web pages.
- `cite-old` still shows older answers, without sources.

## How to get to it (user POV)

- Ask a question or a follow-up, then click a number in the answer or a source under `Sources`.
- Open a past conversation and do the same.

## Driving it with verify

Preconditions: launched with `STUB_CHUNK_MS=200 ANSWER_STALL_MS=12000 verify up`, signed in as the seeded user, baseline data, on `/`.

- **Waiting.** `verify fail silent`, ask `why do dogs bark`, `verify expect 'main >> text=Sources'`, then at once `verify proof citations-waiting`. The dots are above two sources and there is no answer text. `verify expect '#btn-retry-0' 20000`, then `verify gone 'main >> text=Sources'`: an answer that failed without text lists no sources. `verify goto /`.
- **Streaming.** Ask `why do cats purr`, `verify expect 'main >> role=link[name=/^Source 1/]' 20000`, then at once `verify proof citations-streaming`. The citation and the list of sources are there before the answer ends.
- **Done.** `verify expect '#followup-0-0' 30000`. `verify text main` shows citation `1` after `bold text` and `2` after `is no citation`. `list[7]` is unchanged, no other 7 appears, and nothing mentions `javascript`. The list has two sources with title and site. `verify proof citations-done`.
- **Open.** `verify opens 'main >> role=link[name=/^Source 2/]'` prints `https://docs.example.org/two`. `verify url` is still the conversation.
- **Old answer.** `verify click 'role=button[name="How do tides work"]'`, `verify expect 'main >> text=BRAVO-ANSWER'`, `verify gone 'main >> text=Sources'`.
- **Reopen.** `verify click 'role=button[name="why do cats purr"]'`, `verify expect 'main >> role=link[name=/^Source 1/]'`, `verify opens 'main >> role=link[name=/^Source 1/]'` prints `https://www.example.com/one`. `verify proof citations-reopened`.
- **Failed partway.** `verify fail midway`, ask `and dogs`, `verify expect '#btn-retry-1' 20000`. The partial answer ends with citation `1` and no stray `[2`, and has its sources. `verify proof citations-failed`.

## Gotchas

- The stub always cites the same way. Whether the real model cites well, and cites the right page, needs a check by a person with the real model.
- The stub's second search result is a `javascript:` address. It is dropped before numbering, so `docs.example.org` is source 2.
- Citations are named `Source <n>: <title>` for screen readers. The list's links start with `[<n>]`.
