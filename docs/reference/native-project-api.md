# Native Project API

Rust serialization types and annotated handlers own these routes. The
[generated OpenAPI document](../../backend/openapi.json) is the exact wire reference. See [lifecycle](native-backend.md) for listeners, readiness and
host ownership, and [project semantics](../domain/native-projects.md) for graph
and persistence behavior.

## Project Lifecycle

| Method and path | Request | Success |
|---|---|---|
| `GET /api/project` | None | `{"project": null}` or a project descriptor |
| `POST /api/project/create` | Optional `path`; `{}` creates Untitled | 201 project descriptor |
| `POST /api/project/open` | `{"path":"/absolute/example.wfpj"}` | 200 project descriptor |
| `POST /api/project/save` | Optional `path`; `{}` checkpoints a named project | 200 project descriptor |
| `POST /api/project/close` | `{}` | 204, including concurrent/repeated closes |

A descriptor contains `path` (null for Untitled), `title`, and
`schema_version` (1, 2 or 3), optional `size` (database plus WAL bytes on disk), and
optional `modified` (latest database or WAL modification time in Unix seconds).
Reading this metadata does not checkpoint the database. Unsaved projects expose
working file metadata while keeping their temporary path private. The title comes
from the filename or is Untitled. No UUID, name, or path is persisted in metadata.
There is no unsaved-changes flag;
successful operations commit immediately. Every Untitled close prompts for a
permanent destination, including an untouched project.
Create refuses an existing destination. Open requires an existing supported
Wordflow database. Create/open bind an unbound runtime once. Closing retires it;
opening another file requires another runtime. Save with a path atomically
publishes at that destination, honoring native Replace approval, and retains
the same runtime and backend URL. Another window or external DuckDB owner must
close the destination first; replacement failure leaves the source usable. Older formats are rejected without migration.

## Server project lifecycle

The standalone host captures requests under `/project/{project_id}` and blocks
shared native create/open/save/close routes there. Its registry owns:

| Method and path | Request | Result |
| --- | --- | --- |
| `POST /api/server/project` | `name` or null | Open/reuse a library file or immediately create permanent `Untitled-X.wfpj` |
| `POST /api/server/project/rename` | `project_id`, `name` including `.wfpj` | Rename an idle project, preserving its session ID |
| `POST /api/server/project/duplicate` | `project_id` | A permanent uniquely named `_copy.wfpj` file, without switching sessions |
| `POST /api/server/project/close` | `project_id`, optional `interrupt` | Close the shared runtime and retain its permanent file |
| `GET /api/server/project/{id}/download` | None | Checkpointed project snapshot |

`GET /api/server/events?project_id={id}` combines registry/preference events with
the selected session's unchanged named native events. Omitting the optional ID
streams only registry/preferences. The browser keeps one shared connection for
these subscribers; HTTP and Query still own state.

New names trim outer whitespace and reject case-insensitive library collisions.
Rename rejects active work and Table-edit sessions; failures keep the original
name and usable database. The server Save route and temporary-project discard
prompt are removed. Desktop lifecycle behavior remains host-owned.

## Expression parsing

`POST /api/project/expressions/parse` accepts `{"expression":"lower(\"text\")"}`.
It uses an ordinary read-operation connection and read-only transaction, including
while the table editor owns write protection. DuckDB parses one SELECT expression;
no supplied expression is bound or executed. Lists of expressions, aliases,
outer clauses and scripts are rejected through the structured error envelope.

The JSON response is a recursive syntax DTO. Every node includes faithful `sql`
and a `kind`: `column` (`names`), `literal` (`literal_type`, string `value`),
`function` (`name`, `children`, `distinct`, `window`), `operator` (`name`, `children`),
`cast` (`target`, `child`, `try_cast`), `scalar_query` (`source`, `child`), or `sql`
for an opaque fragment. Only a plain scalar SELECT from one relation exposes
`scalar_query`; other subqueries remain opaque. Only an unpartitioned, unordered
`OVER ()` exposes a window function. The internal DuckDB AST is never public.

Literal text and canonical SQL retain large-integer and decimal precision. Explicit
casts and unknown function variants remain available through faithful SQL.
Frontend catalogue recognition controls visual editing; Rust contains no Build
operation catalogue. This interface changes neither project data nor project format.

## SQL

`POST /api/project/sql` accepts:

```json
{
  "statements": [
    {"sql": "CREATE TABLE data.documents AS SELECT * FROM read_csv(?)", "parameters": ["/absolute/input.csv"]},
    {"sql": "SELECT * FROM data.documents LIMIT 100", "parameters": []}
  ]
}
```

Alternatively, pass `script: "SELECT ...; SELECT ...;"` instead of `statements`.
Exactly one representation is required. The backend lexer splits raw scripts,
preserving quoted strings, dollar quoting and comments, and validates the whole
batch before preparing anything. There is no frontend semicolon splitting.

Optional `task_label` opts a request into native task tracking. The HTTP boundary
consumes this label; it does not change SQL execution. The console supplies it for
Default runs only. Ordinary SQL calls, including previews and cell persistence,
remain untracked when it is omitted.

`mode` controls access and defaults to `execute`:

| Mode | Transaction and input |
| --- | --- |
| `execute` | Normal transaction when mutation permission is available; read-only while editor protection is pending or held. Complete batches are allowed. |
| `read` | Always read-only; complete batches and request-local setup are allowed. |
| `preview` | Always read-only; exactly one complete query accepted by DuckDB's parsed-query machinery. |

The permission is acquired atomically and held through execution and cleanup.
No statement-effect classification, permission upgrade or retry occurs. DuckDB
rejects persistent writes and sequence changes in read-only transactions, while
allowing supported temporary objects and file exports. Read-only access is not a
filesystem sandbox. Invalid or incomplete Preview syntax returns `not_previewable`;
execution errors keep the regular structured SQL error. Every transaction is
released after failure or interruption.

Optional positive `max_rows` caps returned Arrow rows only when explicitly requested.
There is no application upper ceiling; the SQL console does not supply a default cap. For `mode: preview`,
the validated query is wrapped with DuckDB LIMIT `max_rows + 1` to detect truncation.
Parameters and Arrow types are preserved. Live preview may skip errors in unvisited
rows; aggregates and sorting can still require substantial work.

For `execute` and `read`, all statements and streamed batches finish before commit.
Fallible batch fetching detects late errors and checks cancellation between batches;
the display cap never limits mutation effects or hides late Default execution errors. Without a limit, existing callers receive their
full result. Arrow responses include `X-Wordflow-Statements-Completed` and
`X-Wordflow-Result-Truncated` (`true`/`false`), exposed to allowed browser origins.

Each entry contains one complete statement. `parameters` defaults to `[]` and
accepts JSON scalar values. Pass JSON, decimal/large-integer text, UUIDs, dates,
and encoded binary as strings with explicit SQL casts or decoding functions.
For example `from_hex(?)` accepts a bound hexadecimal string for a BLOB.

A batch commits once or rolls back. The final statement's result is an Arrow
IPC stream (`application/vnd.apache.arrow.stream`) by default. Set `response`
to `"command"` for `{ "statements_completed": N }`, or `"arrow"` explicitly for IPC.
Completion counts statements, not affected rows. Earlier query results are discarded. Statements are
executed once; the backend does not probe by executing and retrying another API.
Physical Arrow types and nulls are preserved. Explicit semantic descriptors are
available through `wordflow.arrow_metadata`; arbitrary SQL does not infer or
reattach those descriptors to computed columns.

The connection's default schema is `data`. `SET VARIABLE`,
`RESET VARIABLE`, explicit `SET SESSION` / `RESET SESSION`, and `USE` are allowed
within any SQL mode that accepts the supplied statements. Each request receives a fresh connection; later
requests retain neither variables nor session settings. DuckDB rejects settings
that cannot be session-local. Transaction control, PREPARE/EXECUTE, global or
unqualified configuration changes, ATTACH/DETACH, INSTALL/LOAD and PRAGMA remain
reserved for runtime ownership. Each batch entry is validated before preparation because
the DuckDB Rust client can execute intermediate statements during prepare.
Database atomicity does not turn SQL file exports into transactional filesystem
operations. No automatic graph registration or metadata repair follows raw SQL.
Application-driven column changes and View creation use the concrete operations
below so metadata policy lives in Rust. The preprocessing controller still uses
read-only SQL for paginated previews; those create no objects or metadata.

## Application mutations

`POST /api/project/views` accepts `name`, a single SELECT `sql`, `mappings`
(`[{source, column, output}]`, with registered source names), and optional
`computed_columns`. It creates a new View, registers it and applies mapped metadata
in one transaction. It returns `200 {"table_name":"name"}`. Existing names fail;
no logical edge rows are inferred or written.

`POST /api/project/nodes/{table_name}/columns` and
`POST /api/project/objects/{schema}/{table_name}/columns` accept a tagged operation
and return 204:

| Operation | Fields |
| --- | --- |
| `cast` | `column`, `target`, optional `format` |
| `rename` | `column`, `name` |
| `delete` | `column` |
| `transform` | `column`, one SQL `expression` |
| `transform_many` | a nonempty `columns` list, each with `column`, `expression` and `replace` |
| `delete_many` | nonempty `columns` list, retaining at least one column |

A cast target is a shortcut (`string`, `categorical`, `integer`, `float`,
`datetime`) or `{"sqlType":"DECIMAL(18,4)"}`. Rust parses an ordinary
`CAST(NULL AS input)` and uses DuckDB-rendered type syntax. Parameters, nested
and named types are accepted; extra expressions/statements are rejected.
The datetime shortcut first captures up to 200 rows of the selected column in
its transaction. With no `format`, it tests the direct TIMESTAMP cast, then only
on failure generates rule-based format candidates and validates them against the
same sample. NULLs are ignored; blanks are not. Ambiguous or unsupported layouts
return `datetime_format_required` without mutation. The frontend then requests
an explicit format. Manual formats bypass inference; the mutation owner validates them against the
complete source. Before any conversion commits, the native mutation owner
validates the complete source for Tables and Views. A failed conversion reports
the original DuckDB diagnostic, invalid-value count and up to five examples;
the source type, values, metadata and View definition remain unchanged. The
responsible form retains the editable draft and original diagnostic with Details.
Successful direct casts retain their native behavior. Parsed formats retain
DuckDB's output type, including TIMESTAMPTZ for timezone-aware formats.
View casts add ordinary SQL layers after validation; other View edits remain
lazy and schema-only. Table casts use atomic ALTER COLUMN conversion. Other cast
targets do not use datetime inference.
Transform adds a missing VARCHAR
column to a Table or adds a View expression, replacing an existing column when
its name matches. Table assignment rules remain DuckDB's responsibility.

Multi-column transforms bind every expression against the original schema before
changing anything. Newly added Table columns use inferred native SQL types, preserving
decimal and nested precision; existing-column assignment keeps DuckDB constraints.
Direct column projections preserve nested Arrow annotations. Multi-column View edits
add one Undo layer; multi-column deletion is atomic for both Tables and Views.

All operations resolve canonical catalogue names in the transaction. Metadata
preservation/cleanup and saved column-reference reconciliation commit with the
change. View edits wrap the previous definition and retain query-layer Undo.
They preserve normal editor protection, cancellation, conflict errors and
commit-driven refresh; they do not create task summaries.

## Atomic View batches

`POST /api/project/views/batch` accepts `{"views":[<CreateView>, ...]}` with a nonempty output list. It reuses the single-View owner for SQL validation, exact names, registration
and column mappings. One transaction creates all outputs or none and publishes one
committed change. The response is the ordered array of confirmed names. This is used
by Group and Deduplicate; there is no partially committed frontend creation loop.

## Native SQL text helpers

These functions are available on project connections, including reopened saved Views.
They return NULL for missing source text and expose ordinary DuckDB scalar signatures.

| Function | Result |
| --- | --- |
| `wordflow_replace(text, pattern, replacement, regex, whole_word, case_sensitive, first)` | Text with literal or regex replacement |
| `wordflow_matches(text, pattern, regex, whole_word, case_sensitive)` | List of matched text |
| `wordflow_split(text, delimiters_json, parts, from_right)` | at least two text parts with NULL padding |
| `wordflow_clean_xml(text)` | Parsed XML text, or unchanged malformed input |
| `wordflow_xml_valid(text)` | Whether XML parsing succeeded |
| `wordflow_title_case(text)` | Apostrophe-aware title case |
| `wordflow_word_count(text)` | Unicode word count |

Whole-word rules apply to literal matching. Regex controls its own boundaries and
capture groups. Split delimiters are nonempty literal strings encoded as a JSON array;
longer delimiters match first and the unsplit remainder is preserved. XML does not
resolve external resources. These helpers add no expression DSL or request-time service.

## Stopword membership

A stopword reference is `{"source":{"schema":"data","name":"words"},"column":"word"}`.

| Method and path | Request | Success |
| --- | --- | --- |
| `POST /api/project/stopwords/read` | Stopword reference | 200 normalized `string[]` in source occurrence order |
| `POST /api/project/stopwords/prepare` | `selected` reference or null, `inputs` reference array | 200 writable reference |
| `POST /api/project/stopwords/save` | `selected` reference, `before` and `after` string arrays, optional `sort` boolean | 204 |

Read shares normalization with Frequency projections and exports, without an
application word-count cap. It accepts Tables and Views and runs read-only. Prepare returns an
existing Table, copies the selected View column, or creates an empty `word VARCHAR`
Table. New tables, names, registration and captured logical parents commit together.
Save requires a Table. Project JSON endpoints disable Axum's configurable body-size
cap. Rust computes membership changes, preserves unchanged cell
values and unrelated columns, and supplies only the selected column for inserts.
Removal deletes single-column rows or sets matching multi-column cells to NULL.
Types/defaults/constraints are enforced atomically;
failure leaves data unchanged and the caller retains unsubmitted input. Live additions send an empty `before` and just the new words in `after`; removals send just the removed words in `before`. `sort: true` reorders complete rows by normalized word, retaining the existing Table and its constraints/defaults. Sorting shares the membership transaction and rolls back on any failure. There is no stopword
snapshot or second persistent store.

## Data Block Operations

| Method and path | Request | Success |
|---|---|---|
| `GET /api/project/graph` | Optional `mode=logical` (default) or `mode=dependencies` | Metadata-only graph, described below |
| `GET /api/project/nodes/{table_name}/schema` | None | Empty Arrow IPC with authoritative fields and semantic metadata |
| `POST /api/project/nodes/{table_name}/page` | `page`, `page_size`, optional `sorting` | Enriched Arrow IPC with one lookahead row |
| `POST /api/project/nodes/{table_name}/edit` | `{"sql":"SELECT x::VARCHAR AS x FROM __wf_current"}` | 204 |
| `GET /api/project/nodes/{table_name}/definition` | None | 200 `{"sql":"<current SELECT>"}` for a View |
| `POST /api/project/nodes/{table_name}/definition` | `{"sql":"<complete SELECT>"}` | 204 |
| `POST /api/project/nodes/{table_name}/rename` | `{"name":"new_table_name"}` | 200 `{"table_name":"new_table_name"}` |
| `POST /api/project/nodes/{table_name}/clone` | `{}` | 200 `{"table_name":"source_cpy_1"}` |
| `POST /api/project/nodes/{table_name}/export` | `{"format":"csv"}` | 200 full-object bytes |
| `POST /api/project/nodes/{table_name}/undo` | `{}` | 204 |
| `POST /api/project/nodes/{table_name}/replace-source` | `{"old_source_name":"<table_name>","new_source_name":"<table_name>"}` | 204 |
| `POST /api/project/nodes/{table_name}/materialize` | `{}` | 204, also for an existing table |

Graph nodes expose registration fields from `wordflow.nodes`, `kind` (table/view/missing),
`column_count` (catalogue count, or null when unavailable), `can_undo`, and an optional
structured `diagnostic`. Graph loading never executes row counts or stored View
definitions. Unavailable registered objects retain their cards and diagnostics. Edges
contain `source_name`, `target_name`, and `dependency`: true for a live direct view
reference and false for a stored virtual relationship. The response is the union
of both sets, with visible endpoints only. Duplicate pairs appear once with
`dependency: true`; stored virtual rows are not deleted. SQL references come from
parsed View definitions, including relationships absent from `wordflow.edges`.
Existing edge rows remain valid virtual relationships without migration.

With `mode=dependencies`, the response has `nodes` containing `object: {schema, name}`,
`kind`, `column_count`, `registered`, `visible`, `color`, `can_undo` and optional
`diagnostic`. Edges contain `source` and `target`, each a `{schema, name}` reference.
The catalogue includes persistent Tables and Views in the current database's user
schemas, including hidden registrations and unregistered objects. System objects
and the `wordflow` metadata schema are excluded. Registrations whose SQL object was
removed remain as `missing` nodes with their original diagnostic, so deletion can
clean up their metadata. Direct View references are
resolved against catalogue names using DuckDB's ASCII-insensitive identifier rules,
the View's own schema, the default schema and the managed connection search path.
CTEs shadow unqualified relation names. Repeated references produce one edge;
missing sources produce diagnostics without guessing an object in another schema.
Inspection runs in one read-only transaction without evaluating Views or contacting
remote sources. It does not expand macros, dynamic table functions or external files.

Materialize captures direct registered sources as virtual parent links in its
existing transaction before replacing a registered View with a Table. Failed
materialization rolls back both the object and lineage. Source replacement and
ordinary View creation do not synchronize `wordflow.edges` with SQL.

Catalogue objects expose the same operations under
`/api/project/objects/{schema}/{name}/`: `schema` (GET), `page`, `columns`, `edit`, `definition`
(GET/POST), `rename`, `clone`, `export`, `undo`, `materialize`, `delete`, and
`cell-edit` (POST). Request and response bodies match their Data Block counterparts.
`POST /api/project/objects/{schema}/{name}/replace-source` returns 204 and accepts
`{"old_source":{"schema":"first","name":"source"},"new_source":{"schema":"second","name":"replacement"}}`.
It shares the registered-node implementation, replacing every direct reference to
that source in the target View. A stale source or invalid binding fails the
transaction. Preparing the rewritten View before commit rejects cycles without
executing its rows. Virtual links remain unchanged.

Logical links use parameterized `POST /api/project/sql` to insert registered
source/target names into `wordflow.edges`. Duplicate pairs are ignored; missing
registrations and self-links fail database constraints. Only graph metadata is
refreshed after adding a logical link.

Path components are independently URL encoded. Both routes share the Rust mutation,
transaction, editor and task implementations. The catalogue resolves object identity;
only registered objects in `data` receive registration/metadata reconciliation.
An object-route Clone creates a plain object in the same schema using the copy-name
convention, without registration, preferences or virtual links. Viewing, editing and
exporting never register objects. The single-object Delete route is non-cascading. Editor sessions return
`schema` alongside `table_name`, retaining that target through Save/Cancel. Native
`save_node_export` accepts optional `schema` to address the same object directly.

The graph endpoint returns catalogue column counts without scanning rows. Expanded
cards separately request exact `count(*)` through read-mode SQL, displaying
`Rows & Columns: N × M`. Counts share a window QueryClient cache keyed by backend,
schema and relation, so logical and dependency projections reuse a result.
Counts have no time expiry, background polling, focus/reconnect refetch, automatic
failure retry or garbage-collection timeout. Object-scoped changes (including
upstream-dependent objects) and broad project invalidation refresh counts;
graph-only metadata changes do not. Compact cards do not initiate counts. Loading
and failed/missing counts remain explicit, never fabricated as zero. Remote data
changes outside project notifications require a project reload to refresh the
cache. No row-count endpoint or hover count request is introduced.
Data View uses lookahead pagination; the editor owns its snapshot count.
Schema and page reads resolve the node, query data and attach column metadata
in one read-only transaction. Pages are 1-indexed, with positive sizes. Sorting
entries contain `column` and `descending`; identifiers are quoted by the backend.
The page contains at most `page_size + 1` rows. These reads remain available
during table editing. Their Arrow output is committed before transport begins.

Edit also accepts optional `before` and `after` arrays with the same complete
SQL statement and positional-parameter shape as SQL batches. All accompanying
statements and the view edit share one transaction. Standard frontend column
actions use the typed column-change operation instead.

Local imports register a hidden raw Table and a visible View over it. LDaCA
imports preserve hidden transcript and metadata sources with a joined visible
View. Both use SQL-derived dependencies without writing virtual edge rows;
returned table names identify the visible Views.
Sample imports offer remote Views or embedded Tables. Registered Clone copies incoming virtual links; its SQL dependencies are inspected.

### Export utility

| Route | Request | Response |
|---|---|---|
| `POST /api/project/exports/inspect` | Export request below | Catalogue-only `objects` actions/classifications, metadata `summary` counts and structured `blockers` |
| `POST /api/project/exports` | Same captured request | File bytes, Content-Disposition and accepted task header |

Requests are tagged by `kind`:

- `{"kind":"files","objects":[{"schema":"data","name":"documents"}],"format":"csv"}`
- `{"kind":"selected_project","objects":[{"schema":"data","name":"documents"}]}`
- `{"kind":"complete_project"}`

Selections are ordered, nonempty and duplicate-free. Explicit user-schema
objects need no registration; private Wordflow relations cannot be selected as
ordinary data objects. Inspection reports `copy_table`, `preserve_view`,
`materialize_view` or `write_file`, with reasons and dependency blockers.
Execution revalidates the catalogue. It returns one data file, one multi-object
ZIP or a schema-1 `.wfpj`. The UTF-8 filename is carried in the exposed
`Content-Disposition` header. No partial archive is returned after failure.
The existing per-node/per-object export routes delegate to this service.
Tauri `save_export` accepts the same `request`, shows the native chooser and
returns a saved path or null on chooser cancellation; it transfers no file Blob
through the frontend. See [snapshot and portability rules](../architecture/backend/native-exports.md).

Export formats are `csv`, `xlsx`, `json` (array) and `parquet`. Exports include
all committed rows regardless of UI pagination. CSV includes a UTF-8 BOM and
encodes nested cells as JSON. Excel uses one `Data` worksheet, rejects more than
16,384 columns or 1,048,575 data rows, and uses Excel numeric precision and UTC
for timezone-aware timestamps. Internal query/page transport remains Arrow.


Edit accepts Views only. The column-change operation resolves Table/View kind and
uses native ALTER TABLE or wrapped View SQL accordingly. No automatic Table-to-View
conversion occurs. Both paths keep metadata changes in the same transaction.

Edit requires a SELECT with the sole outer FROM reference `__wf_current`.
Unqualified column expressions and `__wf_current.column` are accepted. The
reserved `__wf_previous` alias marks generated wrappers; clients must not forge
it in direct SQL. Undo stops at the original query, even when that query itself
contains subqueries. Redo has no endpoint. Column-change and View-creation
operations reuse these query-layer helpers.

The catalogue is authoritative: direct SQL replacement of a view is reflected
by the next helper operation. Source replacement changes all bindings to the
selected old source in the target, including repeated join inputs. It does not
replace that source in other consumers. SQL-only changes do not restore or
infer independent column or presentation metadata.

The definition endpoints power **More → Edit SQL Definition** in the shared
node menus. GET reads the current catalogue and preserves explicit view column
aliases in the returned SELECT. POST accepts exactly one SELECT and atomically
replaces that View's definition, keeping its name, registration, and logical
edges. Tables do not support these endpoints. Invalid SQL leaves the previous
definition committed. This replacement does not add an Undo layer or repair
column metadata or downstream Views. Existing generated query layers can still
be undone if they remain in the saved definition. Cancel in the editor writes
nothing. Tables expose More → Edit Table instead.

## Table Cell Editing

| Method and path | Request | Success |
|---|---|---|
| `POST /api/project/nodes/{table_name}/cell-edit` | `{}` | Session descriptor |
| `POST /api/project/cell-edits/{session_id}/page` | `page`, `page_size`, optional `sorting` | Arrow IPC stream |
| `POST /api/project/cell-edits/{session_id}/save` | `changes`, optional `deletions` and `insertions` (below) | `{"saved":true}` |
| `POST /api/project/cell-edits/{session_id}/cancel` | `{}` | `{"saved":false}` |

The descriptor contains `session_id`, the canonical `table_name`, `row_count`, and `columns`
with `name`, DuckDB `data_type`, `editable` and `identifier`. It also includes a
runtime-local `mutation_stamp`. Each session owns a frozen reader; independent
Tables may have separate sessions in the same runtime. `row_count` is counted once in that snapshot and enables exact page
bounds, including the last page. Draft additions and deletions do not change it.
Session identifiers and row references expire when it finishes.
Pages are 1-indexed; sizes are positive. Sorting entries contain `column` and
`descending`; `rowid ASC` breaks ties. Results include at most one lookahead row.

The Arrow schema retains original physical types and registered semantic
metadata. Schema metadata `wordflow:cell-edit` contains JSON with `column_count`,
a `row_ref` field index, and `values` mapping editable column names to canonical
text field indices. Transport fields follow the original columns and must not
be displayed or exposed as Data Block columns. They are query projections, not
database columns. Row references are strings; scalar editing values are exact
DuckDB text or NULL, avoiding JS numeric and timestamp rounding.

Save accepts the following draft. Scalar values are lossless text or explicit NULL:

```json
{
  "changes": [{"row_ref":"0","column":"text","value":"edited"}],
  "deletions": ["1"],
  "insertions": [{"values":{"text":"new row","amount":null}}]
}
```

Deleted row references must be unique and cannot also appear in `changes`.
Insertion keys must name editable columns or the identifying column. An explicit
identifying column requires a non-NULL, unique value on every inserted row. Values undergo the same strict casts
as cell changes; omitted columns use DuckDB defaults. An empty `values` object
uses `INSERT DEFAULT VALUES`. Inserts carry no row reference or saved position.

Save validates all columns and existing-row references against the snapshot
before writing. It deletes rows, updates each changed row once, then inserts
new rows in one transaction. Successful changes commit immediately.
Failed writes roll back and retain the session for retry. Repeated
successful Save or Cancel calls return the same completion while that outcome is
among the runtime's latest 100 editor completions. These endpoints do not change generic SQL transaction boundaries.

While editor protection is pending or held, mutations to that Table and project
Save/Save As return `editing_active` (409). Unrelated Table operations, new imports,
settings and independent analyses remain available. SQL `execute` acquires
read-only permission while any editor is active; DuckDB rejects persistent writes.
Dedicated reads and SQL `read`/`preview` remain available. Ended sessions return
`editing_closed` (409); an obsolete source precondition returns `editing_stale`
(409). Runtime/webview teardown releases readers, including pending startup. An
accepted Save finishes before cleanup releases its resources. Failed Save retains
the snapshot and its protection.

## Errors and Limits

Application errors use `{"error":{"code":"...","message":"..."}}`.
DuckDB failures retain their diagnostic in `sql_error` (400). Invalid batches
and unsupported formats return 400; closed/busy projects and unavailable
undo return 409; missing registrations return 404; shutdown returns 503.
Malformed JSON, content-type and body-size rejections use the same error envelope.
SQL failures may include a zero-based `statement_index`. Project JSON endpoints have no application body-size cap.

Each operation gets an independent connection to the same embedded database.
Reads and writes may overlap; DuckDB conflicts use the normal structured error
envelope and are never automatically retried. Arrow and export output is written to a temporary file,
committed before a successful response, then streamed. Temporary output is
removed after completion or disconnect.
Transformed previews use caller SQL for pagination; registered node pages use
the concrete page endpoint. Engine expression limits and JSON parser
limits can reject deep query nesting; there is no compaction or hidden history
fallback. Dynamic table-function SQL is not interpreted as a static relation
binding by graph inspection or source replacement. Use explicit table/view
references for reusable pipelines.

## Desktop Imports

`GET /api/project/ldaca/credential` returns whether a Portal token is saved.
`PUT /api/project/ldaca/credential` stores or removes it (`{token: null}` removes).
Both return only `{saved}`. Portal operations use an explicit window token
when supplied and otherwise resolve the saved token inside the host.

`POST /api/project/ldaca/search` accepts `method` (`keyword` or `identifier`),
`query`, and optional session `token`. It returns up to 25 normalized Oni `items`.
`POST /api/project/ldaca/browse` accepts optional `token` and `offset` (default 0).
It fetches one ONI page of five top-level collections and returns `{items, total}`,
with access information and title sorting within the page. The catalogue has no application total-entry cap. Previous and Next fetch pages on demand; a later-page
failure does not discard cached earlier pages. The frontend searches both
keyword and identifier routes for the same query and deduplicates records by ID.
Collection cards open a confirmation dialog. Confirming imports accessible text
with its source metadata; cancelling or dismissing the dialog makes no import
request. Restricted cards require an access token. Source links and Details remain separate actions.
`POST /api/project/ldaca/import` accepts `identifier` and optional `token`. It
returns `table_names` and `replaced_paths` after embedding the selected corpus.
Items without accessible text fail explicitly; imports never publish metadata
as a substitute for text.
Collection members are discovered by the portal's root membership index. The
client deduplicates containing `_crateId` values rather than treating embedded
entity IDs as separate crates, without an application document/member-count cap. Metadata requests do
not recursively resolve additional crates. Each item prefers `ldac:mainText`, then
`ldac:indexableText`, then plain-text fallback. Alternate files belonging to an
item with designated text are excluded from fallback selection. Designated transcript CSVs retain
one row per utterance with original fields as text and joined speaker/item
metadata. Original CSV names win collisions; generated metadata names receive
unique suffixes. Radio Talkback's explicit profile permits omitted trailing CSV
cells as NULL; extra cells still fail. Other profiles use strict field counts.
Duplicate headers/malformed records fail atomically, and explicit
access-denied files are not fetched. Each member is staged and the combined
output commits once; any member failure leaves no partial Data Blocks.
LDaCA publication preserves retrieved RO-Crate JSON, crate-scoped entity records,
ordered relationships and selected source transcripts as hidden Tables, with
metadata/context Views and a visible joined collection View. Friendly metadata
aliases apply only to the final View. Referenced Person/Speaker fields and
profile-selected relationships are aggregated before joining, without multiplying
utterances. The first available string transcript column named `text`, `Speech`,
`utterance` or `transcript` (case-insensitive, in that order) becomes the visible
Data Block's document column. With multiple candidate headers, a combined
`document` column coalesces their values in that order without dropping the
original columns. The collection title proposes the output name.
See [collection structures and profiles](ldaca-collection-imports.md).

Local file selection uses `POST /api/project/import/inspect` and then
`POST /api/project/import/files`. Both accept `paths`, optional `root` and optional
`selected` entries (`path` and nullable `sheet`). Execution additionally accepts
`cloud_upload_acknowledged`, default false, required before any selected PDF uploads.
Inspection never uploads. Inspection returns `files`
with relative paths, formats and workbook sheets, `text_name`, `collection` and
`skipped` path/reason entries. Execution revalidates selections and returns
`table_names` and `skipped`. Inspection owns a cancellable `Prepare data import`
task, registered before reading files or unpacking archives. Execution owns a
separate import task. Global request, path and selection validation precede writes.
Each file, worksheet, selected sample dataset or supplied SQL source commits independently.
Combined text outputs and LDaCA collections remain atomic units. Discovery failures
belong to their input item and do not discard unrelated valid selections.
Both responses carry `x-wordflow-task-id`, including accepted task failures.

The browser host exposes `POST /api/server/import/inspect` and
`POST /api/server/import` with `project_id`, server-relative `names`, optional
`selected` and `cloud_upload_acknowledged`. Both delegate to this planner.
`PUT /api/server/files/{library}/{name}?reject_conflicts=true` returns HTTP 409
with error code `file_exists` if publication encounters an existing destination.
Omitting the query retains numeric suffix allocation. Folder creation through
`POST /api/server/files/folder` also returns `file_exists` on collision. Data
Loader uses rejection to request another name, including after a publication
race; the Project & Data manager retains its existing upload defaults.

Supported table formats are PDF, CSV/TSV, JSON/JSONL/NDJSON, Parquet, Avro,
Arrow/IPC/Feather, XLSX/XLS/XLSM/XLSB/ODS. Workbook outputs use `file_sheet` names;
all sheets are selected by default. Text extensions are `txt`, `text`, `md`,
`rst` and `log`. Text files combine into one Data Block with `file_path`,
`base_name`, `extension` and `document`, in relative-path order. One whole file
forms one row. Mixed folders and ZIPs also import each table separately.
Hidden paths, `__MACOSX` and links are ignored. Nested ZIPs and unsupported files
are reported as skipped; invalid UTF-8 text is skipped and reported. Traversal
has no application file-count or byte/storage cap. Empty supported
selections fail; malformed outputs roll back only their own unit.
Overlapping paths are deduplicated. Native one-folder/ZIP text outputs use its
name; server folders use `folder_selection` and file selections `selected_files`.
Temporary preparation is removed after success, failure or cancellation. Arrow
extension annotations are mapped to DuckDB's resulting nested field names.

The existing `POST /api/project/import` SQL interface remains available with
`sources`: objects containing `table_name`, a SELECT `sql`, and optional
`parameters`. It allocates unique names and publishes each supplied source independently.
`POST /api/project/nodes/{table_name}/delete` removes the registered
object and its associated edges/column metadata/tokenizer preferences atomically; the desktop
exposes this operation through node menus and batch deletion.

Import responses additionally contain `report.items`: source identity, nullable
worksheet, outcome (`imported`, `failed`, `skipped`, `not_started`), created
`table_names` and nullable structured `error`. Existing `table_names`, `skipped`
and server `replaced_paths` fields remain. A batch with any successful output
returns success; all-failed and cancelled tasks keep their existing states and
retain their report in the runtime task summary. Cancellation retains committed
outputs. There is no automatic retry, durable ledger or restart recovery.

### PDF imports and originals

Each selected PDF uploads sequentially to the PaddleOCR asynchronous jobs API
using `PaddleOCR-VL-1.6`. Task-owned snapshots supply both uploaded and embedded
bytes. Downloads and normalization finish outside database write leases. No
local size/page limit or automatic splitting prevents submission. Every successful
layout block becomes a row, including empty content and all block types.
Incomplete page coverage or invalid block geometry fails the whole PDF.

PDF rows expose unchanged `document` content, provider `block_id`, `block_label`,
nullable `block_order`, nullable `group_id`, and one-based physical `page` as
regular columns. `location` is a STRUCT containing `file_id`, an opaque `page_id`, provider
`width`/`height`, `bbox` and nullable `polygon`. File path/name/extension columns
are omitted. The preferred document column is `document`; rows retain provider
response order independently of nullable reading-order values.

The location STRUCT carries `org.ldaca.wordflow.pdf_location.v1`; the page integer
carries `org.ldaca.wordflow.pdf_page.v1`. A stable opaque page ID is generated for
each physical page during import. Page annotation payloads carry a `pdf_pages`
map from these IDs to one-based physical numbers; location payloads carry
`source_files` for ownership. Mapped stacks union sources and page maps, rejecting
conflicting numbers for the same ID. Viewing requires valid location geometry
and a positive annotated page whose value matches the location's page reference.
This prevents mismatched rows from a self-join or a changed page value from
highlighting another page. Conflicting page annotations disable the pair.
Renames, clones, nesting and materialization preserve references without relying
on names. Removing or
replacing either semantic field removes that pair's viewing capability. Location
ownership retains the embedded PDF even if its page field is removed.
Existing `org.ldaca.wordflow.pdf_source.v1` STRUCTs, with an embedded `page`, remain
readable and retain ownership. Existing tables are not rewritten or assigned
missing provider metadata. SQL receives no inferred provenance.

`GET /api/project/sources/{source_id}` returns embedded-file metadata.
`GET /api/project/sources/{source_id}/content` returns the PDF through the existing
project-authenticated transport, with private no-store caching. IDs are SHA-256
identities, never filesystem paths. Row Details offers **Show original PDF** only
for valid semantic provenance whose embedded original exists. Bundled PDF.js and
local worker/font/codec assets render pages on demand, with normalized geometry
over the page's cropped, rotated viewport. Incompatible dimensions suppress highlights.
The show/hide control sits in the dialog header. Expanded Row Details places
extracted content on the left and the original on the right, with independent
scrolling and persistent row navigation. Narrow dialogs stack the panes.

Before the first upload in each tab/window session, the UI offers a red
**Understand and continue** button or **Cancel** after stating that PDFs upload
to PaddleOCR servers in China. Acceptance
uses versioned `sessionStorage`. Quota/authentication failures stop remaining PDF
submissions as `not_started`, while unrelated outputs continue. The reported
5,000 documents/day is a shared account allowance; no global remainder is displayed.
Unknown submission acceptance is never automatically resubmitted. Local cancellation
may leave an already accepted remote job running.


`POST /api/project/files/metadata` accepts `{paths: string[]}` and returns
`[{path: string, size_bytes: number | null}]` in request order. Sizes come from
filesystem metadata only; missing, unreadable and non-file paths return `null`.
This read creates no task and opens no database connection. It uses the same
Origin checks as the other project routes.


### Sample datasets

`GET /api/project/samples` resolves the sample repository's current `main` SHA.
It returns `commit`, `schema_version`, collections, supported-file flags, file sizes
and README paths for the dataset folders and their ancestors. The catalogue owns
the dataset inventory. README files are documentation, not importable datasets.

`POST /api/project/samples/prepare` accepts `{commit, file_paths}`. The revision
must be a full commit SHA, and every selected path must be supported and listed in
that revision's catalogue. A `Download sample data` task streams downloads into
project-runtime temporary storage, inspects successful inputs and returns
`{id, commit, plan, report}`. The ID is an opaque preparation handle; no temporary
filesystem paths are returned. Archive members retain stable repository-relative
names even when retried in a smaller batch.

`POST /api/project/samples/import` accepts `{preparation, selected?,
cloud_upload_acknowledged?}`. It consumes the handle, reuses ordinary file import
selection and PDF consent enforcement, and returns the standard file import
result with retained per-output reports. Every new sample output is an embedded
Table. Workbook sheets and independent files commit separately; combined text
outputs remain atomic. Successful outputs survive unrelated transfer/import
failures. Existing online sample Views retain their original behavior.

`POST /api/project/samples/discard` accepts `{preparation}` and releases unused
preparation storage idempotently. Completion and project close also release it.
The frontend discards dismissed preparations and redownloads only failed sources
for explicit retry, retaining worksheet selection and excluding completed outputs
and ambiguously accepted OCR submissions.

`POST /api/project/samples/readme` accepts `{commit, path}` and returns `{content,
url}` for a README in a relevant catalogue folder or ancestor. The UI renders
Markdown without raw HTML, using the immutable source URL for relative links.
All sample routes use the existing project authentication and origin controls.
GitHub errors, including rate limits, are shown with an explicit retry action.

## Analysis tabs and results

These resources are stored in schema-version-1 projects. Tab metadata and completed
results are independent of the in-memory task history. Frequency, Concordance, Quotation and the five Plots modes are supported; storage helpers are shared.

| Method and path | Request | Success |
| --- | --- | --- |
| `GET /api/project/tabs` | Optional `kind` query parameter | Ordered array of saved tabs, filtered by kind when supplied |
| `POST /api/project/tabs` | `kind: "frequency"`, `"concordance"` or `"quotation"`, optional `name` | Created tab |
| `POST /api/project/tabs/reorder` | `{"kind":"frequency","ids":["tab-uuid", "other-tab-uuid"]}` | Ordered tabs; every ID of that kind must occur exactly once |
| `POST /api/project/tabs/{id}` | Optional `name`, optional `settings` object | Updated tab |
| `DELETE /api/project/tabs/{id}` | None | 204; removes owned results and requests cancellation of active work |
| `DELETE /api/project/tabs/{id}/result` | None | 204; clears completed result, retaining tab settings and analysis request |
| `POST /api/project/tabs/{id}/frequency` | Captured Frequency request below | Saved result manifest after task completion |
| `GET /api/project/analyses/{id}` | None | Analysis with nullable completed output |
| `POST /api/project/analyses/{id}/frequency/query` | Frequency projection below | Arrow IPC and `X-Wordflow-Total-Rows` |
| `POST /api/project/analyses/{id}/frequency/export` | `query` and `format` (`csv` or `markdown`) | Full matching table bytes |
| `GET /api/project/tokenizers` | None | Native catalogue entries with `model_id`, `label` and `languages` |

A tab contains `id`, `kind`, `name`, `position`, `settings` and nullable
`analysis: {id, request, has_result}`. These summary fields are derived from the
child analysis; listing tabs never decodes its result payload. Requests remain
untrusted JSON at the frontend boundary. Names contain 1–200 trimmed characters;
creation chooses the first unused numbered name within the kind.

Only an admitted Run replaces the analysis: the initial transaction claims the
tab, deletes the previous analysis and owned output, and saves a new UUID and
request. Rerun uses the same endpoint, with no recovery flag. Initial failure
preserves existing data; subsequent failure or cancellation retains the new request
without output. Clear retains the analysis ID and request and removes its output.
Preview and local edits write neither requests nor results. Settings updates have
no access to the analysis request. Clear returns `analysis_busy` during active work.

A Frequency request supplies one or two distinct sources in role order: input 0
is Reference, input 1 is Study when comparing. Each input carries a schema/name
target, selected text column and tokenizer model:

```json
{
  "inputs": [
    {
      "source": {"schema": "data", "name": "reference"},
      "column": "text",
      "tokenizer": "native:plain_words_en"
    },
    {
      "source": {"schema": "data", "name": "study"},
      "column": "text",
      "tokenizer": "native:plain_words_en"
    }
  ]
}
```

Submission checks writable admission, and the task rechecks permission after
tokenizer preparation. One active Frequency task is allowed per tab; independent
tabs may overlap. The request remains awaiting its typed completion, but caller
disconnection does not cancel the task. Accepted success and failure responses
include `X-Wordflow-Task-Id`. Rejected admissions have no accepted-task header.

An analysis response contains `id`, `tab_id`, derived `kind`, submitted `request`,
`created_at` and nullable `result: {version, payload, finished_at}`. Reading an
analysis without output succeeds; its output-specific routes return the structured
`result_unavailable` error. Unknown/deleted IDs do not resolve to newer analyses.
All three tools use payload version 1. Frequency's payload contains ordered
`corpora` and nullable `comparison_artifact_id`; its comparison artifact is a
private View over saved count Tables, including Overuse and Signed LL.
Corpus descriptors retain captured source details, artifact IDs and counts as
decimal strings for exact unsigned 64-bit values. Arrow retains native integer
and special floating-point values. Saved reads require no live source.

Projection requests accept `view` (`corpus`, `comparison` or `juxtorpus`), optional
`corpus_index`, `filter`, `stopword_source`, `page`, `page_size`, `sort`, `descending` and
`limit`. Corpus index defaults to 0. Pages start at 1; page size defaults to 50
and accepts positive values. Sort keys must name columns in the selected projection. Token
ordering breaks ties. `stopword_source` contains `{source: {schema, name}, column}`;
the backend resolves its current values, without an application word-count cap. Stopwords match case-insensitively, and filter patterns use
`*` for any sequence and `?` for one character. Filtering precedes display limits
and never changes stored totals or other token statistics. Corpus pages include `rank`, assigned after stopword exclusion and before wildcard filtering. Unknown counts are
not substituted with zero.

The query's `X-Wordflow-Total-Rows` describes the selected projection before page
pagination and ordinary display limits (Juxtorpus still counts its selected ranking ends) and is exposed through CORS. Table exports ignore pagination/display
limits and include every matching row. Optional `include_stopwords: true` returns
`multipart/form-data` with `table` (CSV/Markdown) and `stopwords` (UTF-8 text) parts
from one snapshot. An omitted source produces empty stopword text. Browser reads
and exports are ordinary operations. Tauri invokes the concrete runtime export
method after destination selection and owns its task through final installation.

Replacing an analysis removes its previous ID. Clear retains the ID but removes
output. Clients reconcile the tab's derived summary and discard obsolete output caches. Unknown
payload versions are unavailable rather than decoded as current Frequency data.

Comparison query rows also expose `overuse` (`Reference`, `Study` or `Equal`) and
`signed_ll`, with direction determined by relative frequency. Both can be used as
sort keys. The saved comparison View derives them from immutable count Tables. Juxtorpus excludes
combined counts of ten or less and selects both ranking ends with overlap removed.
CSV and Markdown comparison exports label corpus-specific columns with the saved
Reference/Study names; the underlying numeric values remain unrounded.

No generic result-SQL endpoint, source revision tracker or task-result cache is
provided. [Native analyses](../architecture/backend/native-analyses.md) owns the
storage and transaction design.

## Tasks

| Route | Contract |
| --- | --- |
| `GET /api/project/tasks` | Current active tasks and up to 100 finished summaries. |
| `GET /api/project/events` | SSE `tasks` snapshots, committed `change` scopes and `reset` after connection or overflow. |
| `POST /api/project/tasks/{task_id}/cancel` | JSON `{}`; idempotently request cancellation and return the current snapshot. |
| `DELETE /api/project/tasks/{task_id}` | Dismiss a finished summary and return the snapshot; a missing summary is already dismissed. |

Snapshots contain `revision` and `tasks`. Each summary contains `id` (execution
UUID), `label`, optional
`tab_id`, `state`, `created_at`, nullable `started_at` and `finished_at`
(Unix milliseconds), nullable `progress` (`message` and nullable fraction from 0
to 1), and nullable structured `error`. States are `queued`, `running`,
`cancelling`, `succeeded`, `failed` and `cancelled`. Unknown progress is
indeterminate. Active summaries come first and finished ones are newest first.
Invalid task IDs use `invalid_request`; cancelling a missing task uses
`task_not_found` (404); dismissing active work uses `task_active` (409).

Streams coalesce changes to at most ten snapshots per second per subscriber,
with bounded latest-state delivery and no event replay. They are outside work
accounting and end on backend shutdown. All routes enforce the same Origin
boundary as other project routes. There is no generic task submission endpoint:
typed Rust consumers use `ProjectRuntime::submit_task`.

Local (`/import`), sample and LDaCA imports, node Materialize and Clone create one
task per request. SQL creates a task only when `task_label` is supplied. Existing
success bodies and status codes remain unchanged. Accepted responses, including
structured failures, contain `X-Wordflow-Task-Id`, exposed through CORS. Rejection
before task acceptance has no task header and uses ordinary request error reporting.
Native exports use a direct Rust task after destination selection, through final
file installation. Their IPC failures carry `code`, `message`, optional
`statement_index` and `task_id`. Browser exports retain the HTTP route.
The Task Centre owns failure notifications for accepted tasks. Dropping the HTTP
caller does not cancel accepted work or release its database resources early.
No task result-retrieval endpoint is provided; result bodies still reach the
original caller. Analysis result routes read durable project-owned results, not
task output caches. History contains summaries only. Refresh comes from successful database commits,
not task labels or summaries. A `change` payload has `all`, `objects` (schema/name
pairs including SQL dependants), affected `analysis_ids`, and `resources` (`graph`, `tabs`,
`sql_cells`, `project`, `sql_types`). A `reset` requires broad database-query
invalidation; no replay history is stored. Known SQL writes accept an optional
`changes` field with that shape. Omission means broad refresh for Execute;
Read/Preview ignores it. Application-generated SQL must provide a concrete scope.
Exports and failed/rolled-back transactions emit no database change.


## Concordance interfaces

All paths below are under `/api/project`. Run and publication use native
task admission and preserve `X-Wordflow-Task-Id` on accepted success/failure.
Preview is a cancellable temporary read and has no task ID or saved result.

| Method and path | Request | Response |
| --- | --- | --- |
| `POST /tabs/{id}/concordance/preview` | `input`, `search`, `page`, `page_size`, nullable metadata `sort` | Arrow page of original rows and nested matches |
| `POST /tabs/{id}/concordance` | Ordered `inputs` (one or two), `search` | Saved result manifest |
| `POST /analyses/{id}/concordance/query` | `source_index`, `projection`, `filter`, `page`, `page_size`, nullable `sort` | Arrow page |
| `POST /analyses/{id}/concordance/density` | `source_index`, `bin_count`, `uncased` | Complete saved term/bin counts as Arrow |
| `POST /analyses/{id}/concordance/publish` | `projection`, selected `sources` | Created schema-qualified objects |

An input contains `source: {schema,name}`, `column`, and optional `tokenizer`.
Search contains `mode` (`text` or `tokens`), `query`, `whole_word`, `regex`,
`case_sensitive`, `ignore_punctuation`, `left_context` and `right_context`.
Defaults are Text, whole word, case insensitive, no regex, punctuation ignored,
and ten tokens of context on either side. Context lengths are nonnegative without an application upper cap. Token
mode requires a native tokenizer and supports exact alternatives separated by
spaces, commas or pipes; regex is a Text-mode option.

Pages start at 1; page sizes are positive. Preview sort contains `column` and
`descending`. Saved sort contains `field`, `metadata` and `descending`;
metadata columns and supported native match fields are validated. Document
projections support metadata sorting only. Stable document/occurrence ordering
breaks ties. Arrow pages include `X-Wordflow-Total-Rows`,
`X-Wordflow-Document-Count`, `X-Wordflow-Match-Count` and
`X-Wordflow-Has-Next`; Preview summaries describe only the captured page.

Saved `projection` is `matches` or `documents`. A filter contains
`excluded_terms`, `uncased`, selected zero-based `bins`, `bin_count` and
optional decimal-string `document_id` and `expected_text`. The latter guards a
clicked source position against another current text and returns `result_stale`
on mismatch. Bin counts are positive. Filtering precedes pagination; L1/R1 frequencies
remain based on the whole currently joined result. Version-1 results retain their
historical snapshot. Preview deduplicates only its requested page, then expands
matches to those captured duplicate rows; its lookahead is not processed.

Each publication source contains `source_index`, output `name`, selected
original `metadata` columns, generated `fields`, and captured `filter`.
The document column is required. Document outputs additionally require
`CONC_extraction`. Match field keys are `left_context`, `matched_text`,
`right_context`, `start_idx`, `end_idx`, `l1`, `r1`, `l1_frequency`,
`r1_frequency` and `extraction`; outputs use the established `CONC_` names
(`CONC_l1_freq` and `CONC_r1_freq` for frequencies). All selected outputs commit
together. New publications are live source-joined Views owning independent hidden
copies of checked texts and generated outputs, including checked empty outcomes.
Existing objects are never overwritten.


## Quotation interfaces

All paths are under `/api/project`. Run and publication use native task
admission and `X-Wordflow-Task-Id`. Preview is a request-cancellable read with no
task or saved result. The built-in English extractor is the only accepted engine;
requests contain no engine selector or remote URL.

| Method and path | Request | Response |
| --- | --- | --- |
| `POST /tabs/{id}/quotation/preview` | `input`, `page`, `page_size`, nullable metadata `sort` | Arrow original rows with nested `quotes` |
| `POST /tabs/{id}/quotation` | `input` | Completed Analysis; completed batches persist before acknowledgement |
| `POST /tabs/{id}/quotation/resume` | Same `input` | Explicitly resumes a compatible partial run |
| `GET /analyses/{id}/quotation` | — | Typed `QuotationOutput`, or null before any output/checkpoint |
| `POST /analyses/{id}/quotation/query` | `projection`, `page`, `page_size`, nullable `sort`, optional `document_id` and `expected_text` | Arrow page |
| `POST /analyses/{id}/quotation/publish` | `projection`, output `name`, selected `metadata` and `fields` | Created schema-qualified object |

`input` is `{source: {schema, name}, column}`. Pages start at 1 and sizes are positive. Preview sorts by `{column, descending}` before source-document pagination.
One lookahead row supplies Next without counting the full source. Page summaries
use the same `X-Wordflow-Total-Rows`, `X-Wordflow-Document-Count`,
`X-Wordflow-Match-Count` and `X-Wordflow-Has-Next` headers as Concordance.

Saved `projection` is `matches` (default) or `documents`. Sort is
`{field, metadata, descending}`; document projection accepts metadata only.
`document_id` is an optional unsigned decimal string for full-document inspection.
Version-2 reads join current source rows by exact processed text, then order current
source positions and within-document quotation order before paging/downloads.
`expected_text` guards full-document inspection against a source position that
now contains another text; a mismatch returns `result_stale`. Historical version-1
snapshots retain their saved source and ordering.

Generated fields are `quote`, `speaker`, `verb`, their `*_start_idx` and
`*_end_idx` character offsets, `quote_type`, `quote_token_count`,
`is_floating_quote` and `quote_row_idx`. Missing speaker/verb spans are NULL.
Publication requires the original document column. Match outputs prefix selected
fields with `QUOTE_`; document outputs additionally require `QUOTE_extraction`,
joining retained quotation text with newlines. Checked empty outcomes are included
in publication. Optional conflicting metadata is disabled; generated fields use
unique suffixes. A new public live View owns independent hidden output copies and
current-source bindings. Native project-format upgrade occurs only at publication.

Version-2 output owns checked-text, match and private projection relations. Its
Quotation-only checkpoint is a version-1 owned blob containing extraction identity,
generation, relation manifest and checked/total counts. It contains no source
metadata or persisted task. `Analysis.result` remains null during partial execution.
`QuotationOutput` has `analysis`, `version`, `manifest` and nullable `partial`;
tab summaries derive optional `quotation_partial` from the same artifact. Resume
rejects changed configuration or completed analyses and skips every checked exact
text, including zero-output texts. Clear/deletion removes its artifacts. Publication
copies are independent. Context length and colours are presentation settings.

### Plots

The concrete tab kinds `trends`, `compare`, `scatter`, `heatmap` and `sankey`
use `POST /api/project/tabs/{id}/{kind}` for Run, and
`POST /api/project/analyses/{id}/{kind}/query` and `/publish` for saved output.
Run and publication use existing accepted-task response ownership. Query returns
Arrow IPC. There is no Plots Preview endpoint.

All requests identify one `source: {schema, name}`. Trends selects `axis`, up to
three `groups`, `measure`, nullable `value`, `interval` and `timezone`. Numeric
intervals use decimal strings for `width` and optional `origin`; time intervals
use `unit` and positive integer `step`, defaulting to 1. Month, quarter and year
require step 1. Timezone defaults to UTC. Count Trends accepts an optional
`reference` with a `source` and optional `words: {column, tokenizer}`. The saved
projection adds `reference_rows` and nullable `reference_words` per interval and
group when the result owns a reference snapshot.
Compare selects `category`, optional `stack`, Count/Sum and optional `value`.
Scatter selects `x`, `y`, optional `color`, `size` and `label`. Heatmap selects
`row`, `column`, a measure and optional `value`. Sankey selects two or more
ordered `stages`, Count/Sum and optional `value`.

Queries accept `uncased` and `minimum_rows`. Publication accepts `name`, selected
`columns`, a captured `query`, and `selection` arrays: `hidden` group keys,
`intervals`, `cells`, `rows` or `transitions`. These opaque keys come from the
saved projection. Publication always emits original rows, with required
execution columns retained. It never emits an aggregate table.

`GET /api/project/timezones` returns the runtime ICU timezone catalogue. The host
must supply the version/platform-matched signed extension path; the runtime
never installs or downloads ICU.

## Topic Modelling

- `GET /api/project/embedding-models`: curated identifiers, labels and token limits.
- `POST /api/project/tabs/{id}/topic-modeling`: native Run task, all source rows.
- `POST /api/project/tabs/{id}/topic-modeling/preview`: POST SSE stream with
  `preparing` (stage/fraction), `ready` (handle/summary) or structured `failed` events.
- `POST /api/project/tabs/{id}/topic-modeling/preview/{preview_id}/query`: temporary projection.
- `DELETE /api/project/tabs/{id}/topic-modeling/preview/{preview_id}`: cancel and await cleanup.
- `POST /api/project/analyses/{id}/topic-modeling/query`: saved projection.
- `POST /api/project/analyses/{id}/topic-modeling/publish`: atomic publication task.
- `POST /api/project/analyses/{id}/topic-modeling/adjust`: atomically replace derived outputs.
- `POST /api/project/tabs/{tab}/topic-modeling/preview/{id}/adjust`: replace the retained Preview model after success.

Adjustment accepts `expected_projection` and `settings` (`minimum_topic_size`,
optional `maximum_topic_size`, `tokenizer`). The expected UUID prevents stale
publication; a conflict returns `topic_adjustment_stale`. Successful responses
return the saved Analysis or Preview summary, with the new `natural_projection`
and effective `parameters`. Original Run provenance and captured rows remain
unchanged. Missing older intermediates require explicit Rerun. Adjustments create
no task rows. Map and word responses carry the same `natural_projection` revision;
clients reject mixed revisions. Publication accepts `expected_projection` and
rejects stale displayed candidates before creating any output.

Execution request: ordered `inputs` (`source`, `column`), `embedding_model`, shared
`tokenizer`, `segmentation` (`automatic`, `line`, `sentence`), `max_segment_tokens`,
`minimum_topic_size`, optional `maximum_topic_size`, `seed`. An absent/null
maximum is unlimited; a fixed maximum must exceed the minimum. Sampling is absent. Preview wraps this as `request`
and `sampling`: one ordered `{mode:"count",count}` or
`{mode:"percentage",percentage}` per input. Positive percentages are at most 100.

Saved and Preview queries share a tagged `projection`: `map` with `topic_count`
and optional `colour_by`,
or `words` with `topic_count` and optional `stopword_source`.
The `documents` projection accepts `source` (zero-based source index), `topic`,
`topic_count`, `top_n`, one-based `page`, `page_size` and original `metadata`
column names. It returns an Arrow document page with the standard total/next-page
headers, `document_id`, fractional `coverage` and a nested `source` struct. The
document field is always included. Positive Top-N memberships include cutoff
ties; ordering is coverage descending then result-local identity. Saved reads
use owned artifacts; Preview reads sampled typed Arrow rows retained by its
connection owner. Neither reads the live source or refits the model. Compact JSON carries
coordinates/membership activations, `dominant_counts` by source, eligible
`colour_fields` with group populations, optional `colour_counts` by group, or
representative words, not source documents
or the native projection context. Expired handles return `preview_expired` and
never trigger another fit. Run/publication retain standard task headers, Origin
protection, editor protection and structured errors.

Publication captures `topic_count`, `top_n`, `selected_topics`, ordered `sources`
(each `source` index, `name`, original `columns`, `coverage` boolean),
`dictionary_name`, and the complete filtered `words` per topic. Dominant topic is
required; generated field names avoid source collisions. Only saved results can
publish. Source rows remain distinct even when their text is identical.

## Annotation and host AI connections

| Method and path | Request / response |
|---|---|
| `GET /api/ai/providers` | Safe connection metadata, credential presence/error, revision and built-in flag; never keys |
| `POST /api/ai/providers` | Name, provider, Custom endpoint and credential action; returns safe connection |
| `POST /api/ai/providers/{id}` | Name and credential action; provider/endpoint identity is immutable |
| `DELETE /api/ai/providers/{id}` | Removes saved configuration and credential |
| `GET /api/ai/providers/{id}/models` | Model identifiers, cached per configuration revision |
| `GET /api/ai/providers/{id}/capabilities?model=…` | Supported native thinking controls and concurrency limits/defaults, without inference |
| `PATCH /api/ai/providers/{id}/annotation` | `{concurrency}`; remembers 1–32 in that connection's metadata |
| `POST /api/project/annotation/codebook` | Qualified source and code/description fields; returns validated live codes |
| `POST /api/project/annotation/codebooks` | Name; creates and registers an empty Codebook |
| `POST /api/project/tabs/{id}/annotation/edit` | `manual`, `corrections` or `codebook` setup; returns the shared cell-edit session |
| `POST /api/project/tabs/{id}/annotation/preview` | `{request,page,page_size}`; Arrow page with predictions, diagnostics, lossless row references and mutation stamp |
| `POST /api/project/tabs/{id}/annotation` | Concrete execution request; existing accepted-task response headers and Analysis completion response |
| `POST /api/project/analyses/{id}/annotation/query` | `view: rows`, `context` or `diagnostics`; Arrow rows/diagnostics or JSON captured context |

The standalone host exposes these connection routes before project selection.
Project-prefixed routes remain compatible and share that configuration owner.
Settings and Annotation use the same host connection library.

Provider identifiers are `openai`, `openrouter`, `anthropic`, `google`, `custom`
and the host-supplied `apple`. Current credential actions are `keep`,
`window` (the operation supplies the key), `config` with key, and `remove`.
Legacy credential actions remain accepted on their original hosts.
Apple is built in, cannot be edited/deleted,
and uses model identifier `system`. Unavailability is explicit; no substitute
provider is chosen. Custom accepts HTTP(S) endpoints without embedded credentials.

The execution request has `setup`, `inference`, optional `examples`, and
`processing` (`all` or `missing`). Setup identifies source, document, annotation,
optional correction and Codebook. Inference captures connection UUID, model,
prompt, optional temperature and native `thinking`, batch size (1–100), retries
(0–10) and concurrency (1–32 remotely, one for Apple). Safe connection metadata
returns the remembered/effective `annotation_concurrency`: Custom defaults to two,
other remote providers to ten. `processing` defaults to `missing`; explicit saved
`all` remains unchanged. Examples capture source, text/label fields, selection
(`random`, `first`, `last`), per-code limit (1–10), and seed. No key is accepted
in a project execution request. Preview permits an empty annotation destination.

Thinking is null/absent for provider defaults. Explicit values are tagged by native
control, for example `{"control":"reasoning_effort","value":"xhigh"}`,
`thinking_budget` or `budget_tokens` with an integer value, `thinking_level`,
`adaptive_effort` or `openrouter_effort` with an advertised effort, and `disabled`.
Capabilities expose the implemented controls, effort choices, budget bounds and
temperature compatibility. Unknown model IDs expose provider defaults only. The
historical `reasoning` field accepts only `default` for new execution; old explicit
shared-scale choices require an explicit native selection. Custom uses standard
Chat Completions fields and no vendor extensions or capability probes.

The implemented catalogue is in `ai/inference/controls.rs`. Provider field/range
references are [OpenAI reasoning](https://developers.openai.com/api/docs/guides/reasoning),
[Gemini Generate Content thinking](https://ai.google.dev/gemini-api/docs/generate-content/thinking?hl=en),
[Claude extended thinking](https://platform.claude.com/docs/en/build-with-claude/extended-thinking),
[Claude effort](https://platform.claude.com/docs/en/build-with-claude/effort) and
[OpenRouter reasoning](https://openrouter.ai/docs/guides/best-practices/reasoning-tokens).
Unsupported explicit values fail before provider submission. Original provider
HTTP diagnostics are retained; timeouts abort without uncertain retries.

Run captures distinct eligible exact texts and eligible row references once. Each
completed request batch atomically updates only those source rows under the existing
Table protection lease and publishes normal source-change notifications. Committed
labels survive Stop, later failure, crash, Clear and tab deletion. Final report
publication does not rewrite labels. Preview remains fresh and temporary.

Corrections require the displayed page's `expected` mutation stamp. Shared
`/cell-edits/{session_id}/page`, `/save` and `/cancel` routes retain staged changes
and typed row references. Save validates changed labels against the current
Codebook. Live review queries carry comparison/filter settings and optional
correction column; draft changes are accepted only through an editor. Filtering
and metrics precede pagination. Review accepts positive page sizes; the UI offers common sizes.

Report payloads contain processed/preserved/skipped/failed counts and artifact
references. Context includes the actual Codebook/examples and excluded-example
count. Diagnostics hold only failed row references and errors. Clear retains the
submitted request and source labels. Normal Origin checks, structured errors,
Arrow metadata and runtime cancellation apply throughout.


## Contract generation

The running router and exporter share `utoipa-axum` registrations. Handler
annotations explicitly describe `InputJson` bodies, success/error media types
and headers. `utoipa` derives schemas beside serialization types; backend
transport DTOs keep the analytics library independent of HTTP tooling.

Run from the repository root:

```sh
pnpm api:generate
pnpm api:check
```

Generation runs the locked Rust `export-openapi` executable, then the installed
`openapi-typescript` and formatter. Commit both `backend/openapi.json` and
`frontend/src/api/generated/native.ts`. Check mode compares deterministic
in-memory output without changing tracked files. No project, listener, credentials,
model download or schema endpoint is required. Ordinary frontend builds use the
committed declarations. The Rust-preview CI lane checks drift.

The frontend transport accepts a literal path template, method and generated
path/query/body parameters. JSON return types derive from that operation. It
retains dynamic runtime URLs, cancellation, task headers and detailed errors.

The following boundaries remain explicit adapters:

| Boundary | Responsibility |
|---|---|
| Arrow | IPC bytes, exact values, extension metadata, page headers and decoded rows |
| SSE | Event framing, generated payloads, cancellation and connection ownership |
| Downloads | Bytes, filenames, browser/native saves and cancellation |
| Saved analyses | Unknown request/settings/payload JSON and kind/version recovery |
| Form drafts | Filled defaults derived from generated request fields |
| Shared Plots paths | Mode-to-request association using generated contracts |
| Graph response | Select the generated projection associated with the requested graph mode |
| LDaCA search | External, heterogeneous search records narrowed into display items |
| Tauri | Desktop-only commands/events, reusing generated payloads where identical |

Type generation does not validate old project JSON. Compatibility decoders,
warnings and recovery retain their existing ownership. JSON numeric counts remain
numbers unless Rust explicitly serializes exact decimal strings. JSON Schema
composition needs special care with closed flattened objects: their fields are
derived from the existing serializer while allowing sibling fields in that
flattened context. Contract tests cover this exception and recursive expressions.

## Data Block defaults

`PATCH /api/project/nodes/{table_name}/preferences` saves one shared preference
and returns 204. Its tagged `NodePreference` body selects `document_column`,
`color`, or `tokenizer`; `value: null` clears that preference. Tokenizer changes
also specify `column`. Columns must be existing text columns; tokenizer IDs must
belong to the native catalogue and colors use `#RRGGBB`. This transaction writes
only registration metadata and emits a Graph resource change. It does not submit
an analysis or modify saved requests. Graph nodes expose per-column
`tokenizer_models` when present. See the generated OpenAPI for exact contracts.

## Read-only restoration and model controls

Analysis and tab summaries retain original `request` JSON and add a typed `request_status` tagged as `supported` or `unsupported`. Supported values contain a kind-tagged execution DTO. Annotation tabs also expose optional typed `setup_status` for manual setup. These are derived views, never persisted migration or availability checks.

`GET /api/ai/providers/{id}/capabilities?model=...` returns the reasoning choices and temperature compatibility implemented by the selected backend adapter. The payload validator consumes the same policy. The existing embedding-model endpoint remains the catalogue and token-limit authority.

Successful table rename and column mutation responses retain their existing bodies/statuses and include `x-wordflow-change-id`. Its value matches the transient project event's `id`, allowing both delivery paths to reconcile a rename once.

### Confirmed atomic deletion

`POST /api/project/objects/delete` accepts `{"objects":[{"schema":"data","name":"documents"}]}`
and returns the deleted `{schema,name}` objects in dependent-first order. The list
must be nonempty and include every SQL-dependent View of each selected source.
Under the existing exclusive SQL mutation gate, the native owner rechecks current
dependencies, rejects omitted dependents or uncertain dynamic references, checks
Table-edit protection, and drops all selected objects and their registered
metadata in one transaction. A failed engine constraint rolls back the entire
batch. This route does not infer ownership from virtual links or run View rows.
Missing registered objects are included for metadata cleanup; unknown objects
return 404 and leave the whole batch unchanged.

The [application restriction audit](application-limits.md) records removed policy
ceilings and the distinction from actual tool/format limits and validation.
