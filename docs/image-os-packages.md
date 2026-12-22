# Image OS packages

## Decision

Every image refreshes its operating-system packages when it is built, and CI makes that layer
rebuild once a day:

- each Dockerfile's final stage declares `ARG OS_PACKAGES_REFRESH` right before the layer that
  runs `apt-get upgrade` / `apk upgrade`;
- `build-images.yml` and `install-smoke.yml` pass the current UTC date as that argument.

A release tag builds with the date of its build like any other push. That is intended: the tag
pins our code and the CLI versions, not the distribution's patch level, and a tag rebuilt later
should get the security updates published since. The image digest of a release stays what was
pushed when the tag was built.

Pull requests also build an amd64 image into a local archive, scan it with the same Trivy
settings as the published image and upload the result under the same category, so code scanning
shows on the pull request which image alerts it adds or closes. The job summary lists the
findings as well, which is all a pull request from a fork gets: its token cannot upload. The scan
never fails the build.

## Why

Two different things kept fixed CVEs in the images:

- **The layer cache.** `build-images.yml` builds with the GitHub Actions cache (`mode=max`). A
  `RUN apt-get update && apt-get install …` line never changes, so its layer is reused until the
  base image's digest changes. The browser image published on 2026-12-22 still carried the
  Chromium installed on 2026-12-19, although the distribution had shipped a security update
  since; 65 fixable critical/high findings, 43 of them in Chromium and libexpat.
- **Stale base images.** A base image is rebuilt upstream only every few weeks. The frontend's
  nginx base had last been rebuilt on 2026-10-19, so busybox, libxml2, OpenSSL, curl and others
  were weeks behind: 33 fixable critical/high findings, 119 alerts in all. Installing packages
  does not upgrade the ones the base already has, so only an explicit upgrade helps.

Upgrading in the image and busting that one layer daily fixes both while the cache keeps the
expensive layers (the .NET publish, the native node-pty build) for every other push the same
day.

## Rejected alternatives

- **Building without cache (`no-cache: true`).** Fixes the staleness, but every push then
  recompiles node-pty and re-downloads every CLI for nine images on two architectures.
- **A build argument per commit (the SHA).** Same effect as no cache for these layers on every
  push; a day is fine-grained enough for distribution security updates.
- **Waiting for the base images.** That is what happened before; upstream rebuild cadence is
  outside our control, and the cache hides even the updates that do arrive.
- **Scheduled rebuilds of `main`.** Would also refresh images nobody pushes to, but republishes
  tags without a code change; left for the owner to decide. Until then an image is only as fresh
  as the last push to `main` or the last release.
- **Making the Trivy scan a gate.** Unrelated pull requests would fail whenever a new CVE is
  published for a base image. The scan stays informational; the pull-request upload makes the
  delta visible instead.

## Proof

`tests/ImageOsPackagesProof/prove.sh` exports a published image, runs the same upgrade under
`proot` and rescans. Fixable findings (Trivy, `--ignore-unfixed`, images of `main` at
a74e3ec3):

| Image | Before | After |
|---|---|---|
| frontend (critical/high) | 33 | 0 |
| browser (critical/high) | 65 | 22 — `tar` inside the npm that the node base image bundles |
| artifact-renderer (all) | 30 | 0 |
| backend (all) | 7 | 1 — a NuGet dependency, not an OS package |
