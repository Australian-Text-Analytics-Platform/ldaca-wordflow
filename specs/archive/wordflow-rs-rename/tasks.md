# Verification

- [x] Rename package, directory, Rust crate, consumers and native bridge header.
- [x] Update packaging, license paths, development profiles and maintained docs.
- [x] Document the independent adapter's locked-revision migration boundary.
- [x] Cargo regenerates only the renamed lockfile package and dependency identity.
- [x] Minimal, data-only, uncached text/model and all-feature builds pass.
- [x] Core, backend, server and Tauri tests pass, with required strict Clippy and formatting.
- [x] Frontend model/packaging contracts, API and documentation checks pass.
- [x] Vendor bytes and unrelated in-progress work remain intact.

## Results

- `cargo check -p wordflow-rs --locked --no-default-features`, repeated with
  each of `data`, `tokenization`, `embedding`, `topic-modeling`, `quotation`
  and `cache` enabled individually: passed. All-feature coverage is provided
  by the core tests and workspace Clippy below.
- `cargo test -p wordflow-rs --all-features --locked`: 150 passed, six
  explicitly provisioned model/download or subprocess-helper tests ignored.
- `cargo test -p wordflow-storage -p wordflow-backend -p wordflow-server -p
  ldaca-wordflow --locked --no-fail-fast`: 405 passed, 20 explicitly ignored.
- `cargo clippy --workspace --all-targets --all-features --locked -- -D warnings`
  and `cargo fmt --all --check`: passed, including compilation of the renamed
  native CXX header.
- `vp -C frontend run check`: passed formatting, lint, tooling/application type
  checks, 834 Vitest tests, 18 Node contract tests, source graph/knip, production
  build, documentation drift and version checks (three further Node tests).
- `vp run api:check`, `vp run docs:links`, changed JavaScript syntax checks and
  `git diff --check`: passed.
- Cargo metadata resolves the renamed library and backend dependency. Comparing
  parsed lockfiles before and after normalizing the package name found no
  dependency version or checksum changes. All 61 tracked library files moved;
  vendor and license bytes match their original Git contents. The 53 maintained
  files changed by the rename were reviewed against a pre-rename snapshot to
  preserve the existing PDF work.

The existing uncached tokenization/topic configuration warns about the unused
`tokenizer_cache_fingerprint` helper; the cache-only configuration reports
13 unused helper warnings. Vendored UDPipe reports two existing C++
comparison warnings; its source is unchanged. Knip configuration hints and the
frontend chunk-size warning remain. This rename requires no live OCR requests
or model downloads. The independent adapter remains on its earlier locked
revision and was inspected without modification.
