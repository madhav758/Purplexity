# Sign in and out

Visitors can see the dashboard as a guest, but must sign in with Google or GitHub to search.

## Sub-features

- `auth-gate` sends a guest who tries to search to the sign-in page.
- `auth-google` signs in an existing user and shows their history.
- `auth-github` signs up a new user with empty history.
- `auth-logout` returns every tab of this browser to the sign-in page, even when Supabase fails. Other devices stay signed in.
- `auth-switch-user` stops every tab from showing the previous user when someone else signs in.

## How to get to it (user POV)

- As a guest, click the search box or a suggestion pill on `/`.
- Open `/auth`.
- Sign out with the icon beside the email, on the dashboard or in a conversation.

## Driving it with verify

Preconditions: signed out. A fresh `verify up` is.

- **Gate.** `verify goto /`, `verify expect 'text=Guest'`, `verify click '#search-input'`. `verify expect '#btn-google-signin'` passes and `verify url` ends in `/auth`.
- **Google.** `verify click '#btn-google-signin'`. The email `seeded@verify.test` and both seeded conversations appear in the sidebar.
- **Sign out.** `verify click '#btn-logout'`. `verify expect '#btn-github-signin'` passes.
- **Sign out of every tab, while Supabase fails.** `verify click '#btn-google-signin'`, `verify expect 'text=seeded@verify.test'`, `verify tab 2`, `verify goto /conversation/bbbbbbbb-0000-4000-8000-000000000002`, `verify expect 'main >> text=BRAVO-ANSWER'`. `verify fail logout`, `verify tab 1`, `verify click '#btn-logout'`, `verify expect '#btn-google-signin'`. `verify tab 2` and `verify expect '#btn-google-signin'` pass without a reload. `verify proof signed-out-other-tab`. `verify goto /`, `verify expect 'text=Guest'`. `verify logs stubs` shows `logout?scope=local`. End with `verify tab 1`.
- **GitHub, new user.** `verify click '#btn-github-signin'`. `text=newcomer@verify.test` and `text=No conversations yet.` appear.
- **Proof.** `verify proof new-user`, and `verify sql 'select email, provider from "User"'` lists the newcomer as `Github`.

## Gotchas

- `bun test` in `frontend/` covers signing out in several tabs, on another device, and while Supabase fails or never answers. It also covers the Back button, a different user signing in, and an answer that is still running.
- When Supabase never answers, signing out takes about 3 seconds.
- The dashboard ignores clicks until the session has loaded. Wait for `text=Guest` or the email first.
- The new user's row comes from a database webhook in production. Here the auth stub sends the same request to the backend, so the production webhook setup is not covered.
- Real provider consent screens are not covered.
