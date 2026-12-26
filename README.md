# Poland electricity dashboard

Prąd Polski is a Polish-language dashboard for electricity generation, demand, cross-border flows, wholesale RCE prices and PSE usage guidance. A blank means a reading is unavailable, not zero. RCE is not a household bill.

![Dashboard](docs/dashboard-desktop.png)

## Run locally

Install Node.js (see [`.nvmrc`](.nvmrc)), pnpm (see `packageManager` in [package.json](package.json)), opam and curl 7.84 or newer. Use Linux, macOS or WSL for the backend; on Debian/Ubuntu install `build-essential`, `pkg-config`, `libgmp-dev` and `libev-dev`.

```sh
cd backend
opam switch create . ocaml-base-compiler.5.5.2
opam install . --deps-only --locked
opam exec -- dune exec bin/main.exe
```

In another terminal, from the repository root:

```sh
pnpm install --frozen-lockfile
pnpm run dev
```

Open http://127.0.0.1:5173. See [.env.example](.env.example) for configuration. With Windows Node dependencies and a built WSL backend, PowerShell can also launch both via `./start-local.ps1`. With Docker, run `docker compose up --build` and open http://127.0.0.1:8088.

Read a day with `GET /api/v1/day?date=YYYY-MM-DD`. Compose calls `GET /api/ready` to check access to the data directory. Use `GET /api/health` to monitor source freshness, retries and archive integrity. Keep one backend process per data directory; back up `DATA_DIR` if you need to reproduce readings before the provider revises them. See [snapshot recovery](docs/snapshot-archive.md) for retention, compaction and restore drills.

## Browser interaction API

After the dashboard mounts, use `window.dashboard`. The [command schema and types](src/commands.ts) define every payload, and `commands` lists their names.

```js
const api = window.dashboard;
api.dispatch({ type: "timeline.view", view: "demand" });
```

`dispatch` returns `{ ok: true }` or `{ ok: false, error }`. `getState()` reads the committed UI state; use `subscribe(listener)` to wait for later updates, such as a date change or data load. It returns an unsubscribe function. Browser popup and download policies still apply.

**Udostępnij odczyt** (`interval.share`) opens the displayed quarter in a new tab, using the Warsaw date and UTC quarter start. Explicit date and quarter choices are restored with Back and Forward; previewing a quarter on a chart does not change the URL.

## Verify

Run `pnpm run check` and `opam exec -- dune runtest --root backend`. The [CI workflow](.github/workflows/check.yml) runs fixture-backed browser and source checks without live feeds. To run the full browser suite locally, run `pnpm run test:e2e` with both services started and the replay executable built (`opam exec -- dune build --root backend test/replay_day.exe`). The default browser is installed Edge. Set `PLAYWRIGHT_BROWSER` to `chromium`, `firefox` or `webkit` to select an installed Playwright browser. The CI setting `PLAYWRIGHT_CHANNEL=chromium` still works. See the [cross-browser checks](docs/ux-ui-review.md#cross-browser-checks) for a fixture-only run.

## Sources and history

Data: [PSE](https://www.pse.pl/dane-systemowe), [Fraunhofer ISE Energy-Charts](https://www.energy-charts.info/) and [ENTSO-E](https://transparency.entsoe.eu/). Coverage varies by date and provider. Energy-Charts v2 responses state CC BY 4.0 attribution to energy-charts.info; check source terms before redistributing. This independent project is not endorsed by those providers.

See [open issues](https://github.com/dvkam/poland-electricity-dashboard/issues) for current work, [historical coverage](docs/historical-coverage.md) for verified fuel-inventory dates and border-flow reconciliation, and the archived [verification record](https://github.com/dvkam/poland-electricity-dashboard/blob/90be1c9b944e45464b4a70a0169b8b2a587bc9bd/VALIDATION.md) and [project handover](https://github.com/dvkam/poland-electricity-dashboard/blob/90be1c9b944e45464b4a70a0169b8b2a587bc9bd/docs/project-handover.md) for dated evidence and decisions.

## Release checks

Run `python3 -B tests/runtime_smoke.py` with Docker Compose 2.24.4+ to build both production images. The check creates a separate project on a random loopback port, restores the autumn clock-change fixtures into a new volume and compares all 100 quarters through Nginx before and after restarting the API. It removes its own volume on exit.

For a same-origin release, put HTTPS in front of the web service on loopback and forward both the dashboard and `/api/`. Record the deployed Git SHA and image IDs and back up the data volume before each upgrade. Verify a historical date, source details and CSV from the public origin. To roll back, stop the new API, redeploy the previous images against the same volume and recheck health and a saved day. If the archive changed incompatibly, [restore the backup](docs/snapshot-archive.md) into a clean volume first.

### Energy-Charts availability

The backend requests the Poland `public_power` v2 API first. On 26 December 2026 both a local request and a [GitHub-hosted probe](https://github.com/dvkam/poland-electricity-dashboard/actions/runs/51936370525) received HTTP 503. The API root and OpenAPI document also returned 503. The [monthly Poland chart](https://www.energy-charts.info/charts/power/manifest.json) remained available. The **Live generation** workflow checks host availability and reports degraded responses. It cannot certify freshness.

For personal local testing, start a separate API with `ENERGY_CHARTS_FALLBACK=1` or run `ENERGY_CHARTS_FALLBACK=1 docker compose up --build`. The default is off. After a 502, 503 or 504 without a valid Retry-After, this option lets the backend read the official monthly Poland chart. It verifies the date, country, units, series, grid and previous measurement coverage. It never uses forecasts or a different provider. The source panel, archive and CSV identify the actual URL. A later refresh tries v2 again.

Do not assume the API licence covers the website's chart files. Review [Fraunhofer's usage rights](https://www.energy-charts.info/publishing-notes.html?l=en&c=PL) and obtain the necessary permission before any redistribution. Use separate storage for private chart testing. Each day can retain a full month of data. With the option off, previously saved chart readings are excluded from day responses, including during read-only replay.
