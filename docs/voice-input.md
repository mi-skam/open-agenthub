# Voice input stays under operator control

Use the browser for capture only. With no transcription endpoint configured the
composer offers no recorder and the hub accepts no audio. An operator can point
the hub at a private service. Before requesting microphone access, show the user
where the recording goes. A service outside the deployment is an explicit
operator choice. Its retention policy applies.

Browser speech recognition would need less infrastructure but can forward audio
to the browser vendor. Even with a notice, a fallback would defeat an operator's
choice to process audio locally. Direct calls from the page would also require
exposing service credentials and making an internal endpoint browser-accessible.
Instead the authenticated hub builds a new multipart request to a fixed URL,
without redirects, browser credentials or session identifiers.

Keep the result in the current editable draft. Calling the normal submit path
would also enqueue speech while an agent starts, allowing an unreviewed message
to be delivered later. Discard unfinished recordings and late results when
leaving the composer so they cannot land in another session.
