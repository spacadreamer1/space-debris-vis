# Crowded Low Earth Orbit: Space Debris and Orbital Safety

An interactive web visualization system revealing the exponential growth of space
debris and active satellites in Low Earth Orbit (LEO) since Sputnik 1 (1957),
implemented with a **Martini Glass Narrative Architecture** combining
author-driven scrollytelling and a reader-driven multi-view dashboard.

## Project Structure

```text
space-debris-vis/
├── index.html                  # Main SPA entry integrating Narrative & Dashboard
├── css/
│   └── style.css               # Deep space dark navy theme design tokens
├── data/
│   ├── satcat.csv              # Raw CelesTrak SATCAT catalogue
│   ├── yearly_summary.json     # 1957–2026 annual in-orbit object breakdown
│   ├── events.json             # Major historical ASAT & collision events
│   └── debris_sample.json      # Stratified in-orbit sample (< 2 MB combined)
├── scripts/
│   ├── data_process.py         # Python SATCAT cleaning & sampling pipeline
│   └── test_data_process.py    # Unit tests for data processing
└── src/
    ├── shared/
    │   ├── dependencies.js     # Deduplicated, sequential CDN script loader
    │   └── router.js           # Dual-mode SPA router (#briefing <-> #explorer)
    ├── narrative/
    │   ├── narrative.html      # Scrollytelling DOM markup
    │   ├── narrative.css       # Scrollytelling styles
    │   ├── narrative.js        # Scrollama controller & animated ECharts
    │   └── narrative.test.js   # Narrative module unit tests
    └── dashboard/
        ├── dashboard.html      # 62/38 3D-dominant explorer cockpit markup
        ├── dashboard.css       # Explorer cockpit styles & Expand 3D mode
        ├── orbit3d.js          # Three.js live Keplerian 3D orbital globe engine
        └── dashboard.js        # Linked 2D scatter/heatmap, histogram, bar chart & telemetry HUD
```

## Local Development

No build step is required. Start a local static server from the repository root:

```bash
python -m http.server 8000
```

Then open <http://localhost:8000> in a browser.

## Data Processing Pipeline

`scripts/data_process.py` cleans `data/satcat.csv` and generates all production
JSON datasets (`yearly_summary.json`, `events.json`, and `debris_sample.json`,
staying under 2 MB combined):

- Filters to Earth-centered orbits (`ORBIT_CENTER == "EA"`).
- Indexes major fragmentation debris families (Fengyun-1C 2007, Iridium 33 &
  Kosmos 2251 2009, Kosmos 1408 2021) to their actual breakup dates instead of
  parent spacecraft launch dates.
- Excludes explicitly defunct payloads (`OPS_STATUS_CODE == "-"`) from active
  satellite counts.
- Imputes missing altitudes via Kepler's third law when orbital period is
  available, and computes circular orbital velocities and perigee-based decay
  estimates.

Refresh the datasets and run unit tests from the repository root:

```bash
python scripts/data_process.py
python -m unittest discover -s scripts -p "test_*.py" -v
```

## Interactive Features

1. **Author-Driven Scrollytelling (`#briefing`)**: Three scroll- and
   click-navigable phases (1957–1990, 2007/2009, 2019–present) with
   zero-baseline area/line charts (`Stacked` / `Separate` / `By Orbit` modes),
   stage stepper (`← 01 02 03 →`), event annotations, and a direct
   `Launch 3D Orbital Explorer →` transition.
2. **Reader-Driven 3D Cockpit (`#explorer`)**: Full-viewport (`100vh`)
   **62% / 38%** layout with `Expand 3D` / `Show 2D` toggle:
   - **3D Stage (62% Left)**: Live Three.js 3D orbital globe with real world
     coastlines (`world-atlas@2/land-110m.json`), Keplerian orbital motion
     (`Pause / 1× / 5×`), camera presets (`Overview / Polar / Equatorial`),
     true Z-buffer occlusion, and screen-space Earth-occluded picking.
   - **Linked 2D Views (38% Right)**: View 1 (Altitude × Inclination scatter
     with `Points` / `Density` heatmap toggle, rectangular brushing, and
     24-bin altitude histogram) + View 3 (Top 12 Country / Operator stacked
     bars, click-to-filter).
   - **Zero-Occlusion Focus + Context & Details-on-Demand**: Clicking any object
     in View 1 or 3D locks its orbit ring, dims other satellites, and opens a
     floating Target Telemetry HUD with on-demand full modal expansion (click
     again or press `Esc` to unlock).

## GitHub Pages Deployment

The site is a pure static application and can be deployed directly via GitHub
Pages from the `main` branch root (`/`).
