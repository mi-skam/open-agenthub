"""Check the real CLI request headers without contacting a provider."""
import base64
import os
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
import ssl
import subprocess
import sys
import tempfile
import threading

ROOT = Path(__file__).resolve().parents[2]
SCRIPT = "agent-runtime/common/setup-cli-auth.sh"
OAUTH = "ab" * 32
PAT = "glpat-proof"


class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        auth = self.headers.get("Authorization")
        private = self.headers.get("Private-Token")
        if self.path == "/api/v4/user":
            pair = (auth, private)
            ok = pair in [(f"Bearer {OAUTH}", None), (None, PAT)]
            code = 200 if ok else 401
            self.server.requests.append((pair, code))
            self.send_response(code)
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            self.wfile.write(b'{"id":1}' if ok else b'{"message":"401 Unauthorized"}')
        elif self.path.partition("?")[0] in ("/repo.git/info/refs", "/repo.git/HEAD"):
            # A dumb HTTP repository challenges Git before the store helper runs.
            expected = base64.b64encode(f"oauth2:{OAUTH}".encode()).decode()
            if auth == f"Basic {expected}":
                self.server.git_ok = True
                self.send_response(200)
                self.send_header("Content-Type", "text/plain")
                self.send_header("Content-Length", "0")
            else:
                self.send_response(401)
                self.send_header("WWW-Authenticate", 'Basic realm="git"')
            self.end_headers()
        else:
            self.send_error(404)


def prove(home, server):
    host = f"127.0.0.1:{server.server_port}"
    env = dict(PATH=os.environ["PATH"], HOME=str(home), SSL_CERT_FILE=str(home / "cert.pem"),
               GIT_SSL_CAINFO=str(home / "cert.pem"), GIT_CONFIG_NOSYSTEM="1",
               GIT_TERMINAL_PROMPT="0", GLAB_CHECK_UPDATE="false", GLAB_SEND_TELEMETRY="false")

    def run(*args, check=True):
        return subprocess.run(args, cwd=home, env=env, check=check, timeout=15,
                              stdout=subprocess.PIPE, text=True)

    before = home / "before.sh"
    before.write_text(run("git", "-C", ROOT, "show", f"2ef77337^1:{SCRIPT}").stdout)
    run("git", "config", "--global", "credential.helper", "store")
    store = home / ".git-credentials"
    for binary in sys.argv[1:]:
        glab = Path(binary).resolve()
        print(run(glab, "version").stdout.strip())
        for label, script, tokens, pair, code in [
            ("before", before, [OAUTH], (None, OAUTH), 401),
            ("after", ROOT / SCRIPT, [OAUTH], (f"Bearer {OAUTH}", None), 200),
            ("both", ROOT / SCRIPT, [OAUTH, PAT], (f"Bearer {OAUTH}", None), 200),
            ("PAT", ROOT / SCRIPT, [PAT], (None, PAT), 200),
        ]:
            store.write_text("".join(f"https://oauth2:{token}@{host}\n" for token in tokens))
            run("bash", script)
            server.requests = []
            result = run(glab, "api", "user", check=False)
            if server.requests != [(pair, code)] or (result.returncode == 0) != (code == 200):
                raise RuntimeError(f"{label}: {server.requests}, exit {result.returncode}")
            print(label, "Bearer" if pair[0] else "PRIVATE-TOKEN", code)
            if label == "both":
                server.git_ok = False
                run("git", "ls-remote", f"https://{host}/repo.git")
                if not server.git_ok:
                    raise RuntimeError("Git did not authenticate with the first token")
                print("git ls-remote authenticated with OAuth")


if __name__ == "__main__":
    if len(sys.argv) < 2:
        sys.exit("Pass paths to glab binaries")
    with tempfile.TemporaryDirectory() as directory, HTTPServer(("127.0.0.1", 0), Handler) as server:
        home = Path(directory)
        subprocess.run(["openssl", "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1",
                        "-subj", "/CN=localhost", "-addext", "subjectAltName=IP:127.0.0.1",
                        "-keyout", "key.pem", "-out", "cert.pem"], cwd=home, check=True, capture_output=True)
        context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        context.load_cert_chain(home / "cert.pem", home / "key.pem")
        server.socket = context.wrap_socket(server.socket, server_side=True)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        try:
            prove(home, server)
        finally:
            server.shutdown()
