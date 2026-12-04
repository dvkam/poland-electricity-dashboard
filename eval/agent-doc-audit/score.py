#!/usr/bin/env python3
import json
import sys
from pathlib import Path


def iter_specs(suites):
    for suite in suites:
        yield from suite.get("specs", [])
        yield from iter_specs(suite.get("suites", []))


def report_scores(report):
    if not report.exists():
        return {}
    data = json.loads(report.read_text())
    scores = {}
    for spec in iter_specs(data["suites"]):
        key = spec["title"].split(maxsplit=1)[0]
        if key in scores:
            raise ValueError(f"Duplicate probe: {key}")
        tests = spec["tests"]
        scores[key] = int(
            len(tests) == 1 and len(tests[0]["results"]) == 1
            and tests[0]["results"][0]["status"] == "passed"
        )
    return scores


def main():
    out = Path(sys.argv[1])
    root = report_scores(out / "root-probes.json")
    subpath = report_scores(out / "subpath-probes.json")
    probes = {f"P{i}": root.get(f"P{i}", 0) for i in range(1, 8)}
    probes["P8"] = subpath.get("P8", 0)
    result = {
        "repository_gate": (out / "repository-gate").read_text().strip(),
        "points": sum(probes.values()),
        "probes": probes,
    }
    score = json.dumps(result, indent=2)
    (out / "automated-score.json").write_text(score + "\n")
    print(score)


if __name__ == "__main__":
    main()
