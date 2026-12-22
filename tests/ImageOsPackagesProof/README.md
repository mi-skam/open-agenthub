# Image OS package proof (#727)

Shows what the daily OS package refresh in the Dockerfiles (`OS_PACKAGES_REFRESH`, see
`docs/image-os-packages.md`) does to a published image, without a container runtime:

1. `crane export` unpacks `ghcr.io/open-agenthub/open-agenthub/<component>:<tag>` (amd64).
2. `trivy rootfs --ignore-unfixed` counts the fixable vulnerabilities.
3. `proot -0` runs the same `apk upgrade` / `apt-get upgrade` the Dockerfile now runs.
4. `trivy rootfs` counts again.

```bash
mkdir -p ~/tools   # trivy, crane and proot binaries from their release pages
./prove.sh frontend
./prove.sh browser
WORK=/path/to/empty/dir ./prove.sh artifact-renderer
```

Output (`out/`) is generated and is not committed. The build's own reproduction is the
pull-request Trivy scan in `build-images.yml`, which runs on the real image build.
