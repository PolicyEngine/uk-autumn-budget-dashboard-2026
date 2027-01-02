"""Step 2: counts from frames/*.pkl -> frames/results.json (private).

"pta" = current law in policyengine-uk 2.179.2 (PTA on); "nopta" = PTA
switched off. Leavers: benefit units with Pension Credit > 0 without the PTA
and 0 with it. Each count: weighted estimate, distinct survey households
(source_household_id), records, and a cluster bootstrap over survey
households (200 reps, 90% percentile interval).

uv run --no-project --python 3.13 --with pandas --with numpy python -I analyse.py
"""

import json  # frames/*.pkl are written by simulate.py in this folder (trusted).
from pathlib import Path

import numpy as np
import pandas as pd

HERE = Path(__file__).resolve().parent
F = HERE / "frames"
YEARS = (2027, 2028, 2029)
REPS = 200
RNG = np.random.default_rng(20261207)
EPS = 1e-6

src = pd.read_pickle(F / "source_ids.pkl").set_index("household_id")["source"]
all_sources = np.unique(src.to_numpy())
N = len(all_sources)
src_index = pd.Series(np.arange(N), index=all_sources)
# One draw of cluster multiplicities per rep, shared by all counts.
DRAWS = RNG.multinomial(N, np.full(N, 1 / N), size=REPS)  # REPS x N


def load(label, year, ent):
    return pd.read_pickle(F / f"{label}_{year}_{ent}.pkl")


def stat(hh_ids, values, weights):
    """hh_ids: household ids of the records; values: count per record
    (1 for a unit, n people for people); weights: record weight."""
    hh_ids = np.asarray(hh_ids)
    contrib = np.asarray(values, float) * np.asarray(weights, float)
    sources = src.loc[hh_ids].to_numpy()
    est = float(contrib.sum())
    n_src = int(len(np.unique(sources))) if len(sources) else 0
    out = {
        "estimate": round(est),
        "survey_households": n_src,
        "records": int(len(hh_ids)),
    }
    if n_src:
        per = pd.Series(contrib).groupby(sources).sum()
        idx = src_index.loc[per.index].to_numpy()
        boot = DRAWS[:, idx] @ per.to_numpy()
        lo, hi = np.percentile(boot, [5, 95])
        out["boot_90"] = [round(float(lo)), round(float(hi))]
        out["boot_se"] = round(float(boot.std(ddof=1)))
        out["boot_share_zero"] = float((boot == 0).mean())
    else:
        out["boot_90"] = [0, 0]
    if n_src:
        out["largest_survey_household_share"] = (
            round(float(per.max() / est), 3) if est else None
        )
    if n_src < 3:
        # Suppressed: keep only the fact, no estimate or interval.
        out = {
            "survey_households": "fewer than 3" if n_src else 0,
            "disclosure": "fewer than 3 survey households: suppress",
            "publishable_estimate": None,
        }
    else:
        out["publishable_estimate"] = out["estimate"]
        if n_src < 30:
            out["disclosure"] = "flag: under 30 survey households"
    return out


results = {}
for year in YEARS:
    P = {lab: load(lab, year, "person") for lab in ("pta", "nopta")}
    B = {lab: load(lab, year, "benunit") for lab in ("pta", "nopta")}
    H = {lab: load(lab, year, "household") for lab in ("pta", "nopta")}
    for d in (P, B, H):
        assert (
            d["pta"].iloc[:, 0].to_numpy() == d["nopta"].iloc[:, 0].to_numpy()
        ).all()
    hp, hn = H["pta"], H["nopta"]
    bp, bn = B["pta"], B["nopta"]
    pp, pn = P["pta"], P["nopta"]
    hw = hp.set_index("household_id")["household_weight"]
    country = hp.set_index("household_id")["country"].astype(str)

    r = {}
    # --- reproduction of the post's headline numbers -----------------------
    tax_cut = pn["income_tax"].to_numpy() - pp["income_tax"].to_numpy()
    p_hh = pp["person_household_id"].to_numpy()
    p_w = hw.loc[p_hh].to_numpy()
    gainers_p = tax_cut > 0.005
    r["people_paying_less_tax"] = stat(
        p_hh[gainers_p], np.ones(gainers_p.sum()), p_w[gainers_p]
    )
    hh_tax_cut = hn["income_tax"].to_numpy() - hp["income_tax"].to_numpy()
    g_h = hh_tax_cut > 0.005
    r["households_paying_less_tax"] = stat(
        hp["household_id"][g_h],
        np.ones(g_h.sum()),
        hp["household_weight"][g_h],
    )
    w = hp["household_weight"].to_numpy()

    def agg(col, frame_p=hp, frame_n=hn, ww=w):
        return float(
            ((frame_p[col].to_numpy() - frame_n[col].to_numpy()) * ww).sum()
        )

    r["aggregates_gbp_m"] = {
        "income_tax_change": round(agg("income_tax") / 1e6, 2),
        "pension_credit_change": round(agg("pension_credit") / 1e6, 2),
        "housing_benefit_change": round(agg("housing_benefit") / 1e6, 2),
        "council_tax_reduction_change": round(
            agg("council_tax_reduction") / 1e6, 2
        ),
        "universal_credit_change": round(agg("universal_credit") / 1e6, 2),
        "tv_licence_fee_change": round(agg("tv_licence") / 1e6, 3),
        "household_net_income_change": round(
            agg("household_net_income") / 1e6, 2
        ),
        "pta_person_sum": round(
            float((pp["pension_tax_allowance"].to_numpy() * p_w).sum()) / 1e6,
            2,
        ),
    }
    dnet_g = (
        hp["household_net_income"].to_numpy()
        - hn["household_net_income"].to_numpy()
    )
    ng = dnet_g > 0.01
    r["households_net_income_gain_gt_1p"] = stat(
        hp["household_id"][ng], np.ones(ng.sum()), w[ng]
    )
    r["average_net_gain_gaining_households"] = round(
        float((dnet_g[ng] * w[ng]).sum() / w[ng].sum()), 2
    )
    r["average_gain_gaining_households"] = (
        round(float((hh_tax_cut[g_h] * w[g_h]).sum() / w[g_h].sum()), 2)
        if g_h.any()
        else None
    )

    # --- Pension Credit leavers (benefit units) -----------------------------
    pc_n = bn["pension_credit"].to_numpy()
    pc_p = bp["pension_credit"].to_numpy()
    leave = (pc_n > EPS) & (pc_p <= EPS)
    join = (pc_n <= EPS) & (pc_p > EPS)
    # benunit -> household from the person frame (household_id mapped to
    # benunit is split across benunits by the engine, so not an id).
    bu_hh = pn.groupby("person_benunit_id")["person_household_id"].first()
    b_hh = bu_hh.reindex(bn["benunit_id"].to_numpy()).to_numpy()
    b_w = bn["benunit_weight"].to_numpy()
    sc_n = bn["savings_credit"].to_numpy() > EPS
    # 75+: any adult in the benunit aged 75+, from person frame
    age75 = (
        pn.assign(a75=pn["age"] >= 75)
        .groupby("person_benunit_id")["a75"]
        .any()
    )
    npeople = pn.groupby("person_benunit_id").size()
    b_ids = bn["benunit_id"].to_numpy()
    b75 = age75.reindex(b_ids).fillna(False).to_numpy()
    b_np = npeople.reindex(b_ids).fillna(0).to_numpy()
    b_country = country.loc[b_hh].to_numpy()

    def bu(mask):
        return {
            "benefit_units": stat(b_hh[mask], np.ones(mask.sum()), b_w[mask]),
            "people": stat(b_hh[mask], b_np[mask], b_w[mask]),
        }

    leavers = bu(leave)
    hh_leave = np.unique(b_hh[leave])
    leavers["households"] = stat(
        hh_leave, np.ones(len(hh_leave)), hw.loc[hh_leave].to_numpy()
    )
    leavers["by_savings_credit"] = {
        "with_savings_credit": bu(leave & sc_n),
        "without_savings_credit": bu(leave & ~sc_n),
    }
    leavers["aged_75_plus"] = bu(leave & b75)
    leavers["under_75"] = bu(leave & ~b75)
    by_c = {c: bu(leave & (b_country == c)) for c in sorted(set(b_country))}
    suppressed = [
        c
        for c, x in by_c.items()
        if x["benefit_units"]["publishable_estimate"] is None
        and x["benefit_units"]["survey_households"] != 0
    ]
    if suppressed:
        # Total minus the shown cells would reveal suppressed ones.
        by_c = {c: "suppressed (complementary)" for c in by_c}
        by_c["note"] = (
            "country split withheld: a cell has fewer than 3 survey households and the total would reveal it"
        )
    leavers["by_country"] = by_c
    leavers["pc_lost_gbp_m"] = round(
        float((pc_n[leave] * b_w[leave]).sum()) / 1e6, 3
    )
    leavers["mean_pc_lost_gbp"] = (
        round(float((pc_n[leave] * b_w[leave]).sum() / b_w[leave].sum()), 2)
        if leave.any()
        else None
    )
    r["pension_credit_leavers"] = leavers
    r["pension_credit_joiners"] = bu(join)
    r["pension_credit_recipients_without_pta"] = bu(pc_n > EPS)

    # --- free TV licence lost ----------------------------------------------
    tv_up = hp["tv_licence"].to_numpy() - hn["tv_licence"].to_numpy()
    ftv_down = (
        hn["free_tv_licence_value"].to_numpy()
        - hp["free_tv_licence_value"].to_numpy()
    )
    share_down = (
        hn["tv_licence_free_licence_share"].to_numpy()
        - hp["tv_licence_free_licence_share"].to_numpy()
    )
    lost_any = share_down > EPS  # lost (some) age-based exemption
    lost_cost = tv_up > EPS  # actually pays more (needs a licence, no evasion)
    hid = hp["household_id"].to_numpy()
    leaver_hh = np.isin(hid, hh_leave)
    r["free_tv_licence"] = {
        "households_losing_exemption": stat(
            hid[lost_any], np.ones(lost_any.sum()), w[lost_any]
        ),
        "households_losing_exemption_and_leaver": stat(
            hid[lost_any & leaver_hh],
            np.ones((lost_any & leaver_hh).sum()),
            w[lost_any & leaver_hh],
        ),
        "households_paying_fee_after_loss": stat(
            hid[lost_cost], np.ones(lost_cost.sum()), w[lost_cost]
        ),
        "free_tv_licence_value_lost_gbp_m": round(
            float((ftv_down * w).sum()) / 1e6, 3
        ),
        "tv_licence_fee_rise_gbp_m": round(float((tv_up * w).sum()) / 1e6, 3),
    }

    # --- overall losers -----------------------------------------------------
    dnet = (
        hp["household_net_income"].to_numpy()
        - hn["household_net_income"].to_numpy()
    )
    lose0 = dnet < -0.01
    lose1 = dnet <= -1
    r["losers"] = {
        "households_lower_net_income_gt_1p": stat(
            hid[lose0], np.ones(lose0.sum()), w[lose0]
        ),
        "households_lower_net_income_ge_1": stat(
            hid[lose1], np.ones(lose1.sum()), w[lose1]
        ),
        "people_in_losing_households_ge_1": stat(
            hid[lose1],
            hp["household_count_people"].to_numpy()[lose1],
            w[lose1],
        ),
        "losing_households_ge_1_with_tv_loss": stat(
            hid[lose1 & lost_cost],
            np.ones((lose1 & lost_cost).sum()),
            w[lose1 & lost_cost],
        ),
        "mean_loss_ge_1_gbp": round(
            float(-(dnet[lose1] * w[lose1]).sum() / w[lose1].sum()), 2
        )
        if lose1.any()
        else None,
        "max_loss_gbp": round(float(-dnet.min()), 2),
    }
    hhbn = (
        hp["hbai_household_net_income"].to_numpy()
        - hn["hbai_household_net_income"].to_numpy()
    )
    lh = hhbn <= -1
    r["losers"]["households_lower_hbai_net_income_ge_1"] = stat(
        hid[lh], np.ones(lh.sum()), w[lh]
    )
    # Mechanisms behind losers (>= £1): (a) TV licence fee returns; (b) other
    # Pension Credit leavers; (c) income tax unchanged, Council Tax Reduction
    # falls (CTR's notional tax on counted income, savings interest excluded,
    # picks up a PTA the person does not get: a 2.179.2 modelling effect);
    # (d) anything else.
    d_it = hp["income_tax"].to_numpy() - hn["income_tax"].to_numpy()
    d_ctr = (
        hp["council_tax_reduction"].to_numpy()
        - hn["council_tax_reduction"].to_numpy()
    )
    mech_a = lose1 & lost_cost
    mech_b = lose1 & ~mech_a & leaver_hh
    mech_c = (
        lose1 & ~mech_a & ~mech_b & (np.abs(d_it) < 0.01) & (d_ctr < -0.01)
    )
    mech_d = lose1 & ~mech_a & ~mech_b & ~mech_c
    r["losers"]["by_mechanism_ge_1"] = {
        "a_pc_leaver_tv_licence_returns": stat(
            hid[mech_a], np.ones(mech_a.sum()), w[mech_a]
        ),
        "b_pc_leaver_no_tv_effect": stat(
            hid[mech_b], np.ones(mech_b.sum()), w[mech_b]
        ),
        "c_ctr_notional_tax_artefact": stat(
            hid[mech_c], np.ones(mech_c.sum()), w[mech_c]
        ),
        "d_other": stat(hid[mech_d], np.ones(mech_d.sum()), w[mech_d]),
    }
    mech = r["losers"]["by_mechanism_ge_1"]
    if any(
        x["publishable_estimate"] is None and x["survey_households"] != 0
        for x in mech.values()
    ):
        # Complementary suppression: merge (c) and (d) so no cell is the
        # difference of shown ones.
        cd = mech_c | mech_d
        mech.pop("c_ctr_notional_tax_artefact")
        mech.pop("d_other")
        mech["c_d_ctr_notional_tax_artefact_and_other"] = stat(
            hid[cd], np.ones(cd.sum()), w[cd]
        )
    # Checks.
    r["checks"] = {
        "pta_sum_in_nopta_run": float(pn["pension_tax_allowance"].abs().sum()),
        "people_tax_cut_ne_pta_gbp_m": round(
            float(
                (
                    (pp["pension_tax_allowance"].to_numpy() - tax_cut) * p_w
                ).sum()
            )
            / 1e6,
            2,
        ),
    }
    # Density cross-check: Pension Credit recipients (no PTA) who pay income
    # tax, by size of award: leavers come from awards below the tax cut.
    bu_tax_n = (
        pn.groupby("person_benunit_id")["income_tax"]
        .sum()
        .reindex(b_ids)
        .fillna(0)
        .to_numpy()
    )
    bu_cut = (
        pd.Series(tax_cut)
        .groupby(pn["person_benunit_id"].to_numpy())
        .sum()
        .reindex(b_ids)
        .fillna(0)
        .to_numpy()
    )
    dens = {}
    for cap in (100, 250, 500):
        m = (pc_n > EPS) & (pc_n < cap) & (bu_tax_n > 0.01)
        dens[f"pc_award_under_{cap}_and_taxpayer"] = stat(
            b_hh[m], np.ones(m.sum()), b_w[m]
        )
    m = (pc_n > EPS) & (bu_cut > 0.01)
    dens["pc_recipients_with_tax_cut"] = stat(
        b_hh[m], np.ones(m.sum()), b_w[m]
    )
    r["density_crosscheck"] = dens
    results[f"{year}-{str(year + 1)[2:]}"] = r

meta = json.loads((F / "meta.json").read_text())
meta.pop("bundle", None)
out = {
    "meta": meta,
    "method": {
        "comparison": "policyengine-uk 2.179.2 current law (PTA in baseline) vs same with gov.hmrc.income_tax.reliefs.pension_tax_allowance.in_effect=False",
        "bootstrap": f"{REPS} reps, multinomial resample of all {N} survey households (source_household_id), 90% percentile interval",
        "disclosure": "under 3 survey households: suppress; under 30: flag",
        "survey_households_in_file": int(N),
    },
    "results": results,
}
# Holds unsuppressed diagnostics: kept in frames/, which is git-ignored.
(HERE / "frames" / "results.json").write_text(
    json.dumps(out, indent=2, default=str)
)
print(json.dumps(out, indent=1, default=str)[:20000])
