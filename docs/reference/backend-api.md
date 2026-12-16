# Backend API Reference

This is the canonical human-readable HTTP inventory for the current backend.
Generated OpenAPI and
`backend/tests/unit/test_current_api_surface.py` enforce the executable method,
path, and operation-ID set. All `/api` operations use the identity dependency
unless marked public. Unsafe operations also require exact Origin and CSRF
proof, except provider callbacks with their own one-use validation.

## Session, Providers, Storage, And Events

| Method and path | Operation ID | Success | Purpose |
|---|---|---:|---|
| `GET /api/session` | `get_session` | 200 | Public optional-cookie bootstrap, identity, providers, and CSRF token |
| `DELETE /api/session` | `delete_session` | 204 | Revoke exactly the presented hosted Session |
| `POST /api/auth/google/callback` | `google_callback` | 303 | Public Google credential callback |
| `GET /api/auth/cilogon/login` | `cilogon_login` | 302 | Public CILogon authorization redirect |
| `GET /api/auth/cilogon/callback` | `cilogon_callback` | 303 | Public CILogon OIDC callback |
| `POST /api/annotation-providers/models` | `list_annotation_models` | 200 | Attempt model discovery for one safe provider-configuration snapshot and optional write-only request key; returns `models` and `model_descriptions` |
| `GET /api/server-ai-providers` | `list_server_ai_providers` | 200 | List the deployment's server AI providers as safe, key-free configurations |
| `GET /api/embedding-endpoints` | `list_embedding_endpoints` | 200 | List the server's embedding endpoints and, on a desktop, the ones added in Settings; never a key |
| `POST /api/embedding-endpoints` | `create_embedding_endpoint` | 201 | Desktop only: add an endpoint (name, base URL, optional write-only key, served model names) |
| `PATCH /api/embedding-endpoints/{endpoint_id}` | `update_embedding_endpoint` | 200 | Desktop only: change an endpoint; `api_key: null` removes its key |
| `DELETE /api/embedding-endpoints/{endpoint_id}` | `delete_embedding_endpoint` | 204 | Desktop only: remove an endpoint |
| `POST /api/embedding-endpoints/{endpoint_id}/check` | `check_embedding_endpoint` | 200 | List the endpoint's models and embed one sentence with each Topic Modelling model it is set up for |
| `POST /api/embedding-endpoints/models` | `list_embedding_endpoint_models` | 200 | Desktop only: list a server's models before it is saved, with the typed key or, for `endpoint_id` at the same base URL, the saved one |
| `GET /api/preferences` | `get_preferences` | 200 | Read synchronized non-secret current-principal preferences |
| `PATCH /api/preferences` | `update_preferences` | 200 | Partially update synchronized current-principal preferences |
| `GET /api/preferences/ai-default-models` | `get_ai_default_models` | 200 | Read each Annotation Provider Configuration's default model |
| `PUT /api/preferences/ai-default-models/{configuration_id}` | `set_ai_default_model` | 200 | Set one configuration's default model; `model: null` removes it |
| `GET /api/provider-credentials` | `get_provider_credentials` | 200 | Read safe provider-configuration metadata and Data Portal status without returning secrets |
| `PATCH /api/provider-credentials` | `update_data_portal_credential` | 200 | Update the single-user root Data Portal credential |
| `POST /api/provider-credentials/annotation-providers` | `create_annotation_provider_configuration` | 201 | Create one single-user Annotation Provider Configuration |
| `DELETE /api/provider-credentials/annotation-providers` | `clear_annotation_provider_configurations` | 204 | Clear all single-user Annotation Provider Configurations |
| `PATCH /api/provider-credentials/annotation-providers/{configuration_id}` | `update_annotation_provider_configuration` | 200 | Update one single-user Annotation Provider Configuration's name or credential |
| `DELETE /api/provider-credentials/annotation-providers/{configuration_id}` | `delete_annotation_provider_configuration` | 204 | Delete one single-user Annotation Provider Configuration |
| `GET /api/tokenizer-models` | `list_tokenizer_models` | 200 | List backend-supported tokenizer models |
| `GET /api/storage` | `get_storage` | 200 | Fresh current-principal allocated-byte quota status |
| `GET /api/events` | `backend_events` | 200 SSE | Unified bounded resource-refresh stream |

`UserPreferences` has exactly `hidden_views`, `favorite_workspaces`,
`analysis_multi_tab_enabled`, `contextual_hints_enabled`, `nudges_enabled`, and
`color_theme`. The three booleans default to `true`. The theme is exactly
`light-2026` or `dark-2026` and defaults to `light-2026`. `PATCH` changes only
fields present in the request. Unknown fields, invalid theme identifiers, and
invalid nulls are rejected. The durable `preferences.toml` schema remains
version 2 because omitted fields load through their defaults; earlier schemas
are rejected. Provider credential responses never include secret values.

Default models for Annotation are kept apart from `preferences.toml`, in the
user's `ai-default-models.toml` (schema 1), so an earlier Wordflow that reads
the strict preferences file still accepts it. `AiDefaultModels.models` maps a
configuration UUID to a model name of 1 to 300 characters, at most 200 entries.

`GET /api/provider-credentials` reports `storage: backend`, the ordered safe
`annotation_providers` collection, and Data Portal presence in single-user
mode. Each configuration exposes only UUID, duplicate-allowed name, provider
type, optional normalized Custom base URL, and key presence. In multi-user mode
it reports `storage: browser`, returns `annotation_providers: null`, and still
reports whether a deployment Data Portal token is available. Every credential
write is single-user-only; multi-user attempts return `403 access_denied`.

Annotation model discovery and root Analysis submission bodies accept an
immutable safe snapshot: `provider_configuration_id`, provider type, and an
optional normalized Custom base URL. They also accept an optional write-only
`api_key`. A snapshot whose ID is a server AI provider's is resolved on the
server in both modes, and any request key for it returns
`400 invalid_input`. Single-user mode rejects request keys, verifies the snapshot against
the root credential file, and resolves the stored key. Multi-user mode requires
a request key for built-ins; Custom configurations may be keyless. A missing
required credential returns `409 provider_credential_missing`. The key is
removed before an `AnnotationAnalysisRequest` is persisted. Display names are
never part of the request.

The configuration UUID is identity. Provider type and Custom base URL are
immutable; name and credential may change in place. Omitted PATCH fields are
unchanged and `api_key: null` removes the saved key. Empty PATCH, null name,
empty key, unknown fields, `provider`, and `base_url` are rejected. All
providers may be saved keyless and configurations may otherwise be identical.
Custom bases must be absolute HTTP(S) URLs with a host and no user information,
query, or fragment. Public, private, loopback, `localhost`, and `127.0.0.1`
destinations are deliberately accepted for trusted authenticated users.

`GET /api/server-ai-providers` returns `providers`, in the configured order.
Each has a `configuration` (`id`, `name`, `provider: custom`, the placeholder
`base_url` `https://<slug>.server-ai.invalid/v1`, and `has_api_key: true`),
`default_model`, and `max_requests_per_user` (null when the Run's own
**Requests at once** applies). The list is empty without
`SERVER_AI_PROVIDERS_FILE`. A Run or Preview on such a provider while the same
person's previous Run on it is still active returns `409 server_ai_run_active`
when the provider limits requests per person. A snapshot carrying the
placeholder of a provider this server doesn't offer returns
`409 provider_credential_missing`. See
[Server AI providers](../runbooks/server-ai-providers.md).

`GET /api/embedding-endpoints` returns `storage` (`backend` on a desktop, where
people add endpoints; `server` on a shared server, which lists only its own)
and `endpoints`: `id`, `name`, `base_url` (a placeholder for a server's
endpoint), `source` (`server` or `user`), `has_api_key`, `models` (Topic
Modelling model to served name) and `default`. Desktop endpoints are kept in
the single user's private `embedding-endpoints.toml`, apart from Annotation's
credentials. `TopicModelingAnalysisRequest.embedding_endpoint_id` names the
endpoint a run embeds on (left out of saved Projects when local); on submit the
backend resolves it and refuses a missing endpoint or a model it doesn't serve
(`409 provider_credential_missing`, `400`). See
[Server AI providers](../runbooks/server-ai-providers.md#embedding-endpoints-for-topic-modelling).

`model_descriptions` maps a model ID to one plain-text line (at most 200
characters) for the models the provider describes; models without one are
absent.


Model-list and Preview provider failures return HTTP 502 with the deepest
provider exception type and complete message plus one of `annotation_provider_authentication_failed`,
`annotation_provider_access_denied`, `annotation_provider_rate_limited`,
`annotation_provider_request_rejected`, `annotation_provider_unavailable`,
`annotation_provider_context_limit`, `annotation_provider_invalid_response`,
or fallback `annotation_provider_failed`. The message may contain SDK response
text, provider URLs, or credentials; no traceback is returned. A missing
built-in credential remains HTTP 409 `provider_credential_missing`.

## Notices, Updates, And Tool Caches

| Method and path | Operation ID | Success | Purpose |
|---|---|---:|---|
| `GET /api/app-update` | `get_app_update` | 200 | Report the running version and, when the check runs, the newest released version |
| `GET /api/server-notice` | `get_server_notice` | 200 | Read the operator's notice and whether this person acknowledged it |
| `POST /api/server-notice/{notice_id}/acknowledgement` | `acknowledge_server_notice` | 200 | Record this person's acknowledgement (name, email, time) of the current notice |
| `GET /api/tool-caches` | `list_tool_caches` | 200 | Size in bytes of each of the current principal's tool caches |
| `DELETE /api/tool-caches/{kind}` | `clear_user_tool_cache` | 200 | Delete one tool cache and report the bytes freed |

`GET /api/app-update` returns `deployment` (`binder`, `server`, `pip`, or
`desktop`), `current_version`, `latest_version`, and `update_available`. The
backend reads the Latest GitHub release's update file for its deployment kind
from `UPDATE_CHECK_URL` unless `UPDATE_CHECK_ENABLED` is false or the
deployment is the desktop app, which checks by itself; then `latest_version` is
null. `DEPLOYMENT_KIND` sets the kind; when it is unset the backend detects
Binder and the desktop app from their environment, and otherwise reports
`server` in multi-user mode and `pip` in single-user mode. A server asks GitHub
on every call; other kinds reuse the answer for a day.

`GET /api/server-notice` returns `notice` (`id` and Markdown `text`) and
`acknowledged`. The notice is the text of `SERVER_NOTICE_FILE` and exists only
in multi-user mode; otherwise `notice` is null. Acknowledging a notice whose
`id` is no longer current returns `409`.

Tool cache `kind` is `topic_modeling` (embeddings) or `tokeniser` (tokens).
Clearing a cache that an Analysis is using returns `409`.

## User Files And External Data

| Method and path | Operation ID | Success | Purpose |
|---|---|---:|---|
| `GET /api/user-files` | `list_user_files` | 200 | Complete deterministic User File tree |
| `GET /api/user-files/resource` | `get_user_file_resource` | 200 | Address one file or directory |
| `PATCH /api/user-files` | `move_file` | 200 | Move without replacement |
| `DELETE /api/user-files` | `delete_file` | 204 | Delete a file or directory |
| `POST /api/user-files/batch-delete` | `delete_files` | 200 | Delete several files and folders in one request; returns how many were deleted and skips missing ones |
| `POST /api/user-files/folders` | `create_folder` | 201 | Create an addressable folder |
| `POST /api/user-files/uploads` | `upload_file` | 201 | Stream and atomically publish a file |
| `GET /api/user-files/raw` | `get_raw_file` | 200 | Bounded UTF-8 text read |
| `GET /api/user-files/content` | `download_file` | 200 | Binary response-snapshot download |
| `POST /api/user-files/archives` | `prepare_file_archive` | 201 | Register a selection of files and folders for one ZIP download; returns a short-lived single-use `id` |
| `GET /api/user-files/archives/{archive_id}` | `download_file_archive` | 200 ZIP | Build and stream a registered selection's ZIP (single use) |
| `GET /api/user-files/preview` | `preview_file` | 200 Arrow | One bounded file row page |
| `GET /api/user-files/worksheets` | `list_file_worksheets` | 200 | Excel worksheet names |
| `POST /api/user-files/workbook-sheets` | `list_workbook_sheets` | 200 | Worksheet names of several workbooks, for the folder or selection Add window |
| `GET /api/user-files/zip-tables` | `list_zip_table_members` | 200 | Table files inside one ZIP, each loadable as its own Data Block |
| `GET /api/user-files/json-record-paths` | `list_json_record_paths` | 200 | Places in a JSON file (or a ZIP `member`) that hold records, default first |
| `GET /api/sample-collections` | `list_sample_collections` | 200 | Validated remote sample catalogue |
| `POST /api/sample-collections/{collection_id}/imports` | `submit_sample_import` | 202 | Create and queue a retained sample User File Import |
| `POST /api/data-portal/collections` | `list_data_portal_collections` | 200 | List every top-level Data Portal collection the token can access, with an optional write-only request token |
| `POST /api/data-portal/imports` | `submit_data_portal_import` | 202 | Create and queue a retained portal User File Import using an optional write-only request token |

`FileResource.loadable` is required for every resource. It is `false` for
directories and for files outside the canonical case-insensitive allowlist.
The User File collection remains complete; `loadable` is a consumer signal,
not a storage or upload filter. `file_type` remains `unknown` for unsupported
files.

File preview reports the preview loader's own schema. Delimited previews
(`.csv` and `.tsv`) expose raw String fields and preserve source lexemes.
JSON-family previews and Source Data Blocks flatten the records at an optional
`record_path` query or request field, a JSON Pointer (`""` is the top level;
omitted, the place holding the most text), as described in
[Files and storage](../domain/files-and-storage.md). `record_path` on any other
file type returns `400 invalid_input`. Creating a Source Data Block performs
full-file inference for delimited files before Parquet staging, so its
authoritative schema may intentionally differ from a delimited preview. Parser
failures encountered while producing a preview page return
`400 invalid_input`.

`json-record-paths` lists each place as its pointer `path`, a `label` in words
(`pages › parsing_res_list`), the `records` count, the first `fields`, and
`field_count`. `zip-tables` also reports `text_documents`, the members Texts
mode would read. A `json_files` Data Block creation request reads its
`file_paths` (user files, or members of `zip_path`) at one `record_path` into
one Data Block with a leading `file_path` column, bounded together by the Data
Block storage limit. Files it cannot read, or without records there, are left
out and listed in the created Data Block's `skipped_json_files` as `path` and
`reason`; it returns `400 invalid_input` only when no file gives a row.

Loadable filename extensions are:

- delimited: `.csv`, `.tsv`;
- JSON: `.json`, `.jsonl`, `.ndjson`;
- columnar: `.parquet`, `.avro`, `.arrow`, `.ipc`, `.feather`;
- spreadsheets: `.xlsx`, `.xls`, `.xlsm`, `.xlsb`, `.ods`;
- strict UTF-8 text: `.txt`, `.text`, `.md`, `.rst`, `.log`;
- UTF-8 document archives: `.zip`.

ZIP ingestion returns one deterministic path-ordered row per decodable regular
member with string columns `file_path`, `base_name`, `extension`, and
`document`. Directories, macOS metadata, and members that fail strict UTF-8
decoding are omitted. A safe archive with no readable members returns the same
typed schema with zero rows.

Data Portal request bodies accept optional write-only `api_token`. A supplied
token is used for that call; otherwise the deployment token is used. The token
is removed before a User File Import request is retained.

## User File Imports

| Method and path | Operation ID | Success | Purpose |
|---|---|---:|---|
| `GET /api/user-file-imports` | `list_user_file_imports` | 200 | Paginated retained import history |
| `GET /api/user-file-imports/{import_id}` | `get_user_file_import` | 200 | Read one owned import |
| `POST /api/user-file-imports/{import_id}/cancel` | `cancel_user_file_import` | 200/202 | Cancel queued work or request running cancellation |
| `DELETE /api/user-file-imports` | `clear_finished_user_file_imports` | 200 | Delete every finished import record of this person and return how many; running imports and published files stay |
| `DELETE /api/user-file-imports/{import_id}` | `delete_user_file_import` | 204 | Delete terminal history without deleting published files |

## Workspaces And Archives

| Method and path | Operation ID | Success | Purpose |
|---|---|---:|---|
| `GET /api/workspaces` | `list_workspaces` | 200 | Fresh owner-filtered available/unavailable filesystem catalogue |
| `POST /api/workspaces` | `create_workspace` | 201 | Create one closed Revision-1 Workspace |
| `POST /api/workspaces/imports` | `import_workspace_archive` | 201 | Validate, re-identify, and atomically install an archive |
| `GET /api/workspaces/{workspace_id}` | `get_workspace_by_id` | 200 | Read lightweight metadata and runtime state |
| `PATCH /api/workspaces/{workspace_id}` | `update_workspace_by_id` | 200 | Update metadata on an open Workspace |
| `DELETE /api/workspaces/{workspace_id}` | `delete_workspace_by_id` | 204 | Stop owned execution and atomically remove the Workspace |
| `PUT /api/workspaces/{workspace_id}/open` | `open_workspace_by_id` | 200 | Validate and make this the user's sole open Workspace |
| `DELETE /api/workspaces/{workspace_id}/open` | `close_workspace_by_id` | 204/202 | Close now or enter closing state until Analysis work drains |
| `GET /api/workspaces/{workspace_id}/archive` | `export_workspace_archive` | 200 ZIP | Snapshot and export portable Workspace content, or emit a raw archival ZIP for an incompatible owned Workspace |
| `POST /api/workspaces/{workspace_id}/sql` | `execute_workspace_sql` | 200 Arrow / 201 JSON | Query declared Data Blocks or create a SQL-derived Data Block |

Workspace SQL query mode accepts unique `node_ids`, nonblank `sql`, and
one-based `page` and `page_size` (default 50, maximum 500). It returns a
self-contained Arrow stream with `ETag`, `Cache-Control: no-store`, and
`X-Wordflow-Has-Next`. Create mode accepts the same declared inputs and SQL
plus a required Data Block `name`, and returns the created resource with
`Location` and `ETag`. Data Blocks are bound by exact UUID and must be quoted
as SQL identifiers. External `read_*` and `scan_*` functions are rejected.

Open, close, and delete lifecycle commands are serialized per user. Opening a
Workspace closes idle open siblings and marks busy siblings `closing`; multiple
closing resources are allowed, but multiple open resources are not. Reopening a
closing target makes it the sole open resource. If opening fails after a sibling
transition, the response reports the real error and subsequent collection reads
expose the resulting backend state.

Opening or deleting a Workspace already owned by another Wordflow backend
returns HTTP 409 `workspace_in_use` with the safe message `Workspace is open in
another Wordflow backend process`. Target ownership is attempted before an open
command closes the current Workspace. An unsafe or inaccessible per-Workspace
lock registry returns `workspace_lock_unavailable` rather than claiming another
process owns the Workspace. Listing and archive reads do not acquire this lock,
and `WorkspaceResource.runtime_state` remains process-local.

`GET /api/workspaces` returns a discriminated `WorkspaceListItem` collection.
An `available` item contains every `WorkspaceResource` field. An `unavailable`
item contains only `availability`, canonical `id`, safe `message`, and `reason`:
`incompatible_format`, `corrupt_snapshot`, or `configured_limit`. Incompatible
items also contain `stored_data_schema_version` and
`supported_data_schema_version`; other reasons return those fields as null.
Create, direct read, open, update, and import continue to return strict
`WorkspaceResource` responses. Delete continues to authorize from the canonical
directory and ownership sidecar. The client may invoke the ordinary open route
for any catalogue ID; an unavailable entry therefore reports the backend load
error without a separate compatibility endpoint.

Native Workspace snapshots use data schema version 1. Tabs and Analyses carry
independent per-kind schema versions, currently 1 for all six top-level kinds.
Portable archives use data format version 1 and the same child envelopes.
Opening rejects another data version, but isolates an unsupported Analysis-kind
version as `incompatible_schema` while compatible resources remain available.
Native schema 23 has no special detection or reader: its old `version` field
fails normal snapshot validation and an attempted open returns the ordinary
Workspace load error. Archive format 22 is rejected with no runtime migration.

Workspace archive import and export return
`X-Wordflow-Omitted-Tab-Count` and
`X-Wordflow-Omitted-Analysis-Count`. An import rejects an unsupported archive
data version but accepts a newer Analysis-kind version by omitting that record,
its namespaced files, and dependent descendants. Export applies the same
omission policy to unavailable native Analysis history.

## Data Blocks

The API uses `nodes` for the backend representation of Data Blocks. All routes
below require the Workspace to be open.

| Method and path | Operation ID | Success | Purpose |
|---|---|---:|---|
| `GET /api/workspaces/{workspace_id}/nodes` | `list_nodes` | 200 | Complete ordered Data Block collection |
| `POST /api/workspaces/{workspace_id}/nodes/exports` | `export_data_blocks` | 200 file / ZIP | Export an ordered Data Block selection in one requested format |
| `POST /api/workspaces/{workspace_id}/nodes` | `create_node` | 201 | Create a source or typed derived Data Block |
| `POST /api/workspaces/{workspace_id}/nodes/previews` | `preview_node_creation` | 200 Arrow | Side-effect-free derived Data Block row page |
| `GET /api/workspaces/{workspace_id}/nodes/{node_id}` | `get_node` | 200 | Read complete Data Block metadata |
| `PATCH /api/workspaces/{workspace_id}/nodes/{node_id}` | `update_node` | 200 | Update Data Block name, document column, tokenizer model, or color metadata |
| `POST /api/workspaces/{workspace_id}/nodes/{node_id}/edits` | `edit_node` | 200 | Replace the selected Data Block plan with a typed identity-preserving edit |
| `POST /api/workspaces/{workspace_id}/nodes/{node_id}/edits/preview` | `preview_node_edit` | 200 Arrow | Side-effect-free row page of the Data Block after an edit; `X-Wordflow-Changed-Rows` counts changed rows across the whole Data Block |
| `POST /api/workspaces/{workspace_id}/nodes/{node_id}/undo` | `undo_node` | 200 | Restore the previous plan from this open Workspace session |
| `POST /api/workspaces/{workspace_id}/nodes/{node_id}/redo` | `redo_node` | 200 | Restore the next plan from this open Workspace session |
| `DELETE /api/workspaces/{workspace_id}/nodes/{node_id}` | `delete_node` | 204 | Delete while preserving graph integrity |
| `GET /api/workspaces/{workspace_id}/nodes/{node_id}/schema` | `get_node_schema` | 200 Arrow | Authoritative zero-row Data Block schema stream |
| `GET /api/workspaces/{workspace_id}/nodes/{node_id}/topic-segment-lengths` | `get_topic_segment_lengths` | 200 | Token-count percentiles of the units a Topic segmentation mode keeps whole, from the first 200 non-empty documents; no text |
| `GET /api/workspaces/{workspace_id}/nodes/{node_id}/column-examples` | `get_column_examples` | 200 | Each column's first non-empty value, as an example |
| `GET /api/workspaces/{workspace_id}/nodes/{node_id}/corpus-overview` | `get_corpus_overview` | 200 | Documents, empty and duplicate documents, and document lengths of one text column |
| `GET /api/workspaces/{workspace_id}/nodes/{node_id}/distinct-value-columns` | `get_distinct_value_columns` | 200 | Columns with at most `max_distinct` different values, with that number: the columns a tool such as Trends can group by |
| `GET /api/workspaces/{workspace_id}/nodes/{node_id}/value-counts` | `get_column_value_counts` | 200 | One column's most common values with counts, for Map values |
| `GET /api/workspaces/{workspace_id}/nodes/{node_id}/category-values` | `get_category_values` | 200 | One column's values in default category order, for the conversion window; without `read_all` a column that looks like text is sampled first |
| `GET /api/workspaces/{workspace_id}/nodes/{node_id}/datetime-formats` | `get_datetime_formats` | 200 | Date formats that read a column's first values, best first |
| `POST /api/workspaces/{workspace_id}/nodes/{node_id}/conversion-check` | `check_conversion` | 200 | Try a `cast` on the whole column without changing it: counts, samples, and the values that do not convert |
| `POST /api/workspaces/{workspace_id}/nodes/{node_id}/annotation-labels/apply` | `apply_annotation_labels` | 200 | Write a label Data Block's saved annotation labels into its source Data Block's column; the label Data Block stays |
| `POST /api/workspaces/{workspace_id}/nodes/{node_id}/codebook-draft` | `draft_codebook` | 200 SSE | AI Code Designer: stream `stage` events, then one `draft` or `error` event, for a first-draft codebook from a brief and a sample of this Data Block |

`DataBlockExportRequest` requires one or more unique Data Block UUIDs in export
order and accepts `format` `csv` (default), `xlsx`, `json`, or `parquet`. CSV
and Excel cells hold list and struct values as JSON text. An Excel export over
the worksheet's row limit, or with a cell over its character limit, returns
`400`. There is no
arbitrary selection-count maximum. One Data Block returns its file directly;
multiple Data Blocks return one backend-built ZIP with one file per Data Block.
Export operates on a stable Workspace view and is bounded by response-snapshot
storage admission.

`NodeEditRequest` accepts `cast`, `rename_column`, `delete_column`,
`delete_columns`, `duplicate_column`, `clean_text`, `split_column`, `count`,
`map_values`, `combine_columns`, `replace`, `expression`, `set_cell`,
`add_category_column`, or `annotation_classes`. A `replace` edit with `mode: extract` writes the matched
text instead of replacing it. Edits never
change the number or order of rows, so there is no `filter` edit and an
`expression` edit accepts only the `with_columns` context. `set_cell`
accepts an existing text or category column, absolute row index, and string or
null value, plus an optional `category_order` (the Annotation Codebook's codes
in order) that places a value new to a category column, and an optional
`clear_column`: a text column whose cell in that row is emptied in the same
edit when the value changes (Manual Annotation sends the AI explanation column;
a name that is not a text column on the Data Block is ignored).
`add_category_column` adds one empty category column and rejects a name already
on the Data Block.
`cast` accepts an optional `output_column`: the converted values then go into
that new column right of the source, which is left as it is; a name already on
the Data Block is rejected.
`annotation_classes` accepts class and description columns plus at most 200
validated rows; it preserves other columns positionally, truncating or
null-padding them to the new row count; it is the only edit allowed to change
row count, because a codebook's rows are its classes.

`NodeCreateRequest` accepts the source kinds `file`, `files`, and
`json_files`, and the derived kinds `clone`, `slice`, `filter`, `replace`,
`concat`, `join`, `segment`, `group_summary`, and `deduplicate`. Of these only
`replace` is also an edit; `cast` and `expression` are edits only. The Data
Builder tools that change rows are therefore creation-only: Filter (`filter`),
Group (one `filter` Data Block per group), Join (`join`), Segment (`segment`),
Aggregate (`group_summary`), Sample (`slice`), Deduplicate (`deduplicate`), and
Stack (`concat`).

Every `WorkspaceNodeInfo` contains required `can_undo` and `can_redo` flags plus the
nullable scalar `tokenizer_model`. `NodeUpdateRequest.tokenizer_model` is an
opaque identifier of at most 500 characters; surrounding whitespace is
trimmed, and an empty string or `null` clears it. Document and tokenizer fields
are independent partial updates. Existing Data Block preferences survive
Workspace and archive round trips, while Derived Data Blocks never inherit a
Tokenizer Preference. Only the current plan is durable; both history flags
reset after load, clone, import, close/reopen, or backend restart.

## Tabs

| Method and path | Operation ID | Success | Purpose |
|---|---|---:|---|
| `GET /api/workspaces/{workspace_id}/tabs` | `list_tabs` | 200 | Complete ordered Tab collection |
| `POST /api/workspaces/{workspace_id}/tabs` | `create_tab` | 201 | Create one named fixed-kind Tab |
| `GET /api/workspaces/{workspace_id}/tabs/{tab_id}` | `get_tab` | 200 | Read one Tab |
| `PATCH /api/workspaces/{workspace_id}/tabs/{tab_id}` | `update_tab` | 200 | Partially update one Tab's name or kind-specific presentation settings |
| `DELETE /api/workspaces/{workspace_id}/tabs/{tab_id}` | `delete_tab` | 204 | Cancel and remove the Tab's Analysis forest, then delete the Tab |
| `POST /api/workspaces/{workspace_id}/tabs/{tab_id}/analyses` | `submit_tab_analysis` | 201 | Create one scoped Analysis, optionally with a parent and supersession targets |
| `DELETE /api/workspaces/{workspace_id}/tabs/{tab_id}/analyses` | `clear_tab_analysis` | 204 | Cancel and remove the complete Analysis forest |

Tabs are a discriminated union keyed by `kind`; only common identity, name,
Analysis membership, timestamps, and Revision are shared. Each Tab owns one
matching kind-specific `settings` object, and PATCH uses the corresponding
kind-specific request. Token Frequency and Topic Modelling settings expose
normalized `stop_words`. Topic Modelling settings additionally expose
`words_per_topic` (3-100, default 15) and nullable `projection_selection`. The
latter identifies a succeeded Topic Modelling Analysis in the same Tab plus
cluster count and Top topics per document within that Result's bounds. Null
means both defaults. It is cleared when that Analysis is removed or superseded.

## Analyses

| Method and path | Operation ID | Success | Purpose |
|---|---|---:|---|
| `GET /api/workspaces/{workspace_id}/analyses` | `list_analyses` | 200 | Paginated live Analyses across every Tab forest |
| `GET /api/workspaces/{workspace_id}/analyses/{analysis_id}` | `get_analysis` | 200 | Read one live valid Analysis |
| `POST /api/workspaces/{workspace_id}/analyses/{analysis_id}/cancel` | `cancel_analysis` | 200/202 | Cancel queued work or request running cancellation |
| `GET /api/workspaces/{workspace_id}/analyses/{analysis_id}/result` | `get_analysis_result` | 200 | Stored canonical Result or durable Preview-ready marker |
| `POST /api/workspaces/{workspace_id}/analyses/{analysis_id}/result/query` | `query_analysis_result` | 200 | Typed side-effect-free JSON projection for Topic Modelling cluster-tree cuts, Concordance, or Annotation; Quotation is invalid here |
| `POST /api/workspaces/{workspace_id}/analyses/{analysis_id}/result/tables/quotation-preview/query` | `query_quotation_preview_table` | 200 Arrow | On-demand Quotation Preview document page from the retained snapshot |
| `POST /api/workspaces/{workspace_id}/analyses/{analysis_id}/result/topic-color-groups/query` | `query_topic_color_groups` | 200 | Single-corpus Topic counts grouped by a live metadata column |
| `POST /api/workspaces/{workspace_id}/analyses/{analysis_id}/result/topic-segments/query` | `query_topic_segments` | 200 | One page of a Topic's example segments at a projected Topic count, most typical or random |
| `POST /api/workspaces/{workspace_id}/analyses/{analysis_id}/result/topic-document/query` | `query_topic_document` | 200 | One document with every segment's Topic, for the document viewer |
| `POST /api/workspaces/{workspace_id}/analyses/{analysis_id}/result/download` | `download_result` | 200 file / ZIP | Download, as a `csv`, `xlsx`, `json`, or `parquet` file, the table the given Add to Project request would create; a ZIP when it covers several sources |
| `POST /api/workspaces/{workspace_id}/analyses/{analysis_id}/progress/tables/quotation/query` | `query_quotation_progress_table` | 200 Arrow | One page of the rows a running Quotation Analysis has found so far |
| `GET /api/workspaces/{workspace_id}/analyses/{analysis_id}/result/tables/{table_id}` | `download_analysis_table` | 200 Arrow | Complete immutable Result table |
| `GET /api/workspaces/{workspace_id}/analyses/{analysis_id}/result/tables/{table_id}/projections/{row_unit}/rows` | `get_analysis_table_projection_rows` | 200 Arrow | Document or match page from a nested Run All Result, with optional `sort_by` and `descending` |
| `POST /api/workspaces/{workspace_id}/analyses/{analysis_id}/result/tables/{table_id}/projections/documents/query` | `query_concordance_document_projection` | 200 Arrow | Exact-term/bin-filtered Concordance document page with filtered total-row header |
| `GET /api/workspaces/{workspace_id}/analyses/{analysis_id}/result/tables/{table_id}/projections/{row_unit}/schema` | `get_analysis_table_projection_schema` | 200 Arrow | Zero-row schema for a document or match projection |
| `GET /api/workspaces/{workspace_id}/analyses/{analysis_id}/result/tables/{table_id}/density` | `get_concordance_table_density` | 200 JSON | Whole-Result Concordance density in 100 fixed bins |
| `GET /api/workspaces/{workspace_id}/analyses/{analysis_id}/artifacts/{artifact_name}` | `download_analysis_artifact` | 200 | Download a declared Analysis Artifact snapshot |

Every valid Analysis resource includes required ordered `output_node_ids`.
The list is empty until a publishing Analysis succeeds. Existing single-output
operations return one ID; Topic Modelling Data Block Creation returns topic-data then
topic-meanings IDs for each source in request order. The removed singular field
is not accepted.

`TopicModelingAnalysisRequest.embedding_model` is
`sentence-transformers/all-MiniLM-L6-v2` (default) or
`sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2`;
`max_segment_tokens` (32 upward) must not exceed the model's limit, 256 or
128. A saved request names the model only when it is the multilingual one, and
a request without it means the English model. A request without
`max_segment_tokens` (or with `null`) means Auto: before segmenting, the worker
counts the tokens of every unit the segmentation mode keeps whole, in every
text it reads, and takes the smallest of 32, 64, 128 and 256 within the model's
limit that holds 9 in 10 of them, or the limit when none does. The Result's
`max_segment_tokens` is the size the run used, as set or as Auto chose; it is
absent from Results made before Auto. A saved request leaves the field out when
Auto.

`TopicModelingAnalysisRequest.ungrouped_passages` is `keep` (default), `fit` or
`nearest`: what happens to passages the grouping leaves out. `fit` gives each
one the Topic whose centre it is most similar to, when it is at least as
similar as that Topic's own least similar passage; `nearest` gives every one
its most similar Topic. Topics are found first, so neither adds a Topic, and
representative words come from the passages grouping put in each Topic. A saved
request leaves the field out when `keep`. The Result's
`clustering.ungrouped_segments` is the number of passages in no Topic when the
run finished and `clustering.assigned_segments` how many joined one this way
(null when the run kept them); both are absent from earlier Results. In a
Topic's example passages, `joined` marks a passage that joined after
grouping; `typicality` ranks every passage among the Topic's grouped passages,
measured from their centre, and `outside_topic_range` marks a joined passage
less similar to that centre than every grouped one.

`get_topic_segment_lengths` takes `column`, `segmentation_method` and
`embedding_model`. It counts tokens with that model's tokenizer, special tokens
included, per sentence, line, or (Automatic) whole document; when at least 90%
of the sampled documents exceed the model's limit, Automatic measures
paragraphs instead. It returns the measured `unit`, counts, the model's
`token_limit`, Automatic's `long_document_share`, and nearest-rank
`p50`/`p85`/`p90`/`p95`.

`TopicModelingAnalysisRequest.min_cluster_size` controls the initial HDBSCAN
fit, defaults to 10, and accepts integers from 2 upward. Changing it submits a
new Analysis; it is independent of result-time cluster projection. The Result
contains ordered `sources[]`, authoritative projected `topics[]`, `clustering`
bounds, and a `topic_inclusion` descriptor. `TopicModelingResultQuery` accepts
nullable `cluster_count` and `top_n_topics` and does not expose pagination. An
unfiltered query returns the complete projected Topic list in one response.
Null for both returns the canonical stored Result. An explicit value uses the
immutable projection basis only when it differs from the stored projection.
Invalid N returns 422 `invalid_topic_top_n` with the current 0 or 1..K bounds;
invalid K returns its existing bounded 422, and a missing private projection-
context Artifact returns 410. Topic Modelling Data Block Creation requires the
displayed K and Top N. Selected bubbles publish the deduplicated union of rows
whose Top-N memberships intersect the selection while preserving dominant
`TOPIC_top1` and the complete Topic Coverage.

`POST .../result/topic-color-groups/query` (`query_topic_color_groups`) serves
single-corpus metadata colouring. `TopicColorGroupsQuery` takes the displayed
`cluster_count` and `top_n_topics` plus an optional `column`. The response
always lists `columns`: non-text columns of the live source Data Block with 1
to 8 distinct non-missing values among the run's documents (read through
`source_row_indices`). With a `column`, it adds ordered `groups` (largest
first, missing last) and `topic_counts[topic_id][group_index]`, counted with
the same Top-N-with-ties rule as bubble sizes. Two-corpus results return 400;
an ineligible column returns 400; a missing projection context returns 410.

`AnalysisCreate` contains one discriminated Analysis request, one execution
scope (`preview`, `run_all`, or `supporting`), an optional
`parent_analysis_id`, and ordered unique `supersedes_analysis_ids`. Parents and
supersession targets must belong to the same Tab. Parent links may have
arbitrary depth. Superseded terminal records are removed only after the
replacement succeeds. Cancelling an Analysis cascades to active descendants.
Annotation submissions are linear and must omit parents, Supporting scope, and
supersession targets. Each accepted Annotation Preview or Run All immediately
replaces the Tab's previous Analysis.

Concordance and Quotation Run All Results expose immutable projected-table
descriptors with document and match row resources. Their stored artifacts have
one row per matching document and a nested analysis list; each descriptor also
reports explicit document and match counts. Concordance descriptors expose a
whole-Result density resource. They do not create Data Blocks and therefore retain empty
`output_node_ids`. A `concordance_match_data_block_creation`,
`concordance_document_data_block_creation`, or
`quotation_result_data_block_creation` Supporting Analysis must name the
successful matching Run All parent. Match and Quotation Data Block Creation
requests select columns. Document Data Block Creation carries the exact Review
filter and optional metadata while document and extraction are implicit
required columns. Successful creation atomically commits the requested Derived
Data Blocks; only the Data Block Creation Result carries their output IDs.

`ResultDownloadRequest` carries one `concordance_match_data_block_creation`,
`concordance_document_data_block_creation`,
`quotation_result_data_block_creation`, or `sequential_data_block_creation`
request plus a `format` (`csv` by default, as for Data Block export), and
returns the table that request would add, without creating a Data Block.

Without `sort_by`, projected rows use stable source order and match offsets.
Concordance `matches` projections additionally accept any declared public scalar
artifact field, including source metadata, L1/R1, frequencies, matched text, and
offsets. Internal, unknown, and nested fields are rejected. Explicit Concordance
match sorts use direct case-sensitive Polars ordering with its default null
placement and no secondary tie-breakers, so equal-key order is unspecified.
Concordance document projections and Quotation projections retain their narrower
document/metadata sort contract.

`TokenFrequencyAnalysisRequest.node_tokenizer_models` must contain exactly the
selected Data Block IDs. `ConcordanceAnalysisRequest.node_tokenizer_models`
may contain any subset of selected IDs in Text mode, but must contain exactly
all selected IDs in Tokens mode. Execution and later Result projections use
these immutable request mappings and the retained input snapshot; current Data
Block preferences are never fallbacks.

`ConcordanceAnalysisRequest.ignore_punctuation` is an optional boolean that
defaults to `false`. In Text mode, `true` excludes
punctuation/symbol-only tokens from context counts and L1/R1 while preserving
their original source text in context and extraction strings. Tokens mode
ignores this field because tokenization already removes punctuation.

Configured remote Quotation uses only `/api/v2/quotation/extract`. The request
is version 2 with ordered `{id, text}` documents, and the response must contain
exactly one valid result for every input ID in the same order. Missing,
duplicate, reordered, malformed, or failed documents fail the Analysis.
`QuotationAnalysisRequest.engine` is a required discriminator: local carries
only `type: local`, while remote carries `type: remote` and a required
operator-allowlisted `engine_id`. Wordflow sends no arbitrary options and
accepts no warning, metadata, URL-suffix, or empty-result compatibility shape.

## Bootstrap, Readiness, And Common Semantics

| Method and path | Operation ID | Success | Purpose |
|---|---|---:|---|
| `GET /health/live` | `liveness_check` | 200 | Public: report that the HTTP control plane is responsive |
| `GET /health/ready` | `readiness_check` | 200/503 | Public: report whether the complete Data Root Runtime accepts requests |
| `GET /api/data-root` | `get_data_root` | 200 | Public: Data Root bootstrap state, without multi-user filesystem paths |
| `PUT /api/data-root` | `update_data_root` | 200 | Public, same-origin, single-user: configure or switch the Data Root and its Runtime |

`GET /health/live` (`liveness_check`) is public and returns `200` with
`status: live` while the HTTP control plane functions. `GET /health/ready`
(`readiness_check`) returns `200` only for `status: ready` and `503` for every
other Runtime-manager state.

`GET /api/data-root` returns `state`, `source`, `data_root`,
`suggested_data_root`, `mutable`, `runtime_generation`, optional typed `error`,
and a same-origin `change_token` when mutation is allowed. Multi-user responses
redact paths and the token. `PUT /api/data-root` accepts one absolute server
path or `~`/`~/...` resolved for the account running the backend, and requires
`X-Data-Root-Token`. It returns `403` for operator-managed roots, `409` for
active work or another transition, and `422` for other relative, invalid, or
inaccessible paths. There is no legacy `/health` route or Data Root alias.
Data Root startup, construction, persistence, or rollback failures place the
deepest Python exception type and complete message in both the failed mutation
and the public typed Data Root error resource, without a traceback.

- Addressable creation returns `201` and relative `Location`; accepted import
  submission or running cancellation returns `202`; empty deletion returns
  `204`.
- A Workspace content commit advances its server-ordered Revision and returns a
  strong `ETag`. Clients do not submit `If-Match`.
- A Result before Analysis success is `409 analysis_not_succeeded`; a missing
  successful Artifact is `410 artifact_gone`; a missing retained input required
  for a completed on-demand Result query is `410 analysis_result_unavailable`.
- Cross-user resources are concealed as `404`.
- Current-schema corruption and unsupported Analysis-kind schemas are isolated
  at the smallest attributable child.
  Data Block, Tab, Analysis, and User File Import collections may therefore
  contain an `availability: unavailable` item with its UUID, parent identity,
  safe warning, and either `record_invalid` or `incompatible_schema` reason.
  Incompatible Tabs and Analyses additionally expose `analysis_kind`,
  `stored_schema_version`, and `supported_schema_version`. Healthy siblings
  remain usable; stored bytes are not rewritten or quarantined.
- Validation uses sanitized `422 ApiError` responses with `X-Request-ID`.
- Every 5xx `ApiError` uses the deepest Python exception type and complete,
  unbounded message. Analysis and User File Import failure resources retain the
  same diagnostic. Stack frames and source-code locations remain backend-only.
- Analysis, Workspace SQL, Arrow row-page, and User File Import pagination is one-based and rejects zero.
  Workspace, Tab, Data Block, and User File collections return complete
  deterministic lists; User File tree size is guarded by a response-byte limit.
- Arrow row pages, including Workspace SQL query pages, use one-row lookahead
  and `X-Wordflow-Has-Next`; they do not
  calculate or return total row/page counts. Complete Result tables use one
  self-contained stream. JSON is not a fallback representation for tables.
- Quotation Preview is a source-page exception: it also returns
  `X-Wordflow-Total-Rows`, calculated across all source documents. Its Arrow
  page can be empty while `X-Wordflow-Has-Next` is true because documents
  without quotation matches are omitted after source pagination.
- `/api/events` carries monotonic process-local sequence numbers and resource
  refresh signals. It offers no historical `Last-Event-ID` replay.
