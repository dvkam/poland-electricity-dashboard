# Poland electricity dashboard

Prąd Polski shows electricity generation, demand, physical cross-border flows, market prices and PSE guidance for Poland. Select a Warsaw date from 14 June 2024 through today. A dash means the reading is missing. The market price (RCE) excludes distribution charges, other fees and taxes.

The dashboard opens in Polish if the browser's primary language is `pl` or starts with `pl-`. It opens in English otherwise. Use **EN** or **PL** in the header to override that choice. The browser saves your preference for this site when local storage is available. Both versions use Warsaw time and the same CSV columns.

![Polish dashboard showing demand, net generation, renewables and RCE for 20:00 on 25 October 2026](docs/dashboard-desktop.png)

[English mobile view](docs/dashboard-mobile.png) of the same [preserved reading](tests/source-records/). The browser controls the date picker’s display format.

## Run locally

With Docker Compose, run `docker compose up --build` and open <http://127.0.0.1:8088>. Compose stores the API cache and snapshots in the `energy-data` volume.

For development, install [Node.js](.nvmrc), the pnpm version in [package.json](package.json), opam and curl 7.84 or newer. Run the backend on Linux, macOS or WSL. Debian and Ubuntu also need `build-essential`, `pkg-config`, `libgmp-dev` and `libev-dev`.

In one terminal, create a local OCaml switch and start the API.

```sh
cd backend
opam switch create . ocaml-base-compiler.5.5.2
opam install . --deps-only --locked
opam exec -- dune exec bin/main.exe
```

In another terminal, start Vite from the repository root and open <http://127.0.0.1:5173>.

```sh
pnpm install --frozen-lockfile
pnpm run dev
```

The backend reads `HOST`, `PORT` and `DATA_DIR` from its environment. Warsaw dates use explicit time zone rules. The backend image also sets `TZ=Europe/Warsaw`. Vite reads `API_TARGET` to proxy `/api/`. See [.env.example](.env.example) for defaults. With Windows Node dependencies and a built WSL backend, PowerShell can launch both services with `./start-local.ps1`.

### PSE-first local and CI run

Use this API command in the backend directory after installing the dependencies above. Start Vite as usual. No PSE registration or API key is needed for these public reports.

```sh
GENERATION_SOURCE=pse opam exec -- dune exec bin/main.exe
```

This mode requests only PSE reports. It stores them in `../data-pse` unless you set `DATA_DIR`. Keep that directory separate and use the same setting with the archive tool. Health and recovery track five feeds, including separate `fuel` and `system` reports. The day response groups them under `generation`, with independent retrieval and error fields for demand. CSV includes both report URLs and the calculation method. Unset the variable to return to the default Energy-Charts mode. Production configuration is unchanged.

- [PSE reports](https://api.raporty.pse.pl/) provide quarter-hour readings. We sum the reported fuel categories in `his-gen-pal-sire` and use actual demand from `his-wlk-cal`. The two reports can arrive at different times. Each UTC timestamp marks the end of its quarter. This mode does not request the instantaneous transmission map.
- The fuel sum is provisional. It includes pumped hydro and, when reported, waste. The sample has no separate battery category. Renewable share and pumping consumption stay blank in the data. The dashboard shows combined wind and solar output and its highest simultaneous reading. Do not equate this sum with Energy-Charts public net generation.
- Keep this path local and in CI pending confirmation of the measurement definitions and [PSE reuse conditions](https://www.pse.pl/bip/ponowne-wykorzystanie-informacji-publicznej) for API data, caching and exports.

After building the API, run `python3 -B tests/pse_primary.py` from the repository root for a synthetic, offline check. Add `--live` for direct comparison with the PSE reports. The manual **Live generation** workflow defaults to this live test. It uses temporary storage and publishes no raw data.

## Read a day

`GET /api/v1/day?date=YYYY-MM-DD` returns the sources and 92, 96 or 100 quarter-hour intervals. Omitting the date selects today in Warsaw. Invalid or out-of-range dates return HTTP 400.

Check **Data and methodology** for the selected interval, source endpoints, retrieval times and the provider’s report time when available. A recent fetch can contain older measurements. Missing data from one provider leaves the other feeds available.

**Share reading** opens the selected interval in a new tab. The URL stores the Warsaw date and UTC start time so the two occurrences of an autumn hour stay distinct. Back and Forward restore earlier selections. Dragging a slider previews readings without changing the URL. Release commits the selection and cancellation discards the preview.

## Browser interaction API

After the dashboard mounts, `window.dashboard.commands` lists the available commands. See the [schema](src/commands.ts) for payloads and the [component contracts](docs/component-contracts.md) for UI behavior.

```js
const api = window.dashboard;
api.dispatch({ type: "timeline.view", view: "demand" });
```

`dispatch` returns `{ ok: true }` or `{ ok: false, error }`. Use `getState()` to read the latest rendered state, including any active slider preview. To wait for changes, including data loads, call `subscribe(listener)`. It returns an unsubscribe function. Browser policies apply to popups and downloads.

## Sources and usage rights

[Fraunhofer ISE](https://www.energy-charts.info/) publishes generation and demand through Energy-Charts using [ENTSO-E](https://transparency.entsoe.eu/) data. [Polskie Sieci Elektroenergetyczne](https://www.pse.pl/dane-systemowe) supplies physical flows, RCE prices and Energy Compass guidance. Prąd Polski is independent of these organisations.

The preserved Energy-Charts v2 extracts specify [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) and request attribution to [energy-charts.info](https://www.energy-charts.info/). The dashboard groups fuels, aligns intervals and estimates daily renewable shares. Check the terms of each source before redistributing data.

### Optional monthly chart

The API requests Poland's Energy-Charts v2 `public_power` feed first. If that gateway returns HTTP 502, 503 or 504 without a valid `Retry-After`, an optional fallback can read the [monthly Poland chart](https://www.energy-charts.info/charts/power/manifest.json). HTTP 429 never triggers chart retrieval. A later refresh checks v2 again, even if the chart host has asked us to wait. If v2 returns fewer readings than the saved chart, the service keeps the chart and flags it as stale until coverage catches up. A failed v2 request can still leave complete readings available from the chart. The source panel, day response, CSV and new snapshots identify the endpoint used. See [coverage and comparisons](docs/historical-coverage.md#monthly-chart-checks) for validation limits.

The fallback is **off by default**. The monthly chart files do not state the v2 licence grant. [Energy-Charts usage rights](https://www.energy-charts.info/publishing-notes.html?l=en&c=PL) allow personal downloads and describe a press exception. Obtain the required written approval for redistribution or commercial use. Keep downloaded chart files out of the repository.

For permitted personal testing, set `ENERGY_CHARTS_FALLBACK=1` in the API environment and use a separate `DATA_DIR`. With Compose, use a separate project and stop any other service using port 8088 first.

```sh
ENERGY_CHARTS_FALLBACK=1 docker compose -p prad-personal up --build
```

A single saved day can contain the entire monthly chart. With the option off, the service excludes saved charts from day responses and freshness calculations, including during read-only replay.

## Verify

Run these checks at the repository root after installing the development dependencies. The subshell selects the local switch in `backend`.

```sh
pnpm run check
(cd backend && opam exec -- dune runtest && opam exec -- dune build test/replay_day.exe)
```

For the full browser suite, keep both services running and run `pnpm run test:e2e`. This includes [live API checks](tests/live-api.spec.ts). Playwright defaults to installed Edge. Set `PLAYWRIGHT_BROWSER` to `chromium`, `firefox` or `webkit` to use an installed Playwright browser. See [fixture-only browser checks](docs/ux-ui-review.md#cross-browser-checks) and [verification records](VALIDATION.md).

## Release and recovery

Run `python3 -B tests/runtime_smoke.py` with Docker Compose 2.24.4+ to build both production images. The check uses a temporary project and loopback port, restores the autumn fixtures and compares all 100 quarters through Nginx before and after an API restart. It removes its own volume on exit.

Serve the dashboard and `/api/` through the same HTTPS origin. Use `GET /api/ready` to check storage access and `GET /api/health` for source freshness, retries and archive integrity. Run one backend per data directory. See [retention and monitoring](docs/snapshot-archive.md) for alert thresholds and compaction.

Before upgrading, record the Git SHA and image IDs and back up the data volume. Verify a historical date, source details and CSV from the deployed origin. To roll back, stop the new API and redeploy the previous images against compatible storage. Older v2-only servers cannot read chart arrays. [Restore the pre-upgrade backup](docs/snapshot-archive.md#restore-a-backup) to clean storage if needed, then check health and a saved day.
