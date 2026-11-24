# Application restriction audit

Audited the active native backend, ONI/RO-Crate SDK, standalone file library and
frontend request/control paths on 2026-10-25. Retired `archive/` code and historical
release notes are not current configuration. This audit distinguishes rejection
ceilings from chunking, explicit user choices and genuine tool constraints.

## Removed application ceilings

| Path | Removed restriction | Current behavior |
| --- | --- | --- |
| LDaCA import | 256 MiB total downloaded text | No application aggregate byte cap |
| ONI client | 8 MiB metadata and 16 MiB document defaults | No application response/file byte cap |
| ONI discovery | 10,000 documents/members and 500 catalogue entries | Continue pagination without a total-entry cap |
| ONI requests | Default 30-second total request deadline | No default total deadline; optional caller-selected timeout and cancellation |
| Local folder/ZIP import and server library listing | 100,000 visited files/entries | No application traversal-count cap |
| Project JSON requests | Axum's configurable 2 MiB default | Disabled consistently, including SQL and full stopword memberships |
| SQL console/results | Forced 50,000 rows and API maximum of 50,000 | Complete results by default; callers can explicitly supply a positive result limit |
| Stopwords and Concordance exclusions | 100,000 words/terms | Complete memberships and exclusion lists |
| Charts | 100,000 points/grid values, 1,000 groups and 5,000 Sankey links | Complete requested projections without application drawing budgets |
| Frequency cloud | UI maximum of 100 words and minimum of 10 | Any positive user-selected display count |
| Row/result/review APIs | Fixed page-size ceilings or whitelists | Any positive page size; UI defaults remain conventional |
| RO-Crate compatibility scalar expansion | Rejected the eleventh generated suffix | Retain all generated scalar-value columns |
| Language/quotation/ICU assets and dictionaries | 32 MiB asset/model, 64 MiB ICU and 160 MiB dictionary caps | No application download byte caps; checksum/format checks remain |
| Sample corpus and pinned-model download | Fixed overall download deadlines | No fixed payload-download deadline; cancellation remains where supported |

Raw file downloads still stream to disk. Text conversion buffers decoded text per
member; removing a policy limit does not make that conversion constant-memory.
RAM, disk, browser capacity, machine integer ranges and downstream library errors
remain real constraints. This change does not add unsupported formats: AusReddit
Parquet table import still requires its separate adapter/selection work.

Additional feature-level ceilings removed in the same audit:

- Group discovery's hidden SQL `LIMIT 51`, its 50-output UI cap and the native
  50-View/50-column-operation batch caps.
- Split's 50-column cap in the editor compiler, SQL function and UI.
- Codebooks' 200-code, 200-character code and 2,000-character description caps;
  analysis tab names' 200-character cap. Nonblank/unique-code validation remains.
- Concordance's 50-word context and 1,000-bin caps, Quotation's 2,000-word UI
  context cap, and Trends' three-grouping-column cap.

## Retained controls and their scope

- Pagination, Arrow/Parquet row groups, processing batches and concurrency settings
  organize work without rejecting a larger total dataset. UI previews/examples,
  automatic language detection samples and diagnostic excerpts are deliberately
  sampled presentations, not import or saved-data truncation.
- Explicit user selections remain: SQL LIMIT, optional API result limits, topic
  sampling, displayed top-N words and refinement filters. User-selected corpus
  sampling is distinct from an imposed maximum population.
- Tokenizer/model context windows and provider capability fields come from the
  selected tool/model. Format/library limits, including Excel worksheet bounds,
  remain the responsibility of those tools and are surfaced as errors.
- Gateway worker CPU, RAM, PID and active-worker quotas are explicitly supplied
  by deployment operators through `WORDFLOW_WORKER_*` and `WORDFLOW_MAX_WORKERS`.
  They are deployment policy, not hidden desktop import limits.
- Protocol/semantic validation remains: positive page sizes/concurrency, redirect
  protection and cross-origin credential isolation, access checks, path traversal
  rejection, column/type/constraint validation and pinned-asset checksums.
- Metadata/catalogue lookup deadlines, worker health probes, provider retry and
  concurrency policies, and diagnostic/example sampling remain operational
  controls. They do not impose a maximum imported file/corpus size. These are
  application choices, not intrinsic DuckDB capacity claims.

## Verification boundaries

Regression tests exercise metadata above 8 MiB, text above 16 MiB, discovery above
10,000 records, catalogue offsets/totals above 500, ZIP traversal above 100,000
entries, stopwords above 100,000 entries, projections above 100,000 points/intervals
and 1,000 groups, SQL result limits above 50,000 and JSON requests above 2 MiB.
Cancellation, explicit timeout selection, access isolation, malformed data and
actual database constraint failures remain covered. No multi-gigabyte public
collection was downloaded to validate policy removal.
