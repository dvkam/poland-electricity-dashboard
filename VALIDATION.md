# Verification records

The [Checks workflow](.github/workflows/check.yml) runs frontend and backend checks, compares replayed days with [preserved source extracts](tests/source-records/), tests the UI against fixtures and verifies both production images. These checks do not require live energy feeds.

- [Local verification](README.md#verify) covers the build and full browser suite.
- [Browser checks](docs/ux-ui-review.md#cross-browser-checks) use fixtures and emulated input.
- [Offline restore drill](docs/snapshot-archive.md#reproduce-the-offline-recovery-drill) checks compaction, read-only replay and source values.
- [Historical coverage](docs/historical-coverage.md) records the sampling dates, source differences and limits of the comparisons.

The manual [Live generation workflow](.github/workflows/generation.yml) probes the v2 endpoint for today's Warsaw date. Enable `include_chart` only for permitted use. A run can succeed if either requested endpoint returns a usable response. Inspect warnings for individual failures. This probe cannot establish measurement freshness.

The [archived verification record](https://github.com/dvkam/poland-electricity-dashboard/blob/90be1c9b944e45464b4a70a0169b8b2a587bc9bd/VALIDATION.md) and [project handover](https://github.com/dvkam/poland-electricity-dashboard/blob/90be1c9b944e45464b4a70a0169b8b2a587bc9bd/docs/project-handover.md) preserve earlier measurements and decisions. See [issues](https://github.com/dvkam/poland-electricity-dashboard/issues) for current work.
