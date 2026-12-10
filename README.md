# The Shape of American Work

An interactive atlas of the U.S. labor market from January 2020 through
October 2026, built from U.S. Bureau of Labor Statistics data. It reads
`State-Grid view.csv` directly (51 jurisdictions × 82 months × 17 indicators).
The app does not fetch live data.

**▶ Live demo:** https://efkopru.github.io/workforce-participation/

![Animated choropleth of state labor markets with a trend-chart time scrubber and story chapters](docs/screenshot.png)

## What you can do

- **Press play** and watch the years sweep across the map: the COVID shock,
  the Great Resignation, the labor-shortage era, the recovery.
- **Scrub the timeline**, which doubles as a chart of the national trend.
- **Story chapters** — buttons computed *from the data*, such as peak national
  unemployment and peak quit rate.
- **Click any state** for sparklines vs. the national average and its line on
  the timeline.
- **Share what you see** — the URL hash tracks your view.
- **Geographic or tile-grid map**, light and dark themes, a layout for phones
  and tablets, and keyboard control.

Metrics: participation rate (LFPR), unemployment rate, job openings rate,
unemployed per opening, quit and hire rates, and changes vs Feb ’20.

## Run it

**Double-click `start-app.cmd`** — it starts a dependency-free Node server
([serve.mjs](serve.mjs)) and opens the app in your browser. Any other static
server works too:

- `node serve.mjs` in this folder → http://localhost:8123/
- `python -m http.server` → http://localhost:8000/

A server is required because the app fetches the CSV and its ES modules at
load, and browsers block both on `file://` pages. No build step, no
dependencies to install. [DETAILS.md](DETAILS.md#run-it) also covers the `?v=`
tag and the D3 and TopoJSON integrity hashes.

## Data notes

- **Sources:** BLS Local Area Unemployment Statistics (population, labor
  force, participation, employment, unemployment) and state Job Openings and
  Labor Turnover Survey estimates (openings, hires, quits). Rebuilt on
  November 20, 2026; October 2026 LAUS figures are preliminary.
- **October 2025:** BLS did not publish state LAUS estimates. The CSV keeps
  that month empty; the app fills the labor-force values by straight-line
  interpolation between September and November 2025 and labels them as
  interpolated.
- **Job openings, hires and quits end in December 2025.** BLS now publishes
  state JOLTS once a year, so 2026 months stay empty until the next annual
  release.
- Counts are in thousands, seasonally adjusted (population is not). National
  figures are recomputed from state sums, except the quit and hire rates (an
  employment-weighted average of the state rates).

## Checks

The scripts in `tools/` check a change before and after it is published. They
need Node 22 or newer and an installed Chrome or Firefox, and nothing from npm.

- `node tools/firefox-check.mjs`: 63 checks
- `node tools/chrome-check.mjs`: 7 checks
- `node tools/preview-check.mjs`: 16 link-preview checks
- `node tools/screenshots.mjs` and `node tools/render-card.mjs` retake the
  screenshots and `docs/link-preview.png`

The scripts were written and run on Windows and have not been tried on another
system. [DETAILS.md](DETAILS.md#checks) has the full table.

## More detail

[DETAILS.md](DETAILS.md) has the complete write-up, including
[updating the data](DETAILS.md#updating-the-data) and
[link previews](DETAILS.md#link-previews).
