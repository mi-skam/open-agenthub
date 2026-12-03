# A GitLab for local development: `setup-dev.sh --with-gitlab`

Testing the git provider integration end to end — the OAuth connect flow, the credential store a
session gets, `glab` inside the session, a token refresh while the session runs — needs a GitLab
that issues real OAuth and personal access tokens. `--with-gitlab` deploys GitLab CE into the
local cluster and connects the hub to it, so that test is one flag rather than an afternoon.

What it sets up, all in the namespace `agenthub-dev-gitlab` (`k8s/dev/gitlab.yaml`):

- GitLab CE, one replica, data on persistent volumes;
- a user `dev` with a project `dev/sandbox`, and an OAuth app whose callback is
  `<frontendOrigin>/api/git/callback/gitlab`;
- the hub provider `gitlab` ("GitLab (dev)") pointing at it, and trust for its certificate in the
  backend and in session pods.

Remove it with `kubectl delete namespace agenthub-dev-gitlab`.

## One host name for the browser, the backend and the pods

The OAuth flow sends the browser to GitLab's consent page; the backend then exchanges the code at
GitLab, and session pods clone from and call GitLab. All three must use **one** URL, because the
OAuth app's URLs are absolute. GitLab therefore runs inside the cluster and is addressed by its
service name, `gitlab.agenthub-dev-gitlab.svc.cluster.local`, on port 443.

Whether the browser can reach that name depends on the local cluster, and the script tests it
rather than guessing from the cluster's name: it fetches GitLab's readiness page from the host.

- **It can** (OrbStack resolves cluster service names on the Mac): nothing more to do.
- **It cannot** (Docker Desktop, kind, k3d, most Linux setups): everything else is set up, and
  the script prints one manual step — a hosts entry pointing the name at `127.0.0.1`, and a
  `kubectl port-forward` of GitLab's service to port 443 while you use it. With WSL 2 the hosts
  entry belongs in Windows' `C:\Windows\System32\drivers\etc\hosts`, where the browser runs.
  The script does not take this step itself: it needs administrator rights and changes the
  machine's name resolution.

Port 443 is fixed. The hub writes a session's credential as `https://<user>:<token>@<host>` without
a port, and git matches a stored credential on host *and* port, so a GitLab on another port would
answer every clone with "could not read Username". Listening on `127.0.0.1:443` needs root on
macOS and Linux alike, so the printed port-forward runs under `sudo`. (macOS lets an ordinary user
bind low ports only on all interfaces, which would expose GitLab to the network.)

- *Rejected: refuse unless the cluster is OrbStack.* That leaves out everyone not on a Mac, and a
  future cluster that resolves service names would be refused by name.
- *Rejected: GitLab as a plain container beside the cluster* (`<name>.orb.local` on OrbStack). The
  host resolves that name, but pods do not — their DNS lookup times out.
- *Rejected: `localhost` for the browser.* The backend and the pods cannot use it, and the OAuth
  app can name only one host.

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
looked up by the stored client id on every run (`scripts/dev-gitlab-setup.rb`): if GitLab's volume
was reset and the app is gone, a new one is created; if its secret was rotated in GitLab and no
longer matches the stored one, GitLab issues a new secret. Both are stored again, so the hub's token
exchange does not fail with `invalid_client`. GitLab's data is on persistent volumes for the same reason: with
an `emptyDir`, a cluster restart would drop the app while the hub still held its client id.

## Handing the credentials to Helm

The credentials go to Helm in a values file, not with `--set-string`. Helm gives `--set` priority
over every values file, so `--set` would override a provider the developer configured in
`values-dev.local.yaml`. The generated file is passed after `values-dev.yaml` and before
`values-dev.local.yaml`, so the developer's own file still wins — including over the trust
settings, which a developer with their own CA bundle may already set.

The file, and the CA key while a certificate is issued, live in a directory from `mktemp -d`
(mode 0700) that the script removes on every exit, including a failed one. Secret values reach
`kubectl` as files rather than `--from-literal`, and the inputs of `scripts/dev-gitlab-setup.rb`
reach `gitlab-rails runner` on stdin ahead of the script, so no password appears on a command line.

The OAuth callback is `<FrontendOrigin>/api/git/callback/gitlab`, with `FrontendOrigin` rendered
by `helm template` from the same values files as the deploy. Reading `values-dev.yaml` alone would
miss an override in `values-dev.local.yaml`, and the app would redirect to an origin the hub does
not use.
