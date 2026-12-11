import json
import tempfile
import unittest
from pathlib import Path

import pandas as pd

import data_process


class DataProcessTests(unittest.TestCase):
    def make_satcat(self):
        return pd.DataFrame(
            [
                {
                    "NORAD_CAT_ID": 1,
                    "OBJECT_TYPE": "PAY",
                    "LAUNCH_DATE": "1957-10-04",
                    "DECAY_DATE": "1959-01-01",
                    "APOGEE": 550,
                    "PERIGEE": 450,
                },
                {
                    "NORAD_CAT_ID": 2,
                    "OBJECT_TYPE": "DEB",
                    "LAUNCH_DATE": "1957-10-04",
                    "DECAY_DATE": "1958-01-03",
                    "APOGEE": 650,
                    "PERIGEE": 550,
                },
                {
                    "NORAD_CAT_ID": 3,
                    "OBJECT_TYPE": "R/B",
                    "LAUNCH_DATE": "1957-11-03",
                    "DECAY_DATE": None,
                    "APOGEE": 2600,
                    "PERIGEE": 2400,
                },
                {
                    "NORAD_CAT_ID": 4,
                    "OBJECT_TYPE": "PAY",
                    "LAUNCH_DATE": "1957-11-03",
                    "DECAY_DATE": None,
                    "APOGEE": 35800,
                    "PERIGEE": 35772,
                },
                {
                    "NORAD_CAT_ID": 5,
                    "OBJECT_TYPE": "UNK",
                    "LAUNCH_DATE": "1957-11-03",
                    "DECAY_DATE": None,
                    "APOGEE": None,
                    "PERIGEE": None,
                },
            ]
        )

    def test_prepare_satcat_maps_types_and_orbit_boundaries(self):
        prepared = data_process.prepare_satcat(self.make_satcat())

        self.assertEqual(prepared["is_active"].tolist(), [True, False, False, True, False])
        self.assertEqual(prepared["orbit"].tolist(), ["LEO", "LEO", "MEO", "GEO", "LEO"])
        self.assertEqual(prepared.loc[0, "launch_date"], pd.Timestamp("1957-10-04"))
        self.assertEqual(prepared.loc[0, "decay_date"], pd.Timestamp("1959-01-01"))
        self.assertTrue(pd.isna(prepared.loc[2, "decay_date"]))

    def test_build_yearly_summary_counts_only_objects_still_in_orbit(self):
        prepared = data_process.prepare_satcat(self.make_satcat())

        summary = data_process.build_yearly_summary(
            prepared,
            start_year=1957,
            end_year=1959,
            as_of_date=pd.Timestamp("1960-12-31"),
        )

        self.assertEqual(
            summary,
            [
                {
                    "year": 1957,
                    "active_satellites": 2,
                    "debris_count": 3,
                    "leo_count": 3,
                    "meo_count": 1,
                    "geo_count": 1,
                },
                {
                    "year": 1958,
                    "active_satellites": 2,
                    "debris_count": 2,
                    "leo_count": 2,
                    "meo_count": 1,
                    "geo_count": 1,
                },
                {
                    "year": 1959,
                    "active_satellites": 1,
                    "debris_count": 2,
                    "leo_count": 1,
                    "meo_count": 1,
                    "geo_count": 1,
                },
            ],
        )

    def test_write_outputs_processes_real_satcat_and_stays_under_two_megabytes(self):
        with tempfile.TemporaryDirectory() as temporary_directory:
            output_directory = Path(temporary_directory)

            sizes = data_process.write_outputs(
                output_directory,
                input_path=Path("data/satcat.csv"),
                end_year=2026,
                as_of_date=pd.Timestamp("2026-12-11"),
            )

            yearly = json.loads(
                (output_directory / "yearly_summary.json").read_text(encoding="utf-8")
            )
            events = json.loads(
                (output_directory / "events.json").read_text(encoding="utf-8")
            )

        self.assertEqual(len(yearly), 70)
        self.assertEqual(yearly[0]["year"], 1957)
        self.assertEqual(yearly[-1]["year"], 2026)
        self.assertGreater(yearly[-1]["active_satellites"], 0)
        for row in yearly:
            self.assertEqual(
                row["active_satellites"] + row["debris_count"],
                row["leo_count"] + row["meo_count"] + row["geo_count"],
            )
        self.assertIn("event_2007_fengyun", {event["id"] for event in events})
        self.assertIn("event_2009_collision", {event["id"] for event in events})
        self.assertLess(sizes["combined_bytes"], 2_000_000)


if __name__ == "__main__":
    unittest.main()
