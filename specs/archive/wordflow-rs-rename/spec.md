# Rename the native library to wordflow-rs

The user requested a clean rename on 22 October 2026. Rename the tracked library
directory and Cargo package to `wordflow-rs`, and its Rust crate to `wordflow_rs`.
Update native consumers, CXX headers, workspace profiles, packaging paths and
maintained documentation together. Preserve existing PDF work, project formats,
public HTTP contracts, model/cache behavior, upstream vendor bytes and historical
release records. No compatibility alias or remote publication is part of this change.

The independent `polars-text` adapter stays on its existing locked Git revision.
Its next core upgrade requires the consumer migration described in the
[adapter runbook](../../../docs/runbooks/polars-text-development.md#shared-native-core).
