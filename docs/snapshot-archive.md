# Source freshness and snapshot recovery

The backend writes two kinds of JSON files in `DATA_DIR`:

- the active cache, for example `prices-2026-10-25.json`;
- an immutable snapshot for every successful retrieval, for example `prices-2026-10-25.json.1797731752.526294-abcd.json`.

Version 2 envelopes contain `fetchedAt`, `retrievedAt`, the payload digest, source attribution (name, home page, endpoint and caveat), and the unchanged raw payload. Envelopes without those fields are still read as legacy snapshots.

## Freshness monitor

`GET /api/health` keeps the top-level service status independent of upstream availability and adds a `sources` object. It reports, per feed:

- `lastSuccessfulFetch` and the retry state (`retry.active`, `retryAfter`, `reason`);
- `latestCompleteInterval` — the newest interval with complete source coverage in the active cache;
- disk use (`cacheBytes`, `archiveBytes`, `totalBytes`) and archive growth over 24 hours and 7 days;
- payload retention counts (`distinctPayloadEditions`, `duplicatePayloads`, `duplicateBytes`);
- observed publication-delay percentiles and the active alert thresholds.

The monitor scans the archive in a worker thread for each health request so retry state is current and the API event loop is not blocked. Each distinct payload edition contributes one publication-delay sample (its own p95 row delay), so a many-row report cannot dominate the baseline. PSE rows use their source publication timestamps; Energy-Charts has no per-reading publication time, so generation uses the first retrieval within one day after an interval as an availability sample and ignores older backfills. Alert thresholds are feed-specific floors, replaced by twice the observed p95 publication delay once at least eight distinct payload editions provide samples; the critical threshold is twice the warning threshold. External monitoring should alert when `sources.status` is `warning` or `critical`, or when a feed appears in `sources.alerts`. The HTTP status remains suitable for container health because an upstream outage is a data condition, not a reason to restart the single-instance service.

## Retention policy

Retain every distinct payload edition. A changed reading or corrected upstream revision is never overwritten or deleted. Exact duplicate payloads carry no new readings, so they may be compacted after their retrieval times and attribution are indexed.

The running service compacts duplicates once a day in a worker thread (never in `ARCHIVE_READ_ONLY` replay mode). Run the same compaction manually for an immediate cleanup or against a copied backup:

```sh
/app/archive-tool compact /data
```

The command writes `archive-retention-index.json` before deleting duplicates. For every feed/date/digest edition the index records the retained latest-retrieval snapshot, every retrieval time (including fractions of a second), retrieval count, and source attribution. Keeping the newest duplicate lets recovery follow a provider revert to an earlier payload. Repeated compactions merge the existing index rather than dropping earlier retrieval times or editions. Only exact duplicate payload files are removed; the active cache and all distinct editions stay in place.

## Restore a backup

Use a backup copied from the flat `DATA_DIR`. The target must be empty so exactly one service instance owns the recovered cache:

```sh
mkdir /tmp/recovered-data
/app/archive-tool restore /backup/data /tmp/recovered-data 2026-10-25
```

For each feed the tool selects the active backup file when present, otherwise the newest archived snapshot for that date. Envelopes whose recorded `payloadDigest` does not match their payload are rejected as corrupt rather than restored. It writes exactly the four canonical cache files, compares the restored payload digest and raw row count with the selected source rows, validates each payload with the production reader, prints `verified: true` only when all four comparisons pass, and reports `recoverySeconds` plus restored `storageBytes`. Do not use the target unless the report is verified.

A normal backend treats an old restored cache as stale and revalidates it against the live provider, which is correct for disaster recovery but wrong for a point-in-time audit. For the verification service, start exactly one backend in read-only archive mode so upstream revisions cannot replace the restored edition:

```sh
ARCHIVE_READ_ONLY=1 DATA_DIR=/tmp/recovered-data /app/server
curl -fsS 'http://127.0.0.1:8080/api/v1/day?date=2026-10-25' > restored-day.json
python3 tests/verify_source.py restored-day.json tests/source-records
```

When the point of recovery is to resume live service rather than audit an immutable edition, omit `ARCHIVE_READ_ONLY`; normal freshness rules then revalidate old days against the provider.

## Recovery drill result

A container drill on this change restored the repository's 2026-10-25 raw source fixtures from an archive-only backup into a clean directory, with retrieval timestamps intentionally set far in the past. Result: 4/4 feeds verified, 5400 source comparisons passed through a read-only replay service without upstream revalidation, measured restore time 0.001 s, restored active storage 6,900 bytes. A separate compaction pass on a backup containing one exact duplicate per feed removed four duplicate files and reclaimed 6,960 bytes after indexing their retrieval times.

These fixtures are deliberately small, so treat the measurement as a validation of the path rather than a production-size benchmark. Restore time is dominated by copying four files and grows approximately linearly with their uncompressed JSON size; recovered storage cost is the sum of the four canonical active files shown as `storageBytes` in the restore report. Immutable archive retention is additional backup storage and is reported separately by the freshness monitor as `archiveBytes` and its growth fields.
