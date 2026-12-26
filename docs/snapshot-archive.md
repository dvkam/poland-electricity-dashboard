# Source freshness and snapshot recovery

Back up the entire flat `DATA_DIR`, including file modification times. Each feed has an active cache file per day (for example `prices-2026-10-25.json`) and a timestamped snapshot for each saved retrieval. After compaction, `archive-retention-index.json` records the retrievals represented by the remaining snapshots.

Version 2 envelopes store `fetchedAt`, `retrievedAt`, a payload digest, source attribution and the decoded provider JSON. Serializing the JSON again can change its bytes. The API, monitor and restore tool reject missing or mismatched v2 digests, invalid fetch times or conflicting retrieval timestamps. Earlier envelopes with only `fetchedAt` and `payload` still work. For raw daily v2 and PSE objects, the archive reader uses the file’s modification time as the retrieval time. Monthly chart arrays require a cache envelope.

## Monthly generation files

`generation-v2-YYYY-MM-DD.json` can contain a daily v2 object or an [optional monthly chart](../README.md#optional-monthly-chart) array. The latter preserves the entire month. The archive counts all original timestamps, while the dashboard selects the requested Warsaw day. Changes elsewhere in the month also change the digest. The same chart saved for different dates occupies separate space because compaction groups by feed, date and digest.

The archive tool can inspect and restore either format. The API and its freshness monitor require `ENERGY_CHARTS_FALLBACK=1` to use saved chart readings, even for read-only replay. A monthly endpoint in the source metadata identifies a past fallback retrieval. It says nothing about current API availability.

## Container readiness

Compose checks `GET /api/ready` every 30 seconds. The Windows launcher uses the same probe and checks the service identity and saved process ID. A 200 response means the service is listening and the data directory passes the operating system's read and search permission checks. Normal operation also requires write permission. Missing or inaccessible storage returns 503. The probe does not write files, check free space or validate readings.

Keep a separate monitor on `GET /api/health` for publication delays and archive errors. For example, an unreadable retention index still makes that endpoint return 503 even if the directory passes readiness. Set its timeout from the size of the archive. A local stress test with 864 copies of one 100-quarter flow snapshot (287 MB including active files) took 6.1 to 7.2 seconds per full scan, exceeding the five-second container probe timeout. This workload measures scan cost only.

## Freshness monitor

Cache entries expire after five minutes for today and yesterday in Warsaw, and after six hours for older dates. A request can return saved readings while the provider refreshes. HTTP 429 or 503 with a valid `Retry-After` delays retries. A monthly chart retry deadline applies across dates using that chart and leaves the daily API eligible for requests.

The `sources` object in `GET /api/health` reports the following per feed.

- `lastSuccessfulFetch` and the retry state (`retry.active`, `retryAfter`, `reason`)
- `latestCompleteInterval` — the newest interval with complete source coverage in the active cache
- disk use (`cacheBytes`, `archiveBytes`, `totalBytes`) and archive growth over 24 hours and 7 days
- payload retention counts (`distinctPayloadEditions`, `duplicatePayloads`, `duplicateBytes`)
- observed publication-delay percentiles and the active alert thresholds

The monitor scans the archive in a worker thread for each health request so retry state is current. The monitor and compactor process one JSON payload at a time and retain metadata per file. Scan time still scales with total archive size. Growth counts retained snapshot bytes by retrieval time. Disk totals cover readable feed files and exclude the shared retention index and filesystem overhead. An intact envelope whose rows fail the service's date or format checks counts toward disk use only. It cannot update the latest successful fetch, interval or delay baseline.

Each distinct payload edition contributes one publication-delay sample, the 95th percentile of its row delays. This gives each edition equal weight. PSE supplies a publication time per row. Energy-Charts supplies no per-reading publication time. For generation, the monitor measures the time from the latest complete interval to the first retrieval of the edition. It excludes intervals ending after retrieval and backfills older than one day.

The warning threshold starts at 180 minutes for generation, 45 for flows, 1,440 for prices and 90 for guidance. Once eight distinct editions provide samples, the monitor uses twice the observed 95th percentile delay or the initial threshold, whichever is higher. The critical threshold is twice the warning threshold. Missing coverage is critical.

External monitoring should alert when `sources.status` is `warning` or `critical`, or when a feed appears in `sources.alerts`. Upstream outages leave the service HTTP status unchanged.

## Retention policy

Retain every distinct payload edition. A changed reading or corrected upstream revision is never overwritten or deleted. Exact duplicate payloads carry no new readings, so they may be compacted after their retrieval times and attribution are indexed.

The service compacts duplicates daily in a worker thread, except during read-only replay. For manual compaction, stop the backend or use a working copy. Keep an untouched backup. From the repository root, build the host tools and inspect the copy before compacting it.

```sh
(cd backend && opam exec -- dune build bin/archive_tool.exe bin/main.exe)
backend/_build/default/bin/archive_tool.exe report /tmp/archive-copy
backend/_build/default/bin/archive_tool.exe compact /tmp/archive-copy
```

The API container provides the same tool at `/app/archive-tool`. The command writes `archive-retention-index.json` before deleting duplicates. For every feed/date/digest edition the index records the retained latest-retrieval snapshot, every retrieval time (including fractions of a second), retrieval count, and source attribution. Keeping the newest duplicate lets recovery follow a provider revert to an earlier payload. Repeated compactions merge the existing index rather than dropping earlier retrieval times or editions. When a source changes while its payload stays the same, `sourceHistory` groups retrieval times by the original attribution. With a single attribution, `source` applies to every retrieval. The active cache and all distinct editions stay in place.

Before deleting duplicates, compaction checks that the index records the retained file’s retrieval time and source together. It accepts both rounded microseconds and the truncated microseconds written by older versions. A mismatch stops compaction without changing the index or snapshots. An unreadable or structurally malformed index also causes the report command to fail and the health endpoint to return HTTP 503. Restore the intact index from backup before retrying. Rebuilding an index from already compacted files alone cannot recover earlier retrieval times.

## Restore a backup

The following example restores the Warsaw date 25 October 2026 from `/backup/data`. Use a new, empty target directory. Run the host commands from the repository root with the [development dependencies](../README.md#run-locally) and Python 3.11+ installed.

```sh
(cd backend && opam exec -- dune build bin/archive_tool.exe bin/main.exe)
mkdir /tmp/recovered-data
backend/_build/default/bin/archive_tool.exe restore /backup/data /tmp/recovered-data 2026-10-25
```

For each of the four feeds, the tool prefers the valid active file. Otherwise it selects the newest valid archived snapshot for the date. It writes the canonical cache files and compares their digests, raw row counts and API retrieval timestamps with the selected backup files. The production reader validates each payload. Check `recoverySeconds` and `storageBytes`. **Stop unless the command succeeds and reports `"verified": true`.**

In the first terminal, start one read-only backend to prevent live updates from replacing the recovered edition. For a permitted monthly chart replay, also set `ENERGY_CHARTS_FALLBACK=1` in that terminal.

```sh
ARCHIVE_READ_ONLY=1 DATA_DIR=/tmp/recovered-data HOST=127.0.0.1 PORT=18080 backend/_build/default/bin/main.exe
```

In a second terminal, compare the response against the files just restored. The verifier accepts raw provider JSON and archive envelopes.

```sh
curl -fsS 'http://127.0.0.1:18080/api/v1/day?date=2026-10-25' > restored-day.json
python3 -B tests/verify_source.py restored-day.json /tmp/recovered-data
```

Stop the verification server before resuming live service. Omit `ARCHIVE_READ_ONLY` when you want normal refreshes. The recovered directory contains only one day's active files. Keep the original archive and index for historical recovery.

## Reproduce the offline recovery drill

From the repository root with Python 3.11+ and backend dependencies installed, run the following commands.

```sh
(cd backend && opam exec -- dune build bin/archive_tool.exe bin/main.exe)
python3 -B tests/archive_drill.py
```

The drill creates a temporary archive-only backup with two stale retrievals per feed, measures duplicates, compacts them and restores one day. It starts one read-only backend on loopback, checks that stale feed alerts coexist with a healthy service, compares the HTTP response with the original provider rows and checks that every recovered file remains byte-identical. The temporary backup and restored directory are removed on exit.

## Recovery measurements recorded on 26 December 2026

At `04b5663`, the offline drill restored all four 2026-10-25 feeds in 0.002 seconds on a Linux development machine with OCaml 5.5.2. All 5,400 source comparisons passed across the 100 quarters of the Warsaw clock-change day. A second run with price and guidance publication times included passed all 5,600 comparisons. The elapsed time covers the restore command's copy and validation work. Server startup and HTTP verification are separate. The current verifier compares 56 fields per quarter. Index sizes vary with source metadata.

| Storage in the fixture drill                    |  Bytes |
| ----------------------------------------------- | -----: |
| Backup before compaction, eight snapshots       | 12,484 |
| Four duplicate snapshots removed                |  6,242 |
| Retention index added                           |  3,382 |
| Compacted backup including the index            |  9,624 |
| Restored active cache in the separate directory |  6,242 |

A separate memory check used 288 archived flow snapshots with 500 rows each, 39,673,440 bytes in total. Each payload repeated the fixture rows to 500 entries. Both versions found 287 duplicates. Linux peak resident memory for a fresh `archive_tool report` process fell from 229,100 KiB at `7f93c52` to 10,676 KiB. For `compact` it fell from 229,248 KiB to 10,676 KiB. These fixture measurements do not estimate production recovery times or the duplicate rate of live feeds.
