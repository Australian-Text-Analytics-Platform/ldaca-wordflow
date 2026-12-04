use super::*;
use crate::project::annotation::execution::{Preview, PreviewRequest, Request, Run};
use futures_util::{StreamExt, pin_mut};

impl ProjectRuntime {
    pub(crate) async fn annotation_review(
        &self,
        id: Uuid,
        query: crate::project::annotation::review::Query,
    ) -> Result<crate::project::annotation::review::Output> {
        self.with_project(move |p| p.query_annotation(id, query))
            .await
    }

    pub(crate) async fn annotation_preflight(
        &self,
        tab: Uuid,
        request: Request,
    ) -> Result<crate::project::annotation::execution::AnnotationPreflight> {
        self.with_project(move |db| request.preflight(db, tab))
            .await
    }

    pub(crate) async fn submit_annotation(
        &self,
        tab: Uuid,
        mut request: Request,
        confirmation: Option<String>,
    ) -> Result<crate::TaskHandle<analyses::Analysis>> {
        self.ensure_writable().await?;
        let confirmation = confirmation
            .map(|expected| {
                Ok::<_, Error>((
                    expected,
                    crate::project::annotation::execution::request_signature(tab, &request)?,
                ))
            })
            .transpose()?;
        self.ai()
            .apply_inference_defaults(&mut request.inference)
            .await?;
        let selected = request.clone();
        let title = self
            .with_project(move |p| {
                selected.validate(&p.conn, tab, true)?;
                Ok(p.analysis_tab(tab)?.name)
            })
            .await?;
        let runtime = self.clone();
        self.shared.tasks.submit_owned(
            self.operation()?,
            format!("Annotation: {title}"),
            Some(tab),
            move |context| async move {
                let operation = runtime.operation()?;
                let work = operation.work.clone();
                let shared = runtime.shared.clone();
                Self::own(operation, async move {
                    let _lifecycle = tokio::select! {
                        guard = shared.lifecycle.clone().read_owned() => guard,
                        () = work.cancellation.cancelled() => return Err(interrupted()),
                    };
                    let protection = shared.protection.analysis(request.setup.source.clone())?;
                    protection.ready(&work.cancellation).await?;
                    context.progress("Capturing source and Codebook", None);
                    let config = request.inference.clone();
                    let ai = runtime.ai().clone();
                    let client = shared.client.clone();
                    let worker = work.clone();
                    let (mut run, id) = tokio::task::spawn_blocking(move || {
                        let db = locked(&shared.project)?
                            .as_ref()
                            .ok_or_else(|| Error::new("project_closed", "Open a project first"))?
                            .database.connection(worker.cancellation.clone())?;
                        *locked(&worker.interrupt)? = Some(db.conn.interrupt_handle());
                        let relation = request.validate(&db.conn, tab, true)?;
                        cell_edit::validate_identifiers(&db.conn, &relation)?;
                        let submitted = serde_json::to_value(&request)?;
                        let mut run = Run::capture(db, request, tab, confirmation)?;
                        let id = run.db.begin_analysis_run(tab, "annotation", submitted)?;
                        Ok::<_, Error>((run, id))
                    }).await??;
                    context.progress("Preparing provider", None);
                    let mut inference = ai.prepare_inference(&client, config).await?;
                    inference.discover_context_window(context.cancellation()).await;
                    context.progress("Annotating documents", Some(0.0));
                    loop {
                        let (next, batch) = context.run_blocking(move |context| {
                            context.check_cancelled()?;
                            let batch = run.next()?;
                            Ok((run, batch))
                        }).await?;
                        if batch.texts.is_empty() {
                            run = next;
                            break;
                        }
                        run = next;
                        let codes = run.context.codes.clone();
                        let examples = run.context.examples.clone();
                        let batches = inference.predict_batches(
                            &batch.texts, &codes, &examples,
                            context.cancellation(),
                        )?;
                        pin_mut!(batches);
                        while let Some(completed) = batches.next().await {
                            let (offset, predictions) = completed?;
                            let refs = batch.refs[offset..offset + predictions.len()].to_vec();
                            run = context.run_blocking(move |context| {
                                context.check_cancelled()?;
                                run.stage(refs, predictions)?;
                                Ok(run)
                            }).await?;
                            context.progress("Annotating documents", Some(run.fraction()));
                        }
                    }
                    context.progress("Saving labels and run report", Some(1.0));
                    let result = context.run_blocking(move |context| {
                        context.check_cancelled()?;
                        let result = run.publish(tab, id)?;
                        if let Some(payload) = result.result.as_ref().map(|output| &output.payload) {
                            let skipped = payload["skipped"].as_u64().unwrap_or(0);
                            let failed = payload["failed"].as_u64().unwrap_or(0);
                            if skipped > 0 || failed > 0 {
                                context.notice(format!(
                                    "{} documents labelled; {skipped} blank documents skipped; {failed} predictions failed. Failed rows kept their previous labels.",
                                    payload["processed"],
                                ));
                            }
                        }
                        Ok(result)
                    }).await;
                    drop(protection);
                    result
                }).await
            },
        )
    }

    pub(crate) async fn annotation_preview(
        &self,
        tab: Uuid,
        mut input: PreviewRequest,
    ) -> Result<tempfile::NamedTempFile> {
        self.ai()
            .apply_inference_defaults(&mut input.request.inference)
            .await?;
        let operation = self.operation()?;
        let work = operation.work.clone();
        let _request = work.cancellation.clone().drop_guard();
        let shared = self.shared.clone();
        let ai = self.ai().clone();
        Self::own(operation, async move {
            let _lifecycle = tokio::select! {
                guard = shared.lifecycle.clone().read_owned() => guard,
                () = work.cancellation.cancelled() => return Err(interrupted()),
            };
            let mut inference = ai
                .prepare_inference(&shared.client, input.request.inference.clone())
                .await?;
            inference.discover_context_window(&work.cancellation).await;
            let worker = work.clone();
            let preview = tokio::task::spawn_blocking(move || {
                let db = locked(&shared.project)?
                    .as_ref()
                    .ok_or_else(|| Error::new("project_closed", "Open a project first"))?
                    .database
                    .connection(worker.cancellation.clone())?;
                *locked(&worker.interrupt)? = Some(db.conn.interrupt_handle());
                Preview::capture(db, input, tab)
            })
            .await??;
            let predictions = inference
                .predict(
                    &preview.texts,
                    &preview.context.codes,
                    &preview.context.examples,
                    &work.cancellation,
                )
                .await?;
            tokio::task::spawn_blocking(move || preview.finish(predictions)).await?
        })
        .await
    }
}

impl ProjectRuntime {
    pub(crate) fn stream_code_design(
        &self,
        tab: Uuid,
        input: crate::project::annotation::designer::CodeDesignRequest,
    ) -> Result<impl axum::response::IntoResponse + use<>> {
        use crate::{
            ai::inference::Inference, project::annotation::designer::CodeDesignUpdate as Update,
        };
        use axum::response::sse::{Event, KeepAlive, Sse};

        input.validate()?;
        let operation = self.operation()?;
        let work = operation.work.clone();
        let request_guard = work.cancellation.clone().drop_guard();
        let shared = self.shared.clone();
        let ai = self.ai().clone();
        let (sender, receiver) = tokio::sync::mpsc::unbounded_channel();
        let _ = sender.send(Update::Progress {
            stage: "Sampling documents",
        });
        tokio::spawn(async move {
            let progress = sender.clone();
            let result = Self::own(operation, async move {
                let db_shared = shared.clone();
                let worker = work.clone();
                let (input, texts) = {
                    let _lifecycle = tokio::select! {
                        guard = shared.lifecycle.clone().read_owned() => guard,
                        () = work.cancellation.cancelled() => return Err(interrupted()),
                    };
                    tokio::task::spawn_blocking(move || {
                        let db = locked(&db_shared.project)?
                            .as_ref()
                            .ok_or_else(|| Error::new("project_closed", "Open a project first"))?
                            .database
                            .connection(worker.cancellation.clone())?;
                        *locked(&worker.interrupt)? = Some(db.conn.interrupt_handle());
                        if db.analysis_tab(tab)?.kind != "annotation" {
                            return Err(Error::invalid("Choose an Annotation tab"));
                        }
                        let texts = input.sample(&db.conn)?;
                        Ok::<_, Error>((input, texts))
                    })
                    .await??
                };
                let _ = progress.send(Update::Progress {
                    stage: "Waiting for the model",
                });
                let config = Inference {
                    provider: input.inference.provider,
                    model: input.inference.model.clone(),
                    task_context: None,
                    prompt: String::new(),
                    temperature: None,
                    reasoning: input.inference.reasoning,
                    thinking: input.inference.thinking.clone(),
                    batch_size: 1,
                    retries: 0,
                    concurrency: 1,
                };
                let inference = tokio::select! {
                    result = ai.prepare_inference(&shared.client, config) => result?,
                    () = work.cancellation.cancelled() => return Err(interrupted()),
                };
                let (system, user) = input.messages(&texts);
                let response = inference
                    .design_codebook(&system, &user, &work.cancellation)
                    .await?;
                let _ = progress.send(Update::Progress {
                    stage: "Reading the draft",
                });
                input.read(&response)
            })
            .await;
            let _ = sender.send(match result {
                Ok(codes) => Update::Complete { codes },
                Err(error) => Update::Failed { error },
            });
        });
        let stream = futures_util::stream::unfold(
            (receiver, request_guard),
            |(mut receiver, guard)| async move {
                let update = receiver.recv().await?;
                Some((
                    Event::default().event("code-design").json_data(update),
                    (receiver, guard),
                ))
            },
        );
        Ok(Sse::new(stream).keep_alive(KeepAlive::default()))
    }
}
