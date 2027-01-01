# Sign in and out

Visitors can see the dashboard as a guest, but must sign in with Google or GitHub to search.

## Sub-features

- `auth-gate` sends a guest who tries to search to the sign-in page.
- `auth-google` signs in an existing user and shows their history.
- `auth-github` signs up a new user with empty history.
- `auth-logout` returns the user to the sign-in page.

## How to get to it (user POV)

- As a guest, click the search box or a suggestion pill on `/`.
- Open `/auth`.
- Sign out with the icon beside the email, on the dashboard or in a conversation.

## Driving it with verify

Preconditions: signed out. A fresh `verify up` is.

- **Gate.** `verify goto /`, `verify expect 'text=Guest'`, `verify click '#search-input'`. `verify expect '#btn-google-signin'` passes and `verify url` ends in `/auth`.
- **Google.** `verify click '#btn-google-signin'`. The email `seeded@verify.test` and both seeded conversations appear in the sidebar.
- **Sign out.** `verify click '#btn-logout'`. `verify expect '#btn-github-signin'` passes.
- **GitHub, new user.** `verify click '#btn-github-signin'`. `text=newcomer@verify.test` and `text=No conversations yet.` appear.
- **Proof.** `verify proof new-user`, and `verify sql 'select email, provider from "User"'` lists the newcomer as `Github`.

## Gotchas

- The dashboard ignores clicks until the session has loaded. Wait for `text=Guest` or the email first.
- The new user's row comes from a database webhook in production. Here the auth stub sends the same request to the backend, so the production webhook setup is not covered.
- Real provider consent screens are not covered.
