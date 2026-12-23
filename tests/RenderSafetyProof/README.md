# Render safety proof (#748)

Renders the standard sanitiser inputs through the real frontend components in real Chromium and
reports whether anything executed. Only `frontend/src/api.js` is replaced (`fake-api.js`), so the
payloads arrive as the backend would hand them over: as a transcript, as conversation items, as
file bytes and as terminal output.

| Region | Component | Input |
|---|---|---|
| `#stream` | `workspace/WorkspaceStream.vue` (finished session, transcript replay) | markdown + Mermaid payloads as user and assistant text |
| `#timeline` | `workspace/ConversationTimeline.vue` | the same as assistant, user and fleet items |
| `#files-md` | `FilePreview.vue` | the same as a `text/markdown` file |
| `#files-svg` | `FilePreview.vue` | SVG with `onload` and `<script>` |
| `#files-html` | `FilePreview.vue` | `text/html` upload |
| `#files-pdf` | `FilePreview.vue` | HTML bytes labelled `application/pdf` |
| `#terminal` | `TerminalPane.vue` | OSC 8 links: `javascript:` and `https:` |

Every payload calls `window.__hit(id)` if it runs. The driver fires `mouseover`/`focus`/`load`/
`error` on every rendered element and clicks every Mermaid node, then scans for event-handler
attributes, non-http(s) urls, scripts and frames. In the terminal it hovers and clicks both links
the way a person would; the https link is the positive control that the click reached xterm.

`control.html` is the detector check: the same payloads inserted with raw `innerHTML` and through
Mermaid with `securityLevel: 'loose'`. Hits there show the payloads and the detector work.

## Run

```bash
cd frontend && npm ci
PORT=5180 npx vite --config ../tests/RenderSafetyProof/vite.config.mjs &
cd ../tests/RenderSafetyProof
CDP=http://<browser-host>:9222 URL=http://localhost:5180/ RELAY=http://127.0.0.1:5180/ \
  PLAYWRIGHT=<path to playwright-core> node proof.cjs > result.json
```

`RELAY` answers the browser's requests for `URL` from the Vite server next to the driver, for a
browser that runs on another host. Leave it unset when the browser can reach Vite directly.

Expected: `hits: []`, `terminal.channelHits: []`, one confirm prompt for the https link only, and
no `handlers`, `badUrls`, `scripts` or `frames` other than the PDF blob frame. `controlHits` is
non-empty.
