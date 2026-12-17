# Additional certificate authorities for session containers

Organisations run Git hosts, package mirrors, object storage and internal web apps behind
certificates of their own CA. One setting, `agent.trustedCaConfigMap`, names a ConfigMap in the
sessions namespace with the PEM bundle under `ca.crt`; every session-side container trusts it
**in addition to** the public roots. Certificate verification is never switched off. The bundle
holds public CA certificates, never private keys; keep environment-specific certificates outside
the repository.

| Container | How the CA is trusted |
|---|---|
| Agent (all providers) | merged bundle + `SSL_CERT_FILE`, `REQUESTS_CA_BUNDLE`, `CURL_CA_BUNDLE`, `GIT_SSL_CAINFO`; `NODE_EXTRA_CA_CERTS=/etc/agenthub/ca/ca.crt` as since 1.20 |
| git-clone init | `GIT_SSL_CAINFO` on the merged bundle |
| Helper (`container_run`) | the same variables and bundle under `/etc/agenthub/ca-bundle` |
| Browser | Chromium's `CACertificates` managed policy |

All of it applies when a pod starts. Pause and resume a session, or restart its browser, after
changing the ConfigMap; a running process does not reload its trust store.

## Agent: a merged bundle, built by an init container

Up to 1.29.0 only `NODE_EXTRA_CA_CERTS` was set. That covers Node, and so the CLIs and attachment
downloads, but not curl, git, pip or Go, which read the system trust store.

The system store cannot be changed in place: the root filesystem is read-only and the pod runs as
uid 1000, so `update-ca-certificates` is out. Instead an init container named `trusted-ca`
concatenates the distribution bundle and `ca.crt` into an emptyDir mounted read-only at
`/etc/agenthub/ca-bundle/ca-certificates.crt`, and the variables point there. Each of them
*replaces* its tool's default rather than adding to it, which is why the file must carry the
public roots as well. Node's variable adds, so it keeps the organisation's file alone.

The init container runs in `agent.gitCloneImage`, not in the agent image. Rejected:

- **The agent image.** A custom session image may have no shell or no bundle, or keep it
  somewhere else; the clone image always has both, and sessions with a repository pull it anyway.
- **Building the bundle in the entrypoint.** The stock and custom-image entrypoints differ, and
  the git-clone init container, which runs before either, needs the bundle too.
- **Only the organisation's file in `SSL_CERT_FILE`.** Every public host — the model APIs, npm,
  PyPI, GitHub — would then fail.

The init container ends the pod start with a termination message if `ca.crt` holds no PEM
certificate or the image has no system bundle. A bundle without public roots, or without the
organisation's CA, would otherwise start fine and fail later with a TLS error nobody connects to
this setting.

**Not covered:** Java (its own keystore; pass `-Djavax.net.ssl.trustStore` yourself), tools with
a compiled-in store that ignore these variables, and a Chromium started inside the agent
container.

## Helpers: the same bundle, passed as text

A helper lives in a namespace of its own, and a pod can only mount a ConfigMap from its own
namespace. Copying the map there was rejected: the per-namespace role deliberately has no
ConfigMap rights (docs/session-containers.md), and a copy would go stale. Instead the backend
reads `ca.crt` — the chart grants `get` on exactly that one ConfigMap name, and only when helpers
are enabled — and passes it to the helper's `trusted-ca` init container as an environment
variable. The init container runs the same script in the same clone image, so the result matches
the agent's.

The variables go in before the request's own; a request that sets one of them keeps its value.
A volume over `/etc/agenthub` is refused, as it would hide the bundle.

If the ConfigMap is missing, the helper is refused with a message naming it — the session pod
itself cannot start without it either.

**Limits for arbitrary images:** whether the CA is trusted depends on the image's software
honouring the variables. OpenSSL-based tools, curl, git, Python requests/pip, Go and Node do;
Java and anything with a store of its own do not. The public roots in the bundle are those of
the clone image's distribution, not the helper image's.

## Browser: the CACertificates policy

Chromium on Linux verifies against its own root store plus the NSS database; it reads neither
the system bundle nor any of the variables. The browser pod gets an init container in the browser
image that converts `ca.crt` into Chromium's `CACertificates` policy (the base64 DER of each
certificate is exactly the body of a PEM block) and writes it into an emptyDir. Only the file is mounted read-only
at `/etc/chromium/policies/managed/agenthub-trusted-ca.json`.

Rejected:

- **Importing into the profile's NSS database with `certutil`.** The image has no `certutil`
  (`libnss3-tools`), and the database lives in the profile the browser itself writes: an import
  there can be removed from the browser's settings, a managed policy cannot.
- **`--ignore-certificate-errors-spki-list`.** It pins leaf keys, not a CA, so every renewed
  certificate would need a new list.
- **`--ignore-certificate-errors`.** Turns verification off for every site.

## One inline bundle for both namespaces

`trustedCa.pem` feeds the existing ConfigMap consumers. A pod cannot mount a ConfigMap
from another namespace, so Helm writes one copy per distinct namespace. A stable name
keeps the helper read permission narrow and avoids removing the map under running pods
on rotation. A checksum rolls the backend because its TLS clients can cache trust.

We rejected silently overriding either existing map. Operators can intentionally give
the backend and sessions different trust roots, and mixing sources could broaden trust
unexpectedly. The chart checks the shape of the complete bundle to catch pasted keys
or incomplete blocks. TLS clients still validate certificates and chains.
