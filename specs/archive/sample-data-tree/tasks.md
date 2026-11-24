# Verification record

- [x] Confirm Twitter CSV and Honi Soit ZIP entries in the published catalogue.
- [x] Implement pinned downloads, opaque runtime preparation ownership and direct
  embedded Table publication, including annotation/PDF ownership handling.
- [x] Implement sample tree, Markdown README dialogs and shared import workflow.
- [x] Verify source validation, streamed transfer failures, format parity, cleanup,
  offline reopen, partial imports and selective retries.
- [x] Verify PDF consent, ambiguous OCR retry exclusion and project switching.
- [x] Run all 860 frontend tests, 18 focused import tests and 368 Rust tests
  (20 existing explicit ignores). Strict Clippy, frontend checks, formatting,
  source graph/knip, build, generated API checks and documentation links pass.
- [x] Browser acceptance: three passing scenarios. Live Twitter CSVs and Honi Soit
  ZIP produce embedded Tables, survive reload and retain Task history. Tree and
  README layouts checked in light/dark themes at 1600 and 800 pixels without
  horizontal overflow; screenshots visually inspected.
- [x] Native QA: isolated uninstrumented ad-hoc signed macOS release, Test identity.
  Expanded ADO/twitter, opened the live formatted README, selected/imported both
  Twitter CSVs, observed their Table types and successful Import sample data in
  Task history. Test process exited and Test-owned storage was cleaned.
- [x] Update canonical API, ownership, domain and user documentation and publication
  mirror. No PaddleOCR submission, production storage changes, commit or push.

Validation logs are task-owned temporary files under `/tmp/sample-*`. Browser
screenshots are under `frontend/.tmp/wdio/browser/samples-*.png`.
