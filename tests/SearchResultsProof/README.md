# Session search result rows (#622)

Compares the Ctrl+K result rows of two checkouts in one real browser. The owner saw a row with
only "Running · Claude / Subscription · open-agenthub/ceo-ass…", no title and a horizontal
scrollbar: the details were laid out beside the title and would not shrink, so the title shrank
to nothing.

`search-results.mjs` mounts each checkout's `SessionSearch.vue` in a copy of the app's top bar
rules, with a fixed session list (a long title, a long repository URL, a shared session, a title
without spaces), inside an iframe of the chosen width. The session browser runs in another pod
and cannot be resized, and the iframe width is what the phone media query sees. The page measures
itself and prints, per row, whether the title is shown in full, on its own first line, in a
larger size than the details, and whether the dropdown or the page scrolls sideways.

The full app is not needed: the rows depend only on the session list, which the backend would
fill with the same fields.

## Run

```sh
git worktree add --detach ../before origin/main
cd frontend && npm ci && cd ..
node tests/SearchResultsProof/search-results.mjs "$PWD/frontend" "$(realpath ../before)/frontend" "$PWD/frontend" 5180
# open http://<this host>:5180/?v=before&w=1100, ?v=after&w=1100, ?v=before&w=390, ?v=after&w=390
```

The checkout under test needs `node_modules`; the "before" one does not. Screenshots and
measurements are not committed; the PR records them.
