Run `sh tests/CommitTrailerProof/check.sh` from the repository root with Git at /usr/bin/git and ssh-keygen installed. The temporary repository and signing key are removed on exit.

Set COMMITLINT to an absolute commitlint executable to exercise both rejection and acceptance by the repository hook. Run `bash tests/CommitTrailerProof/runtime.sh` with proot, curl and Node installed. It sources the common entrypoint with relocated runtime paths, empty secrets and a local callback.

For component captures, copy preview.html to frontend/preview767.html in both worktrees. Run Vite on IPv6 localhost port 5768 for the baseline and IPv4 localhost port 5173 for the change. Run capture.mjs from a scratch directory with playwright and @sparticuz/chromium installed and an empty shots directory. The harness uses a Community settings fixture.

Use settings.mjs with the same dependencies and the changed frontend on IPv4 localhost port 5767 to capture the revised controls. It renders the settings routes in the full app with local API responses and mounts the real session dialogs with fixture data.

With the pinned CLIs on PATH, run `bash tests/CommitTrailerProof/cli.sh NAME` for claude, codex, opencode and openclaw. Use a disposable runtime. The script runs an autonomous CLI with a temporary home and repository, an isolated environment, the common entrypoint, and a loopback model that requests one fixed empty commit. It checks the resulting Git object. The login profile is installed in the temporary home instead of /etc/profile.d. Cursor has no pinned local model configuration in this matrix.
