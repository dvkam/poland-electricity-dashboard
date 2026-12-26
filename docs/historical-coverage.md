# Historical coverage and border totals

On 20 December 2026 we reviewed Energy-Charts v2 and PSE coverage for the 919 Warsaw dates from 14 June 2024 through 19 December 2026. The checks below distinguish full-range PSE queries from individual dates sampled for comparison. Both providers can revise historical readings.

## Generation inventory

The [Energy-Charts v2 public_power endpoint](https://api.energy-charts.info/v2/public_power?country=pl&start=2026-10-25&end=2026-10-25) reports Polish generation in MW and shares in percent. Request a Warsaw date by setting `start` and `end` to the same date. The dashboard checks schema 2.0 and requires the production series published for that period.

| Warsaw dates             | Interval | Production | Other series | Change                                                    |
| ------------------------ | -------: | ---------: | -----------: | --------------------------------------------------------- |
| 2024-06-14 to 2024-12-31 |   60 min |         13 |            5 | Onshore wind only, no battery data or pumping consumption |
| 2025-01-01 to 2026-06-30 |   15 min |         13 |            6 | Pumping consumption added                                 |
| 2026-07-01 to 2026-07-05 |   15 min |         14 |            6 | Offshore wind declared with null readings                 |
| 2026-07-06 to 2026-09-30 |   15 min |         14 |            6 | Offshore wind readings available                          |
| 2026-10-01 to 2026-12-19 |   15 min |         15 |            7 | Battery production and consumption added                  |

A missing series before its introduction differs from a missing reading. Before July 2026 wind represents published onshore generation alone. Before October 2026 storage production represents pumped hydro alone. If a required production series is absent, a production reading is null or a series ID is unknown, the dashboard withholds the unsupported total. For 1–5 July, both wind and total generation are blank. The day API rejects dates before 14 June 2024 or after today in Warsaw with HTTP 400.

Offshore wind was zero on 6–9 July. The first nonzero reading was 4.0 MW on 10 July 2026 at 14:45 UTC+2. Battery production stayed at zero through 25 October. Its first nonzero reading was 80.5 MW on 26 October 2026 at 09:15 UTC+1.

We sampled the first of each month in range, narrowed each inventory change to a calendar day by binary search and checked 22 targeted dates. These included the clock changes on 27 October 2024, 30 March and 26 October 2025, and 29 March and 25 October 2026. Rate limiting (HTTP 429) prevented a separate fetch for each of the 919 dates. Each of the five [preserved generation extracts](../tests/source-records/) contains one timestamp.

## Monthly chart checks

On 26 December 2026 the v2 API returned HTTP 503 locally and in a [GitHub-hosted probe](https://github.com/dvkam/poland-electricity-dashboard/actions/runs/51936370525). The [monthly Poland chart](https://www.energy-charts.info/charts/power/data/pl/month_2026_12.json) listed in the [Energy-Charts manifest](https://www.energy-charts.info/charts/power/manifest.json) remained available.

- The December chart and the week 52 chart agreed on all 22 series at each of their 514 shared timestamps.
- Monthly charts matched all 99 fields at the five preserved v2 timestamps. These covered 14 June 2024, 1 October 2025, 1 July 2026, 14 September 2026 and 25 October 2026. The July comparison included an explicit null for offshore wind. The week 27 chart omitted that series entirely.

We also compared 56 fields per quarter in eight dashboard responses with the saved provider data. The five dates above plus 29 March and 25–26 December 2026 covered 768 quarters, including a 23-hour day and a 25-hour day. All 43,008 comparisons passed, including expected gaps.

These comparisons cover individual editions and timestamps. They cannot establish identical historical coverage or update schedules.

When the [optional fallback](../README.md#optional-monthly-chart) is enabled, the reader checks the Polish public net generation title, month, provider, time grid, series names, units and axes. It converts UTC starts from milliseconds, selects the requested Warsaw day and excludes the day-ahead auction price. PSE supplies RCE. The dashboard normalizes this slice in memory and saves the original chart array in the archive.

A replacement chart must declare the expected inventory and contain at least one generation total or demand reading. For each previously populated timestamp it must retain coverage of every measured fuel group, generation total, renewable share, demand and pumping value. The same coverage check applies when v2 recovers and would replace a saved chart. The provider can still revise individual values. Nulls remain missing.

## PSE physical flows

The [przeplywy-mocy endpoint](https://api.raporty.pse.pl/api/przeplywy-mocy) gives the UTC **end** of each quarter in `dtime_utc`. Positive values are imports into Poland and negative values are exports. Full-range OData filters found both directions for DE, CZ, SK, UA, LT and SE, two auxiliary codes, no unknown section codes and no null flow values.

A border net requires both signed directions for the quarter. The national `netImportMw` requires all six border nets. A provider can publish simultaneous flows in opposite directions. In the [1 October 2025 extract](../tests/source-records/2025-10-01/flows.json), the quarter ending at 22:15 UTC on 30 September has UA-PL at +128.265 MW and PL-UA at −184.100 MW, giving −55.835 MW.

For each pair of `dtime_utc` and `section_code`, `Normalize.index_revisions` keeps the latest `publication_ts_utc`. The later publication of the two directions becomes `publishedAt`. PSE republished historical main-border rows from 2024–2025 on 18–19 January 2026. The auxiliary rows retained earlier publication times, including 1 September 2025 at 23:18:16.511, 1 October at 23:18:10.761 and 6 November at 12:18:11.777 UTC.

### Why the Dobrotvir section is counted once

The Ukrainian border already includes the asynchronous Dobrotvir–Zamość 220 kV section. The reader accepts `UA_DOB-PL` and `PL-UA_DOB` as known codes, rejects auxiliary-only data and leaves both codes out of the six-border sum.

- The first auxiliary row in range ended at 22:15 UTC on 13 June 2024. The last ended at 12:00 UTC on 6 November 2025, after 52 quarters that day.
- PL-UA_DOB was always zero. UA_DOB-PL had nonzero readings from 10 August 2025 at 22:15 UTC (68.408 MW, Warsaw date 11 August) through 1 October at 22:00 UTC (80.732 MW). It peaked at 137.822 MW.
- In the October example above, UA_DOB-PL equals the full 128.265 MW import. At 22:15 UTC on 31 August 2025, UA-PL was 166.011 MW, UA_DOB-PL was 77.211 MW and both export directions were zero. Synchronous Ukrainian imports therefore amounted to 88.800 MW.

Across all 192 quarters of 1 September and 1 October 2025, `DE + CZ + SK + UA + LT - UA_DOB` matched PSE's synchronous balance `his-wlk-cal.swm_p` to 0.000 MW. Adding the auxiliary section again would double-count it.

### Limits of national comparisons

We compared complete days on 14 June 2024, 1 September, 1 October, 6 and 7 November 2025 and 25 October 2026. Seven additional quarters checked the grouping of synchronous flows.

- On 14 June 2024, 8–9 February 2025 and 1 June, 1 September, 1 October and 25 October 2026, `DE + CZ + SK + UA` matched `swm_p` to 0.000 MW.
- On the dates sampled from 10 February 2025 through 1 January 2026, after Baltic synchronization, the matching formula included LT and subtracted UA_DOB.
- PSE's asynchronous `swm_np` differed from the remaining flows. The ranges below show why `swm_p + swm_np` cannot be assumed to equal the dashboard's physical total.

| Sample day | Difference range (MW) |
| ---------- | --------------------- |
| 2024-06-14 | −53.76 to −28.63      |
| 2025-09-01 | −53.72 to −0.10       |
| 2025-10-01 | −47.57 to −11.70      |
| 2025-11-06 | −11.21 to +31.74      |
| 2026-10-25 | +19.18 to +53.93      |

Energy-Charts `cross_border_electricity_trading` measures scheduled commercial trading and used hourly averages before 1 January 2025. Differences from PSE physical flows ranged from −1,071.54 to +1,346.94 MW across the sampled days.
