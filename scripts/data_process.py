"""Process CelesTrak SATCAT data for the space debris narrative and dashboard."""

import argparse
import json
import math
from datetime import date
from pathlib import Path

import numpy as np
import pandas as pd


PROJECT_ROOT = Path(__file__).resolve().parents[1]
DATA_DIRECTORY = PROJECT_ROOT / "data"
DEFAULT_INPUT = DATA_DIRECTORY / "satcat.csv"
DEFAULT_START_YEAR = 1957
OUTPUT_LIMIT_BYTES = 2_000_000
EARTH_RADIUS_KM = 6_371.0
EARTH_MU_KM3_S2 = 398_600.4418
LEO_MAX_ALTITUDE_KM = 2_000.0
GEO_MIN_ALTITUDE_KM = 35_000.0
DEFAULT_SAMPLE_SIZE = 3_500
SAMPLE_RANDOM_SEED = 42

REQUIRED_COLUMNS = {
    "NORAD_CAT_ID",
    "OBJECT_TYPE",
    "LAUNCH_DATE",
    "DECAY_DATE",
    "APOGEE",
    "PERIGEE",
}

# Major fragmentation events whose SATCAT debris rows inherit the parent
# spacecraft's LAUNCH_DATE rather than the actual breakup date.
BREAKUP_EVENT_DATES: tuple[tuple[str, str], ...] = (
    ("FENGYUN 1C DEB", "2007-01-11"),
    ("IRIDIUM 33 DEB", "2009-02-10"),
    ("COSMOS 2251 DEB", "2009-02-10"),
    ("COSMOS 1408 DEB", "2021-11-15"),
    ("MICROSAT-R DEB", "2019-03-27"),
)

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
        "description": "First major hypervelocity collision between two intact satellites (Iridium 33 and Kosmos 2251).",
    },
    {
        "id": "event_2019_megaconstellations",
        "year": 2019,
        "title": "Mega-Constellations Accelerate",
        "debris_generated": 0,
        "altitude_km": 550,
        "description": "Large commercial constellations began rapidly increasing the number of active satellites in LEO.",
    },
]

OPERATIONAL_STATUS_CODES = {"+", "P", "B", "S", "X"}


def estimate_decay_window(perigee_km: float) -> str:
    """Estimate atmospheric-drag orbital decay timeframe from perigee altitude."""
    if not math.isfinite(perigee_km) or perigee_km < 0:
        return "Unknown"
    if perigee_km < 250:
        return "Days–weeks"
    if perigee_km < 400:
        return "Months–1 yr"
    if perigee_km < 600:
        return "1–10 yrs"
    if perigee_km < 800:
        return "10–100 yrs"
    if perigee_km < 1_200:
        return "100–1,000 yrs"
    if perigee_km < LEO_MAX_ALTITUDE_KM:
        return "1,000+ yrs"
    return "Indefinite (MEO/GEO)"


def compute_orbital_velocity(altitude_km: float) -> float:
    """Compute circular orbital speed in km/s for a given mean altitude."""
    if not math.isfinite(altitude_km) or altitude_km < 0:
        return 0.0
    return round(math.sqrt(EARTH_MU_KM3_S2 / (EARTH_RADIUS_KM + altitude_km)), 2)


def _impute_altitude_from_period(period_minutes: pd.Series) -> pd.Series:
    """Estimate mean altitude (km) from orbital period (minutes) via Kepler's 3rd law."""
    period_sec = period_minutes * 60.0
    valid = period_sec > 0
    result = pd.Series(np.nan, index=period_minutes.index, dtype="float64")
    semi_major_axis = np.cbrt(
        EARTH_MU_KM3_S2 * (period_sec[valid] / (2.0 * math.pi)) ** 2
    )
    result.loc[valid] = (semi_major_axis - EARTH_RADIUS_KM).clip(lower=0.0)
    return result


def prepare_satcat(raw: pd.DataFrame) -> pd.DataFrame:
    """Parse SATCAT fields, correct major breakup dates, and derive orbit metrics."""
    missing_columns = sorted(REQUIRED_COLUMNS.difference(raw.columns))
    if missing_columns:
        raise ValueError(f"Missing SATCAT columns: {', '.join(missing_columns)}")

    prepared = raw.copy()
    prepared["NORAD_CAT_ID"] = pd.to_numeric(
        prepared["NORAD_CAT_ID"], errors="coerce"
    )
    prepared = prepared.dropna(subset=["NORAD_CAT_ID"])
    prepared["NORAD_CAT_ID"] = prepared["NORAD_CAT_ID"].astype(int)
    prepared = prepared.drop_duplicates(subset=["NORAD_CAT_ID"], keep="last")

    # Keep Earth-centered orbits only when ORBIT_CENTER is present.
    if "ORBIT_CENTER" in prepared.columns:
        orbit_center = (
            prepared["ORBIT_CENTER"].fillna("EA").astype(str).str.upper().str.strip()
        )
        prepared = prepared[orbit_center.isin({"", "EA"})].copy()

    prepared["launch_date"] = pd.to_datetime(
        prepared["LAUNCH_DATE"], errors="coerce"
    )
    prepared["decay_date"] = pd.to_datetime(
        prepared["DECAY_DATE"], errors="coerce"
    )
    prepared = prepared.dropna(subset=["launch_date"])

    # Assign effective entry-into-orbit date: for major fragmentation debris
    # families, use the actual breakup date instead of the parent launch date.
    prepared["entry_date"] = prepared["launch_date"]
    object_name = (
        prepared["OBJECT_NAME"].fillna("").astype(str).str.upper().str.strip()
        if "OBJECT_NAME" in prepared.columns
        else pd.Series("", index=prepared.index)
    )
    object_type = (
        prepared["OBJECT_TYPE"].fillna("UNK").astype(str).str.upper().str.strip()
    )
    prepared["object_type"] = object_type

    for pattern, breakup_iso in BREAKUP_EVENT_DATES:
        breakup_ts = pd.Timestamp(breakup_iso)
        mask = object_type.eq("DEB") & object_name.str.contains(
            pattern, regex=False, na=False
        )
        # Only shift entry_date if the object hadn't already decayed before breakup
        valid_shift = mask & (
            prepared["decay_date"].isna() | (prepared["decay_date"] >= breakup_ts)
        )
        prepared.loc[valid_shift, "entry_date"] = breakup_ts

    # Active satellite classification: PAY objects excluding explicitly defunct ('-').
    ops_code = (
        prepared["OPS_STATUS_CODE"].fillna("").astype(str).str.upper().str.strip()
        if "OPS_STATUS_CODE" in prepared.columns
        else pd.Series("", index=prepared.index)
    )
    prepared["ops_status"] = ops_code
    is_payload = object_type.isin({"PAY", "PAYLOAD", "ACTIVE SATELLITE", "SATELLITE"})
    prepared["is_active"] = is_payload & ~ops_code.eq("-")
    prepared["is_currently_operational"] = is_payload & ops_code.isin(
        OPERATIONAL_STATUS_CODES
    )

    apogee = pd.to_numeric(prepared["APOGEE"], errors="coerce")
    perigee = pd.to_numeric(prepared["PERIGEE"], errors="coerce")
    period = (
        pd.to_numeric(prepared["PERIOD"], errors="coerce")
        if "PERIOD" in prepared.columns
        else pd.Series(np.nan, index=prepared.index, dtype="float64")
    )
    inclination = (
        pd.to_numeric(prepared["INCLINATION"], errors="coerce")
        if "INCLINATION" in prepared.columns
        else pd.Series(np.nan, index=prepared.index, dtype="float64")
    )

    mean_altitude = (apogee + perigee) / 2.0
    # Impute missing altitude from orbital period (Kepler's 3rd law) when available.
    kepler_altitude = _impute_altitude_from_period(period)
    mean_altitude = mean_altitude.fillna(kepler_altitude).fillna(apogee).fillna(perigee)
    mean_altitude = mean_altitude.clip(lower=0.0)

    # Remaining records without any altitude or period signal fall back to median LEO.
    leo_median = float(mean_altitude[mean_altitude < LEO_MAX_ALTITUDE_KM].median())
    if not math.isfinite(leo_median):
        leo_median = 550.0
    prepared["has_measured_altitude"] = mean_altitude.notna()
    prepared["altitude_km"] = mean_altitude.fillna(leo_median)
    prepared["apogee_km"] = apogee.fillna(prepared["altitude_km"])
    prepared["perigee_km"] = perigee.fillna(prepared["altitude_km"])
    prepared["period_min"] = period
    prepared["inclination_deg"] = inclination

    prepared["orbit"] = "LEO"
    prepared.loc[prepared["altitude_km"] >= LEO_MAX_ALTITUDE_KM, "orbit"] = "MEO"
    prepared.loc[prepared["altitude_km"] >= GEO_MIN_ALTITUDE_KM, "orbit"] = "GEO"

    prepared["owner"] = (
        prepared["OWNER"].fillna("UNK").astype(str).str.strip().replace("", "UNK")
        if "OWNER" in prepared.columns
        else "UNK"
    )
    prepared["object_name"] = (
        prepared["OBJECT_NAME"].fillna("UNKNOWN").astype(str).str.strip()
        if "OBJECT_NAME" in prepared.columns
        else "UNKNOWN"
    )
    prepared["object_id"] = (
        prepared["OBJECT_ID"].fillna("").astype(str).str.strip()
        if "OBJECT_ID" in prepared.columns
        else prepared["NORAD_CAT_ID"].astype(str)
    )
    prepared["rcs"] = (
        pd.to_numeric(prepared["RCS"], errors="coerce")
        if "RCS" in prepared.columns
        else pd.Series(np.nan, index=prepared.index, dtype="float64")
    )

    return prepared[
        [
            "NORAD_CAT_ID",
            "object_id",
            "object_name",
            "object_type",
            "ops_status",
            "owner",
            "launch_date",
            "entry_date",
            "decay_date",
            "is_active",
            "is_currently_operational",
            "altitude_km",
            "apogee_km",
            "perigee_km",
            "inclination_deg",
            "period_min",
            "rcs",
            "has_measured_altitude",
            "orbit",
        ]
    ].reset_index(drop=True)


def build_yearly_summary(
    prepared: pd.DataFrame,
    start_year: int = DEFAULT_START_YEAR,
    end_year: int | None = None,
    as_of_date: pd.Timestamp | None = None,
) -> list[dict]:
    """Count unique Earth-orbiting objects still in orbit at each annual snapshot."""
    if prepared.empty:
        raise ValueError("No valid SATCAT records remain after parsing.")

    as_of = pd.Timestamp(as_of_date or date.today()).normalize()
    last_entry_year = int(prepared["entry_date"].dt.year.max())
    final_year = end_year or min(as_of.year, last_entry_year)
    if final_year < start_year:
        raise ValueError("End year must not be before start year.")

    summary = []
    for year in range(start_year, final_year + 1):
        snapshot = min(pd.Timestamp(year=year, month=12, day=31), as_of)
        in_orbit = (prepared["entry_date"] <= snapshot) & (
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


def build_debris_sample(
    prepared: pd.DataFrame,
    sample_size: int = DEFAULT_SAMPLE_SIZE,
    max_altitude_km: float = 42_000.0,
    seed: int = SAMPLE_RANDOM_SEED,
) -> list[dict]:
    """Build a stratified, lightweight JSON sample of currently in-orbit objects."""
    in_orbit = prepared[
        prepared["decay_date"].isna()
        & prepared["has_measured_altitude"]
        & prepared["inclination_deg"].notna()
        & (prepared["altitude_km"] >= 100.0)
        & (prepared["altitude_km"] <= max_altitude_km)
    ].copy()

    if in_orbit.empty:
        return []

    if len(in_orbit) > sample_size:
        # Stratified sample preserving orbit band & object category proportions.
        strata = in_orbit["orbit"] + "_" + in_orbit["object_type"]
        rng = np.random.default_rng(seed)
        sampled_indices: list[int] = []
        counts = strata.value_counts()
        for stratum, count in counts.items():
            group_idx = in_orbit.index[strata == stratum].to_numpy()
            target = max(1, int(round(sample_size * (count / len(in_orbit)))))
            target = min(target, len(group_idx))
            chosen = rng.choice(group_idx, size=target, replace=False)
            sampled_indices.extend(chosen.tolist())

        # Trim or top-up to match sample_size closely
        sampled_indices = sampled_indices[:sample_size]
        sampled = in_orbit.loc[sampled_indices].sort_values("NORAD_CAT_ID")
    else:
        sampled = in_orbit.sort_values("NORAD_CAT_ID")

    records: list[dict] = []
    for row in sampled.itertuples(index=False):
        category = (
            "Active Satellite"
            if row.is_currently_operational
            else ("Defunct Payload" if row.object_type == "PAY" else ("Rocket Body" if row.object_type == "R/B" else "Debris"))
        )
        alt = round(float(row.altitude_km), 1)
        inc = round(float(row.inclination_deg), 2)
        per = (
            round(float(row.period_min), 1)
            if pd.notna(row.period_min) and math.isfinite(row.period_min)
            else round(
                2.0
                * math.pi
                * math.sqrt(((EARTH_RADIUS_KM + alt) ** 3) / EARTH_MU_KM3_S2)
                / 60.0,
                1,
            )
        )
        records.append(
            {
                "id": row.object_id or str(row.NORAD_CAT_ID),
                "norad_id": int(row.NORAD_CAT_ID),
                "name": row.object_name,
                "type": row.object_type,
                "category": category,
                "owner": row.owner,
                "orbit": row.orbit,
                "launch_year": int(row.launch_date.year),
                "altitude_km": alt,
                "perigee_km": round(float(row.perigee_km), 1),
                "apogee_km": round(float(row.apogee_km), 1),
                "inclination_deg": inc,
                "period_min": per,
                "velocity_kms": compute_orbital_velocity(alt),
                "decay_estimate": estimate_decay_window(float(row.perigee_km)),
            }
        )

    return records


def write_outputs(
    output_directory: Path,
    input_path: Path | None = None,
    start_year: int = DEFAULT_START_YEAR,
    end_year: int | None = None,
    as_of_date: pd.Timestamp | None = None,
    sample_size: int = DEFAULT_SAMPLE_SIZE,
) -> dict[str, int]:
    """Read SATCAT and write yearly_summary.json, events.json, and debris_sample.json."""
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
    debris_sample = build_debris_sample(prepared, sample_size=sample_size)

    output_directory.mkdir(parents=True, exist_ok=True)
    yearly_path = output_directory / "yearly_summary.json"
    events_path = output_directory / "events.json"
    sample_path = output_directory / "debris_sample.json"

    yearly_path.write_text(
        json.dumps(yearly_summary, indent=2, ensure_ascii=False) + "\n",
        encoding="utf-8",
    )
    events_path.write_text(
        json.dumps(HISTORICAL_EVENTS, indent=2, ensure_ascii=False) + "\n",
        encoding="utf-8",
    )
    sample_path.write_text(
        json.dumps(debris_sample, separators=(",", ":"), ensure_ascii=False) + "\n",
        encoding="utf-8",
    )

    sizes = {
        "yearly_bytes": yearly_path.stat().st_size,
        "events_bytes": events_path.stat().st_size,
        "sample_bytes": sample_path.stat().st_size,
        "sample_count": len(debris_sample),
    }
    sizes["combined_bytes"] = (
        sizes["yearly_bytes"] + sizes["events_bytes"] + sizes["sample_bytes"]
    )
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
        help="Directory for yearly_summary.json, events.json, and debris_sample.json.",
    )
    parser.add_argument("--start-year", type=int, default=DEFAULT_START_YEAR)
    parser.add_argument("--end-year", type=int)
    parser.add_argument(
        "--sample-size",
        type=int,
        default=DEFAULT_SAMPLE_SIZE,
        help="Number of in-orbit objects to export in debris_sample.json.",
    )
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
        sample_size=arguments.sample_size,
    )
    print(
        "Processed SATCAT and wrote yearly_summary.json, events.json, and "
        f"debris_sample.json ({sizes['sample_count']} sampled objects, "
        f"{sizes['combined_bytes']} bytes combined)."
    )


if __name__ == "__main__":
    main()
