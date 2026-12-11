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

No build step is required for the initial scaffold. Start a local static server
from the repository root:

```bash
python -m http.server 8000
```

Then open <http://localhost:8000> in a browser.

## Data Processing

`scripts/data_process.py` is a placeholder for the preprocessing pipeline.
Processed datasets should be written to `data/`.

## Team Responsibilities

- Member A: Scrollytelling narrative in `src/narrative/`.
- Member B: Interactive dashboard in `src/dashboard/`.
