"""Verify stored annual rates and the 2031 CPI gap against OBR tables."""

from pathlib import Path

import pytest
from openpyxl import Workbook, load_workbook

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


def annual_rates(table, column, last_year):
    rates = {}
    for row in table.iter_rows(min_col=2, max_col=column, values_only=True):
        year = row[0]
        if isinstance(year, int) and 2026 <= year <= last_year:
            period = f"{year}-01-01.{year}-12-31"
            assert (
                period not in rates
            ), f"Table {table.title}: duplicate calendar-year row for {year}"
            rates[period] = round(row[-1] / 100, 4)
    return rates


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

    expected = annual_rates(table, header.column, last_year)
    assert len(expected) == last_year - 2026 + 1
    stored = forecast_record()["parameter_changes"][OBR + series]["values"]
    assert stored == expected


def test_duplicate_calendar_year_rows_are_rejected():
    workbook = Workbook()
    table = workbook.active
    table.append([None, 2026, 3.1])
    table.append([None, 2026, 3.2])

    with pytest.raises(
        AssertionError, match="duplicate calendar-year row for 2026"
    ):
        annual_rates(table, 3, 2026)


def test_september_2031_cpi_gap_uses_q3_cpi(economy_workbook):
    table = economy_workbook["1.7"]
    assert table["E4"].value == "CPI"
    assert table["B99"].value == "2031Q3"
    assert table["B125"].value == 2031

    # Receipts Table 4.19 ends with 2031-32, the uprating year for September 2030.
    annual_cpi = round(table["E125"].value / 100, 4)
    q3_cpi = table["E99"].value / 100
    expected = round(q3_cpi - annual_cpi, 5)
    parameter = (
        "gov.economic_assumptions.statutory_uprating_inputs"
        ".forecast_gap.cpi_september"
    )
    stored = forecast_record()["parameter_changes"][parameter]["values"]
    assert stored["2031-09-01.2032-08-31"] == expected
