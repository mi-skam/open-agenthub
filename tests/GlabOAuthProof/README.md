# glab OAuth over HTTPS

From the repository root with Git history including the first parent of the
#598 integration merge, run with Python 3, OpenSSL, Bash, Git and both Linux binaries:

```sh
python3 tests/GlabOAuthProof/proof.py /path/to/1.128.0/glab /path/to/1.140.0/glab
```

The script uses a temporary HOME, synthetic tokens and a loopback HTTPS server
with a temporary trusted certificate. It compares the pre-merge main script with
the working tree. The baseline 401 is intentional. The server checks the exact
header and credential for OAuth alone, OAuth followed by a PAT, and a PAT alone.
A real Git HTTPS challenge also checks which token the store supplies when both
are present. No provider account or running hub is needed.
