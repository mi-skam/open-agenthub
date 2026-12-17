# Bundled speech-to-text on a real node (#651)

Runs in the Quickstart install workflow (`workflow_dispatch`, input `prove_bundled_speech`) after
the quickstart has installed this checkout's chart and images on k3s:

1. `helm upgrade --reuse-values --set dictation.bundled.enabled=true`: the model is downloaded and
   checked against its pinned digest by the init container, the backend picks up the endpoint.
2. The speech container runs as uid 1000 and cannot write its root filesystem.
3. `prove.mjs` sends three German recordings (CC BY 4.0 read speech, Ogg/Opus) through
   `POST /api/dictation?language=de` with the installation's API key, checks the word error rate
   against the reference transcripts, then sends all three at once to show the queueing.
4. Nothing is left in the speech pod's `/tmp` (in-memory) afterwards.
5. NetworkPolicy, enforced by k3s: a pod labelled like the backend reaches the service (control),
   an unlabelled pod in the release namespace and a session-labelled pod do not.

`SPEECH_EXTRA_VALUES` adds further `--set` flags, e.g. `--set dictation.bundled.model=base`.
