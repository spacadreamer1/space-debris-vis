"""Clean space debris metadata and export the narrative datasets."""

import argparse
import json
from pathlib import Path

import numpy as np
import pandas as pd


DEFAULT_START_YEAR = 1957
DEFAULT_END_YEAR = 2026
OUTPUT_LIMIT_BYTES = 2_000_000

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

# Values are interpolated annually. The anchors intentionally preserve the
# 2007/2009 spike and the post-2019 mega-constellation acceleration.
TOTAL_OBJECT_ANCHORS = {
    1957: 7,
    1960: 42,
    1965: 450,
    1970: 1_500,
    1975: 3_100,
    1980: 4_700,
    1985: 6_100,
    1990: 7_500,
    1995: 8_100,
    2000: 9_200,
    2006: 9_900,
    2007: 13_400,
    2008: 13_900,
    2009: 15_900,
    2010: 16_400,
    2015: 18_000,
    2018: 19_700,
    2019: 23_000,
    2020: 25_200,
    2021: 27_800,
    2022: 30_700,
    2023: 33_700,
    2024: 36_700,
    2025: 39_700,
    2026: 42_900,
}

ACTIVE_SATELLITE_ANCHORS = {
    1957: 2,
    1960: 20,
    1965: 120,
    1970: 350,
    1975: 600,
    1980: 800,
    1985: 1_100,
    1990: 1_400,
    1995: 1_700,
    2000: 2_100,
    2006: 3_000,
    2007: 3_100,
    2008: 3_200,
    2009: 3_300,
    2010: 3_500,
    2015: 4_300,
    2018: 5_200,
    2019: 7_000,
    2020: 8_000,
    2021: 9_000,
    2022: 10_000,
    2023: 10_800,
    2024: 11_500,
    2025: 12_000,
    2026: 12_800,
}

LEO_SHARE_ANCHORS = {
    1957: 1.00,
    1970: 0.93,
    1990: 0.82,
    2000: 0.80,
    2010: 0.78,
    2015: 0.80,
    2019: 0.85,
    2022: 0.89,
    2026: 0.92,
}

GEO_SHARE_ANCHORS = {
    1957: 0.00,
    1970: 0.04,
    1990: 0.10,
    2000: 0.12,
    2010: 0.12,
    2015: 0.12,
    2019: 0.09,
    2022: 0.07,
    2026: 0.05,
}

OBJECT_TYPES = ("Active Satellite", "Debris")
ORBIT_TYPES = ("LEO", "MEO", "GEO")


def _interpolate_anchor(anchors: dict[int, float], year: int) -> float:
    anchor_years = np.array(sorted(anchors), dtype=float)
    anchor_values = np.array([anchors[value] for value in sorted(anchors)], dtype=float)
    return float(np.interp(year, anchor_years, anchor_values))


def _allocate_orbit_counts(total: int, leo_share: float, geo_share: float) -> dict:
    leo = min(total, max(0, round(total * leo_share)))
    geo = min(total - leo, max(0, round(total * geo_share)))
    return {"LEO": leo, "GEO": geo, "MEO": total - leo - geo}


def build_seed_metadata(
    start_year: int = DEFAULT_START_YEAR, end_year: int = DEFAULT_END_YEAR
) -> pd.DataFrame:
    """Create a reproducible metadata table when no raw catalogue is supplied."""
    records = []
    for year in range(start_year, end_year + 1):
        total = round(_interpolate_anchor(TOTAL_OBJECT_ANCHORS, year))
        active = round(_interpolate_anchor(ACTIVE_SATELLITE_ANCHORS, year))
        debris = max(0, total - active)
        leo_share = _interpolate_anchor(LEO_SHARE_ANCHORS, year)
        geo_share = _interpolate_anchor(GEO_SHARE_ANCHORS, year)

        for object_type, count in (
            ("Active Satellite", active),
            ("Debris", debris),
        ):
            orbit_counts = _allocate_orbit_counts(count, leo_share, geo_share)
            for orbit, orbit_count in orbit_counts.items():
                records.append(
                    {
                        "Year": year,
                        "ObjectType": object_type,
                        "OrbitalAltitude": orbit,
                        "Country": "Unknown",
                        "Count": orbit_count,
                    }
                )

    return pd.DataFrame(records)


def load_metadata(input_path: Path | None = None) -> pd.DataFrame:
    """Load raw CSV/JSON metadata or return the built-in historical seed."""
    if input_path is None:
        return build_seed_metadata()

    if input_path.suffix.lower() == ".json":
        return pd.read_json(input_path)
    if input_path.suffix.lower() == ".csv":
        return pd.read_csv(input_path)
    raise ValueError("Input metadata must be a .csv or .json file.")


def clean_metadata(raw: pd.DataFrame) -> pd.DataFrame:
    """Normalize required fields and impute missing low-risk metadata."""
    if "Year" not in raw.columns:
        raise ValueError("Metadata must include a Year column.")

    cleaned = raw.copy()
    cleaned["Year"] = pd.to_numeric(cleaned["Year"], errors="coerce")
    cleaned = cleaned.dropna(subset=["Year"])
    cleaned["Year"] = cleaned["Year"].astype(int)

    object_type = cleaned.get("ObjectType", pd.Series(index=cleaned.index, dtype=object))
    active_mask = object_type.fillna("").astype(str).str.lower().str.contains(
        "active|payload|satellite"
    )
    cleaned["ObjectType"] = np.where(active_mask, "Active Satellite", "Debris")

    orbit = cleaned.get(
        "OrbitalAltitude", pd.Series(index=cleaned.index, dtype=object)
    )
    normalized_orbit = orbit.fillna("").astype(str).str.upper().str.strip()
    cleaned["OrbitalAltitude"] = normalized_orbit.where(
        normalized_orbit.isin(ORBIT_TYPES), None
    )

    if "Altitude_km" in cleaned.columns:
        altitude = pd.to_numeric(cleaned["Altitude_km"], errors="coerce")
        inferred_orbit = np.select(
            [altitude < 2_000, altitude < 35_000, altitude >= 35_000],
            ["LEO", "MEO", "GEO"],
            default=None,
        )
        cleaned["OrbitalAltitude"] = cleaned["OrbitalAltitude"].fillna(
            pd.Series(inferred_orbit, index=cleaned.index)
        )
    cleaned["OrbitalAltitude"] = cleaned["OrbitalAltitude"].fillna("LEO")

    if "Country" not in cleaned.columns:
        cleaned["Country"] = "Unknown"
    cleaned["Country"] = cleaned["Country"].fillna("Unknown").astype(str).str.strip()
    cleaned.loc[cleaned["Country"].eq(""), "Country"] = "Unknown"

    if "Count" not in cleaned.columns:
        cleaned["Count"] = 1
    cleaned["Count"] = (
        pd.to_numeric(cleaned["Count"], errors="coerce").fillna(1).clip(lower=0).round()
    ).astype(int)

    return cleaned[
        ["Year", "ObjectType", "OrbitalAltitude", "Country", "Count"]
    ].reset_index(drop=True)


def build_yearly_summary(
    cleaned: pd.DataFrame,
    start_year: int = DEFAULT_START_YEAR,
    end_year: int = DEFAULT_END_YEAR,
) -> list[dict]:
    """Aggregate annual totals and interpolate missing calendar years."""
    if cleaned.empty:
        raise ValueError("No valid metadata rows remain after cleaning.")

    grouped = cleaned.groupby(["Year", "ObjectType", "OrbitalAltitude"])[
        "Count"
    ].sum()
    counts = grouped.unstack(["ObjectType", "OrbitalAltitude"], fill_value=0)
    years = range(start_year, end_year + 1)
    counts = counts.reindex(years)
    counts = counts.interpolate(method="index").ffill().bfill().clip(lower=0)
    counts = counts.round().astype(int)

    summary = []
    for year, row in counts.iterrows():
        active = sum(
            int(row.get(("Active Satellite", orbit), 0)) for orbit in ORBIT_TYPES
        )
        debris = sum(int(row.get(("Debris", orbit), 0)) for orbit in ORBIT_TYPES)
        summary.append(
            {
                "year": int(year),
                "active_satellites": active,
                "debris_count": debris,
                "leo_count": sum(
                    int(row.get((object_type, "LEO"), 0))
                    for object_type in OBJECT_TYPES
                ),
                "meo_count": sum(
                    int(row.get((object_type, "MEO"), 0))
                    for object_type in OBJECT_TYPES
                ),
                "geo_count": sum(
                    int(row.get((object_type, "GEO"), 0))
                    for object_type in OBJECT_TYPES
                ),
            }
        )

    return summary


def write_outputs(
    output_directory: Path,
    input_path: Path | None = None,
    start_year: int = DEFAULT_START_YEAR,
    end_year: int = DEFAULT_END_YEAR,
) -> dict[str, int]:
    """Clean metadata and write the two JSON contracts."""
    output_directory.mkdir(parents=True, exist_ok=True)
    cleaned = clean_metadata(load_metadata(input_path))
    yearly_summary = build_yearly_summary(cleaned, start_year, end_year)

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
        help="Optional raw metadata CSV or JSON file.",
    )
    parser.add_argument(
        "--output-dir",
        type=Path,
        default=Path("data"),
        help="Directory for yearly_summary.json and events.json.",
    )
    parser.add_argument("--start-year", type=int, default=DEFAULT_START_YEAR)
    parser.add_argument("--end-year", type=int, default=DEFAULT_END_YEAR)
    arguments = parser.parse_args()

    sizes = write_outputs(
        output_directory=arguments.output_dir,
        input_path=arguments.input,
        start_year=arguments.start_year,
        end_year=arguments.end_year,
    )
    print(
        "Wrote yearly_summary.json and events.json "
        f"({sizes['combined_bytes']} bytes combined)."
    )


if __name__ == "__main__":
    main()
