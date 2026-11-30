"""Pin the forecast growth rates read directly from the OBR economy tables."""

from pathlib import Path

import pytest
from openpyxl import load_workbook

from uk_budget_data.forecast import OBR, forecast_record

ECONOMY_WORKBOOK = (
    Path(__file__).resolve().parents[1]
    / "data_inputs/obr/efo-october-2026/detailed-forecast-tables"
    / "efo-october-2026-detailed-forecast-tables-economy.xlsx"
)


@pytest.fixture(scope="module")
def economy_workbook():
    workbook = load_workbook(ECONOMY_WORKBOOK, read_only=True, data_only=True)
    try:
        yield workbook
    finally:
        workbook.close()


@pytest.mark.parametrize(
    ("series", "sheet", "header_cell", "label", "last_year"),
    [
        (
            "average_earnings",
            "1.6",
            "Q3",
            "Average weekly earnings growth (per cent)",
            2031,
        ),
        ("rpi", "1.7", "C4", "RPI", 2031),
        ("consumer_price_index", "1.7", "E4", "CPI", 2031),
        ("cpih", "1.7", "F4", "CPIH", 2031),
        ("rent", "1.7", "I4", "Actual rents for housing", 2031),
        # Table 1.7 has no annual mortgage interest rates after 2029.
        ("mortgage_interest", "1.7", "H4", "Mortgage interest payments", 2029),
    ],
)
def test_stored_economy_forecast_matches_workbook_to_four_decimals(
    economy_workbook, series, sheet, header_cell, label, last_year
):
    table = economy_workbook[sheet]
    header = table[header_cell]
    assert header.value == label

    expected = {}
    for row in table.iter_rows(
        min_col=2, max_col=header.column, values_only=True
    ):
        year = row[0]
        if isinstance(year, int) and 2026 <= year <= last_year:
            expected[f"{year}-01-01.{year}-12-31"] = round(row[-1] / 100, 4)

    assert len(expected) == last_year - 2026 + 1
    stored = forecast_record()["parameter_changes"][OBR + series]["values"]
    assert stored == expected
