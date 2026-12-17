# Speech-to-text measurement rig (#651)

Measures candidate in-cluster transcription servers the way the hub uses them: every request is
the multipart body `DictationController` builds (`file` as `audio/webm`, `model`, `language`),
sent to `/v1/audio/transcriptions`, with real recorded speech rather than synthetic voices.

Clips (not committed; rebuilt by the scripts) come from CC-BY read-speech and phone-speech test
sets fetched through the public dataset viewer API, re-encoded to webm/opus mono as the composer's
recorder sends them. Two clips per language and length (5, 10, 20 s), each with its reference
transcript, so word error rate is computed and not judged by eye.

| Step | Script |
|---|---|
| Index the German and English test sets | `fetch.py` |
| Pick clips nearest 5/10/20 s; German 5 s from the short phone-speech set | `pick.py`, `pick2.py` |
| Re-encode as webm/opus | `encode.py` (needs an `ffmpeg` binary at `~/stt/ffmpeg`) |
| Unpack an image's amd64 layers without docker | `pull.sh repo tag dir`, sizes with `imgsize.sh` |
| Run the image's own server pinned to N cores, then bench, peak RSS and CPU seconds | `runwcpp.sh MODEL N [extra args]`, `runsp.sh MODEL N` |
| Latency per request and WER per clip | `bench.py BASE_URL MODEL LABEL [repeats]` |
| Table | `summarize.py results.jsonl` |

The 1-CPU numbers come from the images run as helper containers (uid 1000, read-only root
filesystem, `cpu: 1`, `memory: 2Gi`), which also shows the server runs under those constraints
and leaves no transcoded audio in its temporary directory. Session helper containers cannot have
more than one CPU, so 2 and 4 cores run the binaries unpacked from the same images inside the
session pod with `taskset`.

Not covered: a GPU (none reachable from a session pod).
