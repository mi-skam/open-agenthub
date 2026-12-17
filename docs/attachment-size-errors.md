# Attachment size errors

The composer reserves metadata, sends one raw PUT per file and completes the upload.
A proxy can reject that PUT with HTTP 413 and an HTML body. The API client preserves
the status, so use it when the response has no message-specific size code. Guessing
the proxy limit from the composer settings would mislead someone whose file already
passed those checks. Show numeric limits when the composer itself rejects the file.

Keep the chart default of 55m. It already covers the 20 MiB image and 50 MiB message
limits. Increasing it would not affect an upstream proxy or a controller ignoring the
annotation. Multipart settings cannot affect a raw PUT. Session storage and count
quotas are separate conflicts and need their own messages.
