# Historical fuel inventories and auxiliary border sections

Verified against live Energy-Charts v2 and PSE APIs on **20 December 2026** covering Warsaw business dates **2024-06-14 through 2026-12-19**.

## Energy-Charts v2 `public_power` (`country=pl`)

Endpoint: `https://api.energy-charts.info/v2/public_power?country=pl&start=YYYY-MM-DD&end=YYYY-MM-DD` (schema `2.0`, `timezone: Europe/Warsaw`, unit `MW`, percentage shares `%`).

### Coverage matrix

| Era                                | Warsaw dates                | Resolution       | Declared series | Production series (of 15)                                                                                                      | Auxiliary series (of 7)                                                     | Dashboard total rule                                                                                    | Representative fixture                 |
| ---------------------------------- | --------------------------- | ---------------- | --------------: | ------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- | -------------------------------------- |
| 1. Hourly legacy                   | `2024-06-14` – `2024-12-31` | `PT1H` (60 min)  |              18 | 13 (`wind_offshore`, `battery` not published)                                                                                  | 5 (`hydro_pumped_storage_consumption`, `battery_consumption` not published) | Sum the 13 published production series (`reportedOnshoreOnly`, `reportedPumpedOnly`).                   | `tests/source-records/2024-06-14/`     |
| 2. Quarter-hourly pre-offshore     | `2025-01-01` – `2026-06-30` | `PT15M` (15 min) |              19 | 13 (`wind_offshore`, `battery` not published)                                                                                  | 6 (adds `hydro_pumped_storage_consumption`)                                 | Sum the 13 published production series (`reportedOnshoreOnly`, `reportedPumpedOnly`).                   | `tests/source-records/2025-10-01/`     |
| 3a. Offshore declared, null values | `2026-07-01` – `2026-07-05` | `PT15M` (15 min) |              20 | 14 (adds `wind_offshore`, all values `null`; `battery` not published)                                                          | 6 (`battery_consumption` not published)                                     | `wind` and `generationMw` stay **blank** (`null`); an explicitly null reading is never treated as zero. | `tests/source-records/2026-07-01/`     |
| 3b. Offshore active, pre-battery   | `2026-07-06` – `2026-09-30` | `PT15M` (15 min) |              20 | 14 (`wind_offshore` `0.0` on `07-06`..`07-09`, first nonzero `4.0 MW` on `2026-07-10T14:45:00+02:00`; `battery` not published) | 6 (`battery_consumption` not published)                                     | Sum the 14 published production series (`reportedPumpedOnly`).                                          | `tests/source-records/2026-09-14/`     |
| 4. Full inventory                  | `2026-10-01` – `2026-12-19` | `PT15M` (15 min) |              22 | 15 (adds `battery`: `0.0` through `10-25`, first nonzero `80.5 MW` on `2026-10-26T09:15:00+01:00`)                             | 7 (adds `battery_consumption`)                                              | All 15 production series required; any omission or null keeps `generationMw` blank.                     | `tests/source-records/` (`2026-10-25`) |

Dates before `2024-06-14`, dates with an unclassified `series[].id`, dates with an explicitly `null` production measurement, or dates omitting a series after its effective date keep unsupported totals blank.

## PSE `przeplywy-mocy` border sections and `UA_DOB`

Endpoint: `https://api.raporty.pse.pl/api/przeplywy-mocy` (`dtime_utc` marks the end of each 15-minute period; positive `value` is import into Poland, negative `value` is export from Poland).

### Section inventory (`2024-06-14` – `2026-12-19`)

Full-history OData queries over `business_date ge '2024-06-14'` confirmed:

- **12 main directional border codes**: `{DE,CZ,SK,UA,LT,SE}-PL` and `PL-{DE,CZ,SK,UA,LT,SE}`.
- **2 auxiliary Ukrainian codes**: `UA_DOB-PL` and `PL-UA_DOB` (the asynchronous/radial Dobrotvir–Zamość 220 kV section).
- **0 unknown `section_code` values** and **0 `null` flow values** across the entire range.
- **`UA_DOB` lifecycle**:
  - First published: `2024-06-14` (`dtime_utc = 2024-06-13 22:15:00`).
  - Last published: `2025-11-06` (`dtime_utc = 2025-11-06 12:00:00`, 52 quarters on its final day); absent from `2025-11-07` onward.
  - `PL-UA_DOB`: `0` nonzero rows across the entire history (always `0.0`).
  - `UA_DOB-PL` nonzero window: `2025-08-11` (`2025-08-10 22:15:00` UTC, `68.408 MW`) through `2025-10-01` (`2025-10-01 22:00:00` UTC, `80.732 MW`; peak `137.822 MW`).

### Reconciliation of directions, revisions and national totals

1. **Subset proof (`UA_DOB` is already included in `UA`)**:
   - On `2025-10-01` (`dtime_utc = 2025-09-30 22:15:00`, fixture `tests/source-records/2025-10-01/flows.json`): `UA-PL = 128.265 MW`, `PL-UA = -184.1 MW` (net `UA = -55.835 MW`), while `UA_DOB-PL = 128.265 MW`, `PL-UA_DOB = 0.0 MW`.
   - On `2025-09-01` (`dtime_utc = 2025-08-31 22:15:00`): `UA-PL = 166.011 MW`, `PL-UA = 0.0 MW`, while `UA_DOB-PL = 77.211 MW`, `PL-UA_DOB = 0.0 MW` (synchronous UA import = `166.011 - 77.211 = 88.800 MW`).
   - Across all 96 quarters of `2025-09-01` and all 96 quarters of `2025-10-01` (192 quarters total), subtracting `UA_DOB` from the synchronous group matches PSE's national synchronous balance `his-wlk-cal.swm_p` to **0.000 MW**:
     `max |(DE + CZ + SK + UA + LT - UA_DOB) - swm_p| = 0.000000 MW`.
   - Therefore `UA-PL` / `PL-UA` already includes `UA_DOB`. Adding `UA_DOB` to the six-border sum would double-count it. The dashboard validates `UA_DOB-PL` / `PL-UA_DOB` as known sections (`Store.known_flow_section`), refuses auxiliary-only payloads (`Store.require_displayed_section`), and excludes `UA_DOB` from the six-border sum.
2. **Both directions and revisions**:
   - Simultaneous opposite-direction readings occur on the same border (for example, `UA-PL = +128.265 MW` and `PL-UA = -184.1 MW` on `2025-10-01`, giving net `-55.835 MW`). Both `X-PL` and `PL-X` must be present and non-null to compute a border net, and all 6 border nets must be present to compute `netImportMw`.
   - Historical 2024–2025 main border rows were republished by PSE on `2026-01-18` / `2026-01-19`, while `UA_DOB` rows retained their original 2025 `publication_ts_utc` (`2025-09-01 23:18:16.511`, `2025-10-01 23:18:10.761`, `2025-11-06 12:18:11.777`). `Normalize.index_revisions` keeps the latest `publication_ts_utc` per `(dtime_utc, section_code)` independently for each direction and reports the newer of the two directions as `publishedAt`.
3. **When the six-border sum can be compared with a national total**:
   - **Six-border physical net (`netImportMw`)**: Internally consistent whenever all 12 main directional rows exist for the quarter, including during the `UA_DOB` nonzero window and across its `2025-11-06` mid-day discontinuation.
   - **PSE `his-wlk-cal` (`swm_p + swm_np`)**: Synchronous `swm_p` equals `DE + CZ + SK + UA` to `0.000 MW` on `2024-06-14`, `2025-02-08`..`2025-02-09`, `2026-06-01`, `2026-09-01`, `2026-10-01`, and `2026-10-25`, and equals `DE + CZ + SK + UA + LT - UA_DOB` to `0.000 MW` on `2025-02-10` (after Baltic synchronization) through `2026-01-01`. However, asynchronous `swm_np` differs from the remaining non-parallel border flows by `0.1` to `53.9 MW` across all sampled full days (`2024-06-14`: `-53.76` to `-28.63 MW`; `2025-09-01`: `-53.72` to `-0.10 MW`; `2025-10-01`: `-47.57` to `-11.70 MW`; `2025-11-06`: `-11.21` to `+31.74 MW`; `2026-10-25`: `+19.18` to `+53.93 MW`). The six-border sum should not be treated as identically equal to `his-wlk-cal` `swm_p + swm_np`.
   - **Energy-Charts `cross_border_electricity_trading`**: Not directly comparable to the six-border physical sum; it diverged by `-1,071.54` to `+1,346.94 MW` across the sampled days because it represents ENTSO-E commercial/scheduled trading (and hourly averages before `2025-01-01`) rather than PSE physical flows.

## Limits of the sampled dates

- **Energy-Charts sampling**: Inventory boundaries were located by sampling the 1st of every month across `2024-06-14`–`2026-12-19`, binary-searching every detected transition to the exact calendar day, and checking 22 targeted dates including DST days (`2024-10-27`, `2025-03-30`, `2025-10-26`, `2026-03-29`, `2026-10-25`). All 920 calendar days were not fetched individually due to upstream rate limits (`429`); any unvisited date with a missing required series, null reading, or unclassified series ID keeps its total blank by construction.
- **PSE sampling**: Section-code completeness, null checks, and `UA_DOB` nonzero bounds used full-history OData filters over `2024-06-14`–`2026-12-19`. Quarter-by-quarter reconciliation against `his-wlk-cal` and Energy-Charts covered 6 full days (`2024-06-14`, `2025-09-01`, `2025-10-01`, `2025-11-06`, `2025-11-07`, `2026-10-25`) plus 7 single-quarter `swm_p` transition checks (`2025-02-08`, `2025-02-09`, `2025-02-10`, `2026-01-01`, `2026-06-01`, `2026-09-01`, `2026-10-01`).
- **Upstream mutability**: Both providers can revise historical records after the `2026-12-20` verification snapshot. The five fixture sets under `tests/source-records/` lock the original responses verified on that date.
