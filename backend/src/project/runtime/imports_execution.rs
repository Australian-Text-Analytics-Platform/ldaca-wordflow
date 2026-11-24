use super::*;

impl ProjectRuntime {
    pub(crate) async fn inspect_files(
        &self,
        input: imports::FileImportRequest,
    ) -> Result<imports::FileImportPlan> {
        self.inspect_inputs(input, false).await
    }
    pub(crate) async fn inspect_sample_files(
        &self,
        input: imports::FileImportRequest,
    ) -> Result<imports::FileImportPlan> {
        self.inspect_inputs(input, true).await
    }
    async fn inspect_inputs(
        &self,
        input: imports::FileImportRequest,
        sample_import: bool,
    ) -> Result<imports::FileImportPlan> {
        let operation = self.operation()?;
        let temporary = self.temporary_directory()?;
        tokio::task::spawn_blocking(move || {
            let mut plan = if sample_import {
                imports::Plan::collect_with_archive_names(
                    &input,
                    &temporary,
                    &operation.cancellation,
                    true,
                )?
            } else {
                imports::Plan::collect(&input, &temporary, &operation.cancellation)?
            };
            if sample_import {
                plan.redact_inspection_errors();
            }
            Ok(plan.inspection)
        })
        .await?
    }
    pub(crate) async fn import_files(
        &self,
        input: imports::FileImportRequest,
    ) -> Result<imports::FileImportResult> {
        self.import_files_using(input, pdf::Client::embedded())
            .await
    }
    async fn import_files_using(
        &self,
        input: imports::FileImportRequest,
        ocr: pdf::Client,
    ) -> Result<imports::FileImportResult> {
        self.import_prepared_files(input, ocr, false).await
    }
    pub(crate) async fn import_sample_files(
        &self,
        input: imports::FileImportRequest,
    ) -> Result<imports::FileImportResult> {
        self.import_prepared_files(input, pdf::Client::embedded(), true)
            .await
    }
    async fn import_prepared_files(
        &self,
        input: imports::FileImportRequest,
        ocr: pdf::Client,
        sample_import: bool,
    ) -> Result<imports::FileImportResult> {
        crate::ImportReport::pending(input.paths.iter().map(|path| {
            (
                input
                    .root
                    .as_ref()
                    .and_then(|root| path.strip_prefix(root).ok())
                    .unwrap_or(path)
                    .to_string_lossy()
                    .into_owned(),
                None,
            )
        }))
        .publish();
        self.ensure_writable().await?;
        let temporary = self.temporary_directory()?;
        let operation = self.operation()?;
        let cancellation = operation.cancellation.clone();
        let context = crate::tasks::current();
        let collection_input = input.clone();
        let mut plan = tokio::task::spawn_blocking(move || {
            imports::Plan::collect_with_archive_names(
                &collection_input,
                &temporary,
                &cancellation,
                sample_import,
            )
        })
        .await??;
        if sample_import {
            plan.redact_inspection_errors();
        }
        let units = plan.units(input.selected.as_deref())?;
        let pdf_count = units
            .iter()
            .filter(|unit| plan.pdf_input(unit).is_some())
            .count();
        if pdf_count > 0
            && let Some(context) = &context
        {
            context.set_label(if units.len() == 1 {
                format!("Import PDF: {}", units[0].source)
            } else if pdf_count == units.len() {
                format!("Import PDFs ({pdf_count})")
            } else {
                format!("Import data including PDFs ({pdf_count})")
            });
        }
        let mut report = crate::ImportReport::pending(
            units
                .iter()
                .map(|unit| (unit.source.clone(), unit.sheet.clone())),
        );
        report.items.extend(
            plan.inspection
                .skipped
                .iter()
                .map(|item| crate::ImportItem {
                    source: item.path.clone(),
                    sheet: None,
                    outcome: crate::ImportOutcome::Skipped,
                    table_names: Vec::new(),
                    error: Some(Error::new("import_skipped", &item.reason)),
                }),
        );
        report.publish();
        let mut ocr_stopped: Option<Error> = None;
        for (index, unit) in units.into_iter().enumerate() {
            if operation.cancellation.is_cancelled() {
                report.publish();
                return Err(Error::new(
                    "interrupted",
                    "Import cancelled; already imported outputs are retained",
                ));
            }
            if let Some(context) = &context {
                context.progress(format!("Importing {}", unit.source), None);
            }
            let prepared = if let Some((path, name, temporary)) = plan.pdf_input(&unit) {
                if let Some(error) = &ocr_stopped {
                    report.items[index].error = Some(error.clone());
                    report.publish();
                    continue;
                }
                if !input.cloud_upload_acknowledged {
                    Err(Error::new(
                        "cloud_upload_confirmation_required",
                        "Confirm that PDFs will be uploaded to PaddleOCR servers in China",
                    ))
                } else {
                    ocr.prepare(
                        path,
                        name,
                        temporary,
                        &operation.cancellation,
                        context.as_ref(),
                    )
                    .await
                }
            } else {
                let cancellation = operation.cancellation.clone();
                let result = tokio::task::spawn_blocking(move || {
                    let result = plan.prepare_unit(&unit, &cancellation);
                    (plan, result)
                })
                .await?;
                plan = result.0;
                result.1
            };
            if let Err(error) = &prepared
                && matches!(
                    error.code.as_str(),
                    "ocr_quota_exhausted" | "ocr_authentication_failed"
                )
            {
                ocr_stopped = Some(error.clone());
            }
            let mut result = match prepared {
                Ok(source) => {
                    if let Some(pdf) = &source.pdf
                        && let Some(context) = &context
                    {
                        context.progress(
                            format!("Saving PDF and extracted blocks: {}", pdf.filename),
                            None,
                        );
                    }
                    self.with_writable_project(move |p| {
                        p.publish_sources(vec![source], sample_import)
                    })
                    .await
                }
                Err(error) => Err(error),
            };
            for item in &plan.inspection.skipped {
                if !report.items.iter().any(|entry| {
                    entry.source == item.path && entry.outcome == crate::ImportOutcome::Skipped
                }) {
                    report.items.push(crate::ImportItem {
                        source: item.path.clone(),
                        sheet: None,
                        outcome: crate::ImportOutcome::Skipped,
                        table_names: Vec::new(),
                        error: Some(Error::new("import_skipped", &item.reason)),
                    });
                }
            }
            if sample_import && let Err(error) = &mut result {
                plan.redact_error(error);
                if let Some(root) = &input.root {
                    error.message = error
                        .message
                        .replace(root.to_string_lossy().as_ref(), "[sample preparation]");
                }
            }
            report.complete(index, &result);
            if let Err(error) = &result
                && error.code == "interrupted"
            {
                return Err(error.clone());
            }
        }
        let table_names = report.finish()?;
        if pdf_count > 0
            && !report.items.iter().any(|item| {
                matches!(
                    item.outcome,
                    crate::ImportOutcome::Failed | crate::ImportOutcome::NotStarted
                )
            })
            && let Some(context) = &context
        {
            let suffix = if table_names.len() == 1 { "" } else { "s" };
            context.notice(format!("Imported {} Data Block{suffix}", table_names.len()));
        }
        Ok(imports::FileImportResult {
            table_names,
            skipped: plan.inspection.skipped,
            report,
        })
    }
    pub(crate) async fn import_tables(
        &self,
        sources: Vec<(String, SqlStatement)>,
    ) -> Result<Vec<String>> {
        let mut report =
            crate::ImportReport::pending(sources.iter().map(|(name, _)| (name.clone(), None)));
        report.publish();
        // Reject forbidden statements across the request before publishing any unit.
        for (_, statement) in &sources {
            query::validate_statement(&statement.sql)?;
        }
        for (index, source) in sources.into_iter().enumerate() {
            if crate::tasks::current().is_some_and(|context| context.cancellation().is_cancelled())
            {
                report.publish();
                return Err(Error::new(
                    "interrupted",
                    "Import cancelled; completed outputs are retained",
                ));
            }
            let result = self
                .with_writable_project(move |project| project.import_tables(vec![source]))
                .await;
            report.complete(index, &result);
            if let Err(error) = &result
                && error.code == "interrupted"
            {
                return Err(error.clone());
            }
        }
        report.finish()
    }
    pub(crate) async fn import_ldaca(
        &self,
        staged: tempfile::TempDir,
        name: String,
    ) -> Result<Vec<String>> {
        self.with_writable_project(move |project| project.publish_ldaca(staged.path(), &name))
            .await
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::{body::Body, http::Request};
    use std::{io::Write, time::Duration};
    use tower::ServiceExt;

    #[tokio::test]
    async fn corrupt_zip_members_do_not_hide_later_units_or_publish_partial_text_groups() {
        let root = tempfile::tempdir().unwrap();
        for bad in ["broken.json", "broken.txt"] {
            let path = root.path().join("archive.zip");
            let mut archive = zip::ZipWriter::new(std::fs::File::create(&path).unwrap());
            for (name, content) in [
                (bad, "CORRUPT_MEMBER"),
                ("good.txt", "valid text"),
                ("good.csv", "n\n1\n"),
            ] {
                archive
                    .start_file(
                        name,
                        zip::write::SimpleFileOptions::default()
                            .compression_method(zip::CompressionMethod::Stored),
                    )
                    .unwrap();
                archive.write_all(content.as_bytes()).unwrap();
            }
            archive.finish().unwrap();
            let mut bytes = std::fs::read(&path).unwrap();
            let offset = bytes
                .windows(b"CORRUPT_MEMBER".len())
                .position(|window| window == b"CORRUPT_MEMBER")
                .unwrap();
            bytes[offset] = b'!';
            std::fs::write(&path, bytes).unwrap();
            let project = ProjectRuntime::new(CancellationToken::new());
            project.create(None).await.unwrap();
            let result = project
                .import_files(imports::FileImportRequest {
                    paths: vec![path],
                    root: None,
                    selected: None,
                    cloud_upload_acknowledged: false,
                })
                .await
                .unwrap();
            assert_eq!(
                result
                    .report
                    .items
                    .iter()
                    .filter(|item| item.outcome == crate::ImportOutcome::Failed)
                    .count(),
                1
            );
            assert!(result.table_names.iter().any(|name| name == "good"));
            assert_eq!(
                result.table_names.iter().any(|name| name == "archive"),
                bad == "broken.json"
            );
            project.close().await.unwrap();
        }
    }

    #[tokio::test]
    async fn quota_stops_remaining_pdfs_and_continues_tables() {
        use axum::{Json, Router, routing::post};
        use std::sync::atomic::{AtomicUsize, Ordering};
        let calls = Arc::new(AtomicUsize::new(0));
        let submitted = calls.clone();
        let app = Router::new().route(
            "/jobs",
            post(move || {
                let calls = calls.clone();
                async move {
                    calls.fetch_add(1, Ordering::SeqCst);
                    (
                        axum::http::StatusCode::FORBIDDEN,
                        Json(serde_json::json!({"code":12001,"msg":"Shared quota exhausted"})),
                    )
                }
            }),
        );
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let jobs = format!("http://{}/jobs", listener.local_addr().unwrap());
        let shutdown = CancellationToken::new();
        let stopped = shutdown.clone();
        let server = tokio::spawn(async move {
            axum::serve(listener, app)
                .with_graceful_shutdown(stopped.cancelled_owned())
                .await
                .unwrap()
        });
        let project = ProjectRuntime::new(CancellationToken::new());
        project.create(None).await.unwrap();
        let root = tempfile::tempdir().unwrap();
        for name in ["a.pdf", "b.pdf"] {
            std::fs::write(root.path().join(name), b"%PDF-1.5\nsynthetic").unwrap();
        }
        std::fs::write(root.path().join("c.csv"), "n\n1\n").unwrap();
        let result = project
            .import_files_using(
                imports::FileImportRequest {
                    paths: vec![root.path().to_owned()],
                    root: None,
                    selected: None,
                    cloud_upload_acknowledged: true,
                },
                pdf::Client::testing(jobs),
            )
            .await
            .unwrap();
        assert_eq!(result.table_names, ["c"]);
        assert_eq!(submitted.load(Ordering::SeqCst), 1);
        assert_eq!(
            result.report.items[0].error.as_ref().unwrap().code,
            "ocr_quota_exhausted"
        );
        assert_eq!(
            result.report.items[1].outcome,
            crate::ImportOutcome::NotStarted
        );
        project.close().await.unwrap();
        shutdown.cancel();
        server.await.unwrap();
    }

    #[tokio::test]
    async fn one_failed_worksheet_preserves_other_worksheets() {
        let root = tempfile::tempdir().unwrap();
        let path = root.path().join("book.xlsx");
        let mut book = rust_xlsxwriter::Workbook::new();
        let sheet = book.add_worksheet();
        sheet.set_name("Good").unwrap();
        sheet.write_string(0, 0, "id").unwrap();
        sheet.write_number(1, 0, 1).unwrap();
        book.add_worksheet().set_name("Bad").unwrap();
        book.save(&path).unwrap();
        let project = ProjectRuntime::new(CancellationToken::new());
        project.create(None).await.unwrap();
        let result = project
            .import_files(imports::FileImportRequest {
                paths: vec![path],
                root: None,
                selected: None,
                cloud_upload_acknowledged: false,
            })
            .await
            .unwrap();
        assert_eq!(result.table_names, ["book_Good"]);
        assert_eq!(result.report.items[1].outcome, crate::ImportOutcome::Failed);
        project.close().await.unwrap();
    }

    #[tokio::test]
    async fn cancellation_retains_committed_outputs_and_reports_accepted_remote_work() {
        use axum::{
            Json, Router,
            routing::{get, post},
        };
        let polled = Arc::new(tokio::sync::Notify::new());
        let observed = polled.clone();
        let app = Router::new()
            .route(
                "/jobs",
                post(|| async { Json(serde_json::json!({"code":0,"data":{"jobId":"accepted"}})) }),
            )
            .route(
                "/jobs/{id}",
                get(move || {
                    let polled = polled.clone();
                    async move {
                        polled.notify_one();
                        Json(serde_json::json!({"code":0,"data":{"state":"running"}}))
                    }
                }),
            );
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let jobs = format!("http://{}/jobs", listener.local_addr().unwrap());
        let shutdown = CancellationToken::new();
        let stopped = shutdown.clone();
        let server = tokio::spawn(async move {
            axum::serve(listener, app)
                .with_graceful_shutdown(stopped.cancelled_owned())
                .await
                .unwrap()
        });
        let project = ProjectRuntime::new(CancellationToken::new());
        project.create(None).await.unwrap();
        let root = tempfile::tempdir().unwrap();
        std::fs::write(root.path().join("a.csv"), "n\n1\n").unwrap();
        std::fs::write(root.path().join("b.pdf"), b"%PDF-1.5\nsynthetic").unwrap();
        std::fs::write(root.path().join("c.csv"), "n\n3\n").unwrap();
        let runtime = project.clone();
        let path = root.path().to_owned();
        let task = project
            .submit_task("Import local data", move |_| async move {
                runtime
                    .import_files_using(
                        imports::FileImportRequest {
                            paths: vec![path],
                            root: None,
                            selected: None,
                            cloud_upload_acknowledged: true,
                        },
                        pdf::Client::testing(jobs),
                    )
                    .await
            })
            .unwrap();
        let id = task.id;
        tokio::time::timeout(Duration::from_secs(5), observed.notified())
            .await
            .unwrap();
        assert_eq!(
            project.tasks().tasks[0].label,
            "Import data including PDFs (1)"
        );
        project.cancel_task(id).unwrap();
        assert_eq!(task.wait().await.err().unwrap().code, "interrupted");
        let summary = project
            .tasks()
            .tasks
            .into_iter()
            .find(|task| task.id == id)
            .unwrap();
        assert_eq!(summary.state, crate::TaskState::Cancelled);
        assert_eq!(summary.label, "Import data including PDFs (1)");
        let report = summary.import_report.unwrap();
        assert_eq!(report.items[0].outcome, crate::ImportOutcome::Imported);
        assert_eq!(report.items[2].outcome, crate::ImportOutcome::NotStarted);
        project
            .with_project(|p| {
                assert_eq!(
                    p.conn
                        .query_row("SELECT count(*) FROM a", [], |r| r.get::<_, i64>(0))?,
                    1
                );
                assert!(!source_files::exists(&p.conn)?);
                Ok(())
            })
            .await
            .unwrap();
        project.close().await.unwrap();
        shutdown.cancel();
        server.await.unwrap();
    }

    #[tokio::test]
    async fn file_outputs_commit_independently_and_retain_task_reports() {
        let project = ProjectRuntime::new(CancellationToken::new());
        project.create(None).await.unwrap();
        let root = tempfile::tempdir().unwrap();
        std::fs::write(root.path().join("a.csv"), "id\n1\n").unwrap();
        std::fs::write(root.path().join("b.json"), "invalid JSON").unwrap();
        std::fs::write(root.path().join("c.csv"), "id\n3\n").unwrap();
        std::fs::write(root.path().join("d.xlsx"), "broken workbook").unwrap();
        let runtime = project.clone();
        let path = root.path().to_owned();
        let task = project
            .submit_task("Import local data", move |_| async move {
                runtime
                    .import_files(imports::FileImportRequest {
                        paths: vec![path],
                        root: None,
                        selected: None,
                        cloud_upload_acknowledged: false,
                    })
                    .await
            })
            .unwrap();
        let id = task.id;
        let result = task.wait().await.unwrap();
        assert_eq!(result.table_names, ["a", "c"]);
        assert_eq!(
            result
                .report
                .items
                .iter()
                .filter(|i| i.outcome == crate::ImportOutcome::Failed)
                .count(),
            2
        );
        let summary = project
            .tasks()
            .tasks
            .into_iter()
            .find(|task| task.id == id)
            .unwrap();
        assert_eq!(summary.state, crate::TaskState::Succeeded);
        assert_eq!(summary.import_report.unwrap().items.len(), 4);
        assert!(summary.notice.unwrap().contains("2 failed"));
        project.close().await.unwrap();
    }

    #[tokio::test]
    async fn sql_and_sample_outputs_keep_successes_after_a_failed_source() {
        let project = ProjectRuntime::new(CancellationToken::new());
        project.create(None).await.unwrap();
        let names = project
            .import_tables(vec![
                (
                    "first".into(),
                    SqlStatement {
                        sql: "SELECT 1 AS n".into(),
                        parameters: vec![],
                    },
                ),
                (
                    "broken".into(),
                    SqlStatement {
                        sql: "SELECT error('bad source') AS n".into(),
                        parameters: vec![],
                    },
                ),
                (
                    "last".into(),
                    SqlStatement {
                        sql: "SELECT 3 AS n".into(),
                        parameters: vec![],
                    },
                ),
            ])
            .await
            .unwrap();
        assert_eq!(names, ["first", "last"]);
        let root = tempfile::tempdir().unwrap();
        let parquet = root.path().join("sample.parquet");
        project
            .with_project({
                let parquet = parquet.clone();
                move |p| {
                    p.conn.execute(
                        "COPY (SELECT 4 AS n) TO ? (FORMAT PARQUET)",
                        [parquet.to_string_lossy()],
                    )?;
                    Ok(())
                }
            })
            .await
            .unwrap();
        let root_path = std::fs::canonicalize(root.path()).unwrap();
        let result = project
            .import_sample_files(imports::FileImportRequest {
                paths: vec![
                    std::fs::canonicalize(parquet).unwrap(),
                    root_path.join("missing.parquet"),
                ],
                root: Some(root_path),
                selected: None,
                cloud_upload_acknowledged: false,
            })
            .await
            .unwrap();
        assert_eq!(result.table_names, ["sample"]);
        project.close().await.unwrap();
    }

    #[tokio::test]
    async fn pdf_without_consent_is_not_submitted_and_other_outputs_survive() {
        let project = ProjectRuntime::new(CancellationToken::new());
        project.create(None).await.unwrap();
        let root = tempfile::tempdir().unwrap();
        std::fs::write(root.path().join("paper.pdf"), "not inspected before upload").unwrap();
        std::fs::write(root.path().join("table.csv"), "n\n1\n").unwrap();
        let result = project
            .import_files(imports::FileImportRequest {
                paths: vec![root.path().into()],
                root: None,
                selected: None,
                cloud_upload_acknowledged: false,
            })
            .await
            .unwrap();
        assert_eq!(result.table_names, ["table"]);
        assert_eq!(
            result.report.items[0].error.as_ref().unwrap().code,
            "cloud_upload_confirmation_required"
        );
        project.close().await.unwrap();
    }

    #[tokio::test]
    async fn pdf_task_labels_follow_the_selected_files_and_survive_failure() {
        let project = ProjectRuntime::new(CancellationToken::new());
        project.create(None).await.unwrap();
        let root = tempfile::tempdir().unwrap();
        std::fs::write(root.path().join("a.csv"), "n\n1\n").unwrap();
        for name in ["b.pdf", "c.pdf"] {
            std::fs::write(root.path().join(name), b"%PDF-1.5\nsynthetic").unwrap();
        }
        for (names, expected) in [
            (vec!["b.pdf"], "Import PDF: b.pdf"),
            (vec!["b.pdf", "c.pdf"], "Import PDFs (2)"),
            (vec!["a.csv", "b.pdf"], "Import data including PDFs (1)"),
            (vec!["a.csv"], "Import local data"),
        ] {
            let runtime = project.clone();
            let request = imports::FileImportRequest {
                paths: vec![root.path().to_owned()],
                root: None,
                selected: Some(
                    names
                        .into_iter()
                        .map(|name| imports::FileImportSelection {
                            path: name.into(),
                            sheet: None,
                        })
                        .collect(),
                ),
                cloud_upload_acknowledged: false,
            };
            let task = project
                .submit_task("Import local data", move |_| async move {
                    runtime.import_files(request).await
                })
                .unwrap();
            let id = task.id;
            let _ = task.wait().await;
            let summary = project
                .tasks()
                .tasks
                .into_iter()
                .find(|task| task.id == id)
                .unwrap();
            assert_eq!(summary.label, expected);
            assert!(summary.import_report.is_some());
        }
        project.close().await.unwrap();
    }

    fn inspect_request(path: &Path) -> Request<Body> {
        Request::builder()
            .method("POST")
            .uri("/api/project/import/inspect")
            .header("content-type", "application/json")
            .body(Body::from(serde_json::json!({"paths":[path]}).to_string()))
            .unwrap()
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn inspection_is_visible_and_cancellable_before_reading_files() {
        let project = ProjectRuntime::new(CancellationToken::new());
        project.create(None).await.unwrap();
        let (ready, entered) = tokio::sync::oneshot::channel();
        let ready = Mutex::new(Some(ready));
        let (release, wait) = std::sync::mpsc::channel();
        let wait = Mutex::new(wait);
        project
            .shared
            .tasks
            .observe_progress(Arc::new(move |_, progress| {
                if progress.message == "Inspecting files and archives" {
                    ready.lock().unwrap().take().unwrap().send(()).unwrap();
                    wait.lock()
                        .unwrap()
                        .recv_timeout(Duration::from_secs(10))
                        .unwrap();
                }
            }));
        let (router, _) = crate::api::router().split_for_parts();
        let router = router.with_state(project.clone());
        let request = inspect_request(Path::new("/not-read.zip"));
        let response = tokio::spawn(async move { router.oneshot(request).await.unwrap() });
        tokio::time::timeout(Duration::from_secs(5), entered)
            .await
            .unwrap()
            .unwrap();
        let snapshot = project.tasks();
        let task = snapshot.tasks.first().unwrap();
        let id = task.id;
        let active = task.finished_at.is_none();
        let label = task.label.clone();
        project.cancel_task(id).unwrap();
        release.send(()).unwrap();
        let response = response.await.unwrap();
        assert!(active);
        assert_eq!(label, "Prepare data import");
        assert!(!response.status().is_success());
        assert_eq!(response.headers()["x-wordflow-task-id"], id.to_string());
        assert_eq!(project.tasks().tasks[0].state, crate::TaskState::Cancelled);
        project.close().await.unwrap();
    }

    #[tokio::test]
    async fn zip_inspection_retains_completed_and_failed_tasks_without_importing() {
        let project = ProjectRuntime::new(CancellationToken::new());
        project.create(None).await.unwrap();
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("corpus.zip");
        let mut archive = zip::ZipWriter::new(std::fs::File::create(&path).unwrap());
        for (name, text) in [
            ("first.txt", "First article"),
            ("second.txt", "Second article"),
        ] {
            archive
                .start_file(name, zip::write::SimpleFileOptions::default())
                .unwrap();
            archive.write_all(text.as_bytes()).unwrap();
        }
        archive.finish().unwrap();
        let (router, _) = crate::api::router().split_for_parts();
        let router = router.with_state(project.clone());
        let response = router
            .clone()
            .oneshot(inspect_request(&path))
            .await
            .unwrap();
        assert!(response.status().is_success());
        let id =
            Uuid::parse_str(response.headers()["x-wordflow-task-id"].to_str().unwrap()).unwrap();
        let bytes = axum::body::to_bytes(response.into_body(), usize::MAX)
            .await
            .unwrap();
        let plan: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
        assert_eq!(plan["files"].as_array().unwrap().len(), 2);
        let snapshot = project.tasks();
        let completed = snapshot.tasks.iter().find(|task| task.id == id).unwrap();
        assert_eq!(completed.state, crate::TaskState::Succeeded);
        let count = project
            .with_project(|db| {
                Ok(db
                    .conn
                    .query_row("SELECT count(*) FROM wordflow.nodes", [], |row| {
                        row.get::<_, i64>(0)
                    })?)
            })
            .await
            .unwrap();
        assert_eq!(count, 0);

        std::fs::write(&path, "invalid ZIP").unwrap();
        let failed = router.oneshot(inspect_request(&path)).await.unwrap();
        assert!(failed.status().is_success());
        let bytes = axum::body::to_bytes(failed.into_body(), usize::MAX)
            .await
            .unwrap();
        let plan: Value = serde_json::from_slice(&bytes).unwrap();
        assert_eq!(plan["report"]["items"][0]["outcome"], "failed");
        let runtime = project.clone();
        let task = project
            .submit_task("Import invalid ZIP", move |_| async move {
                runtime
                    .import_files(imports::FileImportRequest {
                        paths: vec![path],
                        root: None,
                        selected: None,
                        cloud_upload_acknowledged: false,
                    })
                    .await
            })
            .unwrap();
        let id = task.id;
        assert!(task.wait().await.is_err());
        let snapshot = project.tasks();
        let failed = snapshot.tasks.iter().find(|task| task.id == id).unwrap();
        assert_eq!(failed.state, crate::TaskState::Failed);
        assert_eq!(
            failed.import_report.as_ref().unwrap().items[0].outcome,
            crate::ImportOutcome::Failed
        );
        project.close().await.unwrap();
    }
}
