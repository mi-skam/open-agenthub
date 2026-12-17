# Voice input stays under operator control

By default the composer offers no recorder and the hub accepts no audio.
With a configured endpoint use the browser for capture only. An operator can point
the hub at a private service. Before requesting microphone access, show the user
where the recording goes. A service outside the deployment is an explicit
operator choice. Its retention policy applies.

Without a hub endpoint, an operator can explicitly allow browser speech
recognition. This avoids requiring a transcription server but can forward audio
to the browser vendor. Require a separate notice before first use in a tab.
Never retry failed or invalid hub configuration through browser recognition.
That would defeat an operator’s choice to process audio locally.

Direct calls from the page to a private service would require
exposing service credentials and making an internal endpoint browser-accessible.
Instead the authenticated hub builds a new multipart request to a fixed URL,
without redirects, browser credentials or session identifiers.

Keep the result in the current editable draft. Calling the normal submit path
would also enqueue speech while an agent starts, allowing an unreviewed message
to be delivered later. Discard unfinished recordings and late results when
leaving the composer so they cannot land in another session.

The chart can run that private service itself (`dictation.bundled.enabled`); measurements,
model choice and isolation are in `bundled-speech.md`.
