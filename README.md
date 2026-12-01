# UvA Study Spaces

Live availability of every UvA library study space, with photos, opening hours, a map, an FAQ and
hourly busyness charts that build up over time.

**Live site:** https://gabpnunes.github.io/studyspaces/

Unofficial. Data comes from the University Library's public feed
(`https://backend-locaties.uba.uva.nl/`), the same one behind
[uba.uva.nl/en/visiting-and-studying/study-spaces](https://uba.uva.nl/en/visiting-and-studying/study-spaces).

## How it works

- `site/static/` is the website. It's plain HTML, CSS and JS, deployed to GitHub Pages by
  `.github/workflows/pages.yml` on every push to `main` that touches it.
- Live seat counts are fetched straight from the library feed in the visitor's browser.
- `.github/workflows/collect.yml` runs every ~5 minutes, runs `site/collect.py`, and commits
  `stats.json` (hourly averages) and `history.json` (the last 2 days of readings) to the `data` branch.
  The site reads both from there for the charts.

## Run it locally

```sh
python3 site/server.py      # http://localhost:8000
```

Standard library only. Locally the server proxies the feed and takes its own reading every 2 minutes,
stored in `site/stats.json` and `site/history.json` (not committed).

`uva_study_spaces.py` is the original command-line script that prints or logs the same data.
