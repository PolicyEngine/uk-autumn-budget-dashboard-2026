"""Check six stored annual series and five September CPI gaps against OBR."""

from pathlib import Path

import pytest
from openpyxl import Workbook, load_workbook

from uk_budget_data.forecast import OBR, forecast_record

WORKBOOK_DIR = (
    Path(__file__).resolve().parents[1]
    / "data_inputs/obr/efo-october-2026/detailed-forecast-tables"
)
ECONOMY_WORKBOOK = (
    WORKBOOK_DIR / "efo-october-2026-detailed-forecast-tables-economy.xlsx"
)
RECEIPTS_WORKBOOK = (
    WORKBOOK_DIR / "efo-october-2026-detailed-forecast-tables-receipts.xlsx"
)


@pytest.fixture(scope="module")
def economy_workbook():
    workbook = load_workbook(ECONOMY_WORKBOOK, read_only=True, data_only=True)
    try:
        yield workbook
    finally:
        workbook.close()


@pytest.fixture(scope="module")
def receipts_workbook():
    workbook = load_workbook(RECEIPTS_WORKBOOK, read_only=True, data_only=True)
    try:
        yield workbook
    finally:
        workbook.close()


@pytest.fixture(scope="module")
def stored_cpi_gaps():
    parameter = (
        "gov.economic_assumptions.statutory_uprating_inputs"
        ".forecast_gap.cpi_september"
    )
    return forecast_record()["parameter_changes"][parameter]["values"]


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


def test_economy_mortgage_interest_rates_end_with_2029(economy_workbook):
    table = economy_workbook["1.7"]
    assert table["B124"].value == 2030
    assert table["B125"].value == 2031
    assert table["H124"].value is None
    assert table["H125"].value is None


def test_duplicate_calendar_year_rows_in_selected_range_are_rejected():
    workbook = Workbook()
    table = workbook.active
    table.append([None, 2026, 3.1])
    table.append([None, 2026, 3.2])

    with pytest.raises(
        AssertionError, match="duplicate calendar-year row for 2026"
    ):
        annual_rates(table, 3, 2026)


def september_cpi_gap(september_percent, annual_percent):
    annual_cpi = round(annual_percent / 100, 4)
    return round(september_percent / 100 - annual_cpi, 5)


@pytest.mark.parametrize(
    ("year", "receipts_column", "economy_row", "gap"),
    [
        (2027, "J", 121, 0.00020),
        (2028, "K", 122, -0.00058),
        (2029, "L", 123, 0.00073),
        (2030, "M", 124, 0.00005),
    ],
)
def test_earlier_september_cpi_gaps_use_receipts_memo(
    economy_workbook,
    receipts_workbook,
    stored_cpi_gaps,
    year,
    receipts_column,
    economy_row,
    gap,
):
    economy = economy_workbook["1.7"]
    receipts = receipts_workbook["4.19"]
    assert economy["E4"].value == "CPI"
    assert economy[f"B{economy_row}"].value == year
    uprating_year = f"{year + 1}-{(year + 2) % 100:02d}"
    assert receipts[f"{receipts_column}4"].value == uprating_year

    expected = september_cpi_gap(
        receipts[f"{receipts_column}21"].value,
        economy[f"E{economy_row}"].value,
    )
    period = f"{year}-09-01.{year + 1}-08-31"
    assert stored_cpi_gaps[period] == expected == gap


def test_receipts_september_cpi_memo_ends_with_2031_32(receipts_workbook):
    table = receipts_workbook["4.19"]
    last_header = table["M4"]
    assert last_header.value == "2031-32"
    assert all(cell.value is None for cell in table[21][last_header.column :])


def assert_september_2031_cpi_gap(table, stored):
    assert table["E4"].value == "CPI"
    assert table["B99"].value == "2031Q3"
    assert table["B125"].value == 2031
    expected = september_cpi_gap(table["E99"].value, table["E125"].value)
    assert stored["2031-09-01.2032-08-31"] == expected


def test_september_2031_cpi_gap_uses_q3_cpi(economy_workbook, stored_cpi_gaps):
    assert_september_2031_cpi_gap(economy_workbook["1.7"], stored_cpi_gaps)


def test_september_2031_cpi_gap_uses_q3_and_rounded_calendar_year_cpi():
    workbook = Workbook()
    table = workbook.active
    table.title = "1.7"
    table["E4"] = "CPI"
    table["B99"] = "2031Q3"
    table["B125"] = 2031
    table["E98"] = table["E100"] = 2.0
    table["E99"] = 2.23456
    table["E125"] = 2.0049
    table["E149"] = 2.1  # 2031-32 fiscal-year CPI

    assert_september_2031_cpi_gap(table, {"2031-09-01.2032-08-31": 0.00235})
