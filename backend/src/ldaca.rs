//! ONI access uses the existing Arrow adapter; imports commit stored project tables.
use crate::{
    error::{Error, Result},
    project::ProjectRuntime,
};
use axum::{Json, extract::State};
use serde::Deserialize;
use serde_json::Value;

#[derive(Deserialize, utoipa::ToSchema)]
#[schema(as = LdacaSearchMethod)]
#[serde(rename_all = "snake_case")]
enum SearchMethod {
    Keyword,
    Identifier,
}

#[derive(Deserialize, utoipa::ToSchema)]
#[schema(as = LdacaSearch)]
#[serde(deny_unknown_fields)]
pub(crate) struct Search {
    token: Option<String>,
    method: SearchMethod,
    query: String,
}
#[derive(Deserialize, utoipa::ToSchema)]
#[schema(as = LdacaImport)]
#[serde(deny_unknown_fields)]
pub(crate) struct Import {
    token: Option<String>,
    identifier: String,
}
#[derive(Deserialize, utoipa::ToSchema)]
pub(crate) struct PortalCredentialUpdate {
    token: Option<String>,
}

#[derive(serde::Serialize, utoipa::ToSchema)]
pub(crate) struct PortalCredentialStatus {
    saved: bool,
}

#[utoipa::path(get, path = "/api/project/ldaca/credential", responses((status = 200, body = PortalCredentialStatus), (status = 400, body = crate::error::ErrorEnvelope)))]
pub(crate) async fn credential(
    State(project): State<ProjectRuntime>,
) -> Result<Json<PortalCredentialStatus>> {
    Ok(Json(PortalCredentialStatus {
        saved: project.ai().portal_token().await?.is_some(),
    }))
}

#[utoipa::path(put, path = "/api/project/ldaca/credential", request_body = PortalCredentialUpdate, responses((status = 200, body = PortalCredentialStatus), (status = 400, body = crate::error::ErrorEnvelope)))]
pub(crate) async fn save_credential(
    State(project): State<ProjectRuntime>,
    input: std::result::Result<
        Json<PortalCredentialUpdate>,
        axum::extract::rejection::JsonRejection,
    >,
) -> Result<Json<PortalCredentialStatus>> {
    let Json(input) = input.map_err(|_| Error::invalid("Invalid access token configuration"))?;
    let saved = input.token.is_some();
    project.ai().save_portal_token(input.token).await?;
    Ok(Json(PortalCredentialStatus { saved }))
}

async fn portal_token(
    project: &ProjectRuntime,
    supplied: Option<String>,
) -> Result<Option<String>> {
    match supplied {
        Some(token) => Ok(Some(token)),
        None => project.ai().portal_token().await,
    }
}

fn portal_error(error: wordflow_rs::data::Error) -> Error {
    Error::new("portal_error", error.to_string())
}
#[utoipa::path(
    post, path = "/api/project/ldaca/search", operation_id = "ldaca_search",
    tag = "ldaca",
    request_body = Search,
    responses((status = 200, description = "Success", body = SearchResponse), (status = 400, description = "Invalid request or operation failed", body = crate::error::ErrorEnvelope), (status = 403, description = "Origin not allowed", body = crate::error::ErrorEnvelope), (status = 404, description = "Resource unavailable", body = crate::error::ErrorEnvelope), (status = 409, description = "Operation conflict", body = crate::error::ErrorEnvelope), (status = 500, description = "Internal operation error", body = crate::error::ErrorEnvelope), (status = 503, description = "Backend stopping", body = crate::error::ErrorEnvelope))
)]
pub(crate) async fn search(
    State(project): State<ProjectRuntime>,
    crate::api::InputJson(input): crate::api::InputJson<Search>,
) -> Result<Json<SearchResponse>> {
    let token = portal_token(&project, input.token).await?;
    let client = project.portal_client(token.as_deref())?;
    let operation = project.operation()?;
    let shutdown = operation.cancellation.clone();
    let result = tokio::select! {
        result = client.search(match input.method { SearchMethod::Keyword => "keyword", SearchMethod::Identifier => "identifier" }, &input.query, 25, 0) => result.map_err(portal_error)?,
        () = shutdown.cancelled() => return Err(Error::new("stopping", "Backend is stopping")),
    };
    Ok(Json(SearchResponse {
        items: result.items,
    }))
}
#[derive(serde::Serialize, utoipa::ToSchema)]
#[schema(as = LdacaImportResponse)]
pub(crate) struct ImportResponse {
    table_names: Vec<String>,
    replaced_paths: Vec<String>,
    #[schema(required = false)]
    report: crate::ImportReport,
}
#[derive(Deserialize, utoipa::ToSchema)]
#[schema(as = LdacaBrowse)]
#[serde(deny_unknown_fields)]
pub(crate) struct Browse {
    token: Option<String>,
    #[serde(default)]
    offset: u64,
}
#[derive(serde::Serialize, utoipa::ToSchema)]
#[schema(as = LdacaBrowseResponse)]
pub(crate) struct BrowseResponse {
    items: Vec<Value>,
    total: u64,
}
#[utoipa::path(
    post, path = "/api/project/ldaca/browse", operation_id = "ldaca_browse",
    tag = "ldaca", request_body = Browse,
    responses((status = 200, description = "Collection page", body = BrowseResponse), (status = 400, description = "Portal error", body = crate::error::ErrorEnvelope))
)]
pub(crate) async fn browse(
    State(project): State<ProjectRuntime>,
    crate::api::InputJson(input): crate::api::InputJson<Browse>,
) -> Result<Json<BrowseResponse>> {
    let operation = project.operation()?;
    let token = portal_token(&project, input.token).await?;
    let client = project.portal_client(token.as_deref())?;
    tokio::select! {
        result = client.collection_page(input.offset) => {
            let page = result.map_err(portal_error)?;
            Ok(Json(BrowseResponse { items: page.items, total: page.total }))
        },
        () = operation.cancellation.cancelled() => Err(Error::new("stopping", "Backend is stopping")),
    }
}
#[derive(Default, serde::Serialize, utoipa::ToSchema)]
#[schema(as = LdacaSizeResponse)]
pub(crate) struct SizeResponse {
    known_bytes: u64,
    file_count: u64,
    missing_sizes: u64,
}

fn is_collection(krate: &wordflow_rs::data::metadata::RoCrate) -> bool {
    krate.entities().values().any(|entity| {
        wordflow_rs::data::metadata::entity_types(entity)
            .iter()
            .any(|kind| kind == "RepositoryCollection")
            || wordflow_rs::data::metadata::strings(entity.get("conformsTo"))
                .iter()
                .any(|profile| profile.ends_with("#Collection"))
    })
}

impl SizeResponse {
    fn include(&mut self, krate: &wordflow_rs::data::metadata::RoCrate) -> Result<()> {
        for entity in krate.entities().values().filter(|entity| {
            wordflow_rs::data::metadata::entity_types(entity)
                .iter()
                .any(|kind| kind == "File")
        }) {
            self.file_count += 1;
            let bytes = entity.get("contentSize").and_then(content_size);
            if let Some(bytes) = bytes {
                self.known_bytes = self.known_bytes.checked_add(bytes).ok_or_else(|| {
                    Error::invalid("Collection size exceeds the supported integer range")
                })?;
            } else {
                self.missing_sizes += 1;
            }
        }
        Ok(())
    }
}

fn content_size(value: &Value) -> Option<u64> {
    match value {
        Value::Number(number) => number.as_u64(),
        Value::String(text) => text.trim().parse().ok(),
        Value::Array(values) if values.len() == 1 => content_size(&values[0]),
        Value::Object(object) => object.get("@value").and_then(content_size),
        _ => None,
    }
}

#[utoipa::path(
    post, path = "/api/project/ldaca/size", operation_id = "ldaca_size",
    tag = "ldaca", request_body = Import,
    responses((status = 200, description = "Collection file sizes from metadata, without downloading files", body = SizeResponse), (status = 400, description = "Portal error", body = crate::error::ErrorEnvelope))
)]
pub(crate) async fn size(
    State(project): State<ProjectRuntime>,
    crate::api::InputJson(input): crate::api::InputJson<Import>,
) -> Result<Json<SizeResponse>> {
    let operation = project.operation()?;
    let token = portal_token(&project, input.token).await?;
    let client = project.portal_client(token.as_deref())?;
    tokio::select! {
        result = async {
            let krate = client.get_crate(&input.identifier, false, true).await.map_err(portal_error)?;
            let mut summary = SizeResponse::default();
            summary.include(&krate)?;
            if is_collection(&krate) {
                let members = client.member_crate_ids(&input.identifier).await.map_err(portal_error)?;
                for id in members.into_iter().filter(|id| id != &input.identifier) {
                    let member = client.get_crate(&id, false, true).await.map_err(portal_error)?;
                    summary.include(&member)?;
                }
            }
            Ok(Json(summary))
        } => result,
        () = operation.cancellation.cancelled() => Err(Error::new("stopping", "Backend is stopping")),
    }
}

fn byte_size(bytes: u64) -> String {
    let mut value = bytes as f64;
    let mut unit = "B";
    for next in ["KB", "MB", "GB", "TB", "PB", "EB"] {
        if value < 1000.0 {
            break;
        }
        value /= 1000.0;
        unit = next;
    }
    if unit == "B" {
        format!("{bytes} B")
    } else {
        format!("{value:.1} {unit}")
    }
}

fn download_message(
    progress: wordflow_rs::data::client::DownloadProgress,
    expected_bytes: Option<u64>,
    member: usize,
    members: usize,
) -> String {
    let member = if members > 1 {
        format!(" (member {member}/{members})")
    } else {
        String::new()
    };
    let received = byte_size(progress.downloaded_bytes);
    let bytes = match expected_bytes {
        Some(total) => format!("{received} / {}", byte_size(total)),
        None => format!("{received} downloaded, total size unknown"),
    };
    format!(
        "Downloading documents{member}: {}/{} files · {bytes}",
        progress.completed_files, progress.total_files
    )
}

#[utoipa::path(
    post, path = "/api/project/ldaca/import", operation_id = "ldaca_import",
    tag = "ldaca",
    request_body = Import,
    responses((status = 200, description = "Success", body = ImportResponse, headers(("x-wordflow-task-id" = String, description = "Accepted task identity"))), (status = 400, description = "Invalid request or operation failed", body = crate::error::ErrorEnvelope, headers(("x-wordflow-task-id" = Option<String>, description = "Accepted task identity, including task failures"))), (status = 403, description = "Origin not allowed", body = crate::error::ErrorEnvelope, headers(("x-wordflow-task-id" = Option<String>, description = "Accepted task identity, including task failures"))), (status = 404, description = "Resource unavailable", body = crate::error::ErrorEnvelope, headers(("x-wordflow-task-id" = Option<String>, description = "Accepted task identity, including task failures"))), (status = 409, description = "Operation conflict", body = crate::error::ErrorEnvelope, headers(("x-wordflow-task-id" = Option<String>, description = "Accepted task identity, including task failures"))), (status = 500, description = "Internal operation error", body = crate::error::ErrorEnvelope, headers(("x-wordflow-task-id" = Option<String>, description = "Accepted task identity, including task failures"))), (status = 503, description = "Backend stopping", body = crate::error::ErrorEnvelope, headers(("x-wordflow-task-id" = Option<String>, description = "Accepted task identity, including task failures"))))
)]
pub(crate) async fn import(
    State(project): State<ProjectRuntime>,
    crate::api::InputJson(input): crate::api::InputJson<Import>,
) -> Result<axum::response::Response> {
    let token = portal_token(&project, input.token).await?;
    let runtime = project.clone();
    let task = project.submit_task("Import from LDaCA", move |context| async move {
        let mut report = crate::ImportReport::pending([(input.identifier.clone(),None)]);
        report.publish();
        let result: Result<Json<ImportResponse>> = async {
        let project = runtime;
        context.progress("Loading collection metadata", None);
        project.ensure_writable().await?;
        let mut client = project.portal_client(token.as_deref())?;
        client.options.fallback_encoding = wordflow_rs::data::profiles::load_wordflow_config(&input.identifier).map_err(portal_error)?.fallback_encoding;
        let operation = project.operation()?;
        let shutdown = operation.cancellation.clone();
        let krate = tokio::select! {
            result = client.get_crate(&input.identifier, false, true) => result.map_err(portal_error)?,
            () = shutdown.cancelled() => return Err(Error::new("interrupted", "Import interrupted")),
        };
        let name = krate.name(&input.identifier);
        let mut ids = if is_collection(&krate) {
            tokio::select! {
                result = client.member_crate_ids(&input.identifier) => result.map_err(portal_error)?,
                () = shutdown.cancelled() => return Err(Error::new("interrupted", "Import interrupted")),
            }
        } else { Vec::new() };
        if ids.is_empty() { ids.push(input.identifier.clone()); }
        let total = ids.len();
        let mut original = Some(krate);
        let mut replaced_paths = Vec::new();
        let mut staged = tempfile::tempdir_in(project.temporary_directory()?)?;
        if !ids.contains(&input.identifier) {
            let root = original.as_ref().ok_or_else(|| Error::invalid("Missing collection metadata"))?;
            crate::project::ldaca_import::stage_member(staged.path(), total, &input.identifier, root, &[], &wordflow_rs::data::client::DownloadedTexts {
                texts: Default::default(), replaced_paths: Vec::new(), bytes: 0,
            }, &input.identifier)?;
        }
        for (index, id) in ids.into_iter().enumerate() {
            let profile = input.identifier.clone();
            context.check_cancelled()?;
            context.progress(format!("Loading member metadata ({}/{total})", index + 1), Some(index as f64 / total as f64));
            let krate = if id == input.identifier {
                original.take().ok_or_else(|| Error::invalid("Duplicate collection identifier"))?
            } else {
                tokio::select! {
                    result = client.get_crate(&id, false, true) => result.map_err(portal_error)?,
                    () = shutdown.cancelled() => return Err(Error::new("interrupted", "Import interrupted")),
                }
            };
            if krate.root(&id).is_some_and(|root| !wordflow_rs::data::profiles::has_access(root)) {
                return Err(Error::new("portal_access_denied", "This item does not allow text access. Enter a token with access."));
            }
            let documents = wordflow_rs::data::profiles::select_documents(&krate);
            if documents.is_empty() {
                return Err(Error::new("portal_no_text", "This item contains no accessible text documents to import."));
            }
            let paths = documents.iter().map(|document| document.path.clone()).collect::<Vec<_>>();
            // Totals describe selected files in this member, not unselected collection media.
            let expected_bytes = documents.iter().try_fold(0u64, |total, document| {
                total.checked_add(u64::try_from(document.content_size?).ok()?)
            });
            let last_report = std::sync::Mutex::new(std::time::Instant::now());
            context.progress(download_message(wordflow_rs::data::client::DownloadProgress {
                total_files: paths.len(), ..Default::default()
            }, expected_bytes, index + 1, total), Some(0.0));
            let on_download = |progress: wordflow_rs::data::client::DownloadProgress| {
                if let Ok(mut last) = last_report.lock()
                    && (last.elapsed() >= std::time::Duration::from_millis(250)
                        || progress.completed_files == progress.total_files)
                {
                    context.progress(download_message(progress, expected_bytes, index + 1, total),
                        Some(progress.completed_files as f64 / progress.total_files as f64));
                    *last = std::time::Instant::now();
                }
            };
            let downloaded = tokio::select! {
                result = client.download_texts_with_progress(&id, &paths, &on_download) => result.map_err(portal_error)?,
                () = shutdown.cancelled() => return Err(Error::new("interrupted", "Import interrupted")),
            };
            replaced_paths.extend(downloaded.replaced_paths.iter().map(|path| format!("{id}: {path}")));
            context.progress("Converting documents", None);
            staged = context.run_blocking(move |context| {
                crate::project::ldaca_import::stage_member(staged.path(), index, &id, &krate, &documents, &downloaded, &profile)?;
                context.check_cancelled()?;
                Ok(staged)
            }).await?;
        }
        context.progress("Importing data", None);
        let names = project.import_ldaca(staged, name).await?;
        if !replaced_paths.is_empty() {
            context.notice(format!("Invalid text encoding replaced in {} files: {}", replaced_paths.len(), replaced_paths.iter().take(10).cloned().collect::<Vec<_>>().join(", ")));
        }
        Ok(Json(ImportResponse { table_names: names, replaced_paths, report: Default::default() }))
        }.await;
        report.complete(0,&result.as_ref().map(|response|response.0.table_names.clone()).map_err(Clone::clone));
        result.map(|mut response| { response.0.report=report; response })
    })?;
    crate::api::task_response(task).await
}

#[derive(serde::Serialize, utoipa::ToSchema)]
pub(crate) struct SearchResponse {
    items: Vec<Value>,
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn download_messages_use_selected_bytes_and_label_unknown_totals_and_members() {
        let progress = wordflow_rs::data::client::DownloadProgress {
            downloaded_bytes: 1_500_000,
            completed_files: 128,
            total_files: 1354,
        };
        assert_eq!(
            download_message(progress, Some(11_268_703), 1, 1),
            "Downloading documents: 128/1354 files · 1.5 MB / 11.3 MB"
        );
        assert_eq!(
            download_message(progress, None, 2, 6),
            "Downloading documents (member 2/6): 128/1354 files · 1.5 MB downloaded, total size unknown"
        );
        assert_eq!(byte_size(0), "0 B");
        assert_eq!(byte_size(999), "999 B");
    }

    #[test]
    fn file_sizes_handle_jsonld_zero_missing_invalid_and_overflow() {
        let krate = wordflow_rs::data::metadata::RoCrate::from_value(json!({"@graph":[
            {"@id":"./","@type":"Dataset","contentSize":9999},
            {"@id":"a","@type":"File","contentSize":"27686789"},
            {"@id":"b","@type":["File"],"contentSize":[{"@value":11}]},
            {"@id":"empty","@type":"File","contentSize":0},
            {"@id":"missing","@type":"File"},
            {"@id":"invalid","@type":"File","contentSize":"unknown"}
        ]}))
        .unwrap();
        let mut size = SizeResponse::default();
        size.include(&krate).unwrap();
        assert_eq!(
            serde_json::to_value(&size).unwrap(),
            json!({"known_bytes":27686800,"file_count":5,"missing_sizes":2})
        );
        for value in [json!(-1), json!(1.5), json!([]), json!([1, 2]), json!(null)] {
            assert_eq!(content_size(&value), None);
        }
        size.known_bytes = u64::MAX;
        assert!(size.include(&krate).is_err());
    }
}
