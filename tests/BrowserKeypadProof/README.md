# Keypad input through the browser pane

Use the runtime, backend, frontend and separate viewer from steps 1–3 of
[BrowserPopoutProof](../BrowserPopoutProof/README.md). Leave the remote X display
at its initial NumLock setting. Run `node tests/BrowserKeypadProof/proof.mjs`.
VIEWER and ORIGIN optionally select a different viewer CDP endpoint and Vite origin.
The script first proves ordinary input works. It then injects local keypad events
at the viewer via CDP and checks keydown, keypress, input and the field value in
the separate remote Chromium. It does not require a physical keyboard.
