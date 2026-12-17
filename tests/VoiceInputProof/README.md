# Workspace dictation proof

Use a development machine with the .NET 10 SDK, Node and Chromium system libraries.
From the repository root install the pinned dependencies and headless browser.

```sh
(cd frontend && npm ci)
(cd browser-runtime && npm ci --ignore-scripts && npx playwright-core install chromium-headless-shell)
```

In separate terminals run the following commands in order. Keep the two servers
on loopback only. The proof host issues a local test cookie without a password.

```sh
dotnet run --project tests/VoiceInputProof
node tests/VoiceInputProof/serve.mjs
node tests/VoiceInputProof/check.mjs
```

The Vite harness mounts the real composer with a send spy. The Kestrel host
compiles the production controller and client registration, with test sign-in
and a local multipart receiver. It checks the service token, absence of browser
cookies, model, language, media type and nonempty encoded recording. It returns
fixed German text. This measures capture and delivery, not recognition quality.
The browser generates a known WAV and checks keyboard and touch input, the
notice, unauthorized access, draft editing, no premature send or queue and
one explicit send. Set SHOTS to an existing directory outside the checkout
to capture the edited drafts. Stop both servers after the run.

The browser-mode check blocks external DNS, declines the first notice, then
starts and cancels native recognition offline. Unit tests supply final speech
events to cover successful recognition without sending audio to a vendor.
