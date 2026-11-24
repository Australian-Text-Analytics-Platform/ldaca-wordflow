# Verification

Verified on 2026-10-25.

- Backend: locked tests passed, including regression cases above former limits.
- Server: locked tests passed.
- Backend/server: strict Clippy for all targets/features and workspace formatting passed.
- SDK: all-feature, data-only and no-default-feature tests passed; strict Clippy passed.
- Frontend: 196 test files and 871 tests passed, plus 18 build/script checks.
- Frontend lint, build, Knip, documentation synchronization and drift checks passed.
- Chrome SQL and plot smoke tests passed: a 50,001-row SQL result retained its
  final row, and plot modes/export remained usable.
- Internal Markdown links and `git diff --check` passed.

The browser smoke run preceded the final feature-control cap removals; those
changes were verified by the final frontend and backend suites. No multi-GB
collection was downloaded. Parquet collection support remains separate work.

The canonical audit is [Application restriction audit](../../../docs/reference/application-limits.md).
