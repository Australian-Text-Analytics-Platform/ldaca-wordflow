//! Pinned sample downloads reuse the ordinary file importer and embedded project storage.
use crate::{
    FileImportPlan, FileImportRequest, FileImportSelection,
    error::{Error, Result},
    project::ProjectRuntime,
};
use axum::{Json, extract::State};
use serde::{Deserialize, Serialize};
use std::{
    collections::{HashMap, HashSet},
    path::PathBuf,
    sync::Mutex,
    time::Duration,
};
use tokio::io::AsyncWriteExt;
use uuid::Uuid;

const REPOSITORY: &str = "Australian-Text-Analytics-Platform/ldaca-analytics-sample-data";
#[derive(Clone, Deserialize, Serialize, utoipa::ToSchema)]
#[schema(as = SampleCollection)]
pub(crate) struct Collection {
    id: String,
    name: String,
    description: String,
    total_size_bytes: u64,
    files: Vec<File>,
}
#[derive(Clone, Deserialize, Serialize, utoipa::ToSchema)]
#[schema(as = SampleFile)]
struct File {
    path: String,
    #[serde(default)]
    #[schema(required = true)]
    size_bytes: u64,
    #[serde(default)]
    #[schema(required = true)]
    supported: bool,
}
#[derive(Deserialize, Serialize, utoipa::ToSchema)]
#[schema(as = SampleCatalogue)]
struct Catalogue {
    schema_version: u32,
    collections: Vec<Collection>,
}
#[derive(Serialize, utoipa::ToSchema)]
#[schema(as = SampleSnapshot)]
pub(crate) struct Snapshot {
    commit: String,
    #[serde(flatten)]
    catalogue: Catalogue,
    readmes: Vec<String>,
}
#[derive(Deserialize, utoipa::ToSchema)]
#[serde(deny_unknown_fields)]
pub(crate) struct SampleSelection {
    commit: String,
    file_paths: Vec<String>,
}
#[derive(Deserialize, utoipa::ToSchema)]
#[schema(as = SampleImport)]
#[serde(deny_unknown_fields)]
pub(crate) struct Import {
    preparation: Uuid,
    selected: Option<Vec<FileImportSelection>>,
    #[serde(default)]
    cloud_upload_acknowledged: bool,
}
#[derive(Serialize, utoipa::ToSchema)]
pub(crate) struct SamplePreparation {
    id: Uuid,
    commit: String,
    plan: FileImportPlan,
    report: crate::ImportReport,
}
struct Prepared {
    _temporary: tempfile::TempDir,
    paths: Vec<PathBuf>,
    root: PathBuf,
    report: crate::ImportReport,
}
#[derive(Default)]
pub(crate) struct Preparations(Mutex<HashMap<Uuid, Prepared>>);
impl Preparations {
    pub(crate) fn clear(&self) {
        self.0
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .clear();
    }
    fn take(&self, id: Uuid) -> Result<Prepared> {
        self.0
            .lock()
            .map_err(|_| Error::invalid("Sample preparation unavailable"))?
            .remove(&id)
            .ok_or_else(|| Error::invalid("Sample preparation expired; select the samples again"))
    }
}
fn remote_error(error: reqwest::Error) -> Error {
    Error::new(
        "sample_data_error",
        format!("Could not read the sample repository. Check your connection and retry: {error}"),
    )
}
fn validate_commit(commit: &str) -> Result<()> {
    if commit.len() != 40 || !commit.bytes().all(|byte| byte.is_ascii_hexdigit()) {
        return Err(Error::invalid("Sample revision must be a full commit SHA"));
    }
    Ok(())
}
fn valid_path(path: &str) -> bool {
    !path.is_empty()
        && path
            .split('/')
            .all(|part| !part.is_empty() && part != "." && part != "..")
        && path
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"/_-.".contains(&b))
}
fn format(path: &str) -> String {
    path.rsplit('.')
        .next()
        .unwrap_or_default()
        .to_ascii_lowercase()
}
fn is_readme(path: &str) -> bool {
    path.rsplit('/')
        .next()
        .is_some_and(|name| name.eq_ignore_ascii_case("readme.md"))
}
fn supported(path: &str) -> bool {
    !is_readme(path) && (format(path) == "zip" || crate::project::imports::supported(&format(path)))
}
fn raw(commit: &str, path: &str) -> String {
    format!("https://raw.githubusercontent.com/{REPOSITORY}/{commit}/{path}")
}
async fn catalogue_at(client: &reqwest::Client, commit: &str) -> Result<Catalogue> {
    validate_commit(commit)?;
    let mut catalogue = client
        .get(raw(commit, "catalogue.json"))
        .timeout(Duration::from_secs(30))
        .send()
        .await
        .map_err(remote_error)?
        .error_for_status()
        .map_err(remote_error)?
        .json::<Catalogue>()
        .await
        .map_err(remote_error)?;
    if catalogue.schema_version != 1 {
        return Err(Error::invalid("Unsupported sample catalogue version"));
    }
    for file in catalogue
        .collections
        .iter_mut()
        .flat_map(|col| &mut col.files)
    {
        if !valid_path(&file.path) {
            return Err(Error::invalid("Invalid sample catalogue path"));
        }
        file.supported = supported(&file.path);
    }
    Ok(catalogue)
}
async fn latest(client: &reqwest::Client) -> Result<Snapshot> {
    #[derive(Deserialize)]
    struct Commit {
        sha: String,
    }
    let commit = client
        .get(format!(
            "https://api.github.com/repos/{REPOSITORY}/commits/main"
        ))
        .header(reqwest::header::USER_AGENT, "Wordflow")
        .timeout(Duration::from_secs(30))
        .send()
        .await
        .map_err(remote_error)?
        .error_for_status()
        .map_err(remote_error)?
        .json::<Commit>()
        .await
        .map_err(remote_error)?
        .sha;
    let catalogue = catalogue_at(client, &commit).await?;
    // Include READMEs on ancestor folders as well as catalogue collection roots.
    #[derive(Deserialize)]
    struct Entry {
        path: String,
    }
    #[derive(Deserialize)]
    struct Tree {
        tree: Vec<Entry>,
        truncated: bool,
    }
    let tree = client
        .get(format!(
            "https://api.github.com/repos/{REPOSITORY}/git/trees/{commit}?recursive=1"
        ))
        .header(reqwest::header::USER_AGENT, "Wordflow")
        .timeout(Duration::from_secs(30))
        .send()
        .await
        .map_err(remote_error)?
        .error_for_status()
        .map_err(remote_error)?
        .json::<Tree>()
        .await
        .map_err(remote_error)?;
    if tree.truncated {
        return Err(Error::invalid("Sample repository tree is incomplete"));
    }
    let readmes = tree
        .tree
        .into_iter()
        .map(|entry| entry.path)
        .filter(|path| valid_path(path) && is_readme(path) && relevant_readme(&catalogue, path))
        .collect();
    Ok(Snapshot {
        commit,
        catalogue,
        readmes,
    })
}
fn relevant_readme(catalogue: &Catalogue, path: &str) -> bool {
    let folder = path
        .rsplit_once('/')
        .map(|(folder, _)| format!("{folder}/"))
        .unwrap_or_default();
    catalogue
        .collections
        .iter()
        .flat_map(|col| &col.files)
        .any(|file| file.path.starts_with(&folder))
}
fn selected_files(catalogue: &Catalogue, paths: &[String]) -> Result<Vec<String>> {
    if paths.is_empty() {
        return Err(Error::invalid("Select at least one sample file"));
    }
    let mut selected = HashSet::new();
    paths
        .iter()
        .filter(|path| selected.insert((*path).clone()))
        .map(|path| {
            catalogue
                .collections
                .iter()
                .flat_map(|col| &col.files)
                .find(|file| file.path == *path && file.supported)
                .map(|file| file.path.clone())
                .ok_or_else(|| {
                    Error::invalid(format!("Sample file is no longer available: {path}"))
                })
        })
        .collect()
}
#[utoipa::path(get, path = "/api/project/samples", operation_id = "samples_catalogue", tag = "samples", responses((status = 200, body = Snapshot), (status = 400, description = "Invalid request or operation failed", body = crate::error::ErrorEnvelope), (status = 403, description = "Origin not allowed", body = crate::error::ErrorEnvelope), (status = 404, description = "Resource unavailable", body = crate::error::ErrorEnvelope), (status = 409, description = "Operation conflict", body = crate::error::ErrorEnvelope), (status = 500, description = "Internal operation error", body = crate::error::ErrorEnvelope), (status = 503, description = "Backend stopping", body = crate::error::ErrorEnvelope)))]
pub(crate) async fn catalogue(State(project): State<ProjectRuntime>) -> Result<Json<Snapshot>> {
    let operation = project.operation()?;
    tokio::select! {
        result = latest(project.client()) => result.map(Json),
        () = operation.cancellation.cancelled() => Err(Error::new("interrupted", "Operation interrupted")),
    }
}
async fn download(client: &reqwest::Client, url: &str, path: &std::path::Path) -> Result<()> {
    if let Some(parent) = path.parent() {
        tokio::fs::create_dir_all(parent).await?;
    }
    let mut response = client
        .get(url)
        .send()
        .await
        .map_err(remote_error)?
        .error_for_status()
        .map_err(remote_error)?;
    let mut output = tokio::fs::File::create(path).await?;
    while let Some(chunk) = response.chunk().await.map_err(remote_error)? {
        output.write_all(&chunk).await?;
    }
    output.flush().await?;
    Ok(())
}
#[utoipa::path(post, path = "/api/project/samples/prepare", operation_id = "samples_prepare", tag = "samples", request_body = SampleSelection, responses((status = 200, body = SamplePreparation, headers(("x-wordflow-task-id" = String, description = "Accepted task identity"))), (status = 400, description = "Invalid request or operation failed", body = crate::error::ErrorEnvelope, headers(("x-wordflow-task-id" = Option<String>, description = "Accepted task identity, including task failures"))), (status = 403, description = "Origin not allowed", body = crate::error::ErrorEnvelope, headers(("x-wordflow-task-id" = Option<String>, description = "Accepted task identity, including task failures"))), (status = 404, description = "Resource unavailable", body = crate::error::ErrorEnvelope, headers(("x-wordflow-task-id" = Option<String>, description = "Accepted task identity, including task failures"))), (status = 409, description = "Operation conflict", body = crate::error::ErrorEnvelope, headers(("x-wordflow-task-id" = Option<String>, description = "Accepted task identity, including task failures"))), (status = 500, description = "Internal operation error", body = crate::error::ErrorEnvelope, headers(("x-wordflow-task-id" = Option<String>, description = "Accepted task identity, including task failures"))), (status = 503, description = "Backend stopping", body = crate::error::ErrorEnvelope, headers(("x-wordflow-task-id" = Option<String>, description = "Accepted task identity, including task failures")))))]
pub(crate) async fn prepare(
    State(project): State<ProjectRuntime>,
    crate::api::InputJson(input): crate::api::InputJson<SampleSelection>,
) -> Result<axum::response::Response> {
    // Validate the complete selection before downloading any files.
    project.ensure_writable().await?;
    let operation = project.operation()?;
    let catalogue = tokio::select! {
        result = catalogue_at(project.client(), &input.commit) => result?,
        () = operation.cancellation.cancelled() => return Err(Error::new("interrupted", "Sample preparation cancelled")),
    };
    let paths = selected_files(&catalogue, &input.file_paths)?;
    drop(operation);
    let runtime = project.clone();
    let task = project.submit_task("Download sample data", move |context| async move {
        prepare_downloads(runtime, input, paths, context).await
    })?;
    crate::api::task_response(task).await
}
async fn prepare_downloads(
    runtime: ProjectRuntime,
    input: SampleSelection,
    paths: Vec<String>,
    context: crate::TaskContext,
) -> Result<Json<SamplePreparation>> {
    let operation = runtime.operation()?;
    let temporary = tempfile::tempdir_in(runtime.temporary_directory()?)?;
    let root = temporary.path().to_path_buf();
    let mut report = crate::ImportReport::pending(paths.iter().cloned().map(|path| (path, None)));
    report.publish();
    let mut downloaded = Vec::new();
    for (index, path) in paths.into_iter().enumerate() {
        context.check_cancelled()?;
        context.progress(format!("Downloading {path}"), None);
        let destination = root.join(&path);
        let url = raw(&input.commit, &path);
        let result = tokio::select! {
            result = download(runtime.client(), &url, &destination) => result,
            () = operation.cancellation.cancelled() => return Err(Error::new("interrupted", "Sample download cancelled")),
        };
        match result {
            Ok(()) => downloaded.push(destination),
            Err(error) => {
                report.complete(index, &Err(error));
            }
        }
        report.publish();
    }
    report
        .items
        .retain(|item| item.outcome == crate::ImportOutcome::Failed);
    report.publish();
    if downloaded.is_empty() {
        report.finish()?;
    }
    let request = FileImportRequest {
        paths: downloaded.clone(),
        root: Some(root.clone()),
        selected: None,
        cloud_upload_acknowledged: false,
    };
    let plan = runtime
        .inspect_sample_files(request)
        .await
        .map_err(|mut error| {
            error.message = error
                .message
                .replace(root.to_string_lossy().as_ref(), "[sample preparation]");
            error
        })?;
    context.check_cancelled()?;
    let id = Uuid::new_v4();
    runtime
        .sample_preparations()
        .0
        .lock()
        .map_err(|_| Error::invalid("Sample preparation unavailable"))?
        .insert(
            id,
            Prepared {
                _temporary: temporary,
                paths: downloaded,
                root,
                report: report.clone(),
            },
        );
    Ok(Json(SamplePreparation {
        id,
        commit: input.commit,
        plan,
        report,
    }))
}
#[derive(Deserialize, utoipa::ToSchema)]
pub(crate) struct SampleHandle {
    preparation: Uuid,
}
#[utoipa::path(post, path = "/api/project/samples/discard", operation_id = "samples_discard", tag = "samples", request_body = SampleHandle, responses((status = 200), (status = 400, description = "Invalid request or operation failed", body = crate::error::ErrorEnvelope), (status = 403, description = "Origin not allowed", body = crate::error::ErrorEnvelope), (status = 404, description = "Resource unavailable", body = crate::error::ErrorEnvelope), (status = 409, description = "Operation conflict", body = crate::error::ErrorEnvelope), (status = 500, description = "Internal operation error", body = crate::error::ErrorEnvelope), (status = 503, description = "Backend stopping", body = crate::error::ErrorEnvelope)))]
pub(crate) async fn discard(
    State(project): State<ProjectRuntime>,
    crate::api::InputJson(input): crate::api::InputJson<SampleHandle>,
) -> Result<Json<()>> {
    let _operation = project.operation()?;
    // Idempotent so cleanup may race completion or project teardown.
    project
        .sample_preparations()
        .0
        .lock()
        .map_err(|_| Error::invalid("Sample preparation unavailable"))?
        .remove(&input.preparation);
    Ok(Json(()))
}
#[utoipa::path(post, path = "/api/project/samples/import", operation_id = "samples_import", tag = "samples", request_body = Import, responses((status = 200, body = crate::FileImportResult, headers(("x-wordflow-task-id" = String, description = "Accepted task identity"))), (status = 400, description = "Invalid request or operation failed", body = crate::error::ErrorEnvelope, headers(("x-wordflow-task-id" = Option<String>, description = "Accepted task identity, including task failures"))), (status = 403, description = "Origin not allowed", body = crate::error::ErrorEnvelope, headers(("x-wordflow-task-id" = Option<String>, description = "Accepted task identity, including task failures"))), (status = 404, description = "Resource unavailable", body = crate::error::ErrorEnvelope, headers(("x-wordflow-task-id" = Option<String>, description = "Accepted task identity, including task failures"))), (status = 409, description = "Operation conflict", body = crate::error::ErrorEnvelope, headers(("x-wordflow-task-id" = Option<String>, description = "Accepted task identity, including task failures"))), (status = 500, description = "Internal operation error", body = crate::error::ErrorEnvelope, headers(("x-wordflow-task-id" = Option<String>, description = "Accepted task identity, including task failures"))), (status = 503, description = "Backend stopping", body = crate::error::ErrorEnvelope, headers(("x-wordflow-task-id" = Option<String>, description = "Accepted task identity, including task failures")))))]
pub(crate) async fn import(
    State(project): State<ProjectRuntime>,
    crate::api::InputJson(input): crate::api::InputJson<Import>,
) -> Result<axum::response::Response> {
    let runtime = project.clone();
    let task = project.submit_task("Import sample data", move |context| async move {
        let prepared = runtime.sample_preparations().take(input.preparation)?;
        let result = runtime
            .import_sample_files(FileImportRequest {
                paths: prepared.paths.clone(),
                root: Some(prepared.root.clone()),
                selected: input.selected,
                cloud_upload_acknowledged: input.cloud_upload_acknowledged,
            })
            .await;
        let mut report = context.import_report_snapshot();
        report.items.extend(prepared.report.items);
        report.publish();
        match result {
            Ok(mut result) => {
                result.report = report;
                Ok(Json(result))
            }
            Err(mut error) => {
                error.message = error.message.replace(
                    prepared.root.to_string_lossy().as_ref(),
                    "[sample preparation]",
                );
                Err(error)
            }
        }
    })?;
    crate::api::task_response(task).await
}
#[derive(Deserialize, utoipa::ToSchema)]
pub(crate) struct SampleReadmeRequest {
    commit: String,
    path: String,
}
#[derive(Serialize, utoipa::ToSchema)]
pub(crate) struct SampleReadme {
    content: String,
    url: String,
}
#[utoipa::path(post, path = "/api/project/samples/readme", operation_id = "samples_readme", tag = "samples", request_body = SampleReadmeRequest, responses((status = 200, body = SampleReadme), (status = 400, description = "Invalid request or operation failed", body = crate::error::ErrorEnvelope), (status = 403, description = "Origin not allowed", body = crate::error::ErrorEnvelope), (status = 404, description = "Resource unavailable", body = crate::error::ErrorEnvelope), (status = 409, description = "Operation conflict", body = crate::error::ErrorEnvelope), (status = 500, description = "Internal operation error", body = crate::error::ErrorEnvelope), (status = 503, description = "Backend stopping", body = crate::error::ErrorEnvelope)))]
pub(crate) async fn readme(
    State(project): State<ProjectRuntime>,
    crate::api::InputJson(input): crate::api::InputJson<SampleReadmeRequest>,
) -> Result<Json<SampleReadme>> {
    let operation = project.operation()?;
    tokio::select! {
        result = async {
            let catalogue = catalogue_at(project.client(), &input.commit).await?;
            if !valid_path(&input.path) || !is_readme(&input.path) || !relevant_readme(&catalogue, &input.path) { return Err(Error::invalid("Unknown sample README")); }
            let url = raw(&input.commit, &input.path);
            let content = project.client().get(&url).timeout(Duration::from_secs(30)).send().await.map_err(remote_error)?
                .error_for_status().map_err(remote_error)?.text().await.map_err(remote_error)?;
            Ok(Json(SampleReadme { content, url }))
        } => result,
        () = operation.cancellation.cancelled() => Err(Error::new("interrupted", "Operation interrupted")),
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[tokio::test]
    async fn downloaded_formats_publish_tables_release_handles_and_reopen_offline() {
        use std::io::Write;
        let project = ProjectRuntime::new(tokio_util::sync::CancellationToken::new());
        let directory = tempfile::tempdir().unwrap();
        let project_path = directory.path().join("samples.wfpj");
        project.create(Some(project_path.clone())).await.unwrap();
        let temporary = tempfile::tempdir().unwrap();
        let root = temporary.path().to_path_buf();
        let inputs = root.join("dataset");
        std::fs::create_dir(&inputs).unwrap();
        std::fs::write(inputs.join("tweets.csv"), "id,text\n1,世界\n").unwrap();
        std::fs::write(inputs.join("notes.txt"), "A complete text document").unwrap();
        std::fs::write(inputs.join("paper.pdf"), "No cloud upload without consent").unwrap();
        let mut workbook = rust_xlsxwriter::Workbook::new();
        workbook
            .add_worksheet()
            .set_name("First")
            .unwrap()
            .write_string(0, 0, "text")
            .unwrap()
            .write_string(1, 0, "First worksheet")
            .unwrap();
        workbook
            .add_worksheet()
            .set_name("Second")
            .unwrap()
            .write_string(0, 0, "text")
            .unwrap()
            .write_string(1, 0, "Second worksheet")
            .unwrap();
        workbook.save(inputs.join("book.xlsx")).unwrap();
        let archive = std::fs::File::create(inputs.join("texts.zip")).unwrap();
        let mut zip = zip::ZipWriter::new(archive);
        zip.start_file("article.txt", zip::write::SimpleFileOptions::default())
            .unwrap();
        zip.write_all("Archive text — multilingual".as_bytes())
            .unwrap();
        zip.start_file("numbers.csv", zip::write::SimpleFileOptions::default())
            .unwrap();
        zip.write_all(b"n\n42\n").unwrap();
        zip.finish().unwrap();
        let paths: Vec<_> = [
            "tweets.csv",
            "notes.txt",
            "paper.pdf",
            "book.xlsx",
            "texts.zip",
        ]
        .map(|name| inputs.join(name))
        .into();
        let request = FileImportRequest {
            paths: paths.clone(),
            root: Some(root.clone()),
            selected: None,
            cloud_upload_acknowledged: false,
        };
        let plan = project.inspect_sample_files(request).await.unwrap();
        assert!(
            plan.files
                .iter()
                .any(|file| file.path == "dataset/texts/article.txt")
        );
        let id = Uuid::new_v4();
        project.sample_preparations().0.lock().unwrap().insert(
            id,
            Prepared {
                _temporary: temporary,
                paths,
                root: root.clone(),
                report: crate::ImportReport::default(),
            },
        );
        let response = import(
            State(project.clone()),
            crate::api::InputJson(Import {
                preparation: id,
                selected: None,
                cloud_upload_acknowledged: false,
            }),
        )
        .await
        .unwrap();
        assert_eq!(response.status(), axum::http::StatusCode::OK);
        let body = axum::body::to_bytes(response.into_body(), usize::MAX)
            .await
            .unwrap();
        let result: serde_json::Value = serde_json::from_slice(&body).unwrap();
        assert_eq!(result["table_names"].as_array().unwrap().len(), 6);
        assert!(
            result["report"]["items"]
                .as_array()
                .unwrap()
                .iter()
                .any(|item| item["error"]["code"] == "cloud_upload_confirmation_required")
        );
        assert!(
            !String::from_utf8(body.to_vec())
                .unwrap()
                .contains(root.to_string_lossy().as_ref())
        );
        assert!(
            !root.exists(),
            "consumed preparation releases downloaded bytes"
        );
        assert!(project.sample_preparations().take(id).is_err());
        project.close().await.unwrap();
        let reopened = ProjectRuntime::new(tokio_util::sync::CancellationToken::new());
        reopened.open(project_path).await.unwrap();
        let snapshot = reopened.snapshot().await.unwrap();
        let connection = duckdb::Connection::open(snapshot.path()).unwrap();
        let tables: i64 = connection
            .query_row(
                "SELECT count(*) FROM duckdb_tables() WHERE schema_name='data'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(tables, 6);
        let text: String = connection
            .query_row("SELECT text FROM data.tweets", [], |row| row.get(0))
            .unwrap();
        assert_eq!(text, "世界");
        drop(connection);
        reopened.close().await.unwrap();
    }
    #[tokio::test]
    async fn dismiss_and_project_close_release_unused_preparations() {
        let project = ProjectRuntime::new(tokio_util::sync::CancellationToken::new());
        project.create(None).await.unwrap();
        for dismiss in [true, false] {
            let temporary = tempfile::tempdir().unwrap();
            let root = temporary.path().to_path_buf();
            let id = Uuid::new_v4();
            project.sample_preparations().0.lock().unwrap().insert(
                id,
                Prepared {
                    _temporary: temporary,
                    paths: vec![],
                    root: root.clone(),
                    report: crate::ImportReport::default(),
                },
            );
            if dismiss {
                let _ = discard(
                    State(project.clone()),
                    crate::api::InputJson(SampleHandle { preparation: id }),
                )
                .await
                .unwrap();
                let _ = discard(
                    State(project.clone()),
                    crate::api::InputJson(SampleHandle { preparation: id }),
                )
                .await
                .unwrap();
            } else {
                project.close().await.unwrap();
            }
            assert!(!root.exists());
        }
    }
    #[tokio::test]
    async fn streamed_download_rejects_partial_and_http_error_responses() {
        use axum::{Router, routing::get};
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        let server = tokio::spawn(async move {
            axum::serve(
                listener,
                Router::new()
                    .route("/data", get(|| async { "text\nDownloaded\n" }))
                    .route(
                        "/partial",
                        get(|| async {
                            axum::body::Body::from_stream(futures_util::stream::iter([
                                Ok(axum::body::Bytes::from_static(b"partial")),
                                Err(std::io::Error::new(
                                    std::io::ErrorKind::UnexpectedEof,
                                    "Transfer interrupted",
                                )),
                            ]))
                        }),
                    )
                    .route(
                        "/missing",
                        get(|| async { axum::http::StatusCode::NOT_FOUND }),
                    ),
            )
            .await
            .unwrap();
        });
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("nested/data.csv");
        let client = reqwest::Client::new();
        download(&client, &format!("http://{address}/data"), &path)
            .await
            .unwrap();
        assert_eq!(std::fs::read_to_string(path).unwrap(), "text\nDownloaded\n");
        assert!(
            download(
                &client,
                &format!("http://{address}/missing"),
                &directory.path().join("missing")
            )
            .await
            .is_err()
        );
        assert!(
            download(
                &client,
                &format!("http://{address}/partial"),
                &directory.path().join("partial")
            )
            .await
            .is_err()
        );
        server.abort();
    }
    #[test]
    fn selection_accepts_all_import_formats_but_never_readmes_or_unknown_paths() {
        let mut catalogue: Catalogue = serde_json::from_value(serde_json::json!({"schema_version":1,"collections":[{"id":"test","name":"Test","description":"","total_size_bytes":0,"files":[{"path":"test/data.csv","supported":true},{"path":"test/book.xlsx","supported":true},{"path":"test/README.md"}]}]})).unwrap();
        assert_eq!(
            selected_files(
                &catalogue,
                &["test/data.csv".into(), "test/data.csv".into()]
            )
            .unwrap(),
            vec!["test/data.csv"]
        );
        assert!(selected_files(&catalogue, &["test/README.md".into()]).is_err());
        assert!(selected_files(&catalogue, &["test/missing.csv".into()]).is_err());
        assert!(selected_files(&catalogue, &[]).is_err());
        for extension in [
            "csv", "tsv", "xlsx", "txt", "pdf", "zip", "parquet", "arrow", "avro", "ods",
        ] {
            assert!(supported(&format!("test/data.{extension}")));
        }
        assert!(!supported("test/README.md"));
        assert!(!supported("test/script.py"));
        assert!(!valid_path("../secret"));
        assert!(!valid_path("/secret"));
        assert!(validate_commit("main").is_err());
        catalogue.collections[0].files.clear();
        assert!(!relevant_readme(&catalogue, "test/README.md"));
    }
}
