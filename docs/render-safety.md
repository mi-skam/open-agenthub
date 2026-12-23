# Rendering agent and user content

Everything an agent prints, a person types, a fleet peer sends or a file contains is untrusted,
including in a shared session, where one user's agent writes what another user's browser shows.
The web app renders it through four mechanisms only. `frontend/src/lib/render-safety.test.js`,
`frontend/src/components/render-safety.test.js` and `frontend/src/lib/terminal-links.test.js`
feed each of them the standard sanitiser inputs; `tests/RenderSafetyProof` does the same in
Chromium through the real components (#748).

## Markdown: escape first, then add a fixed set of tags

`lib/markdown.js` HTML-escapes the whole source before any transform runs, so only the tags the
renderer itself emits can appear in its `v-html` output. Links are emitted for `http(s)://` urls
only, with `target="_blank" rel="noopener noreferrer"`. The transforms that run after the link
one (bold, italics, strike-through) insert tags without quotes, so they can move a tag into an
`href` value but never close the attribute.

The alternative was a full markdown library with an HTML sanitiser behind it. Rejected: the
sanitiser then decides safety, and its allow list has to be kept right through every upgrade of
two libraries. Escaping first makes raw HTML in agent output impossible by construction, at the
cost of markdown features the chat does not need (raw HTML, images, reference links).

## Mermaid: strict security level

A ```` ```mermaid ```` fence leaves `markdown.js` as escaped text; `lib/mermaid.js` hands its
`textContent` to Mermaid with `securityLevel: 'strict'` and inserts the returned SVG. Strict mode
binds no click callbacks and drops `javascript:` links; labels are sanitised at every level. A
`%%{init}%%` directive cannot lower it: `securityLevel` is one of Mermaid's `secure` config keys,
which directives may not set. The Chromium proof includes such a directive among its inputs.

## Files: no active document on the app's origin

See `file-type-safety.md`: SVG only as an `img` from a data url, PDF in a frame from a blob
relabelled `application/pdf`, HTML and unknown types only as an octet-stream download. Images in
the conversation (`ConversationImage.vue`) accept raster types only.

## Terminal: xterm's own link provider

`TerminalPane.vue` sets no `linkHandler`, so xterm's OSC 8 provider decides what a printed
hyperlink does. The shipped 5.5 build links only `http:` and `https:` uris unless a handler sets
`allowNonHttpProtocols` — the `src/` tree in the npm package lacks that check, so reading it
suggests otherwise. Its default handler asks with `confirm()` and assigns the uri to a fresh
`about:blank` popup that shares this app's origin, so a `javascript:` uri reaching it would run
with the app's storage. `terminal-links.test.js` pins the filter against an xterm upgrade, and
`terminal-resize.test.js` that the pane does not switch it off.

## Everything else is text

Session titles, descriptions and tasks, decision and question cards, approvals, notices, share
pages and desktop notifications use Vue text interpolation or `Notification` bodies, which never
parse markup. The chat relays escape `& < >` for Slack mrkdwn and send Telegram messages without
`parse_mode`. A new `v-html` or `innerHTML` sink should go through `renderMarkdown` or get its
own entry here and in the render-safety tests.
