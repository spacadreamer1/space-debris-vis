"""Data-cleaning template for the space debris visualization."""

from pathlib import Path


def process_data(input_path: Path, output_path: Path) -> None:
    """Clean raw debris data and write the processed output."""
    # TODO: Load the raw dataset, clean it, and export JSON or CSV.
    raise NotImplementedError("Implement the space debris data pipeline here.")


if __name__ == "__main__":
    process_data(
        input_path=Path("data/raw_debris.csv"),
        output_path=Path("data/processed_debris.json"),
    )
