# Verification

Verified on 2026-10-25:

- `cargo fmt --all --check` and `git diff --check` pass.
- `cargo check --locked -p wordflow-backend` passes.
- `cargo test --locked -p wordflow-backend` passes: 286 library tests, two Arrow
  type tests and 59 project integration tests; 19 existing manual/model/benchmark
  tests are ignored.
- Backend and SDK `cargo clippy --locked -p <package> --all-targets --all-features
  -- -D warnings` pass. Existing vendored UDPipe C++ warnings remain unchanged.
- SDK locked tests pass with all features, data only, and no default features.
- Bundled documentation drift checks, publication-mirror sync and engineering
  Markdown links pass.
- A temporary local acceptance harness staged live downloaded files and complete
  containing metadata for eight public collections, imported them into isolated
  project files, and reopened each through a fresh runtime. Output row counts,
  retained entities, document columns and parsed dependencies match expectations.
  The temporary harness and audit example were removed before final checks.
  See the canonical [collection reference](../../../docs/reference/ldaca-collection-imports.md#verification)
  for sample counts and the distinction from previous full-import checks.

No existing project or installed app was modified for acceptance. No commit,
push, release or installed desktop rebuild was performed. Existing imports retain
their previous layout; the source-preserving path applies to new imports.
