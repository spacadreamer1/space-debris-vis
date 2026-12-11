# Space Debris Visualization

An interactive visualization of space debris and its orbital environment,
combining a scrollytelling narrative with an exploratory dashboard.

## Project Structure

```text
.
├── data/                 # Processed JSON/CSV datasets
├── scripts/              # Data-cleaning and preprocessing scripts
├── src/
│   ├── narrative/        # Scrollytelling narrative module (Member A)
│   └── dashboard/        # Interactive dashboard module (Member B)
├── css/                  # Shared dark space-theme styles
├── report/               # LaTeX academic report source
└── index.html            # Main project entry point
```

## Local Development

No build step is required. Start a local static server
from the repository root:

```bash
python -m http.server 8000
```

Then open <http://localhost:8000> in a browser.

The dashboard loads ECharts and ECharts GL from jsDelivr and reads the
processed `data/satcat.csv` catalogue in the browser. The scatter plot supports
rectangular brushing, which updates the owner breakdown and visible count;
selecting a point opens a details-on-demand dialog. GitHub Pages can serve the
repository root directly from the `main` branch.

## Data Processing

`scripts/data_process.py` is a placeholder for the preprocessing pipeline.
Processed datasets should be written to `data/`.

## Team Responsibilities

- Member A: Scrollytelling narrative in `src/narrative/`.
- Member B: Interactive dashboard in `src/dashboard/`.
