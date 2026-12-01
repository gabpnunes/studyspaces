import argparse
import json
import threading
import time
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from collect import apply_reading, fetch_feed, load_json

HERE = Path(__file__).resolve().parent
STATIC = HERE / "static"
HISTORY_FILE = HERE / "history.json"
STATS_FILE = HERE / "stats.json"
CACHE_TTL = 60
POLL_EVERY = 120
KEEP_DAYS = 7

_lock = threading.Lock()
_cache = {"at": 0.0, "body": None}
_history = load_json(HISTORY_FILE, [])
_stats = load_json(STATS_FILE, {})


def fetch_upstream():
    with _lock:
        if _cache["body"] and time.time() - _cache["at"] < CACHE_TTL:
            return _cache["body"]
    body = fetch_feed()
    with _lock:
        _cache.update(at=time.time(), body=body)
    return body


def record_snapshot():
    data = json.loads(fetch_upstream())
    with _lock:
        if apply_reading(data, _stats, _history, KEEP_DAYS):
            STATS_FILE.write_text(json.dumps(_stats))
            HISTORY_FILE.write_text(json.dumps(_history))


def poller():
    while True:
        try:
            record_snapshot()
        except Exception as e:
            print("snapshot failed:", e)
        time.sleep(POLL_EVERY)


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *a, **kw):
        super().__init__(*a, directory=str(STATIC), **kw)

    def end_headers(self):
        if not self.path.startswith("/api/"):
            self.send_header("Cache-Control", "no-cache")
        super().end_headers()

    def _json(self, body, status=200):
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        path = self.path.split("?", 1)[0]
        if path == "/api/spaces":
            try:
                self._json(fetch_upstream())
            except Exception as e:
                self._json(json.dumps({"error": str(e)}).encode(), 502)
        elif path == "/api/stats":
            with _lock:
                body = json.dumps(_stats).encode()
            self._json(body)
        elif path == "/api/history":
            with _lock:
                body = json.dumps(_history).encode()
            self._json(body)
        else:
            super().do_GET()

    def log_message(self, fmt, *args):
        if "/api/" not in (args[0] if args else ""):
            super().log_message(fmt, *args)


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--port", type=int, default=8000)
    args = ap.parse_args()
    threading.Thread(target=poller, daemon=True).start()
    srv = ThreadingHTTPServer(("127.0.0.1", args.port), Handler)
    print(f"UvA study spaces → http://localhost:{args.port}")
    srv.serve_forever()
