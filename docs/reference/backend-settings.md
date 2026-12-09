# Backend Settings Reference

`ldaca_wordflow.settings.Settings` is the exact configuration authority.
Settings are case-insensitive environment variables whose names match the
fields below in uppercase. Complex tuples use Pydantic's JSON environment
encoding, for example `CORS_ALLOWED_ORIGINS='["https://wordflow.example"]'`.
An environment variable that names no setting is ignored, so a removed
setting left in a deployment does no harm; an unknown keyword passed to
`Settings(...)` is rejected.

## Storage And Capacity

Defaults below are those of `Settings`. Byte sizes are given in bytes, with
the binary unit in brackets. "Unset" means the setting has no value unless the
operator gives one; "empty" means an empty string. Durations are in seconds.

| Setting | Default | Meaning |
|---|---|---|
| `DATA_ROOT` | unset | Optional canonical operator-owned storage root; non-empty values are immutable at runtime |
| `MAX_FILE_UPLOAD_BYTES` | unset | Optional per-upload byte limit. Unset: no limit in any mode; on a hosted server the user's storage quota and `MIN_FREE_DISK_BYTES` bound uploads, and the browser reminds people before an upload over 50 MB (issues 248, 260) |
| `MAX_WORKSPACE_ARCHIVE_BYTES` | unset | Optional Project import limit (compressed bytes). Unset: no limit; a valid Wordflow export imports at any size. Free disk space (`MIN_FREE_DISK_BYTES`), the user's storage quota on a hosted server, and the ZIP checks (safe paths, declared sizes, compression ratio) still apply (issue 409) |
| `MAX_WORKSPACE_EXPORT_BYTES` | unset | Optional Project export limit. Unset: no limit; free disk space bounds it (issue 409). Data Block downloads stay within `MAX_RESPONSE_SNAPSHOT_BYTES` |
| `MAX_DEFAULT_REQUEST_BODY_BYTES` | 2097152 (2 MiB) | Default non-upload request limit |
| `MAX_NODE_STORAGE_BYTES` | 1073741824 (1 GiB) | Per-Data-Block durable output limit |
| `MAX_TEXT_RESPONSE_BYTES` | 8388608 (8 MiB) | Raw-text response limit |
| `MAX_USER_FILE_TREE_RESPONSE_BYTES` | 8388608 (8 MiB) | Complete serialized User File tree response limit |
| `MAX_RESPONSE_SNAPSHOT_BYTES` | 2147483648 (2 GiB) | Per-response snapshot limit |
| `MAX_CONCURRENT_RESPONSE_SNAPSHOTS` | 8 | Snapshot concurrency bound, 1 to 128 |
| `MAX_OPEN_WORKSPACE_BYTES` | 4294967296 (4 GiB) | Hosted process capacity for serialized open Workspace state |
| `MAX_WORKSPACE_NODES` | 10000 | Per-Workspace Data Block bound |
| `MAX_WORKSPACE_SNAPSHOT_BYTES` | 268435456 (256 MiB) | Workspace plan/metadata commit limit |
| `MIN_FREE_DISK_BYTES` | 1073741824 (1 GiB) | Reserved physical free space; zero is allowed |
| `ANALYSIS_EXECUTION_CAPACITY` | 4 | Fast Analyses running at once: every kind not in the other two lanes, such as Token Frequency, Concordance, Trends, and adding Concordance or Quotation Results as Data Blocks |
| `ANALYSIS_MEDIUM_CAPACITY` | 2 | Annotation Analyses (language-model calls) running at once |
| `ANALYSIS_SLOW_CAPACITY` | 2 | Topic Modelling Analyses (including adding their Results as Data Blocks) and Quotation Analyses running at once |
| `USER_FILE_IMPORT_CAPACITY` | 2 | Concurrent complete User File Imports on the independent scheduler |
| `SHUTDOWN_GRACE_SECONDS` | 10 | Shared positive finite Analysis/import termination deadline |
| `MAX_ANALYSIS_STORAGE_BYTES` | 1073741824 (1 GiB) | Private snapshot, output, and Artifact bytes per Analysis |
| `MAX_ANALYSIS_STORAGE_FILES` | 1000 | Private snapshot, output, and Artifact files per Analysis |
| `MAX_TOPIC_PROJECTION_CACHE_ENTRIES` | 16 | Complete Topic projection bases retained per runtime; zero disables |
| `MAX_TOPIC_PROJECTION_CACHE_BYTES` | 67108864 (64 MiB) | Encoded Topic projection basis byte bound; zero disables |
| `MAX_USER_FILE_IMPORT_BYTES` | 1073741824 (1 GiB) | Staged output bytes per User File Import |
| `MAX_USER_FILE_IMPORT_FILES` | 1000 | Staged output files per User File Import |
| `MAX_USER_FILE_IMPORT_RECORD_BYTES` | 65536 (64 KiB) | Strict per-import JSON record limit |
| `MAX_CONCURRENT_WORKSPACE_IMPORTS` | 2 | Archive import concurrency, 1 to 16 |

The internal layout is fixed rather than configurable: `workspaces/` and
`users/` are direct children of every Data Root. Hosted multi-user deployments
also use `deployment.sqlite3`. Single-user runtimes never create, open,
validate, or modify that file, including when a legacy copy already exists.
There is no Workspace-count setting or alternate per-user Workspace directory.
Explicitly open Workspaces remain open until close, deletion, or shutdown;
there is no idle or LRU setting. `MAX_OPEN_WORKSPACE_BYTES` applies only in
hosted multi-user mode, while single-user mode has no process-residency cap.
Hosted per-principal quota is the nullable `users.storage_quota_bytes` policy
in `deployment.sqlite3`, not an environment setting. `NULL` means unlimited;
new hosted users receive the database default of 30 GiB. Single-user storage is
always unlimited. There are no file-count, directory-count, Analysis-count, or
queue-count quotas.

When `DATA_ROOT` is absent, Wordflow reads
`<platform config directory>/au.edu.ldaca.wordflow/settings.json` with
schema `{ "schema_version": 1, "data_root": "..." }`. If no setting exists,
a single-user backend opens
`<platform local application-data directory>/au.edu.ldaca.wordflow/data` and
writes it to `settings.json` once it has opened; a failure leaves the control
plane in `configuration_error` with that root suggested.
Single-user clients may configure or switch this value through the backend;
multi-user clients may not. The backend does not read or migrate Tauri's former
`backend.json` file.

Each `users/<user-id>/` root contains `files/`, `imports/`, and schema-versioned
non-secret `preferences.toml`. In single-user mode, the only root is
`users/root/`, and its write-only Provider Credentials are stored separately in
`provider-credentials.toml` schema 2. That strict file contains the ordered,
UUID-backed Annotation Provider Configuration collection and the independent
Data Portal token. Multi-user personal credentials never use backend user
storage; legacy multi-user credential files are ignored. The backend rejects
linked, malformed, or schema-invalid current files, including schema 1, rather
than interpreting earlier storage layouts.

Analyses run in three lanes by cost, each with its own slots, so quick
Analyses never wait behind Topic Modelling or language-model calls (issue 328).
The three Analysis capacities and `USER_FILE_IMPORT_CAPACITY` accept any
positive integer with no schema ceiling or unlimited sentinel.
`SHUTDOWN_GRACE_SECONDS` must be positive and finite. These five settings are
immutable for one runtime and change only after restart.

The Topic projection cache is process-local and runtime-owned. It stores only
compact, complete, N-independent bases by principal, Workspace, Analysis,
immutable context identity, and cluster count. Entry or byte limit zero
disables retention. Oversized bases still serve their current request, while
failed or invalid projections are never retained.

## Server And Providers

| Setting | Default | Meaning |
|---|---|---|
| `SERVER_HOST` | `127.0.0.1` | Bind host |
| `BACKEND_PORT` | 8001 | Positive listening port, 1 to 65535 |
| `LOG_LEVEL` | `INFO` | Process log level: `DEBUG`, `INFO`, `WARNING`, `ERROR`, or `CRITICAL` |
| `LOG_FILE` | unset | Optional Runtime-active Data Root-relative log file; unset disables file logging |
| `CORS_ALLOWED_ORIGINS` | `[]` | Exact browser Origin allowlist |
| `TRUSTED_HOSTS` | `["localhost","127.0.0.1","::1"]` | Exact HTTP Host allowlist |
| `QUOTATION_SERVICE_TIMEOUT` | 30 | Remote quotation timeout in seconds |
| `QUOTATION_SERVICE_MAX_BATCH_SIZE` | 128 | Remote quotation batch ceiling |
| `QUOTATION_REMOTE_ENGINES` | `[]` | Operator-owned quotation engine allowlist of `{"id", "url"}` origins |
| `UPDATE_CHECK_ENABLED` | `true` | Check the Latest GitHub release for a newer Wordflow when the page opens; the desktop app's backend never checks (issue 386) |
| `DEPLOYMENT_KIND` | unset | `binder`, `server`, `pip`, or `desktop`; unset, the backend detects Binder and the desktop app from their environment, and otherwise uses `server` in multi-user mode and `pip` in single-user mode |
| `UPDATE_CHECK_URL` | `https://github.com/Australian-Text-Analytics-Platform/ldaca-wordflow/releases/latest/download/latest-web-{kind}.json` | Update file to read; `{kind}` is replaced by the deployment kind |
| `SERVER_NOTICE_FILE` | unset | Text file whose Markdown is shown as a notice to every signed-in user of a multi-user server. It is read again when it changes, and a changed text shows again to people who acknowledged the old one (issue 438) |

`SERVER_AI_PROVIDERS_FILE` is read from the environment directly, not through
`Settings`. It names an optional YAML file of LLM providers and embedding
endpoints the server offers to every signed-in person; keys stay in the
environment under the names the file gives, and a wrong file stops start-up.
See [Server AI providers](../runbooks/server-ai-providers.md) (issue 411).

Single-user mode requires a loopback server host. Wildcard CORS and Host values
are invalid. Port zero is accepted only by the desktop launcher before it
constructs final Settings.

## Identity

| Setting | Default | Meaning |
|---|---|---|
| `MULTI_USER` | `false` | Enable hosted multi-user mode |
| `GOOGLE_CLIENT_ID` | empty | Optional hosted Google provider client ID |
| `OIDC_CLIENT_ID` | empty | OIDC client ID |
| `OIDC_CLIENT_SECRET` | empty | OIDC client secret |
| `OIDC_ISSUER` | `https://test.cilogon.aaf.edu.au` | Exact trusted HTTPS issuer: an origin, or an origin with a path such as a Keycloak realm |
| `OIDC_SCOPES` | `["openid","email","profile","org.cilogon.userinfo"]` | OIDC scopes requested at sign-in, as a JSON list; must include `openid` and `email` |
| `OIDC_REDIRECT_URI` | empty | Exact registered callback URL |
| `SESSION_TTL_HOURS` | 24 | Hosted Session lifetime in hours |
| `SESSION_COOKIE_SECURE` | `true` | Require HTTPS Session cookie |

Multi-user mode requires Google, or the complete OIDC client, secret, and
redirect configuration. Before 0.7.16 the OIDC settings were named
`CILOGON_*` (`CILOGON_CLIENT_ID` and so on). Those names are still accepted;
when both are set, the `OIDC_*` one is used. `OIDC_ISSUER` is the provider's exact issuer: an
origin such as `https://cilogon.aaf.edu.au`, or an origin with a path such as
a Keycloak realm `https://sso.example.edu.au/auth/realms/<realm>`. Discovery is
derived internally by appending `/.well-known/openid-configuration` to it, and
the discovered endpoints must be on the issuer's HTTPS host.

`OIDC_SCOPES` defaults to `["openid","email","profile","org.cilogon.userinfo"]`.
Providers other than CILogon may not define `org.cilogon.userinfo`, so set, for
example, `OIDC_SCOPES=["openid","email","profile"]` for Keycloak. Each entry is
one scope token, entries are unique, and `openid` and `email` are required
because sign-in needs the `email` claim.

Identities are kept per issuer: changing `OIDC_ISSUER` never links a sign-in
to an existing identity from another issuer. Email addresses are unique across
users, so someone who already signed in with one issuer and then signs in with
another issuer using the same email is refused ("Email belongs to a different
identity provider"). Use a fresh data folder when moving a deployment to a new
provider.

Single-user identity is not configurable. Startup always provisions and uses
`root` / `Root User` / `root@localhost`.

## LDaCA Data Portal

| Setting | Default | Meaning |
|---|---|---|
| `LDACA_ONI_API_BASE_URL` | `https://data.ldaca.edu.au/api` | Oni API base URL |
| `LDACA_ONI_API_TOKEN` | unset | Optional deployment Data Portal bearer credential, used only by the provider adapter |
| `LDACA_ONI_TIMEOUT` | 30 | Request timeout in seconds |
| `LDACA_ONI_DOWNLOAD_CONCURRENCY` | 8 | Import download concurrency, 1 to 32 |

Single-user Data Portal calls use the root user's credential when configured,
then this deployment token. Multi-user calls use a transient browser-supplied
token when present, then this deployment token. These credentials do not alter
Wordflow's own Session transport.
