# A GitLab for local development: `setup-dev.sh --with-gitlab`

Testing the git provider integration end to end — the OAuth connect flow, the credential store a
session gets, `glab` inside the session, a token refresh while the session runs — needs a GitLab
that issues real OAuth and personal access tokens. `--with-gitlab` deploys GitLab CE into the
local cluster and connects the hub to it, so that test is one flag rather than an afternoon.

What it sets up, all in the namespace `agenthub-dev-gitlab` (`dev/gitlab.yaml`):

- GitLab CE, one replica, data on persistent volumes;
- a user `dev` with a project `dev/sandbox`, and an OAuth app whose callback is
  `<frontendOrigin>/api/git/callback/gitlab`;
- the hub provider `gitlab` ("GitLab (dev)") pointing at it, and trust for its certificate in the
  backend and in session pods.

Remove it with `kubectl delete namespace agenthub-dev-gitlab`.

## OrbStack only

The OAuth flow sends the browser to GitLab's consent page; the backend then exchanges the code at
GitLab, and session pods clone from and call GitLab. All three must use **one** host name, because
the OAuth app's URLs are absolute. GitLab therefore runs inside the cluster and is addressed by its
service name, `gitlab.agenthub-dev-gitlab.svc.cluster.local`. OrbStack resolves cluster service
names on the Mac; Docker Desktop does not, so there the browser could not open the consent page at
all. The flag refuses any other context instead of deploying a GitLab nobody can sign in to.

- *Rejected: GitLab as a plain container beside the cluster* (`<name>.orb.local`). The Mac
  resolves that name, but pods do not — their DNS lookup times out — so sessions could not reach it.
- *Rejected: port-forward and `localhost`.* The browser would use `localhost`, the backend and the
  pods the service name; the OAuth app can only name one of them.

## HTTPS from a development CA

`setup-cli-auth.sh` configures `glab` with `api_protocol: https`, and git clones over https, so a
plain-HTTP GitLab would not test what sessions really do. The script creates a CA once, issues
GitLab's certificate from it, and hands the CA to the existing trust settings —
`backend.trustedCaConfigMap` for the token exchange (`docs/backend-trusted-ca.md`) and
`agent.trustedCaConfigMap` for sessions (`docs/agent-trusted-ca.md`). Certificate verification is
never switched off. The browser warns once, because the CA is not in the Mac's keychain; adding it
there would change the machine's trust store for a test.

## State lives in the cluster, and is created only once

A redeploy must not change anything that is already in use:

| What | Kept in | Why it must not be regenerated |
|---|---|---|
| CA certificate and key | secret `gitlab-dev-ca` | a new CA invalidates GitLab's certificate in every running session |
| GitLab certificate | secret `gitlab-tls` | reissued only when missing, signed by another CA, or within 30 days of expiry |
| root and `dev` passwords | secret `gitlab-dev` | GitLab reads the root password on first boot only |
| hub OAuth state key | secret `gitlab-dev` | a new key fails every connect flow in progress |
| OAuth client id and secret | secret `gitlab-dev` | a new app disconnects every account connected through the old one |

This is the same rule the script already follows for object storage credentials. The OAuth app is
looked up by the stored client id on every run; if GitLab's volume was reset and the app is gone,
a new one is created and stored. GitLab's data is on persistent volumes for the same reason: with
an `emptyDir`, a cluster restart would drop the app while the hub still held its client id.

## Handing the credentials to Helm

The credentials go to Helm in a values file, not with `--set-string`. Helm gives `--set` priority
over every values file, so `--set` would override a provider the developer configured in
`values-dev.local.yaml`. The generated file is passed after `values-dev.yaml` and before
`values-dev.local.yaml`, so the developer's own file still wins — including over the trust
settings, which a developer with their own CA bundle may already set.

The file, and the CA key while a certificate is issued, live in a directory from `mktemp -d`
(mode 0700) that the script removes on every exit, including a failed one. Secret values reach
`kubectl` as files rather than `--from-literal`, and the GitLab setup script reaches
`gitlab-rails runner` on stdin, so no password appears on a command line.
