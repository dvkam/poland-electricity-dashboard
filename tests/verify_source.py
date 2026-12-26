"""Compare a dashboard day JSON file with the original Energy-Charts and PSE records.

Run with Python 3.11+ from WSL. Both the raw fixture directory and a dashboard
DATA_DIR containing dated cache envelopes are supported.
"""
import argparse
import json
import re
from datetime import datetime, time, timedelta, timezone
from decimal import Decimal
from pathlib import Path
from zoneinfo import ZoneInfo


def publication_utc(value):
    # datetime.fromisoformat truncates fractional seconds to microseconds.
    # Keep every supplied digit when ordering or comparing PSE revisions.
    stamp = datetime.fromisoformat(value)
    if not stamp.tzinfo:
        stamp = stamp.replace(tzinfo=timezone.utc)
    fraction = re.search(r"[.,](\d+)", value)
    return (stamp.astimezone(timezone.utc).replace(microsecond=0),
            Decimal("0." + fraction[1]) if fraction else Decimal(0))


def utc(value):
    instant, fraction = publication_utc(value)
    if fraction:
        raise ValueError(f"Fractional interval boundary {value}")
    return instant


def decimal_reading(value):
    # Yojson may print 9028.8 as 9028.799999999999. Recover the shortest
    # round-tripping value a browser sees before summing in decimal.
    return Decimal(str(float(value)))


def source(directory, feed, date):
    raw = directory / f"{feed}.json"
    if raw.exists():
        return json.loads(raw.read_text(), parse_float=decimal_reading)
    prefix = "generation-v2" if feed == "generation" else feed
    data = json.loads((directory / f"{prefix}-{date}.json").read_text(), parse_float=decimal_reading)
    return data["payload"] if isinstance(data, dict) and "payload" in data else data


def latest(rows, *, borders=False):
    readings = {}
    for row in rows:
        if row.get("is_active", True) is not True:
            continue
        instant = utc(row["dtime_utc"])
        key = (instant, row["section_code"]) if borders else instant
        if (key not in readings
                or publication_utc(row["publication_ts_utc"]) > publication_utc(readings[key]["publication_ts_utc"])):
            readings[key] = row
    return readings


def total(values):
    return None if any(n is None for n in values) else sum(values)


def chart_day(chart, date):
    """Read the chart columns independently, matching v2 by English series name."""
    zone = ZoneInfo("Europe/Warsaw")
    day = datetime.fromisoformat(date).replace(tzinfo=zone)
    months = "January February March April May June July August September October November December".split()
    meta = chart[0]
    axis = meta["xAxisValues"]
    if (meta["chartTitle"][0]["en"] != f"Public net electricity generation in Poland in {months[day.month - 1]} {day.year}"
            or meta["y0AxisLabel"][0]["en"] != "Power (MW)"
            or meta["y1AxisLabel"][0]["en"] != "Renewable share (%)"
            or meta["timeZone"] != "UTC" or meta["datasource"] != "ENTSO-E"):
        raise ValueError("Unexpected chart country, period, timezone, units or provider")
    minutes = 60 if day.year == 2024 else 15
    columns = {}
    for series in chart:
        if series["yAxis"] == 2 and series["name"][0]["en"] == "Day Ahead Auction (PL)":
            continue
        key = re.sub(r"[^a-z0-9]+", "_", series["name"]["en"].lower())
        unit = "%" if key.startswith("renewable_share_") else "MW"
        if key in columns or series["yAxis"] != int(unit == "%") or series.get("unit", unit) != unit:
            raise ValueError(f"Duplicated or mislabelled chart column {key}")
        if len(series["data"]) != len(axis):
            raise ValueError(f"Wrong length for {key}")
        columns[key] = series["data"]
    rows = []
    first = int(day.replace(day=1).timestamp()) * 1000
    for i, ms in enumerate(axis):
        if ms != first + i * minutes * 60_000:
            raise ValueError("Invalid monthly chart grid")
        start = datetime.fromtimestamp(ms / 1000, timezone.utc)
        if start.astimezone(zone).date() == day.date():
            rows.append({"timestamp": start.isoformat(), "values": {k: v[i] for k, v in columns.items()}})
    if not rows:
        raise ValueError("No generation records on the requested date")
    return {"country": "pl", "endpoint": "public_power", "unit": "MW",
            "interval_minutes": minutes, "data": rows, "series": [{"id": k} for k in columns]}


def verify(day, directory):
    date = day["date"]
    power = source(directory, "generation", date)
    if isinstance(power, list):
        stamp = datetime(1970, 1, 1, tzinfo=timezone.utc) + timedelta(milliseconds=power[0]["date"])
        generation = next(s for s in day["sources"] if s["id"] == "generation")
        if datetime.fromisoformat(generation["providerGeneratedAt"]) != stamp:
            raise ValueError("Chart publication timestamp mismatch")
        power = chart_day(power, date)
    if (power["country"], power["endpoint"], power["unit"]) != ("pl", "public_power", "MW"):
        raise ValueError("Unexpected provider, country or unit for generation")
    span = timedelta(minutes=float(power["interval_minutes"]))
    productions = {utc(r["timestamp"]): r["values"] for r in power["data"]}
    prices = latest(source(directory, "prices", date)["value"])
    guidance = latest(source(directory, "guidance", date)["value"])
    flows = latest(source(directory, "flows", date)["value"], borders=True)
    categories = {
        "coal": ["fossil_hard_coal"], "lignite": ["fossil_brown_coal_lignite"],
        "gas": ["fossil_gas", "fossil_coal_derived_gas"], "wind": ["wind_onshore", "wind_offshore"],
        "solar": ["solar"], "hydro": ["hydro_run_of_river", "hydro_water_reservoir"],
        "biomass": ["biomass"], "storage": ["hydro_pumped_storage", "battery"],
        "other": ["others", "fossil_oil", "other_renewables"],
    }
    declared = {entry["id"] for entry in power["series"]}
    if "2024-06-14" <= date <= "2026-06-30" and "wind_offshore" not in declared:
        # Before Energy-Charts declared wind_offshore on 2026-07-01.
        categories["wind"] = [key for key in categories["wind"] if key != "wind_offshore"]
    if "2024-06-14" <= date <= "2026-09-30" and "battery" not in declared:
        # Before Energy-Charts declared battery on 2026-10-01.
        categories["storage"] = [key for key in categories["storage"] if key != "battery"]
    known = set().union(*categories.values(), {"load", "residual_load", "cross_border_electricity_trading",
        "renewable_share_of_generation", "renewable_share_of_load", "hydro_pumped_storage_consumption",
        "battery_consumption"})
    count = 0

    def check(field, expected, observed):
        nonlocal count
        # Library callers can supply an already-decoded JSON response. Compare
        # its decimal representation without widening float rounding noise.
        if isinstance(observed, float):
            observed = Decimal(str(observed))
        if expected != observed:
            raise ValueError(f"{date} {point['start']} {field}: expected {expected!r}, received {observed!r}")
        count += 1

    zone = ZoneInfo("Europe/Warsaw")
    calendar_date = datetime.fromisoformat(date).date()
    start = datetime.combine(calendar_date, time(), zone).astimezone(timezone.utc)
    stop = datetime.combine(calendar_date + timedelta(days=1), time(), zone).astimezone(timezone.utc)
    quarter = timedelta(minutes=15)
    if len(day["points"]) != (stop - start) // quarter:
        raise ValueError(f"Incomplete Warsaw time axis for {date}")
    for i, point in enumerate(day["points"]):
        t = start + i * quarter
        end = t + quarter
        if utc(point["start"]) != t or utc(point["end"]) != end:
            raise ValueError(f"Wrong quarter at index {i}")
        gen_start = start + ((t - start) // span) * span
        v = productions.get(gen_start, {})
        for key, expected in [("generationStart", gen_start), ("generationEnd", gen_start + span)]:
            check(key, expected if gen_start in productions else None, utc(point[key]) if point[key] else None)
        mix = {group: total([v.get(key) for key in keys]) for group, keys in categories.items()}
        for group, expected in mix.items():
            check(group, expected, point["generation"][group])
        check("generationMw", total(mix.values()) if declared <= known else None, point["generationMw"])
        check("demandMw", v.get("load"), point["demandMw"])
        check("renewablePercent", v.get("renewable_share_of_generation"), point["renewablePercent"])
        pumping = v.get("hydro_pumped_storage_consumption")
        check("pumpingMw", abs(pumping) if pumping is not None else None, point["pumpingMw"])
        price = prices.get(end, {})
        advice = guidance.get(t.replace(minute=0), {})
        check("rcePlnMwh", price.get("rce_pln"), point["rcePlnMwh"])
        check("guidance", advice.get("usage_fcst"), point["guidance"])
        for field, row in [("pricePublishedAt", price), ("guidancePublishedAt", advice)]:
            check(field, publication_utc(row["publication_ts_utc"]) if row else None,
                  publication_utc(point[field]) if point[field] else None)
        nets = []
        borders = {row["country"]: row for row in point["flows"]}
        countries = ("DE", "CZ", "LT", "SK", "UA", "SE")
        if len(point["flows"]) != len(countries) or set(borders) != set(countries):
            raise ValueError(f"{date} {point['start']} expected exactly six unique borders")
        for country in countries:
            inbound = flows.get((end, country + "-PL"), {})
            outbound = flows.get((end, "PL-" + country), {})
            incoming = inbound.get("value")
            outgoing = outbound.get("value")
            net = total([incoming, outgoing])
            nets.append(net)
            for key, record in [("importPublishedAt", inbound), ("exportPublishedAt", outbound)]:
                actual = borders[country][key]
                check(f"{country}.{key}", publication_utc(record["publication_ts_utc"]) if record else None,
                      publication_utc(actual) if actual else None)
            latest_publication = (max(publication_utc(inbound["publication_ts_utc"]),
                                      publication_utc(outbound["publication_ts_utc"]))
                                  if net is not None else None)
            published = borders[country]["publishedAt"]
            check(f"{country}.publishedAt", latest_publication, publication_utc(published) if published else None)
            for key, expected in [("importMw", incoming), ("exportMw", abs(outgoing) if outgoing is not None else None),
                                  ("signedImportMw", net)]:
                check(f"{country}.{key}", expected, borders[country][key])
        check("netImportMw", total(nets), point["netImportMw"])
    return count


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("day", type=Path, help="JSON body from /api/v1/day or the OCaml replay executable")
    parser.add_argument("sources", type=Path, help="directory holding the same editions of the raw responses")
    args = parser.parse_args()
    day = json.loads(args.day.read_text())
    print(f"{day['date']}: {verify(day, args.sources)} source comparisons passed")
