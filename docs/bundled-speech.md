# Bundled speech-to-text

`dictation.bundled.enabled` runs a whisper.cpp server next to the backend and points dictation
at it. It is off by default: it costs a CPU-heavy pod and a model download, and an operator who
already has a transcription service, or wants none, should not pay for it.

## Why whisper.cpp, and why this model

Two servers with the OpenAI-compatible `/v1/audio/transcriptions` were measured (#651): the
whisper.cpp server and speaches (faster-whisper). Both are MIT, as are the Whisper weights.

| | whisper.cpp server 1.9.6 | speaches 0.8.3 |
|---|---|---|
| Image (amd64, compressed) | 506 MB | 852 MB |
| Releases | daily builds, per-commit tags | last release September 2025 |
| Runtime | one binary, ffmpeg in the image | Python, models fetched through its own API |
| Memory | one model, loaded at start | keeps every model it was asked for loaded for 300 s; with three loaded it was OOM-killed at 2 GiB |

At the same model and beam size, quality was the same (German word error rate 0.079 vs 0.083 for
`small`, beam 5) and speed comparable on two or more cores; on one CPU whisper.cpp was several
times faster. The smaller image, one model file and predictable memory decided it.

Measurements: 12 real recordings, German and English, 5, 10 and 20 s, read speech plus German
phone-quality requests, sent as webm/opus the way `DictationController` sends them, with word
error rate against the reference transcripts. Laptop-class CPU (Core Ultra 7 265H performance
cores); server cores are often slower per core: the same default took 6.2–7.8 s per 10–20 s
recording on a CI runner, through the backend, using 752 MiB. Scripts in
`tests/SpeechToTextProof`.

| Model | CPU | Latency 5 / 10 / 20 s clip | WER de / en | Peak memory |
|---|---|---|---|---|
| tiny | 2 | 0.5 / 0.5 / 0.6 s | 0.48 / 0.08 | 0.2 GiB |
| base | 1 | 1.9 / 2.0 / 2.7 s | 0.20 / 0.07 | 0.3 GiB |
| base | 2 | 1.0 / 1.1 / 1.9 s | 0.20 / 0.07 | 0.3 GiB |
| base, beam 5 | 1 | 2.0 / 2.4 / 3.7 s | 0.17 / 0.06 | 0.3 GiB |
| small | 1 | 7.3 / 8.6 / 8.4 s | 0.17 / 0.03 | 0.7 GiB |
| small | 2 | 5.2 / 4.1 / 4.6 s | 0.17 / 0.03 | 0.7 GiB |
| **small, beam 5 (default)** | 2 | 4.1 / 4.7 / 6.4 s | 0.08 / 0.03 | 0.8 GiB |
| small, beam 5 | 4 | 2.4 / 3.2 / 3.9 s | 0.08 / 0.03 | 0.8 GiB |
| large-v3-turbo q5 | 1 | 41–51 s | 0.05 / 0.00 | 0.8 GiB |
| large-v3-turbo q5 | 4 | 13–15 s | 0.05 / 0.00 | 0.8 GiB |

`tiny` is not usable for German ("Zwei gemiere Mal, last Schüften." for "zeige mir meine
Lastschriften"). `base` gets about one German word in five wrong. `small` with beam 5 is the
default: German becomes reliable and a 20 s dictation takes about 6 s on two cores.
large-v3-turbo is the most accurate but on one CPU exceeds the backend's 45 s timeout.

## Queueing

The server transcribes one recording at a time; the backend lets four through at once and
answers 429 beyond that. A request waits for the ones ahead of it, inside the backend's 45 s
timeout. On a CI runner (k3s, default settings) three German recordings of 10–20 s sent at
once came back after 7.5, 13.6 and 21.4 s; a fourth would wait close to 30 s, and on one CPU it
would pass the timeout. Raise the CPU limit first (threads follow
it). More replicas need `persistence.accessMode: ReadWriteMany` or `persistence.enabled: false`
(each replica then downloads its own copy), because a ReadWriteOnce volume mounts on one node.

## Where the audio goes

The backend forwards the recording to the Service, never to a pod address. The server converts
it with ffmpeg into `--tmp-dir`, which is an in-memory emptyDir, and deletes it after the
request; the proof checks that `/tmp` is empty afterwards. It does not log transcripts. The
default `--tmp-dir` is the working directory: with a read-only root filesystem every request
would fail, and with a writable one recordings would land on the node's disk.

The server has no authentication. The NetworkPolicy admits only the backend pods; without it a
session pod, which runs untrusted code, could use the service or keep it busy until every
user's dictation times out.

## Model download

The image carries no model. Baking one in was rejected: a chart value could no longer choose the
model, and every image update would move 0.2–0.5 GB of weights that did not change. Instead an
init container downloads the file once into a volume and checks its sha256 on every start; a
truncated or substituted file is replaced or the pod does not start. The default URLs name a
fixed revision of the model repository, so the digest cannot change under them.

That download is the only egress (DNS and 443). Clusters without internet access set
`modelUrl` to an HTTPS mirror, or `downloadModel: false` and copy `ggml-<model>.bin` into the
volume; the policy then has no egress at all.

## GPU

No GPU was available to measure. A CUDA build of the same server exists; running it means
setting `image`, a GPU resource limit, `nodeSelector` and `tolerations`. No figures are claimed.

## Rejected

- **Browser speech recognition as the default**: can send audio to the browser vendor
  (`docs/voice-input.md`).
- **speaches**: see above.
- **Enabled by default**: a CPU-heavy pod and a model download for every installation,
  including those that never dictate.
