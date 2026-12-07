"""Step 1: run current law (PTA on, as policyengine-uk 2.179.2 has it in its
baseline) and a counterfactual with the PTA switched off, 2027-2029, and
save person/benunit/household frames (frames/*.pkl).

Offline on the cached certified Microcosm UK 2024-25 file (build 6608c43f),
no forecast overlay: policyengine-uk 2.179.2 already carries the OBR's
October 2026 EFO forecast.

HF_HUB_OFFLINE=1 uv run --no-project --python 3.13 \
  --with 'policyengine[uk]==6.22.0' --with h5py python -I simulate.py
"""

import gc
import hashlib
import json
import os
import sys
from importlib.metadata import version
from pathlib import Path

import numpy as np
import pandas as pd

HERE = Path(__file__).resolve().parent
# The certified Microcosm UK file for policyengine 6.22.0 (build 6608c43f).
# Set PTA_DATASET to its local path; it is private and never committed.
DATA = Path(os.environ["PTA_DATASET"])
OUT = HERE / "frames"
OUT.mkdir(exist_ok=True)
YEARS = (2027, 2028, 2029)
PTA_OFF = {
    "gov.hmrc.income_tax.reliefs.pension_tax_allowance.in_effect": {
        "2027-01-01.2030-12-31": False
    }
}

import policyengine as pe  # noqa: E402
from policyengine_uk import Scenario  # noqa: E402

sys.setrecursionlimit(max(sys.getrecursionlimit(), 10000))

PERSON = [
    "person_id",
    "person_benunit_id",
    "person_household_id",
    "age",
    "income_tax",
    "pension_tax_allowance",
    "total_income",
    "is_SP_age",
]
BENUNIT = [
    "benunit_id",
    "benunit_weight",
    "pension_credit",
    "guarantee_credit",
    "savings_credit",
    "housing_benefit",
    "universal_credit",
]
HOUSEHOLD = [
    "household_id",
    "household_weight",
    "country",
    "household_net_income",
    "tv_licence",
    "free_tv_licence_value",
    "tv_licence_free_licence_share",
    "council_tax_reduction",
    "housing_benefit",
    "pension_credit",
    "universal_credit",
    "income_tax",
    "household_count_people",
    "hbai_household_net_income",
]


def frames(sim, year):
    def get(v, entity):
        return np.asarray(sim.calculate(v, year, map_to=entity).values)

    out = {}
    for name, cols in (
        ("person", PERSON),
        ("benunit", BENUNIT),
        ("household", HOUSEHOLD),
    ):
        df = pd.DataFrame({c: get(c, name) for c in cols})
        out[name] = df
    out["person"]["benunit_id_mapped"] = get("benunit_id", "person")
    out["person"]["household_id_mapped"] = get("household_id", "person")
    out["benunit"]["household_id"] = get("household_id", "benunit")
    return out


def sha256(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


meta = {
    "dataset": str(DATA),
    "dataset_sha256": sha256(DATA),
    "versions": {
        p: version(p)
        for p in ("policyengine", "policyengine-uk", "policyengine-core")
    },
    "counterfactual": PTA_OFF,
}

for label, scenario in (
    ("pta", None),
    ("nopta", Scenario.from_reform(PTA_OFF)),
):
    kwargs = dict(dataset=str(DATA), allow_unmanaged=True)
    if scenario is not None:
        kwargs["scenario"] = scenario
    sim = pe.uk.managed_microsimulation(**kwargs)
    meta.setdefault(
        "bundle", dict(getattr(sim, "policyengine_bundle", {}) or {})
    )
    for year in YEARS:
        for name, df in frames(sim, year).items():
            df.to_pickle(OUT / f"{label}_{year}_{name}.pkl")
        print(label, year, "done", flush=True)
    del sim
    gc.collect()

with pd.HDFStore(str(DATA), mode="r") as store:
    hh = store["household"]
pd.DataFrame(
    {
        "household_id": hh["household_id"].to_numpy(),
        "source": hh["source_household_id"].to_numpy(),
    }
).to_pickle(OUT / "source_ids.pkl")
(OUT / "meta.json").write_text(json.dumps(meta, indent=2, default=str))
print("SIMULATE DONE")
