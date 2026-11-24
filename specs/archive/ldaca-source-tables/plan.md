# Implementation

1. Stage original CSV/plain-text tables and RO-Crate metadata, without flattening.
2. Publish hidden sources and a joined SQL View in one project transaction.
3. Aggregate configured contextual references before joining document rows and
   allocate readable aliases without replacing original CSV headers.
4. Verify dependencies, source edits, reopening, repeated imports and rollback.
5. Update the canonical import contract and bundled user documentation.
