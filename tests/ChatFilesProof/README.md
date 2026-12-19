# Chat attachments

Use the [restart proof](../ChatResumeProof/README.md) setup with a fresh disposable
database. Start its relay host and scripted model, then run from the repository root

```sh
FILE_PROOF=1 node tests/ChatResumeProof/proof.mjs /tmp/model658 claude codex
```

The host uses the real pod file client, callback controller and Postgres registry
with a three-file quota. Loopback bot APIs serve a PDF and JPEG. Each CLI resumes
with a captioned document followed by a photo without text. Check the model request,
file signatures, a running upload, a mismatched image, size and quota refusals,
and that a group sender or Viewer causes no metadata lookup. Pod provisioning,
identity, licensing and external services are simulated.

For the object-storage run use another empty database and start the host with
`FILE_PROOF_S3=1` and the standard S3 configuration for a disposable local bucket.
Run the same script. Materialization must fetch each object through the callback.
