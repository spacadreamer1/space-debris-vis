import json
import tempfile
import unittest
from pathlib import Path

import pandas as pd

import data_process


SATCAT_PATH = Path(__file__).resolve().parents[1] / "data" / "satcat.csv"


class DataProcessTests(unittest.TestCase):
    def make_satcat(self):
        return pd.DataFrame(
            [
                {
                    "NORAD_CAT_ID": 1,
                    "OBJECT_ID": "1957-001B",
                    "OBJECT_NAME": "SPUTNIK 1",
                    "OBJECT_TYPE": "PAY",
                    "OPS_STATUS_CODE": "+",
                    "OWNER": "CIS",
                    "LAUNCH_DATE": "1957-10-04",
                    "DECAY_DATE": "1959-01-01",
                    "APOGEE": 550,
                    "PERIGEE": 450,
                    "INCLINATION": 65.0,
                    "PERIOD": 96.1,
                    "ORBIT_CENTER": "EA",
                },
                {
                    "NORAD_CAT_ID": 2,
                    "OBJECT_ID": "1999-025A",
                    "OBJECT_NAME": "FENGYUN 1C DEB",
                    "OBJECT_TYPE": "DEB",
                    "OPS_STATUS_CODE": None,
                    "OWNER": "PRC",
                    "LAUNCH_DATE": "1999-05-10",
                    "DECAY_DATE": None,
                    "APOGEE": 900,
                    "PERIGEE": 830,
                    "INCLINATION": 98.9,
                    "PERIOD": 102.2,
                    "ORBIT_CENTER": "EA",
                },
                {
                    "NORAD_CAT_ID": 3,
                    "OBJECT_ID": "1957-002A",
                    "OBJECT_NAME": "SL-1 R/B",
                    "OBJECT_TYPE": "R/B",
                    "OPS_STATUS_CODE": None,
                    "OWNER": "CIS",
                    "LAUNCH_DATE": "1957-11-03",
                    "DECAY_DATE": None,
                    "APOGEE": 2600,
                    "PERIGEE": 2400,
                    "INCLINATION": 55.0,
                    "PERIOD": 139.0,
                    "ORBIT_CENTER": "EA",
                },
                {
                    "NORAD_CAT_ID": 4,
                    "OBJECT_ID": "1964-047A",
                    "OBJECT_NAME": "SYNCOM 3",
                    "OBJECT_TYPE": "PAY",
                    "OPS_STATUS_CODE": "-",
                    "OWNER": "US",
                    "LAUNCH_DATE": "1964-08-19",
                    "DECAY_DATE": None,
                    "APOGEE": 35800,
                    "PERIGEE": 35500,
                    "INCLINATION": 0.1,
                    "PERIOD": 1436.0,
                    "ORBIT_CENTER": "EA",
                },
                {
                    "NORAD_CAT_ID": 5,
                    "OBJECT_ID": "1977-084A",
                    "OBJECT_NAME": "VOYAGER 1",
                    "OBJECT_TYPE": "PAY",
                    "OPS_STATUS_CODE": "+",
                    "OWNER": "US",
                    "LAUNCH_DATE": "1977-09-05",
                    "DECAY_DATE": None,
                    "APOGEE": 1500000,
                    "PERIGEE": 1200000,
                    "INCLINATION": 35.0,
                    "PERIOD": 99999,
                    "ORBIT_CENTER": "SU",
                },
            ]
        )

    def test_prepare_satcat_filters_non_earth_and_shifts_breakup_dates(self):
        prepared = data_process.prepare_satcat(self.make_satcat())

        # Voyager 1 (ORBIT_CENTER == 'SU') is excluded
        self.assertEqual(prepared["NORAD_CAT_ID"].tolist(), [1, 2, 3, 4])
        # Defunct payload ('-') is not counted as active
        self.assertEqual(prepared["is_active"].tolist(), [True, False, False, False])
        self.assertEqual(prepared["orbit"].tolist(), ["LEO", "LEO", "MEO", "GEO"])
        # Fengyun-1C debris entry_date is shifted from 1999 to 2007-01-11
        fy_row = prepared.loc[prepared["NORAD_CAT_ID"] == 2].iloc[0]
        self.assertEqual(fy_row["entry_date"], pd.Timestamp("2007-01-11"))

    def test_build_yearly_summary_reflects_breakup_year_not_parent_launch(self):
        prepared = data_process.prepare_satcat(self.make_satcat())

        summary = data_process.build_yearly_summary(
            prepared,
            start_year=2006,
            end_year=2007,
            as_of_date=pd.Timestamp("2026-12-11"),
        )

        # In 2006: R/B (3) + defunct PAY (4) = 2 debris; FY-1C debris not created yet
        self.assertEqual(summary[0]["debris_count"], 2)
        # In 2007: FY-1C debris appears -> 3 debris
        self.assertEqual(summary[1]["debris_count"], 3)

    def test_write_outputs_processes_real_satcat_and_stays_under_two_megabytes(self):
        with tempfile.TemporaryDirectory() as temporary_directory:
            output_directory = Path(temporary_directory)

            sizes = data_process.write_outputs(
                output_directory,
                input_path=SATCAT_PATH,
                end_year=2026,
                as_of_date=pd.Timestamp("2026-12-11"),
            )

            yearly = json.loads(
                (output_directory / "yearly_summary.json").read_text(encoding="utf-8")
            )
            events = json.loads(
                (output_directory / "events.json").read_text(encoding="utf-8")
            )
            sample = json.loads(
                (output_directory / "debris_sample.json").read_text(encoding="utf-8")
            )

        self.assertEqual(len(yearly), 70)
        self.assertEqual(yearly[0]["year"], 1957)
        self.assertEqual(yearly[-1]["year"], 2026)

        by_year = {row["year"]: row for row in yearly}
        # 2007 ASAT test and 2009 collision must visibly increase debris stock
        self.assertGreater(
            by_year[2007]["debris_count"] - by_year[2006]["debris_count"], 2500
        )
        self.assertGreater(
            by_year[2009]["debris_count"] - by_year[2008]["debris_count"], 1500
        )

        for row in yearly:
            self.assertEqual(
                row["active_satellites"] + row["debris_count"],
                row["leo_count"] + row["meo_count"] + row["geo_count"],
            )

        self.assertIn("event_2007_fengyun", {event["id"] for event in events})
        self.assertIn("event_2009_collision", {event["id"] for event in events})
        self.assertGreaterEqual(len(sample), 3000)
        self.assertLess(sizes["combined_bytes"], 2_000_000)
        for item in sample[:20]:
            self.assertIn("owner", item)
            self.assertIn("velocity_kms", item)
            self.assertIn("decay_estimate", item)
            self.assertGreaterEqual(item["altitude_km"], 100.0)
            self.assertLessEqual(item["altitude_km"], 42_000.0)


if __name__ == "__main__":
    unittest.main()
