"""Pension Credit standard minimum guarantee (single) and full new State Pension in 2.179.2."""

from policyengine_uk import CountryTaxBenefitSystem

p = CountryTaxBenefitSystem().parameters
for y in (2026, 2027, 2028, 2029):
    g = p(
        f"{y}-04-06"
    ).gov.dwp.pension_credit.guarantee_credit.minimum_guarantee
    sp = p(f"{y}-04-06").gov.dwp.state_pension.new_state_pension.amount
    print(
        y,
        "single MG/wk",
        round(float(g.SINGLE if hasattr(g, "SINGLE") else g.single), 2),
        "nSP/wk",
        round(float(sp), 2),
    )
