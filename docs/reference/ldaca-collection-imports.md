# LDaCA collection structures and import profiles

The ONI adapter separates a document entity's `@id` from its containing `_crateId`.
Search hits can identify embedded entities that have no independently retrievable
RO-Crate. Fetch each containing crate once and retain the document entity as
`item_id`; fetch its file through that containing crate.

The ONI client keeps reqwest's bounded protocol-recovery defaults, including
reconnecting after a graceful HTTP/2 `GOAWAY` during long download batches.

The [native import contract](native-project-api.md#desktop-imports) owns request
fields, limits and atomic publication. Imports require accessible text.

## ICE-AUS and COOEE

The following public-metadata snapshot was inspected on 2026-10-25. Counts describe
the live portal snapshot, not fixed corpus-size invariants.

| Collection | Crate ID | RepositoryObject entities | Designated text documents |
| --- | --- | --- | --- |
| ICE-AUS | `arcp://name,hdl10.25949~24769173.v1` | 570 | 569 |
| COOEE | `arcp://name,hdl10.26180~23961609` | 1,354 | 1,354 |

Both collections embed their items and contextual metadata inside one root graph.
The extra ICE-AUS object is its PDF manuals, which have no selected text document.
ICE-AUS supplies indexable plain text plus original annotated files for many
items. COOEE supplies `ldac:mainText` with original metadata codes and a separate
plain-text `ldac:indexableText`. Preserve the curator's main-text preference;
imported COOEE text retains those codes. Do not strip source annotations.
COOEE's `fallback_encoding` is `windows-1252`: original files contain legacy
Western characters such as byte `A3` for `£` and `B0` for `°`, despite the portal
labelling them UTF-8. Use this fallback only when UTF-8 validation fails; preserve
valid UTF-8 unchanged.
Keep empty source documents as rows rather than deleting them.

File `ldac:annotationOf` can identify a bibliographic CreativeWork rather than the
document item. Item-level designated-text references therefore own document
identity and associated metadata. Once an item has designated text, its other
`hasPart`, main-text and indexable-text files do not become additional fallback
rows. Distinct items remain distinct even when they reference the same file.

Sources: [ICE-AUS metadata](https://data.ldaca.edu.au/api/object/meta?id=arcp%3A%2F%2Fname%2Chdl10.25949~24769173.v1),
[COOEE metadata](https://data.ldaca.edu.au/api/object/meta?id=arcp%3A%2F%2Fname%2Chdl10.26180~23961609),
and the [live ONI specification](https://data.ldaca.edu.au/api/openapi.json).

## Profile fields

The compiled JSON profiles under
[`wordflow-rs/configs/corpora/`](../../wordflow-rs/configs/corpora/) select explicit
`RepositoryObject.expand_props`. The backend joins these references in SQL.
References to Person/Speaker entities are also expanded automatically. Each
context field retains participant order and returns a scalar for one value or a
JSON array for multiple values; missing values do not remove document rows.

| Profile | Expanded context |
| --- | --- |
| ICE-AUS | Linguistic genre, communication mode, speakers and their available attributes |
| COOEE | Register, text type, location, linguistic genre, communication mode, citation, author and recipient |

Referenced people and speakers also retain the adapter's existing automatic
expansion. The inspected ICE-AUS graph includes an item with 11 speakers.
Language remains a source reference instead of expanding the external language
record's many aliases. COOEE dates, time periods, author/recipient attributes and
bibliographic source fields remain associated with the document item.

## Stored sources and joined output

New imports publish the following hidden sources and one visible View atomically.
All names are prefixed with the uniquely allocated collection name.

| Source | Content |
| --- | --- |
| `crates` Table | Complete RO-Crate JSON as retrieved from ONI, including `@context` |
| `entities` Table | Crate-scoped entity IDs and original JSON properties, including unselected entities |
| `relationships` Table | Crate-scoped source/target IDs, original property names and reference ordinals |
| `documents` Table | Selected file/item identity, containing crate and logical path |
| `texts` Table | Decoded plain-text files, one row per selected document, including empty text |
| `transcript_<id>` Tables | Selected CSVs with original headers and string values, including leading zeros; header-only CSVs retain their schema and zero rows |
| `source_<type>` Views | Metadata projected under original portal property names, backed by `entities` |
| `context` View | Contextual references aggregated per item before joining documents |
| Collection View | Live source joins, original transcript columns and readable metadata aliases |

The final View uses lowercase metadata aliases with namespace punctuation removed;
original transcript headers take precedence when names collide. Original JSON
remains authoritative for nested values, wrappers and metadata types. Metadata
projections expose strings/JSON strings; they do not infer dates or numbers.
Joins use containing crate plus entity ID to prevent cross-member matches when
members reuse local IDs. Multiple speakers never multiply transcript rows. Source
Tables remain inspectable through **Show Dependencies** and source edits affect
the joined View. No persisted graph edges or separate dependency history are added.

The original JSON and entity records are retained together for inspection; editing
one does not rewrite the other. The joined View reads entity records. Downloaded
text is decoded under the profile's encoding policy; this is not a byte-for-byte
archive of remote files. Nonselected media/files are described in metadata but
are not downloaded. Imports still require accessible text and never fall back to
metadata-only output. Existing projects are not rewritten.

The final document column is selected from actual string transcript headers:
`text`, `Speech`, `utterance` or `transcript` (case-insensitive, in that order).
Original spelling is retained. If multiple candidate headers exist, an additional
`document` column coalesces them in that order, retaining the original columns.
A suffix avoids collisions with an existing `document` column. Metadata aliases
are never used for this choice.

## Radio Talkback CSV policy

The public `ABCE1.csv` snapshot has `Person,Speech,events` headers and 488
utterances; 472 rows omit the trailing `events` cell. Its explicit profile sets
`allow_missing_csv_fields=true`, retaining omitted cells as NULL and distinguishing
them from present empty strings. Extra cells and duplicate headers still fail.
Other collection profiles keep strict field counts. `Speech` is selected as the
document column. Profiles also retain the item's identity through a supported
`hasPart` text fallback when its designated main format is unsupported and no
indexable text is specified (observed in AustLit).

## Verification

The earlier flattened importer was verified against full ICE-AUS (569 items) and
COOEE (1,354 items) on 2026-10-25, with no encoding replacements. That result is
not acceptance evidence for the new source-preserving publication path.
Regression tests for the new path cover source retention, original CSV headers and
leading zeros, empty text, multi-speaker cardinality, crate-scoped IDs, source
edits, dependency edges, repeated imports, project reopening and atomic rollback.

On 2026-10-25, the new publication path was verified with one live downloaded
selected file per collection and each file's complete containing metadata graph.
Each isolated saved project was reopened; output row counts, preserved entity
counts, document-column selection and dependency edges were checked.

| Collection | Sample output rows | Preserved metadata entities | Document column |
| --- | --- | --- | --- |
| ICE-AUS | 1 | 2,374 | `text` |
| La Trobe | 1 | 57 | `text` |
| Australian Corpus of English | 1 | 2,583 | `text` |
| COOEE | 1 | 8,078 | `text` |
| Farms to Freeways | 149 | 764 | `text` |
| Braided Channels | 1 | 36 | `text` |
| AustLit | 1 | 407 | `text` |
| Australian Radio Talkback | 488 | 595 | `Speech` |

These are representative publication/reopen checks, not full collection
reimports. Loopback API regression tests separately cover member discovery,
access tokens, inaccessible files, encoding reporting and atomic failure. No
existing user project or installed desktop bundle was changed for verification.

## Confirmation size

`POST /api/project/ldaca/size` accepts the same identifier and optional token as
import. It reads the root metadata and each distinct containing member crate
through the existing ONI discovery path, without fetching file payloads or writing
to the project. Each File entity contributes its numeric byte `contentSize` when
available (including numeric strings and JSON-LD value wrappers). Dataset-level
sizes are excluded to avoid counting aggregate sizes twice.

The response contains `known_bytes`, `file_count` and `missing_sizes`. Unknown or
invalid values are counted as missing rather than zero. The confirmation dialog
loads this on selection and caches it for the current collection and access token.
It displays a complete total, an “At least” subtotal, or unavailable; a failed
lookup still permits import. Closing the dialog aborts the client request.
The estimate covers all described files, including media or formats that the
current import does not select; it is not a DuckDB storage or RAM estimate.

## Import task download progress

The import task reports received raw file bytes and completed/total selected
files throughout each download batch. Byte totals use the selected documents'
`contentSize` values, not all collection media from the confirmation estimate.
If any selected size is missing, invalid or outside the supported integer range,
the downloaded count remains visible with “total size unknown”. Received bytes
are counted before text decoding or invalid-character replacement.

Member collections identify the current member and its position; download totals
are scoped to that member, avoiding an additional metadata prefetch. The progress
bar represents completed files in the current download stage, not completion of
the entire import. Conversion and database publication continue afterward.

Task messages update at most every 250 ms during a download, with an immediate
final file/byte count. Active task messages remain visible on collapsed task
cards. Existing cancellation and completed import-report behavior are preserved.
