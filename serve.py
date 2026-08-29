#!/usr/bin/env python3
"""Tiny dev server for Opener Studio.
Serves the app and accepts POST /__save (used by automated export tests) which
writes the uploaded file into ../exports/.

Run:  python3 serve.py [port]     (default port 8787)
"""
import http.server
import os
import sys
import time
from urllib.parse import urlparse, parse_qs

ROOT = os.path.dirname(os.path.abspath(__file__))
EXPORTS = os.path.join(os.path.dirname(ROOT), "exports")


class Handler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *a, **kw):
        super().__init__(*a, directory=ROOT, **kw)

    def do_POST(self):
        if self.path.startswith("/__save"):
            n = int(self.headers.get("Content-Length", "0"))
            data = self.rfile.read(n)
            os.makedirs(EXPORTS, exist_ok=True)
            q = parse_qs(urlparse(self.path).query)
            name = os.path.basename(q.get("name", ["export-%d.mp4" % int(time.time())])[0])
            path = os.path.join(EXPORTS, name)
            with open(path, "wb") as f:
                f.write(data)
            body = path.encode()
            self.send_response(200)
            self.send_header("Content-Type", "text/plain")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
        else:
            self.send_response(404)
            self.end_headers()

    def end_headers(self):
        # dev server: never cache, so edits always show on reload
        self.send_header("Cache-Control", "no-store, max-age=0")
        super().end_headers()

    def log_message(self, fmt, *args):
        pass  # keep the console quiet


if __name__ == "__main__":
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8787
    print("Opener Studio → http://localhost:%d" % port)
    http.server.ThreadingHTTPServer(("127.0.0.1", port), Handler).serve_forever()
