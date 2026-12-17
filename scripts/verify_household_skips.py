"""Which household skip rules are on, and the check that turns one back on.

A skip rule (``household_impact.rule_says_unaffected``) applies only to the
definition its last check ran on (``household_skip_definitions``): once a
measure's definition changes, its rule is off and the calculator runs the
measure in full. See docs/budget-day-runbook.md, "Fewer runs".

    uv run python scripts/verify_household_skips.py --status

prints each measure's rule and exits 1 if a registered measure's rule is off.

    uv run python scripts/verify_household_skips.py --recheck [MEASURE ...]

selects the rules that are off (or the ones named) for recording. When there
is work, it checks every registered rule against the engine for the named
households and generated ones (``--households``, ``--seed``), in every policy
year and selection whose before side differs. Both pools run one temporary
copy of the package. A selected rule that holds everywhere and whose digest
matches the parent's in every worker gets the startup digest in
``src/uk_budget_data/household_skip_rules.json``. Commit that file.

The command tests the lock and record folder first and exits 2 if it cannot
write to them. It removes a disproved rule as soon as a worker reports it,
even if a later run that year failed. If the write fails, the command names
the rules to remove by hand. It prints a smaller counterexample when it can.
A disproof, digest mismatch or unfinished year makes the command exit 1.
An unfinished year blocks all new records.
"""

import argparse
import multiprocessing
import os
import shutil
import sys
import time
from concurrent.futures import ProcessPoolExecutor, as_completed
from concurrent.futures.process import BrokenProcessPool
from functools import partial
from pathlib import Path
from tempfile import TemporaryDirectory


def case(args):
    """One (household, year) through the calculator itself, every measure
    run, for ``modal_verify_household_skips.py``: the measures whose rule
    says £0 and whose run shows otherwise, as (id, change, status)."""
    os.environ.pop("HOUSEHOLD_RUNNER", None)
    from uk_budget_data import household_impact as hi

    answers, year = args
    ids = hi.measure_ids()
    hi.clear_runs()
    full = hi.calculate_household_impact(
        answers, ids, year, include=("by_policy",), skip_unaffected=False
    )
    claimed = [i for i in ids if hi.rule_says_unaffected(i, answers, year)]
    bad = [
        (measure["id"], measure["change"], measure["status"])
        for measure in full["by_policy"]["measures"]
        if measure["id"] in claimed and measure["status"] != "not_affected"
    ]
    return year, claimed, bad


def gen(count, seed=2026):
    from uk_budget_data.household_skip_check import generated_households

    return generated_households(count, seed)


def _use_copy(package):
    # Spawn runs this before unpickling even the first household or effect.
    sys.path.insert(0, str(package.parent))
    import uk_budget_data

    if Path(uk_budget_data.__file__).resolve() != package / "__init__.py":
        raise ImportError(
            f"Expected {package}, loaded {uk_budget_data.__file__}"
        )


def _worker_pools(processes, root):
    import uk_budget_data

    source = Path(uk_budget_data.__file__).parent
    package = Path(root).resolve() / source.name
    for path in source.rglob("*"):
        if path.suffix in {".py", ".json"} and "__pycache__" not in path.parts:
            copy = package / path.relative_to(source)
            copy.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(path, copy)
    return partial(
        ProcessPoolExecutor,
        processes,
        mp_context=multiprocessing.get_context("spawn"),
        initializer=_use_copy,
        initargs=(package,),
    )


def _check_one_year(args):
    from uk_budget_data import household_skip_check as check
    from uk_budget_data import household_skip_definitions as definitions

    year, count, seed = args
    current = definitions.current_definitions()
    households = list(check.NAMED_HOUSEHOLDS.values()) + (
        check.generated_households(count, seed + year)
    )
    result = check.YearCheck(year, households)
    error = None
    try:
        check.check_year(households, year, check=result)
    except Exception as exc:
        error = repr(exc)
    # Keep the disproofs from completed runs, including in an unfinished year.
    broken = [
        (effect, households[effect.household])
        for effect in {
            (effect.selection, effect.measure): effect
            for effect in result.broken()
        }.values()
    ]
    covered = {}
    try:
        for effect in result.effects:
            counts = covered.setdefault(effect.measure, [0, 0])
            counts[effect.rule_says_unaffected] += 1
    except Exception as exc:
        # A reporting error makes the year incomplete, but the parent must
        # still receive every completed disproof and revoke those rules.
        error = error or repr(exc)
    digests = {id_: current.get(id_) for id_ in covered}
    return year, covered, broken, error, digests


def _shrink(args):
    from uk_budget_data import household_skip_check as check

    return check.smallest_counterexample(*args)


def _smallest_households(failures, workers) -> dict:
    """Try to shrink each counterexample in a separate pool. If that pool
    fails, the parent still has the original households and disproofs."""
    if not failures:
        return {}
    smallest = {}
    try:
        with workers() as pool:
            jobs = {
                pool.submit(_shrink, (effect, answers)): effect
                for found in failures.values()
                for effect, answers in found
            }
            for job in as_completed(jobs):
                effect = jobs[job]
                key = (effect.measure, effect.year, effect.selection)
                smallest[key] = job.result()
    except Exception as error:
        print(f"\nSome households below are as found, not shrunk: {error!r}")
    return smallest


def _rules_to_check(statuses):
    from uk_budget_data import household_skip_definitions as definitions

    skip = {
        definitions.CURRENT,
        definitions.NO_RULE,
        definitions.NOT_REGISTERED,
    }
    return [id_ for id_, state in statuses.items() if state not in skip]


def status() -> int:
    from uk_budget_data import household_impact as hi
    from uk_budget_data import household_skip_definitions as definitions

    statuses = definitions.rule_statuses(hi.SKIP_REASONS)
    checked = definitions.checked_definitions()
    current = definitions.current_definitions()
    width = max(len(id_) for id_ in statuses)
    off = _rules_to_check(statuses)
    for id_, state in statuses.items():
        print(
            f"{id_:<{width}}  {state}"
            f"  (checked {checked.get(id_, 'never')[:12]},"
            f" now {current.get(id_, 'none')[:12]})"
        )
    if off:
        print(
            f"\n{len(off)} registered measure(s) run in full until rechecked: "
            f"{', '.join(off)}\nThe answers stay right; they only take "
            "longer. To check a rule again:\n"
            "  uv run python scripts/verify_household_skips.py --recheck "
            f"{' '.join(off)}\nthen commit "
            "src/uk_budget_data/household_skip_rules.json."
        )
    return 1 if off else 0


def recheck(measures, households, seed, processes) -> int:
    from uk_budget_data import household_impact as hi
    from uk_budget_data import household_skip_check as check
    from uk_budget_data import household_skip_definitions as definitions
    from uk_budget_data.budget_years import POLICY_YEARS

    statuses = definitions.rule_statuses(hi.SKIP_REASONS)
    refused = [
        f"{id_} has no rule" for id_ in measures if id_ not in hi.SKIP_REASONS
    ]
    refused.extend(
        f"{id_} isn't registered"
        for id_ in measures
        if statuses.get(id_) == definitions.NOT_REGISTERED
    )
    if refused:
        print(f"No rule to check: {'; '.join(refused)}.")
        return 2
    wanted = measures or _rules_to_check(statuses)
    if not wanted:
        print("Every registered measure's rule is current; nothing to check.")
        return 0
    startup = definitions.current_definitions()
    unavailable = [id_ for id_ in wanted if id_ not in startup]
    if unavailable:
        print(f"No definition to record for: {', '.join(unavailable)}")
        return 2
    try:
        record = definitions.check_record_writable()
    except OSError as error:
        print(f"Cannot write the lock or record: {error}. Nothing checked.")
        return 2
    print(
        f"Checking {', '.join(wanted)}: {len(check.NAMED_HOUSEHOLDS)} named "
        f"and {households} generated households a year, "
        f"{len(POLICY_YEARS)} years, {processes} processes."
    )
    started = time.perf_counter()
    covered = {id_: [0, 0] for id_ in wanted}
    failures = {}
    unfinished = {}
    mismatched = set()
    with TemporaryDirectory() as root:
        try:
            workers = _worker_pools(processes, root)
        except OSError as error:
            print(f"Cannot copy the package: {error}. Nothing checked.")
            return 2
        with workers() as pool:
            years = {}
            for year in POLICY_YEARS:
                try:
                    args = (year, households, seed)
                    years[pool.submit(_check_one_year, args)] = year
                except BrokenProcessPool as error:
                    unfinished[year] = repr(error)
            for finished in as_completed(years):
                try:
                    year, counts, broken, error, digests = finished.result()
                except Exception as error:
                    unfinished[years[finished]] = repr(error)
                    continue
                if error is not None:
                    unfinished[year] = error
                for id_ in wanted:
                    if digests.get(id_) != startup[id_]:
                        mismatched.add(id_)
                        print(
                            f"Definition mismatch for {id_} in {year}: "
                            f"expected {startup[id_]}, worker reported "
                            f"{digests.get(id_) or 'no digest'}. Not recorded."
                        )
                    ran, skipped = counts.get(id_, (0, 0))
                    covered[id_][0] += ran
                    covered[id_][1] += skipped
                for effect, answers in broken:
                    failures.setdefault(effect.measure, []).append(
                        (effect, answers)
                    )
                if broken:
                    try:
                        definitions.forget_checked(
                            e.measure for e, _ in broken
                        )
                    except OSError as error:
                        print(f"Cannot update {record}: {error}")
        smallest = _smallest_households(failures, workers)
    print(f"Took {time.perf_counter() - started:.0f} s.")
    for id_ in wanted:
        print(
            f"{id_}: the rule says £0 for {covered[id_][1]} household-years "
            f"in all and leaves {covered[id_][0]} to the run"
        )
    # A rule that said £0 for no one was not checked at all.
    never_applied = [id_ for id_ in wanted if not covered[id_][1]]
    if never_applied:
        print(f"Checked nothing, so not recorded: {', '.join(never_applied)}")
    for id_, found in failures.items():
        print(f"\n{id_}: the rule is wrong.")
        for effect, answers in sorted(
            found, key=lambda each: (each[0].year, each[0].selection)
        ):
            shown, change = smallest.get(
                (id_, effect.year, effect.selection), (answers, effect.change)
            )
            print(
                f"  {effect.year}, selection {effect.selection}: says £0, the "
                f"run shows {change!r}, for {check.describe(shown)}"
            )
    if failures:
        still_on = [
            id_ for id_ in failures if definitions.rule_is_current(id_)
        ]
        if still_on:
            print(
                f"Still on. Remove {', '.join(still_on)} from {record} by hand."
            )
        else:
            print(f"Removed {', '.join(failures)} from {record}. Commit it.")
    if unfinished:
        # A rule passes on every year or not at all.
        print("\nThese years didn't finish, so no rule is recorded:")
        for year, error in sorted(unfinished.items()):
            print(f"  {year}: {error}")
        return 1
    blocked = {*failures, *never_applied, *mismatched}
    clean = [id_ for id_ in wanted if id_ not in blocked]
    if clean:
        try:
            path = definitions.record_checked(clean)
        except OSError as error:
            print(f"Cannot update {record}: {error}")
            return 1
        print(f"\nRecorded {', '.join(clean)} in {path}. Commit it.")
    return 1 if blocked else 0


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--status", action="store_true")
    mode.add_argument("--recheck", nargs="*", metavar="MEASURE")
    parser.add_argument("--households", type=int, default=200)
    parser.add_argument("--seed", type=int, default=2026)
    parser.add_argument(
        "--processes",
        type=int,
        default=4,
        help="at most 4 on a shared host",
    )
    args = parser.parse_args()
    if args.status:
        return status()
    return recheck(args.recheck, args.households, args.seed, args.processes)


if __name__ == "__main__":
    sys.exit(main())
