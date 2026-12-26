# Pension Tax Allowance: who leaves Pension Credit and loses the free TV licence

**Status: for review. Not for publication.**

## The question

On 6 December 2026, The Sun reported that "up to 10,000 more pensioners will be forced to pay the TV licence" because of the Pension Tax Allowance (PTA), citing PolicyEngine. A reporter at the Daily Express then asked us to confirm it.

Our published post, [The Pension Tax Allowance in the Autumn Budget 2026](https://policyengine.org/uk/research/pension-tax-allowance), says only that "fewer than 10,000" households lose in each year, "too few in the survey sample to estimate the number precisely", and that from 2028-29 some of them lose a free TV licence. It gives no count of people who leave Pension Credit or who start paying the licence fee.

This analysis asks whether we can estimate those two numbers precisely.

## Method

- **Model:** policyengine 6.22.0, policyengine-uk 2.179.2 and policyengine-core 3.34.10, on the certified Microcosm UK file (SHA-256 `96b1c955…`). It runs offline.
- **Counterfactual:** in 2.179.2 the PTA is part of current law (`gov.hmrc.income_tax.reliefs.pension_tax_allowance.in_effect`, from 6 April 2027 to 5 April 2030). We compare current law with the same law with `in_effect=False`.
- **Years:** 2027-28, 2028-29 and 2029-30.
- **Counts:**
  - A **leaver** is a benefit unit that receives Pension Credit without the PTA and none with it.
  - A **lost licence** is a leaver household whose free TV licence ends.
  - A **loser** is a household whose net income falls by £1 or more.
- **Precision:** each count reports the number of distinct survey households (`source_household_id`) behind it. A bootstrap draws 200 resamples of all 16,288 survey households. We show its 90% interval only for counts resting on 10 or more survey households.
- **Disclosure:** counts resting on fewer than 3 survey households are suppressed, and counts resting on fewer than 30 are flagged.

Run it like this:

```bash
export PTA_DATASET=/path/to/microcosm_uk_2024_25.h5
HF_HUB_OFFLINE=1 uv run --no-project --python 3.13 \
  --with 'policyengine[uk]==6.22.0' --with h5py python -I simulate.py
uv run --no-project --with pandas --with numpy python -I analyse.py
```

`simulate.py` writes record-level frames to `frames/`, which is git-ignored and must never be published. `analyse.py` writes its working results to `frames/results.json`, which is also git-ignored, because it holds diagnostics below the disclosure floor. Only the figures in this README are for review.

## Check against the post

| | Post (6.11.1, 2.151.0) | This run (6.22.0, 2.179.2) |
| - | -: | -: |
| People paying less tax, 2027-28 / 2028-29 / 2029-30 | 668k / 1.06m / 1.36m | 687k / 1.10m / 1.41m |
| Income tax | −£42m / −£112m / −£193m | −£43.6m / −£117.8m / −£200.8m |
| Pension Credit, 2027-28 | −£8m | −£8.3m |
| Total cost, 2027-28 | £30m | £30.7m |
| Lost TV licences | under £1m a year from 2028-29 | £0 / £0.76m / £0.89m |

The figures in this table are within about 2–5% of the post's.

The post's 528,000 households in 2027-28 matches households whose net income rises (562,000 here), not households paying less income tax (655,000). The post's wording says "pay less income tax".

## Results

Every count below rests on fewer than 30 survey households.

| | 2027-28 | 2028-29 | 2029-30 |
| - | -: | -: | -: |
| Pension Credit leavers (benefit units) | fewer than 3 survey households | about 7,000 (6 survey households) | about 12,000 (10; 90%: 5.9k–19.4k) |
| …aged 75 or over, who lose the free TV licence | 0 | about 4,000 (3) | about 5,000 (4) |
| Households worse off by £1 or more (see the modelling effect below) | fewer than 30 survey households | fewer than 30 | fewer than 30 |

- **Savings Credit:** no leaver receives it. All leavers are on the guarantee credit alone.
- **Country:** the split is withheld, because the cells are too small.

**Verdict:** we can't give a precise number.
- **2027-28:** too few to estimate.
- **2028-29 and 2029-30:** an order of magnitude only. A few thousand people aged 75 or over lose the free licence, on very few survey households. That is consistent with the post's "fewer than 10,000".

## Why so few survey households (for María)

1. **The leaver band is narrow.** A claimant leaves Pension Credit only if the PTA lifts their income after tax from just below the minimum guarantee to above it. That band is tens of pounds a year wide. Only taxpayers whose total income is within about £70 of the guarantee qualify: for example £12,860 to £12,932 in 2027-28 for household 5 in the post.
2. **Few such people are in the survey.** The data holds 16,288 survey households. As a cross-check, Pension Credit recipients who pay income tax and receive under £100 a year of Pension Credit number about 16,000–17,000, from about 20 survey households, so each carries a large weight.
3. **The guarantee for future years is a projection.** It is £247.28, £255.44 and £260.81 a week (single) here, against £245 in the post's run. DWP hasn't published these rates. A shift of a pound or two a week changes which survey households fall in the band, and the bootstrap doesn't capture that.
4. **Take-up is drawn in the data.** Whether each record of a near-guarantee pensioner claims is fixed in the file, and we use one version of the file. Records of the same survey household can carry different draws.
5. **Each survey household appears as about five records on average** (78,450 household records for 16,288 survey households), so record counts overstate the sample.

**Questions:**
- Does Microcosm under-represent pensioners just above and below the Pension Credit guarantee? Could calibration or imputation thin out this part of the distribution?
- Would a dataset that pools FRS years, or a targeted reweight near the guarantee, give enough observations for a precise estimate?
- Is there an administrative source we could set this against? For example, DWP Stat-Xplore counts of Pension Credit claimants by award size, or the number of free licences for people aged 75 or over on Pension Credit.

## A modelling effect in 2.179.2 (separate from the question)

Most of the model's "losers" are not the TV licence case. They are people aged 67–68 with the full new State Pension and a few hundred pounds of savings interest. Their real total income is above the PTA range, so their income tax doesn't change.

The pensioner Council Tax Reduction scheme deducts a notional tax on counted income, and that counted income leaves savings interest out. The counted income then sits exactly at the full new State Pension, so the notional tax gets the full PTA, which these people don't actually receive. The deduction falls to £0, and Council Tax Reduction falls by 20% of it.

The post's 2.151.0 run didn't have this effect. The model's count of households worse off is inflated by it, and shouldn't be used until this is checked. It is worth an issue in policyengine-uk.

## Files

| File | What it holds |
| - | - |
| `simulate.py` | Runs current law and the counterfactual and writes record-level frames to `frames/` (git-ignored) |
| `analyse.py` | Counts, the bootstrap, disclosure checks and the cross-checks; writes `frames/results.json` (git-ignored) |
| `guarantee.py` | Prints the projected Pension Credit guarantee and the full new State Pension |
