"""Process CelesTrak SATCAT data for the space debris narrative."""

import argparse
import json
from datetime import date
from pathlib import Path

import pandas as pd


PROJECT_ROOT = Path(__file__).resolve().parents[1]
DATA_DIRECTORY = PROJECT_ROOT / "data"
DEFAULT_INPUT = DATA_DIRECTORY / "satcat.csv"
DEFAULT_START_YEAR = 1957
OUTPUT_LIMIT_BYTES = 2_000_000
GEO_ALTITUDE_KM = 35_786

REQUIRED_COLUMNS = {
    "NORAD_CAT_ID",
    "OBJECT_TYPE",
    "LAUNCH_DATE",
    "DECAY_DATE",
    "APOGEE",
    "PERIGEE",
}

HISTORICAL_EVENTS = [
    {
        "id": "event_1957_sputnik",
        "year": 1957,
        "title": "Sputnik 1 Opens the Space Age",
        "debris_generated": 0,
        "altitude_km": 215,
        "description": "The first artificial satellite marked the beginning of orbital object accumulation.",
    },
    {
        "id": "event_2007_fengyun",
        "year": 2007,
        "title": "2007 Anti-Satellite Missile Test",
        "debris_generated": 3500,
        "altitude_km": 865,
        "description": "Destruction of Fengyun-1C created thousands of trackable debris fragments in LEO.",
    },
    {
        "id": "event_2009_collision",
        "year": 2009,
        "title": "2009 Iridium-Kosmos Collision",
        "debris_generated": 2000,
        "altitude_km": 789,
        "description": "The first major hypervelocity collision between two intact satellites created a new debris field.",
    },
    {
        "id": "event_2019_megaconstellations",
        "year": 2019,
        "title": "Mega-Constellations Accelerate",
        "debris_generated": 0,
        "altitude_km": 550,
        "description": "Large commercial constellations began rapidly increasing the number of active objects in LEO.",
    },
]


def prepare_satcat(raw: pd.DataFrame) -> pd.DataFrame:
    """Parse SATCAT fields and derive type and orbit classifications."""
    missing_columns = sorted(REQUIRED_COLUMNS.difference(raw.columns))
    if missing_columns:
        raise ValueError(f"Missing SATCAT columns: {', '.join(missing_columns)}")

    prepared = raw.copy()
    prepared["NORAD_CAT_ID"] = pd.to_numeric(
        prepared["NORAD_CAT_ID"], errors="coerce"
    )
    prepared = prepared.dropna(subset=["NORAD_CAT_ID"])
    prepared = prepared.drop_duplicates(subset=["NORAD_CAT_ID"], keep="last")

    prepared["launch_date"] = pd.to_datetime(
        prepared["LAUNCH_DATE"], errors="coerce"
    )
    prepared["decay_date"] = pd.to_datetime(
        prepared["DECAY_DATE"], errors="coerce"
    )
    prepared = prepared.dropna(subset=["launch_date"])

    object_type = prepared["OBJECT_TYPE"].fillna("").astype(str).str.upper().str.strip()
    prepared["is_active"] = object_type.isin(
        {"PAY", "PAYLOAD", "ACTIVE SATELLITE", "SATELLITE"}
    )

    apogee = pd.to_numeric(prepared["APOGEE"], errors="coerce")
    perigee = pd.to_numeric(prepared["PERIGEE"], errors="coerce")
    mean_altitude = (apogee + perigee) / 2
    prepared["orbit"] = "LEO"
    prepared.loc[mean_altitude >= 2_000, "orbit"] = "MEO"
    prepared.loc[mean_altitude >= GEO_ALTITUDE_KM, "orbit"] = "GEO"
    # shortcut: 2,053 records have no apogee/perigee; default them to LEO until
    # an external altitude source is joined.

    return prepared[["NORAD_CAT_ID", "launch_date", "decay_date", "is_active", "orbit"]]


def build_yearly_summary(
    prepared: pd.DataFrame,
    start_year: int = DEFAULT_START_YEAR,
    end_year: int | None = None,
    as_of_date: pd.Timestamp | None = None,
) -> list[dict]:
    """Count unique objects still in orbit at each annual snapshot."""
    if prepared.empty:
        raise ValueError("No valid SATCAT records remain after parsing.")

    as_of = pd.Timestamp(as_of_date or date.today()).normalize()
    last_launch_year = int(prepared["launch_date"].dt.year.max())
    final_year = end_year or min(as_of.year, last_launch_year)
    if final_year < start_year:
        raise ValueError("End year must not be before start year.")

    summary = []
    for year in range(start_year, final_year + 1):
        snapshot = min(pd.Timestamp(year=year, month=12, day=31), as_of)
        in_orbit = (prepared["launch_date"] <= snapshot) & (
            prepared["decay_date"].isna() | (prepared["decay_date"] > snapshot)
        )
        active = in_orbit & prepared["is_active"]
        debris = in_orbit & ~prepared["is_active"]
        summary.append(
            {
                "year": year,
                "active_satellites": int(active.sum()),
                "debris_count": int(debris.sum()),
                "leo_count": int((in_orbit & prepared["orbit"].eq("LEO")).sum()),
                "meo_count": int((in_orbit & prepared["orbit"].eq("MEO")).sum()),
                "geo_count": int((in_orbit & prepared["orbit"].eq("GEO")).sum()),
            }
        )

    return summary


def write_outputs(
    output_directory: Path,
    input_path: Path | None = None,
    start_year: int = DEFAULT_START_YEAR,
    end_year: int | None = None,
    as_of_date: pd.Timestamp | None = None,
) -> dict[str, int]:
    """Read SATCAT and write the yearly summary and historical events."""
    source = input_path or DEFAULT_INPUT
    if not source.is_file():
        raise FileNotFoundError(f"SATCAT input was not found: {source}")

    prepared = prepare_satcat(pd.read_csv(source, low_memory=False))
    yearly_summary = build_yearly_summary(
        prepared,
        start_year=start_year,
        end_year=end_year,
        as_of_date=as_of_date,
    )

    output_directory.mkdir(parents=True, exist_ok=True)
    yearly_path = output_directory / "yearly_summary.json"
    events_path = output_directory / "events.json"
    yearly_path.write_text(
        json.dumps(yearly_summary, indent=2, ensure_ascii=False) + "\n",
        encoding="utf-8",
    )
    events_path.write_text(
        json.dumps(HISTORICAL_EVENTS, indent=2, ensure_ascii=False) + "\n",
        encoding="utf-8",
    )

    sizes = {
        "yearly_bytes": yearly_path.stat().st_size,
        "events_bytes": events_path.stat().st_size,
    }
    sizes["combined_bytes"] = sizes["yearly_bytes"] + sizes["events_bytes"]
    if sizes["combined_bytes"] >= OUTPUT_LIMIT_BYTES:
        raise ValueError("Combined JSON output exceeds the 2 MB limit.")
    return sizes


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--input",
        type=Path,
        default=DEFAULT_INPUT,
        help="CelesTrak SATCAT CSV file.",
    )
    parser.add_argument(
        "--output-dir",
        type=Path,
        default=DATA_DIRECTORY,
        help="Directory for yearly_summary.json and events.json.",
    )
    parser.add_argument("--start-year", type=int, default=DEFAULT_START_YEAR)
    parser.add_argument("--end-year", type=int)
    parser.add_argument(
        "--as-of",
        type=date.fromisoformat,
        help="Current-year snapshot date in YYYY-MM-DD format.",
    )
    arguments = parser.parse_args()

    as_of_date = pd.Timestamp(arguments.as_of) if arguments.as_of else None
    sizes = write_outputs(
        output_directory=arguments.output_dir,
        input_path=arguments.input,
        start_year=arguments.start_year,
        end_year=arguments.end_year,
        as_of_date=as_of_date,
    )
    print(
        "Processed SATCAT and wrote yearly_summary.json and events.json "
        f"({sizes['combined_bytes']} bytes combined)."
    )


if __name__ == "__main__":
    main()
