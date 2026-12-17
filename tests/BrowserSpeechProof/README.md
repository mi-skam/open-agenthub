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

Use a full browser executable for the capture assertions. Some headless shells
expose the API but never start. Set WAV to an absolute path to a synthetic
spoken PCM WAV with leading silence to exercise speech detection. A real
service may return no text even after speech starts.

Run `node tests/BrowserSpeechProof/access.mjs` with the same CHROME setting
to vary role metadata, deny site access, apply a restrictive response header
and exercise an insecure origin routed back to the local deployment. This
checks rendering, not authorization.

Set SHOTS to an existing output directory outside the checkout and run
`node tests/BrowserSpeechProof/layout.mjs` on each build (BASELINE=1 only
on the old build). It measures visible controls, verifies keyboard focus and
saves screenshots in each theme. Keep these files outside version control.
