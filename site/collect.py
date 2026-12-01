import argparse
import json
import time
import urllib.request
from datetime import datetime, timedelta
from pathlib import Path

UPSTREAM = "https://backend-locaties.uba.uva.nl/"


def fetch_feed():
    url = f"{UPSTREAM}?timestamp={int(time.time() * 1000)}"
    req = urllib.request.Request(url, headers={"User-Agent": "uva-study-spaces/1.0"})
    with urllib.request.urlopen(req, timeout=15) as r:
        body = r.read()
    json.loads(body)
    return body


def _add_sample(stats, key, bucket, date, pct):
    b = stats.setdefault(key, {}).setdefault(bucket, {"s": 0.0, "n": 0, "d": 0, "last": ""})
    b["s"] += pct
    b["n"] += 1
    if b["last"] != date:
        b["d"] += 1
        b["last"] = date


def apply_reading(data, stats, history, keep_days):
    stamp = data.get("last_successful_run") or datetime.now().astimezone().isoformat()
    if history and history[-1]["t"] == stamp:
        return False

    t = datetime.fromisoformat(stamp)
    bucket, date = f"{t.weekday()}-{t.hour}", t.date().isoformat()
    seats, occ = {}, {}
    taken_all = total_all = 0
    for loc in data.get("location", []):
        for s in loc.get("service", []):
            total, avail = s.get("total_seats"), s.get("available_seats")
            if avail is not None:
                seats[s["id"]] = avail
            if not s.get("now_open") or not total or avail is None:
                continue
            taken = max(0, total - avail)
            pct = 100 * taken / total
            occ[s["id"]] = round(pct, 1)
            _add_sample(stats, s["id"], bucket, date, pct)
            taken_all += taken
            total_all += total
    overall = 100 * taken_all / total_all if total_all else None
    if overall is not None:
        _add_sample(stats, "all", bucket, date, overall)
    stats["_since"] = stats.get("_since") or date

    history.append({"t": stamp, "s": seats, "o": occ, "a": round(overall, 1) if overall is not None else None})
    cutoff = (t - timedelta(days=keep_days)).isoformat()
    history[:] = [h for h in history if h["t"] >= cutoff]
    return True


def load_json(path, default):
    try:
        return json.loads(Path(path).read_text())
    except (FileNotFoundError, ValueError):
        return default


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--dir", default=".", help="folder holding stats.json and history.json")
    ap.add_argument("--keep-days", type=int, default=2, help="days of raw readings to keep")
    args = ap.parse_args()
    d = Path(args.dir)
    stats = load_json(d / "stats.json", {})
    history = load_json(d / "history.json", [])
    if apply_reading(json.loads(fetch_feed()), stats, history, args.keep_days):
        (d / "stats.json").write_text(json.dumps(stats, separators=(",", ":")))
        (d / "history.json").write_text(json.dumps(history, separators=(",", ":")))
        print("recorded", history[-1]["t"])
    else:
        print("no new data since", history[-1]["t"])
