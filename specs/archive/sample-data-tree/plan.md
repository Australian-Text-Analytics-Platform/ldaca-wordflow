# Implementation

1. Replace Parquet-only sample execution with pinned streamed downloads and opaque
   runtime preparation ownership. Reuse the file importer, with stable archive
   member names so selective retries do not depend on batch size.
2. Extend Rust API metadata and preparation/README endpoints; regenerate contracts.
3. Build nested sample folders and README dialogs, reusing file selection, consent,
   import feedback and retries across desktop and web.
4. Test format parity, source validation, offline portability, partial imports,
   cleanup and retries; verify layouts and isolated native release behavior.
5. Update canonical API, ownership and user documentation and run required checks.
