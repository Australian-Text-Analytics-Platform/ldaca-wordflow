# Application storage contract

`wordflow-storage` owns directory values and the versioned preferences schema.
Desktop resolves those values with Tauri's `PathResolver`; headless launchers use
`dirs` with the same platform conventions. Analysis libraries receive explicit
paths and do not select an application identity or modify the process environment.

| Category | Browser path beneath `DATA_DIR/<id>` | Ownership |
| --- | --- | --- |
| Config | `config/` | `preferences.json`, nonsecret `ai-providers.json`, private `credentials.json` |
| Data | `state/` | Durable application state |
| Local data | `local/` | Host-local persistent state, worker socket and lock |
| Cache | `cache/` | HF hub trees, Lindera, UDPipe, ICU, language assets, reusable token/embedding databases |
| Logs | `logs/` | Worker log |
| Temporary | `tmp/` | Untitled projects, Arrow responses, staging and database spills |
| Upload library | `data/` | Uploaded originals, independent of imported Data Blocks |
| Project library | `projects/` | Saved `.wfpj` files |

Single-user mode uses `admin`. Multi-user mode uses an immutable UUID associated
with a verified OIDC issuer and subject. Email and display names never select
paths. Gateway authentication state is outside user roots, at
`DATA_DIR/.system/auth.sqlite3`.

`--data-dir` overrides `DATA_DIR`. Otherwise the standalone server uses the native
application data directory for `<identity>.web`. If that directory does not exist
but the legacy `<identity>.server` directory does, it continues using the legacy
directory without moving files. When both exist, `.web` takes precedence. Explicit
`--data-dir` and `DATA_DIR` paths bypass this fallback. Desktop identities are
`au.edu.ldaca.wordflow`, `.dev` and `.test`. Test launchers resolve paths through
`cargo run -p wordflow-storage --bin wordflow-storage -- --identity <Dev-or-Test-ID>`;
the command emits JSON and does not create directories. Production is rejected
by this development-tool command.

App-owned temporary files and DuckDB spills use the supplied temporary directory.
Atomic publication stages beside the destination, including explicitly selected
desktop export and Save As destinations. Packaged resources are read-only.
Browser downloads remain owned by the browser. Explicitly selected desktop
project files may be shared between identities; identity separation does not copy
those files. OS-managed WebView profiles, credential stores and native recent
items retain their own adapters and isolation procedures.

Upload destinations, new-project and Save As destinations, and the ICU cache
must support hard links. Wordflow stages beside each destination so installation
uses a same-filesystem, no-overwrite hard link. The destination filesystem must
permit that operation for the service account or desktop user. A failed link
reports its original filesystem error; there is no copy or rename fallback.
Moving staging to a different filesystem does not relax this requirement.

## Preferences

`config/preferences.json` contains this complete JSON object:

```json
{
  "schemaVersion": 2,
  "theme": "light-2026",
  "layout": {
    "sidebarWidth": 208,
    "asidePanelRatio": 0.3,
    "projectGraphRatio": 0.5
  },
  "recentDataFiles": [],
  "hiddenTools": [],
  "guidance": {
    "enabled": true,
    "acknowledgments": {}
  }
}
```

Theme is `light-2026` or `dark-2026`. Sidebar width is 160–400 pixels; right panel
ratio is 0.15–0.8 and project graph ratio is 0.2–0.8. Ratios must be finite.
Recent import references retain at most ten entries per host: absolute desktop paths
and server-relative data-library names in the browser. Removing a recent entry
changes history only. Browser uploads remain in the data library until explicitly
deleted through Project & Data. Project settings,
analyses and drafts retain their project/runtime owners. Desktop updater state
remains separately owned by `updater-settings.json` in the resolved app data directory.
Hidden tools use current tool IDs; Data Loader cannot be hidden. Guidance
acknowledgments map hint IDs to positive versions. An acknowledgment patch merges
the highest version against the latest file. Guidance history reset clears only
acknowledgments and preserves the enable choice. Version-1 files load with defaults
for these fields and upgrade to version 2 on the next successful write; archived
preference stores are not imported.

Desktop commands are `get_preferences`, `patch_preferences` and
`reset_preferences`; successful writes emit `preferences-changed`. Tauri Store
is the desktop persistence adapter at the resolved config path. Browser uses
`GET/PATCH /api/preferences` and `POST /api/preferences/reset`, with serialized
atomic JSON replacement. Standalone browser windows share one user-scoped
`/api/server/events` connection for preference and project-registry invalidations.
The API-only development preview uses `/api/preferences/events`.
Patches merge against the latest file. Startup loads preferences before rendering
the editor or updater. Missing files use defaults. Invalid/future files are
preserved and reported, and require an explicit reset or operator repair. Save
errors retain the last confirmed UI state and are surfaced to the user.

Theme, sidebar width and recent files no longer read or write browser localStorage.
The two layout ratio fields remain accepted for wire/file compatibility, but the
Editor graph/Data View and right-panel splitters use window-local ratios until
reload. Their current default ratios are 0.5 and 0.3. Tools fits its contents until
manually resized; sidebar section ratios likewise reset on reload.

## Credentials and model caches

PaddleOCR uses the shared build-time `PADDLEOCR_ACCESS_TOKEN`, compiled only into
native Rust. It never enters frontend assets, project files, preferences, task
reports or logs. Local direnv loads ignored `.envrc.local`; release jobs receive
GitHub Secrets. Rotation requires rebuilding and redistributing packages. This
distributed credential is extractable from native binaries and cannot enforce
per-installation quotas. Provider responses govern the shared account allowance.
See the [release setup](../runbooks/desktop-runtime.md#paddleocr-release-credential).

PDF originals belong to project-private BLOB storage with managed provenance
ownership, not host caches. Moving a project needs no external original path.
The per-tab/window cloud-upload acknowledgment uses
`wordflow.pdf-cloud-consent.v1` in sessionStorage and is not a credential.

User-entered AI keys and LDaCA access tokens default to **This window**. A window
credential lives in renderer memory and clears when the window reloads or signs
out. **Save for this user** writes the actual secret to an atomically replaced
`config/credentials.json` under the host user or authenticated account root.
The file follows the platform's private file permissions. Ordinary preferences
and connection metadata endpoints return only credential status and ownership.
Deleting or changing a credential does not affect already accepted operations.

Legacy desktop or single-user keys in the OS credential store and legacy
account-partitioned browser keys remain usable until explicitly changed or
removed. A successful move removes the older copy. Browser key lookup uses
`wordflow-provider-credentials:v1:<account-UUID>` for the legacy mode only.

Window AI keys accompany model discovery and inference in the operation headers
`x-wordflow-ai-provider` and `x-wordflow-ai-key`. The Rust request adapter retains
the key for the accepted operation. Saved keys resolve inside the owning host.
Portal operations use an explicitly supplied window token or resolve the saved
token inside the host. Public collections work without a credential. Secrets
are excluded from project files, stored analysis requests, logs and frontend
query and mutation caches.

## Storage inspection

`GET /api/storage/locations` returns resolved directory categories, paths and
existence plus web project/data libraries. Single-user paths are server-side;
multi-user paths are worker-side. Native `get_storage_locations` reports desktop
locations. Native `open_storage_directory` accepts a directory category, resolves
it in the host and opens only an existing directory. It does not accept an
arbitrary renderer path. Settings provides native folder opening or web path
copying, without live directory switching.

`GET /api/storage/caches` inspects only `tokens.duckdb` and
`embeddings.duckdb` plus their WAL bytes, on explicit request. Settings confirms
`DELETE /api/storage/caches/{cache}` separately for `tokens` or `embeddings`.
The library owns shared cross-process computation leases and the existing short
DuckDB file lock. Clear takes a nonblocking exclusive lease and returns `cache_busy`
(409) if work still holds a lease, including an unlocked miss computation. Handles
close before file removal. Lock sidecars remain; deleting a sidecar could split
waiting processes between different locks. Models, language/ICU assets, projects
and owned analysis artifacts are outside this maintenance boundary. No cache quota
or automatic clearing is introduced.

Clearing embeddings can leave a retained Topic adjustment without its exact
segment vectors. That adjustment reports an ordinary error requesting Rerun;
clearing does not automatically recompute embeddings or alter saved results.

Wordflow explicitly supplies HF, tokenizer, embedding and Lindera asset contexts;
registries include that context in their keys. It does not use ambient `HF_HOME`,
`LINDERA_DICT_PATH`, `WORDFLOW_CACHE_DIR`, `WORDFLOW_EMBEDDING_CACHE` or production
quotation overrides. Host ICU resource overrides remain explicit. Workers accept
resource overrides only inside `/wordflow` or packaged resources.

See [server ownership](../architecture/backend/server.md),
[desktop ownership](../architecture/frontend/desktop.md) and
[manual cutover](../runbooks/storage-cutover.md).
