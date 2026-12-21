# Session sections (#693)

Run the local backend and frontend from ../InlineSecretProof, with one disposable interactive
session, the UI on port 5174, playwright-core resolvable and a writable output directory.
Use a fresh browser profile (the script creates one). Run:

```sh
node browser.mjs <chromium> <directory> before
node browser.mjs <chromium> <directory> after
```

Use the base frontend for before and the branch for after. The proof checks the disconnected
default, keyboard activation, both dialogs, draft preservation, client and HTTP validation,
focus, preference across dialogs and the session action in both viewports and themes.
The invalid resource submission is intended for a disposable backend only.

For the connected case configure a local provider with id proof and base URL
http://127.0.0.1:8137 on the dev backend. Run `node provider.mjs` for the project list.
Seed the disposable dev user's connected-provider Secret with a synthetic access value
(no trailing newline) under proof.access as in GitGrant.Read. Run the browser script with
`connected` as its last argument. It checks lookup, selection and a remembered manual close.
No external provider or login is involved.
