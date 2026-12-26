"""Check the real PSE-first server with synthetic reports or an explicit live run."""
from datetime import datetime, timedelta
from decimal import Decimal
import gzip
import json
import os
from pathlib import Path
import socket
import subprocess
import sys
import tempfile
import time
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen
from zoneinfo import ZoneInfo

from verify_source import decimal_reading, latest, total, utc

BIN = Path(__file__).resolve().parents[1] / "backend/_build/default/bin/main.exe"
WARSAW = ZoneInfo("Europe/Warsaw")


def synthetic(directory):
    # A page break inside the first quarter, plus delayed actual demand.
    # No upstream network access or provider data in ordinary pull request CI.
    fake = directory / "curl"
    fake.write_text(f"#!{sys.executable}\n" + r"""
import json, sys
from urllib.parse import urlparse, parse_qs
url = sys.argv[-1]
u = urlparse(url)
q = parse_qs(u.query)
assert u.hostname == "api.raporty.pse.pl" and q["$first"] == ["1600"] and "$select" in q
date = q["$filter"][0].split("'")[1]
def row(t):
    return dict(business_date=date, dtime_utc=date+" "+t,
                publication_ts_utc=date+" 13:15:00", period_utc=date+" "+t)
out = {}
if u.path.endswith("/his-gen-pal-sire"):
    codes = [1,2,3,4,5,6,10,11,12,15,16,19,20]
    if date >= "2026-07-06": codes.append(18)
    if date >= "2026-09-17": codes.append(17)
    rows = [dict(row(t), alias_entsoe=f"B{n:02}", value=f"{n},123")
            for t in ("10:15:00", "10:30:00") for n in codes]
    if "$after" in q:
        out["value"] = rows[7:]
    else:
        out["value"] = rows[:7]
        out["nextLink"] = url.replace("'", "%27") + "&$after=cursor"
elif u.path.endswith("/his-wlk-cal"):
    out["value"] = [dict(row("10:15:00"), period_utc="10:00 - 10:15", demand=100.25),
                    dict(row("10:30:00"), period_utc="10:15 - 10:30", demand=None)]
elif date == "2026-10-25":
    quarter = dict(row("10:15:00"), period_utc="10:00 - 10:15")
    if u.path.endswith("/rce-pln"):
        out["value"] = [dict(quarter, rce_pln=-9.5)]
    elif u.path.endswith("/przeplywy-mocy"):
        out["value"] = [dict(quarter, section_code=code, value=mw)
                        for c in ("DE", "CZ", "LT", "SK", "UA", "SE")
                        for code, mw in [(c+"-PL", 300), ("PL-"+c, -100)]]
    elif u.path.endswith("/pdgsz"):
        out["value"] = [dict(row("10:00:00"), is_active=True, usage_fcst=1)]
    else:
        raise ValueError(url)
else:
    print("{}", end="")
    print("\n503 ", file=sys.stderr, end="")
    sys.exit(0)
print(json.dumps(out))
print("\n200 ", file=sys.stderr, end="")
""")
    fake.chmod(0o700)


def verify(day, directory, live):
    date = day["date"]
    source, *rest = day["sources"]
    assert source["id"] == "generation" and len(rest) == 3
    assert "/his-gen-pal-sire?" in source["endpoint"]
    assert "/his-wlk-cal?" in source["demandEndpoint"]
    assert {s["id"] for s in rest} == {"flows", "prices", "guidance"}
    assert all(not s["error"] and s["fetchedAt"] for s in day["sources"])
    assert source["demandFetchedAt"] and not source["demandError"]
    assert all(s["endpoint"].startswith("https://api.raporty.pse.pl/") for s in day["sources"])

    def rows(name):
        path = directory / f"{name}-{date}.json"
        return json.loads(path.read_text(), parse_float=decimal_reading)["payload"]["value"]

    sums = {}
    for row in rows("fuel"):
        end = row["dtime_utc"]
        sums[end] = sums.get(end, 0) + Decimal(row["value"].replace(",", "."))
    demand = {r["dtime_utc"]: r["demand"] for r in rows("system") if r["demand"] is not None}
    prices = latest(rows("prices"))
    guidance = latest(rows("guidance"))
    flows = latest(rows("flows"), borders=True)
    for key in ("netImportMw", "guidance", "rcePlnMwh"):
        assert any(p[key] is not None for p in day["points"]), key
    assert sums and demand
    if not live:
        assert len(sums) == 2 and len(demand) == 1
    assert len(day["points"]) in (92, 96, 100)
    for p in day["points"]:
        end = p["end"].replace("T", " ").removesuffix("Z")
        assert p["generationMw"] == sums.pop(end, None)
        assert p["demandMw"] == demand.pop(end, None)
        assert p["generationEnd"] == (p["end"] if p["generationMw"] is not None else None)
        finish = utc(p["end"])
        assert p["rcePlnMwh"] == prices.get(finish, {}).get("rce_pln")
        assert p["guidance"] == guidance.get(utc(p["start"]).replace(minute=0), {}).get("usage_fcst")
        expected = total([flows.get((finish, direction), {}).get("value")
                          for c in ("DE", "CZ", "LT", "SK", "UA", "SE")
                          for direction in (c+"-PL", "PL-"+c)])
        assert p["netImportMw"] == expected
        assert p["renewablePercent"] is None and p["pumpingMw"] is None
    assert not sums and not demand


def run(live):
    with tempfile.TemporaryDirectory() as tmp, socket.socket() as sock:
        directory = Path(tmp)
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
        sock.close()
        env = dict(os.environ, DATA_DIR=tmp, GENERATION_SOURCE="pse", ARCHIVE_READ_ONLY="0",
                   HOST="127.0.0.1", PORT=str(port))
        if not live:
            synthetic(directory)
            env["PATH"] = tmp
        with subprocess.Popen([BIN], env=env, stdout=subprocess.DEVNULL) as service:
            try:
                base = f"http://127.0.0.1:{port}/api"
                for _ in range(120):
                    try:
                        with urlopen(base + "/ready", timeout=2):
                            break
                    except URLError:
                        if service.poll() is not None:
                            raise RuntimeError("API stopped during startup")
                        time.sleep(.05)
                else:
                    raise TimeoutError("API did not start")
                # Validate all five reports on the last closed Warsaw date.
                now = datetime.now(WARSAW)
                date = now.date() - timedelta(days=1) if live else "2026-10-25"
                url = f"{base}/v1/day?date={date}"
                with urlopen(url, timeout=55) as response:
                    verify(json.load(response, parse_float=decimal_reading), directory, live)
                with urlopen(url, timeout=10) as response:
                    tag = response.headers["ETag"]
                    body = response.read()
                try:
                    urlopen(Request(url, headers={"If-None-Match": tag}), timeout=10)
                except HTTPError as error:
                    assert error.code == 304 and error.read() == b""
                else:
                    raise AssertionError("Expected 304 for identical cached day")
                if live and now.hour >= 2:
                    with urlopen(base + "/v1/day", timeout=55) as response:
                        verify(json.load(response, parse_float=decimal_reading), directory, live)
                elif not live:
                    with urlopen(base + "/v1/day?date=2026-10-24", timeout=55) as response:
                        outage = json.load(response)
                    assert all(s["error"] for s in outage["sources"][1:])
                    assert any(p["generationMw"] is not None for p in outage["points"])
                with urlopen(base + "/health", timeout=10) as response:
                    reports = {r["id"]: r for r in json.load(response)["sources"]["feeds"]}
                    for feed in ("fuel", "system", "prices", "flows", "guidance"):
                        assert reports[feed]["latestCompleteInterval"]
                print(f"PSE {date} verified. {len(body)} JSON bytes, "
                      f"{len(gzip.compress(body, compresslevel=5))} gzip-5 bytes, 304 on repeat.")
            finally:
                service.terminate()


if __name__ == "__main__":
    run(sys.argv[1:] == ["--live"])
