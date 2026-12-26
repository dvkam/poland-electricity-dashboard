# Source freshness and snapshot recovery

The backend writes two kinds of JSON files in `DATA_DIR`:

- the active cache, for example `prices-2026-10-25.json`;
- an immutable snapshot for every successful retrieval, for example `prices-2026-10-25.json.1797731752.526294-abcd.json`.

Version 2 envelopes contain `fetchedAt`, `retrievedAt`, the payload digest, source attribution (name, home page, endpoint and caveat), and the unchanged raw payload. The API, monitor and restore tool all reject version 2 envelopes with a missing or mismatched digest, an invalid fetch time or conflicting retrieval timestamps. Earlier unversioned envelopes with just `fetchedAt` and `payload` still work. For a raw provider JSON file with no envelope, the file modification time is the only retrieval timestamp available. Preserve it when copying backups.

## Container readiness

Compose checks `GET /api/ready` every 30 seconds. The Windows launcher uses the same probe and checks the service identity and saved process ID. A 200 response means the service is listening and the data directory passes the operating system's read and search permission checks. Normal operation also requires write permission. Missing or inaccessible storage returns 503. The probe does not write files, check free space or validate readings.

Keep a separate monitor on `GET /api/health` for publication delays and archive errors. For example, an unreadable retention index still makes that endpoint return 503 even if the directory passes readiness. Set its timeout from the size of the archive. A local stress test with 864 copies of one 100-quarter flow snapshot (287 MB including active files) took 6.1 to 7.2 seconds per full scan, exceeding the five-second container probe timeout. This workload measures scan cost only.

## Freshness monitor

`GET /api/health` keeps the top-level service status independent of upstream availability and adds a `sources` object. It reports, per feed:

- `lastSuccessfulFetch` and the retry state (`retry.active`, `retryAfter`, `reason`);
- `latestCompleteInterval` — the newest interval with complete source coverage in the active cache;
- disk use (`cacheBytes`, `archiveBytes`, `totalBytes`) and archive growth over 24 hours and 7 days;
- payload retention counts (`distinctPayloadEditions`, `duplicatePayloads`, `duplicateBytes`);
- observed publication-delay percentiles and the active alert thresholds.

The monitor scans the archive in a worker thread for each health request so retry state is current. The monitor and compactor process one JSON payload at a time and retain metadata per file. Scan time still scales with total archive size. Growth counts retained snapshot bytes by retrieval time. Disk totals cover readable feed files and exclude the shared retention index and filesystem overhead. An intact envelope whose rows fail the service's date or format checks counts toward disk use only. It cannot update the latest successful fetch, interval or delay baseline.

Each distinct payload edition contributes one publication-delay sample, the 95th percentile of its row delays. This gives each edition equal weight. PSE supplies a publication time per row. Energy-Charts supplies no per-reading publication time. For generation, the monitor measures the time from the latest complete interval to the first retrieval of the edition. It excludes intervals ending after retrieval and backfills older than one day.

The warning threshold starts at 180 minutes for generation, 45 for flows, 1,440 for prices and 90 for guidance. Once eight distinct editions provide samples, the monitor uses twice the observed 95th percentile delay or the initial threshold, whichever is higher. The critical threshold is twice the warning threshold. Missing coverage is critical.

External monitoring should alert when `sources.status` is `warning` or `critical`, or when a feed appears in `sources.alerts`. Upstream outages leave the service HTTP status unchanged.

## Retention policy

Retain every distinct payload edition. A changed reading or corrected upstream revision is never overwritten or deleted. Exact duplicate payloads carry no new readings, so they may be compacted after their retrieval times and attribution are indexed.

The running service compacts duplicates once a day in a worker thread (never in `ARCHIVE_READ_ONLY` replay mode). Run the same compaction manually for an immediate cleanup or against a copied backup:

```sh
/app/archive-tool compact /data
```

The command writes `archive-retention-index.json` before deleting duplicates. For every feed/date/digest edition the index records the retained latest-retrieval snapshot, every retrieval time (including fractions of a second), retrieval count, and source attribution. Keeping the newest duplicate lets recovery follow a provider revert to an earlier payload. Repeated compactions merge the existing index rather than dropping earlier retrieval times or editions. When a source changes while its payload stays the same, `sourceHistory` groups retrieval times by the original attribution. With a single attribution, `source` applies to every retrieval. The active cache and all distinct editions stay in place.

Before deleting duplicates, compaction checks that the index records the retained file’s retrieval time and source together. It accepts both rounded microseconds and the truncated microseconds written by older versions. A mismatch stops compaction without changing the index or snapshots. An unreadable or structurally malformed index also causes the report command to fail and the health endpoint to return HTTP 503. Restore the intact index from backup before retrying. Rebuilding an index from already compacted files alone cannot recover earlier retrieval times. Run manual compaction on a copy or with the backend stopped.

## Restore a backup

Use a backup copied from the flat `DATA_DIR`. The target must be empty so exactly one service instance owns the recovered cache:

```sh
mkdir /tmp/recovered-data
/app/archive-tool restore /backup/data /tmp/recovered-data 2026-10-25
```

For each feed the tool selects the active backup file if it passes the service's checks, otherwise the newest valid archived snapshot for that date. Envelopes whose recorded `payloadDigest` does not match their payload are rejected as corrupt rather than restored. It writes exactly the four canonical cache files, compares the restored payload digest, raw row count and API retrieval timestamp with the selected backup, validates each payload with the production reader, prints `verified: true` only when all four comparisons pass, and reports `recoverySeconds` plus restored `storageBytes`. Do not use the target unless the report is verified.

A normal backend treats an old restored cache as stale and revalidates it against the live provider, which is correct for disaster recovery but wrong for a point-in-time audit. For the verification service, start exactly one backend in read-only archive mode so upstream revisions cannot replace the restored edition:

```sh
ARCHIVE_READ_ONLY=1 DATA_DIR=/tmp/recovered-data /app/server
curl -fsS 'http://127.0.0.1:8080/api/v1/day?date=2026-10-25' > restored-day.json
python3 tests/verify_source.py restored-day.json tests/source-records
```

When the point of recovery is to resume live service rather than audit an immutable edition, omit `ARCHIVE_READ_ONLY`; normal freshness rules then revalidate old days against the provider.

## Reproduce the offline recovery drill

From the repository root with Python 3.11+ and backend dependencies installed, run the following commands.

```sh
(cd backend && opam exec -- dune build bin/archive_tool.exe bin/main.exe)
python3 -B tests/archive_drill.py
```

The drill creates a temporary archive-only backup with two stale retrievals per feed, measures duplicates, compacts them and restores one day. It starts one read-only backend on loopback, checks that stale feed alerts coexist with a healthy service, compares the HTTP response with the original provider rows and checks that every recovered file remains byte-identical. The temporary backup and restored directory are removed on exit.

## Recovery drill result

The offline drill restored all four 2026-10-25 feeds in 0.002 seconds on a Linux development machine with OCaml 5.5.2. All 5,400 source comparisons passed across the 100 quarters of the Warsaw clock-change day. A second run with price and guidance publication times included passed all 5,600 comparisons. The elapsed time covers the restore command's copy and validation work. Server startup and HTTP verification are separate.

| Storage in the fixture drill                    |  Bytes |
| ----------------------------------------------- | -----: |
| Backup before compaction, eight snapshots       | 12,484 |
| Four duplicate snapshots removed                |  6,242 |
| Retention index added                           |  3,382 |
| Compacted backup including the index            |  9,624 |
| Restored active cache in the separate directory |  6,242 |

A separate memory check used 288 archived flow snapshots with 500 rows each, 39,673,440 bytes in total. Each payload repeated the fixture rows to 500 entries. Both versions found 287 duplicates. Linux peak resident memory for a fresh `archive_tool report` process fell from 229,100 KiB at `7f93c52` to 10,676 KiB. For `compact` it fell from 229,248 KiB to 10,676 KiB. These fixture measurements do not estimate production recovery times or the duplicate rate of live feeds.
