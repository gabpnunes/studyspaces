import argparse
import csv
import time
from datetime import datetime

import requests

URL = "https://backend-locaties.uba.uva.nl/"


def fetch():
    r = requests.get(URL, params={"timestamp": int(time.time() * 1000)}, timeout=15)
    r.raise_for_status()
    data = r.json()

    rows = []
    for loc in data.get("location", []):
        for s in loc.get("service", []):
            total = s.get("total_seats")
            avail = s.get("available_seats")
            taken_pct = None
            if total and avail is not None:
                taken_pct = round(100 * (total - avail) / total)
            rows.append({
                "campus": loc.get("campus_name_en"),
                "name": s.get("name_en"),
                "wing": s.get("wing_en") or "",
                "open": s.get("now_open"),
                "busy": s.get("busy"),
                "available": avail,
                "total": total,
                "taken_pct": taken_pct,
            })
    return data.get("last_successful_run"), rows


def print_table(updated, rows):
    print(f"Data timestamp: {updated}\n")
    for r in sorted(rows, key=lambda r: (r["taken_pct"] is None, r["taken_pct"] or 0)):
        label = f'{r["name"]} {r["wing"]}'.strip()
        print(f'{label:55} {r["available"]!s:>4} free / {r["total"]!s:>4}  '
              f'({r["taken_pct"]}% taken, busy={r["busy"]})')


def log_forever(path, every):
    new_file = False
    try:
        open(path).close()
    except FileNotFoundError:
        new_file = True
    with open(path, "a", newline="") as f:
        w = csv.writer(f)
        if new_file:
            w.writerow(["fetched_at", "data_timestamp", "campus", "name", "wing",
                        "busy", "available", "total"])
        while True:
            try:
                updated, rows = fetch()
                now = datetime.now().isoformat(timespec="seconds")
                for r in rows:
                    w.writerow([now, updated, r["campus"], r["name"], r["wing"],
                                r["busy"], r["available"], r["total"]])
                f.flush()
            except requests.RequestException as e:
                print("fetch failed:", e)
            time.sleep(every)


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--log", help="CSV file to append readings to")
    ap.add_argument("--every", type=int, default=60, help="seconds between polls (min 60)")
    args = ap.parse_args()
    if args.log:
        log_forever(args.log, max(args.every, 60))
    else:
        print_table(*fetch())
