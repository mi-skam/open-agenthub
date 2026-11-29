# HTTPS server for the proof: certificate and key come from SERVER_CRT / SERVER_KEY, so it
# runs in any python image without files. Also a minimal git "dumb HTTP" host: GET of
# /repo.git/... serves the bare repository built at start.
import http.server, os, ssl, subprocess, tempfile
d = tempfile.mkdtemp()
open(f"{d}/s.crt", "w").write(os.environ["SERVER_CRT"])
open(f"{d}/s.key", "w").write(os.environ["SERVER_KEY"])
root = f"{d}/www"; os.makedirs(root)
open(f"{root}/index.html", "w").write("<html><body><h1 id=r>TRUSTED-CA-OK</h1></body></html>\n")
try:
    work = f"{d}/work"
    env = dict(os.environ, HOME=d, GIT_AUTHOR_NAME="p", GIT_AUTHOR_EMAIL="p@example.com",
               GIT_COMMITTER_NAME="p", GIT_COMMITTER_EMAIL="p@example.com")
    for c in (["git", "init", "-q", "-b", "main", work],
              ["sh", "-c", f"echo proof > {work}/README && git -C {work} add README && git -C {work} commit -qm proof"],
              ["git", "clone", "-q", "--bare", work, f"{root}/repo.git"],
              ["git", "-C", f"{root}/repo.git", "update-server-info"]):
        subprocess.run(c, check=True, env=env)
    print("git repository at /repo.git", flush=True)
except Exception as e:
    print("no git repository:", e, flush=True)
ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
ctx.load_cert_chain(f"{d}/s.crt", f"{d}/s.key")
handler = lambda *a, **k: http.server.SimpleHTTPRequestHandler(*a, directory=root, **k)
port = int(os.environ.get("PORT", "8443"))
srv = http.server.ThreadingHTTPServer(("0.0.0.0", port), handler)
srv.socket = ctx.wrap_socket(srv.socket, server_side=True)
print(f"serving https on {port}", flush=True)
srv.serve_forever()
