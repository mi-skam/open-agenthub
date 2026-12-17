# Native browser speech proof

Use a disposable local installation with development auth, the real backend,
database and cluster API. Do not run against a live hub. Set
`dictation.browserSpeechRecognition=true`, leave the endpoint empty and build
the frontend. Serve it through frontend/nginx.conf. Route HTTPS on loopback
port 8443 as in the rendered chart Ingress, with /api and /ws going directly
to the backend and / to the frontend. A local test certificate is sufficient.
Create two interactive sessions titled `Dictation terminal` and `Dictation chat`
with the corresponding uiMode. Pending sessions suffice to edit drafts.

Install browser-runtime dependencies and its browser as in ../VoiceInputProof.
Run `node tests/BrowserSpeechProof/check.mjs`, optionally setting CHROME to
a full browser executable. Set BASELINE=1 for the original build. Only run
where synthetic audio may reach the browser's speech service. The browser
generates test audio. The script observes native events without supplying
results. A test tone is not a spoken phrase. Check the event trace and
visible composer text alongside the capture and policy checks.
