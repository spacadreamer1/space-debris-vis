import json
import tempfile
import unittest
from pathlib import Path

import pandas as pd

import data_process


class DataProcessTests(unittest.TestCase):
    def test_clean_metadata_imputes_missing_type_orbit_and_count(self):
        raw = pd.DataFrame(
            [
                {
                    "Year": 1957,
                    "ObjectType": "Active Satellite",
                    "OrbitalAltitude": None,
                    "Altitude_km": 550,
                    "Count": 2,
                },
                {
                    "Year": 1957,
                    "ObjectType": None,
                    "OrbitalAltitude": "LEO",
                    "Count": None,
                    "Country": None,
                },
            ]
        )

        cleaned = data_process.clean_metadata(raw)

        self.assertEqual(cleaned.loc[0, "OrbitalAltitude"], "LEO")
        self.assertEqual(cleaned.loc[1, "ObjectType"], "Debris")
        self.assertEqual(cleaned.loc[1, "Count"], 1)
        self.assertEqual(cleaned.loc[1, "Country"], "Unknown")

    def test_build_yearly_summary_fills_missing_years_without_losing_totals(self):
        cleaned = pd.DataFrame(
            [
                {
                    "Year": 1957,
                    "ObjectType": "Active Satellite",
                    "OrbitalAltitude": "LEO",
                    "Country": "USSR",
                    "Count": 2,
                },
                {
                    "Year": 1957,
                    "ObjectType": "Debris",
                    "OrbitalAltitude": "LEO",
                    "Country": "USSR",
                    "Count": 5,
                },
                {
                    "Year": 1959,
                    "ObjectType": "Active Satellite",
                    "OrbitalAltitude": "LEO",
                    "Country": "USA",
                    "Count": 4,
                },
                {
                    "Year": 1959,
                    "ObjectType": "Debris",
                    "OrbitalAltitude": "LEO",
                    "Country": "USA",
                    "Count": 7,
                },
            ]
        )

        summary = data_process.build_yearly_summary(
            cleaned, start_year=1957, end_year=1959
        )

        self.assertEqual([row["year"] for row in summary], [1957, 1958, 1959])
        self.assertGreater(summary[1]["leo_count"], 0)
        for row in summary:
            self.assertEqual(
                row["active_satellites"] + row["debris_count"],
                row["leo_count"] + row["meo_count"] + row["geo_count"],
            )

    def test_write_outputs_matches_contract_and_stays_under_two_megabytes(self):
        with tempfile.TemporaryDirectory() as temporary_directory:
            output_directory = Path(temporary_directory)

            sizes = data_process.write_outputs(output_directory)

            yearly = json.loads(
                (output_directory / "yearly_summary.json").read_text(encoding="utf-8")
            )
            events = json.loads(
                (output_directory / "events.json").read_text(encoding="utf-8")
            )

        self.assertEqual(yearly[0]["year"], 1957)
        self.assertEqual(yearly[-1]["year"], 2026)
        self.assertEqual(
            set(yearly[0]),
            {
                "year",
                "active_satellites",
                "debris_count",
                "leo_count",
                "meo_count",
                "geo_count",
            },
        )
        self.assertIn("event_2007_fengyun", {event["id"] for event in events})
        self.assertIn("event_2009_collision", {event["id"] for event in events})
        self.assertLess(sizes["combined_bytes"], 2_000_000)


if __name__ == "__main__":
    unittest.main()
