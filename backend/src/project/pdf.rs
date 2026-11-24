//! Task-owned PaddleOCR preparation. Credentials never enter project state.
use super::*;
use duckdb::arrow::datatypes::{DataType, Field, Schema};
use futures_util::StreamExt;
use serde_json::json;
use sha2::{Digest, Sha256};
use std::{
    io::{BufRead, Write},
    time::Duration,
};
use tokio::io::AsyncWriteExt;

const JOBS: &str = "https://paddleocr.aistudio-app.com/api/v2/ocr/jobs";
const MODEL: &str = "PaddleOCR-VL-1.6";
const POLL_INTERVAL: Duration = Duration::from_secs(5);

pub(super) struct Client {
    token: Option<&'static str>,
    jobs: String,
    poll_interval: Duration,
}
impl Client {
    #[cfg(test)]
    pub(super) fn testing(jobs: String) -> Self {
        Self {
            token: Some("synthetic-ocr-token"),
            jobs,
            poll_interval: Duration::from_millis(1),
        }
    }
    pub(super) fn embedded() -> Self {
        Self {
            token: option_env!("PADDLEOCR_ACCESS_TOKEN").filter(|v| !v.trim().is_empty()),
            jobs: JOBS.into(),
            poll_interval: POLL_INTERVAL,
        }
    }
    fn error(&self, code: &'static str, message: impl AsRef<str>) -> Error {
        let message = message.as_ref();
        Error::new(
            code,
            match self.token {
                Some(token) => message.replace(token, "[redacted]"),
                None => message.into(),
            },
        )
    }
    async fn wait<T>(
        &self,
        cancel: &CancellationToken,
        future: impl std::future::Future<Output = std::result::Result<T, reqwest::Error>>,
    ) -> Result<T> {
        tokio::select! {
            () = cancel.cancelled() => Err(Error::new("interrupted","PDF import cancelled. An accepted PaddleOCR job may continue remotely.")),
            value = future => value.map_err(|e| self.error("ocr_network_error",e.without_url().to_string())),
        }
    }
    async fn delay(&self, cancel: &CancellationToken, duration: Duration) -> Result<()> {
        tokio::select! {
            () = cancel.cancelled() => Err(Error::new("interrupted","PDF import cancelled. An accepted PaddleOCR job may continue remotely.")),
            () = tokio::time::sleep(duration) => Ok(()),
        }
    }
    async fn payload(
        &self,
        response: reqwest::Response,
        cancel: &CancellationToken,
    ) -> Result<Value> {
        let status = response.status();
        let text = self.wait(cancel, response.text()).await?;
        let payload: Value = serde_json::from_str(&text).unwrap_or(Value::Null);
        let code = payload.get("code").and_then(Value::as_i64).unwrap_or(0);
        let message = payload.get("msg").and_then(Value::as_str).unwrap_or(&text);
        let message = payload
            .pointer("/data/errorMsg")
            .and_then(Value::as_str)
            .filter(|message| !message.is_empty())
            .unwrap_or(message);
        if code == 12001 {
            return Err(self.error(
                "ocr_quota_exhausted",
                format!("PaddleOCR {code}: {message}"),
            ));
        }
        if matches!(status.as_u16(), 401 | 403) || code == 401 {
            return Err(self.error(
                "ocr_authentication_failed",
                format!("PaddleOCR HTTP {status}, code {code}: {message}"),
            ));
        }
        if !status.is_success() || code != 0 {
            let kind = if matches!(code, 10010 | 12002) {
                "ocr_busy"
            } else if code == 500
                || matches!(status.as_u16(), 408 | 425 | 429 | 500 | 502 | 503 | 504)
            {
                "ocr_transient"
            } else {
                "ocr_provider_error"
            };
            return Err(self.error(
                kind,
                format!("PaddleOCR HTTP {status}, code {code}: {message}"),
            ));
        }
        if !payload.is_object() {
            return Err(self.error("ocr_response_invalid", "PaddleOCR returned invalid JSON"));
        }
        Ok(payload)
    }
    pub(super) async fn prepare(
        &self,
        input: PathBuf,
        relative: String,
        temporary: PathBuf,
        cancel: &CancellationToken,
        context: Option<&crate::TaskContext>,
    ) -> Result<imports::PreparedSource> {
        let token = self.token.ok_or_else(|| {
            Error::new(
                "ocr_unavailable",
                "This build has no PaddleOCR token configured",
            )
        })?;
        if let Some(context) = context {
            context.progress(format!("Preparing PDF: {relative}"), None);
        }
        let stage = temporary.join(format!("pdf-{}", Uuid::new_v4().simple()));
        tokio::fs::create_dir(&stage).await?;
        let snapshot = stage.join("original.pdf");
        let source = input.clone();
        let target = snapshot.clone();
        let cancellation = cancel.clone();
        let snapshot_work = move || -> Result<String> {
            let mut source = std::fs::File::open(source)?;
            let mut output = std::fs::File::create(target)?;
            let mut hash = Sha256::new();
            let mut buffer = [0; 64 * 1024];
            loop {
                check_cancellation(&cancellation)?;
                let count = std::io::Read::read(&mut source, &mut buffer)?;
                if count == 0 {
                    break;
                }
                hash.update(&buffer[..count]);
                output.write_all(&buffer[..count])?;
            }
            Ok(hex::encode(hash.finalize()))
        };
        let id = if let Some(context) = context {
            context.run_blocking(move |_| snapshot_work()).await?
        } else {
            tokio::task::spawn_blocking(snapshot_work).await??
        };
        // Never install a default Authorization header: result URLs belong to a separate host.
        let http = reqwest::Client::builder()
            .redirect(reqwest::redirect::Policy::none())
            .connect_timeout(Duration::from_secs(30))
            .timeout(Duration::from_secs(300))
            .build()
            .map_err(|e| self.error("ocr_network_error", e.to_string()))?;
        let mut attempt = 0_u32;
        let job = loop {
            if let Some(context) = context {
                context.progress(format!("Uploading {relative} to PaddleOCR"), None);
            }
            let file = tokio::fs::File::open(&snapshot).await?;
            let bytes = file.metadata().await?.len();
            let body = reqwest::Body::wrap_stream(tokio_util::io::ReaderStream::new(file));
            let part = reqwest::multipart::Part::stream_with_length(body, bytes)
                .file_name("document.pdf")
                .mime_str("application/pdf")
                .map_err(|e| self.error("ocr_request_error", e.to_string()))?;
            let form = reqwest::multipart::Form::new()
                .text("model", MODEL)
                .text(
                    "optionalPayload",
                    json!({"useDocOrientationClassify":false,"useDocUnwarping":false}).to_string(),
                )
                .part("file", part);
            let submitted = self
                .wait(
                    cancel,
                    http.post(&self.jobs)
                        .bearer_auth(token)
                        .multipart(form)
                        .send(),
                )
                .await
                .map_err(|error| {
                    if error.code == "ocr_network_error" {
                        self.error(
                            "ocr_submission_unknown",
                            format!(
                                "Submission acceptance is unknown; it has not been retried. {}",
                                error.message
                            ),
                        )
                    } else {
                        error
                    }
                })?;
            match self.payload(submitted,cancel).await {
                Err(error) if error.code == "ocr_busy" && attempt < 3 => { self.delay(cancel,Duration::from_secs(2_u64.pow(attempt+1))).await?; attempt+=1; }
                Err(error) if matches!(error.code.as_str(),"ocr_network_error"|"ocr_response_invalid"|"ocr_transient") => return Err(self.error("ocr_submission_unknown",format!("Submission acceptance is unknown; it has not been retried. {}",error.message))),
                Err(error) => return Err(error),
                Ok(payload) => break payload.pointer("/data/jobId").and_then(Value::as_str).filter(|id| !id.is_empty() && id.chars().all(|c|c.is_ascii_alphanumeric()||matches!(c,'-'|'_'))).ok_or_else(||self.error("ocr_submission_unknown","PaddleOCR did not return a valid job ID; submission acceptance is unknown and has not been retried"))?.to_owned(),
            }
        };
        let deadline = tokio::time::Instant::now() + Duration::from_secs(3600);
        let mut failures = 0_u32;
        let result_url = loop {
            if tokio::time::Instant::now() >= deadline {
                return Err(self.error("ocr_timeout","PaddleOCR processing exceeded one hour; the accepted job has not been resubmitted"));
            }
            let response = self
                .wait(
                    cancel,
                    http.get(format!("{}/{job}", self.jobs))
                        .bearer_auth(token)
                        .send(),
                )
                .await;
            let payload = match response {
                Ok(response) => self.payload(response, cancel).await,
                Err(error) => Err(error),
            };
            let payload = match payload {
                Err(error)
                    if matches!(
                        error.code.as_str(),
                        "ocr_network_error" | "ocr_busy" | "ocr_transient"
                    ) && failures < 3 =>
                {
                    failures += 1;
                    self.delay(cancel, Duration::from_secs(2_u64.pow(failures)))
                        .await?;
                    continue;
                }
                Err(error) => return Err(error),
                Ok(payload) => {
                    failures = 0;
                    payload
                }
            };
            let state = payload
                .pointer("/data/state")
                .and_then(Value::as_str)
                .unwrap_or_default();
            match state {
                "done" => {
                    break payload
                        .pointer("/data/resultUrl/jsonUrl")
                        .and_then(Value::as_str)
                        .ok_or_else(|| {
                            self.error(
                                "ocr_response_invalid",
                                "PaddleOCR omitted the JSONL result URL",
                            )
                        })?
                        .to_owned();
                }
                "failed" => {
                    return Err(self.error(
                        "ocr_provider_error",
                        payload
                            .pointer("/data/errorMsg")
                            .and_then(Value::as_str)
                            .unwrap_or("PaddleOCR parsing failed"),
                    ));
                }
                "pending" | "running" => {
                    if let Some(context) = context {
                        context.progress(format!("PaddleOCR {state}: {relative}"), None);
                    }
                    self.delay(cancel, self.poll_interval).await?;
                }
                _ => {
                    return Err(self.error(
                        "ocr_response_invalid",
                        format!("Unknown PaddleOCR job state: {state}"),
                    ));
                }
            }
        };
        let url = reqwest::Url::parse(&result_url)
            .map_err(|e| self.error("ocr_response_invalid", e.to_string()))?;
        if url.scheme() != "https" && !(cfg!(test) && url.host_str() == Some("127.0.0.1")) {
            return Err(self.error(
                "ocr_response_invalid",
                "PaddleOCR result URL must use HTTPS",
            ));
        }
        let jsonl = stage.join("result.jsonl");
        if let Some(context) = context {
            context.progress(format!("Downloading text and layout: {relative}"), None);
        }
        // BOS result links may redirect. This client has no provider credentials, even on redirects.
        let downloads = reqwest::Client::builder()
            .https_only(!cfg!(test))
            .redirect(reqwest::redirect::Policy::limited(5))
            .connect_timeout(Duration::from_secs(30))
            .timeout(Duration::from_secs(300))
            .build()
            .map_err(|e| self.error("ocr_network_error", e.to_string()))?;
        for attempt in 0..=3_u32 {
            let download = async {
                let response = self.wait(cancel,downloads.get(url.clone()).send()).await?;
                let status = response.status();
                if !status.is_success() { return Err(self.error(if matches!(status.as_u16(),408|425|429|500|502|503|504) {"ocr_transient"} else {"ocr_download_error"},format!("PaddleOCR result download HTTP {status}"))); }
                let mut output = tokio::fs::File::create(&jsonl).await?;
                let mut chunks = response.bytes_stream();
                loop {
                    let chunk = tokio::select! { ()=cancel.cancelled()=>return Err(Error::new("interrupted","PDF download cancelled")), chunk=chunks.next()=>chunk };
                    let Some(chunk) = chunk else { break; };
                    output.write_all(&chunk.map_err(|e|self.error("ocr_network_error",e.without_url().to_string()))?).await?;
                }
                Ok(())
            }.await;
            match download {
                Ok(()) => break,
                Err(error)
                    if matches!(error.code.as_str(), "ocr_network_error" | "ocr_transient")
                        && attempt < 3 =>
                {
                    self.delay(cancel, Duration::from_secs(2_u64.pow(attempt + 1)))
                        .await?
                }
                Err(error) => return Err(error),
            }
        }
        if let Some(context) = context {
            context.progress(format!("Validating text and layout: {relative}"), None);
        }
        let cancellation = cancel.clone();
        let parse = move || normalize(snapshot, jsonl, id, relative, &cancellation);
        let result = if let Some(context) = context {
            context.run_blocking(move |_| parse()).await
        } else {
            tokio::task::spawn_blocking(parse).await?
        };
        result.map_err(|error| Error {
            message: error.message.replace(token, "[redacted]"),
            ..error
        })
    }
}

fn invalid(message: impl Into<String>) -> Error {
    Error::new("ocr_result_invalid", message)
}

fn normalize(
    original: PathBuf,
    jsonl: PathBuf,
    id: String,
    relative: String,
    cancel: &CancellationToken,
) -> Result<imports::PreparedSource> {
    // Inspect the exact uploaded snapshot after processing, without enforcing provider limits.
    let pdf = lopdf::Document::load(&original)
        .map_err(|e| invalid(format!("Cannot validate the original PDF: {e}")))?;
    let expected = pdf.get_pages().len();
    let output = jsonl.with_file_name("blocks.jsonl");
    let mut writer = std::io::BufWriter::new(std::fs::File::create(&output)?);
    let input = std::io::BufReader::new(std::fs::File::open(jsonl)?);
    let mut page = 0_usize;
    let mut ordinal = 0_usize;
    let mut page_numbers = std::collections::BTreeMap::new();
    for line in input.lines() {
        check_cancellation(cancel)?;
        let line = line?;
        if line.trim().is_empty() {
            continue;
        }
        let payload: Value = serde_json::from_str(&line).map_err(|e| invalid(e.to_string()))?;
        if payload.get("errorCode").and_then(Value::as_i64) != Some(0) {
            return Err(invalid(format!(
                "PaddleOCR page processing failed: {}",
                payload
                    .get("errorMsg")
                    .and_then(Value::as_str)
                    .unwrap_or("Missing success record")
            )));
        }
        let pages = payload
            .pointer("/result/layoutParsingResults")
            .and_then(Value::as_array)
            .ok_or_else(|| invalid("Missing layoutParsingResults"))?;
        if payload
            .pointer("/result/dataInfo/numPages")
            .and_then(Value::as_u64)
            != Some(pages.len() as u64)
            || pages.is_empty()
        {
            return Err(invalid("PaddleOCR chunk page count is inconsistent"));
        }
        for result in pages {
            page += 1;
            if page > expected {
                return Err(invalid("PaddleOCR returned more pages than the original"));
            }
            let pruned = result
                .get("prunedResult")
                .ok_or_else(|| invalid("Missing prunedResult"))?;
            let width = pruned
                .get("width")
                .and_then(Value::as_u64)
                .filter(|v| *v > 0)
                .ok_or_else(|| invalid("Invalid page width"))?;
            let height = pruned
                .get("height")
                .and_then(Value::as_u64)
                .filter(|v| *v > 0)
                .ok_or_else(|| invalid("Invalid page height"))?;
            let blocks = pruned
                .get("parsing_res_list")
                .and_then(Value::as_array)
                .ok_or_else(|| invalid("Missing layout blocks"))?;
            let mut ids = std::collections::HashSet::new();
            let page_id = Uuid::new_v4().to_string();
            page_numbers.insert(page_id.clone(), page);
            for block in blocks {
                check_cancellation(cancel)?;
                let block_id = block
                    .get("block_id")
                    .and_then(Value::as_u64)
                    .ok_or_else(|| invalid("Invalid block ID"))?;
                if !ids.insert(block_id) {
                    return Err(invalid("Duplicate block ID on a page"));
                }
                let label = block
                    .get("block_label")
                    .and_then(Value::as_str)
                    .ok_or_else(|| invalid("Missing block label"))?;
                let document = block
                    .get("block_content")
                    .and_then(Value::as_str)
                    .ok_or_else(|| invalid("Missing block content"))?;
                let bbox = block
                    .get("block_bbox")
                    .and_then(Value::as_array)
                    .filter(|v| v.len() == 4)
                    .ok_or_else(|| invalid("Invalid block bounding box"))?;
                let coordinates = bbox
                    .iter()
                    .map(|v| {
                        v.as_f64()
                            .filter(|v| v.is_finite())
                            .ok_or_else(|| invalid("Invalid bounding-box coordinate"))
                    })
                    .collect::<Result<Vec<_>>>()?;
                if coordinates[0] < 0.
                    || coordinates[1] < 0.
                    || coordinates[2] > width as f64
                    || coordinates[3] > height as f64
                    || coordinates[0] > coordinates[2]
                    || coordinates[1] > coordinates[3]
                {
                    return Err(invalid("Bounding box is outside the OCR page"));
                }
                let order = block.get("block_order").filter(|v| !v.is_null());
                if order.is_some_and(|v| v.as_i64().is_none()) {
                    return Err(invalid("Invalid block reading order"));
                }
                let group_id = block.get("group_id").filter(|v| !v.is_null());
                if group_id.is_some_and(|v| v.as_i64().is_none()) {
                    return Err(invalid("Invalid block group ID"));
                }
                let polygon = block.get("block_polygon_points").filter(|v| !v.is_null());
                if let Some(polygon) = polygon {
                    let points = polygon
                        .as_array()
                        .ok_or_else(|| invalid("Invalid block polygon"))?;
                    for point in points {
                        let point = point
                            .as_array()
                            .filter(|v| v.len() == 2)
                            .ok_or_else(|| invalid("Invalid polygon point"))?;
                        for (index, value) in point.iter().enumerate() {
                            let n = value
                                .as_f64()
                                .filter(|v| v.is_finite())
                                .ok_or_else(|| invalid("Invalid polygon coordinate"))?;
                            if n < 0.
                                || n > if index == 0 {
                                    width as f64
                                } else {
                                    height as f64
                                }
                            {
                                return Err(invalid("Polygon is outside the OCR page"));
                            }
                        }
                    }
                }
                ordinal += 1;
                let row = json!({"block_index":ordinal,"document":document,"block_id":block_id,"block_label":label,"block_order":order,"group_id":group_id,"page":page,
                    "location":{"file_id":id,"page_id":page_id,"width":width,"height":height,"bbox":bbox,"polygon":polygon}});
                serde_json::to_writer(&mut writer, &row)?;
                writer.write_all(b"\n")?;
            }
        }
    }
    writer.flush()?;
    if page != expected || page == 0 {
        return Err(invalid(format!(
            "Incomplete PaddleOCR result: {page} of {expected} pages"
        )));
    }
    let point = DataType::List(Arc::new(Field::new("item", DataType::Float64, false)));
    let location = Field::new(
        "location",
        DataType::Struct(
            vec![
                Field::new("file_id", DataType::Utf8, false),
                Field::new("page_id", DataType::Utf8, false),
                Field::new("width", DataType::Int64, false),
                Field::new("height", DataType::Int64, false),
                Field::new("bbox", point.clone(), false),
                Field::new(
                    "polygon",
                    DataType::List(Arc::new(Field::new("item", point, false))),
                    true,
                ),
            ]
            .into(),
        ),
        false,
    )
    .with_metadata(std::collections::HashMap::from([
        (
            "ARROW:extension:name".into(),
            source_files::LOCATION_EXTENSION.into(),
        ),
        (
            "ARROW:extension:metadata".into(),
            json!({"source_files":[id]}).to_string(),
        ),
    ]));
    let schema = Arc::new(Schema::new(vec![
        Field::new("document", DataType::Utf8, false),
        Field::new("block_id", DataType::Int64, false),
        Field::new("block_label", DataType::Utf8, false),
        Field::new("block_order", DataType::Int64, true),
        Field::new("group_id", DataType::Int64, true),
        Field::new("page", DataType::Int64, false).with_metadata(std::collections::HashMap::from(
            [
                (
                    "ARROW:extension:name".into(),
                    source_files::PAGE_EXTENSION.into(),
                ),
                (
                    "ARROW:extension:metadata".into(),
                    json!({"pdf_pages":page_numbers}).to_string(),
                ),
            ],
        )),
        location,
    ]));
    Ok(imports::PreparedSource {
        name: Path::new(&relative).file_stem().and_then(|v|v.to_str()).unwrap_or("document").into(),
        statement: SqlStatement {sql:"SELECT document, block_id, block_label, block_order, group_id, page, location FROM read_json(?, format='newline_delimited', columns={block_index:'BIGINT',document:'VARCHAR',block_id:'BIGINT',block_label:'VARCHAR',block_order:'BIGINT',group_id:'BIGINT',page:'BIGINT',location:'STRUCT(file_id VARCHAR,page_id VARCHAR,width BIGINT,height BIGINT,bbox DOUBLE[],polygon DOUBLE[][])'}) ORDER BY block_index".into(),parameters:vec![json!(output)]},
        arrow_schema:Some(schema),pdf:Some(source_files::PreparedPdf {path:original,id,filename:Path::new(&relative).file_name().and_then(|v|v.to_str()).unwrap_or("document.pdf").into(),page_count:page}),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::{
        Json, Router,
        routing::{get, post},
    };
    use lopdf::{Object, dictionary};
    use std::sync::atomic::{AtomicUsize, Ordering};

    fn original(path: &Path, pages: usize) {
        let mut pdf = lopdf::Document::with_version("1.5");
        let parent = pdf.new_object_id();
        let mut children = Vec::new();
        for _ in 0..pages {
            let page = pdf.add_object(dictionary! {"Type"=>"Page","Parent"=>parent,"MediaBox"=>vec![0.into(),0.into(),200.into(),300.into()]});
            children.push(Object::Reference(page));
        }
        pdf.objects.insert(
            parent,
            dictionary! {"Type"=>"Pages","Kids"=>children,"Count"=>pages as i64}.into(),
        );
        let root = pdf.add_object(dictionary! {"Type"=>"Catalog","Pages"=>parent});
        pdf.trailer.set("Root", root);
        let info=pdf.add_object(dictionary! {"Title"=>Object::string_literal(path.file_name().unwrap().to_string_lossy().into_owned())});
        pdf.trailer.set("Info", info);
        pdf.save(path).unwrap();
    }
    fn result() -> String {
        json!({"errorCode":0,"result":{"dataInfo":{"numPages":1},"layoutParsingResults":[{"prunedResult":{"width":200,"height":300,"parsing_res_list":[
            {"block_id":0,"group_id":7,"block_label":"paragraph_title","block_order":null,"block_content":"猫 😀\nwhole block","block_bbox":[10,20,150,80]},
            {"block_id":1,"block_label":"image","block_order":null,"block_content":"","block_bbox":[10,90,150,200]},
            {"block_id":2,"group_id":7,"block_label":"table","block_order":1,"block_content":"<table><tr><td>unchanged</td></tr></table>","block_bbox":[10,210,150,290]}
        ]}}]}}).to_string()
    }
    fn prepared(root: &Path, name: &str) -> imports::PreparedSource {
        let pdf = root.join(format!("{name}.pdf"));
        original(&pdf, 1);
        let id = hex::encode(Sha256::digest(std::fs::read(&pdf).unwrap()));
        let jsonl = root.join(format!("{name}.jsonl"));
        std::fs::write(&jsonl, result()).unwrap();
        normalize(
            pdf,
            jsonl,
            id,
            format!("{name}.pdf"),
            &CancellationToken::new(),
        )
        .unwrap()
    }
    #[test]
    fn rows_expose_analysis_metadata_and_bind_a_separate_page_to_location() {
        let temp = tempfile::tempdir().unwrap();
        let mut project = Project::untitled().unwrap();
        let input = prepared(temp.path(), "paper");
        let schema = input.arrow_schema.as_ref().unwrap();
        assert_eq!(
            schema
                .fields()
                .iter()
                .map(|field| field.name().as_str())
                .collect::<Vec<_>>(),
            [
                "document",
                "block_id",
                "block_label",
                "block_order",
                "group_id",
                "page",
                "location"
            ]
        );
        assert_eq!(
            schema.field_with_name("location").unwrap().metadata()["ARROW:extension:name"],
            source_files::LOCATION_EXTENSION
        );
        let page_field = schema.field_with_name("page").unwrap();
        assert_eq!(
            page_field.metadata()["ARROW:extension:name"],
            source_files::PAGE_EXTENSION
        );
        let location_metadata: Value = serde_json::from_str(
            &schema.field_with_name("location").unwrap().metadata()["ARROW:extension:metadata"],
        )
        .unwrap();
        let page_metadata: Value =
            serde_json::from_str(&page_field.metadata()["ARROW:extension:metadata"]).unwrap();
        assert_eq!(
            location_metadata["source_files"].as_array().unwrap().len(),
            1
        );
        assert_eq!(page_metadata["pdf_pages"].as_object().unwrap().len(), 1);
        let DataType::Struct(fields) = schema.field_with_name("location").unwrap().data_type()
        else {
            panic!("location must be a struct")
        };
        assert!(!fields.iter().any(|field| field.name() == "page"));
        project.database.import_sources(vec![input]).unwrap();
        let conn = &project.database.conn;
        let page_id: String = conn
            .query_row("SELECT location.page_id FROM paper LIMIT 1", [], |row| {
                row.get(0)
            })
            .unwrap();
        assert_eq!(page_metadata["pdf_pages"][&page_id], 1);
        assert_eq!(
            conn.prepare("SELECT * FROM paper LIMIT 0")
                .unwrap()
                .query([])
                .unwrap()
                .as_ref()
                .unwrap()
                .column_names(),
            [
                "document",
                "block_id",
                "block_label",
                "block_order",
                "group_id",
                "page",
                "location"
            ]
        );
        let metadata = conn
            .prepare("SELECT block_id,block_label,block_order,group_id,page FROM paper")
            .unwrap()
            .query_map([], |row| {
                Ok((
                    row.get::<_, i64>(0)?,
                    row.get::<_, String>(1)?,
                    row.get::<_, Option<i64>>(2)?,
                    row.get::<_, Option<i64>>(3)?,
                    row.get::<_, i64>(4)?,
                ))
            })
            .unwrap()
            .collect::<duckdb::Result<Vec<_>>>()
            .unwrap();
        assert_eq!(
            metadata,
            vec![
                (0, "paragraph_title".into(), None, Some(7), 1),
                (1, "image".into(), None, None, 1),
                (2, "table".into(), Some(1), Some(7), 1)
            ]
        );
        let content = conn
            .prepare("SELECT document FROM paper")
            .unwrap()
            .query_map([], |row| row.get::<_, String>(0))
            .unwrap()
            .collect::<std::result::Result<Vec<_>, _>>()
            .unwrap();
        assert_eq!(
            content,
            [
                "猫 😀\nwhole block",
                "",
                "<table><tr><td>unchanged</td></tr></table>"
            ]
        );
        assert_eq!(
            conn.query_row(
                "SELECT document_column FROM wordflow.nodes WHERE table_name='paper'",
                [],
                |row| row.get::<_, String>(0)
            )
            .unwrap(),
            "document"
        );
    }
    #[test]
    fn physical_pages_remain_separate_from_page_local_block_ids() {
        let temp = tempfile::tempdir().unwrap();
        let pdf = temp.path().join("two.pdf");
        original(&pdf, 2);
        let jsonl = temp.path().join("two.jsonl");
        std::fs::write(&jsonl, format!("{}\n{}\n", result(), result())).unwrap();
        let input = normalize(
            pdf,
            jsonl,
            "a".repeat(64),
            "two.pdf".into(),
            &CancellationToken::new(),
        )
        .unwrap();
        let mut project = Project::untitled().unwrap();
        project.database.import_sources(vec![input]).unwrap();
        let pages = project
            .database
            .conn
            .prepare("SELECT page,block_id,location.page_id FROM two")
            .unwrap()
            .query_map([], |row| {
                Ok((
                    row.get::<_, i64>(0)?,
                    row.get::<_, i64>(1)?,
                    row.get::<_, String>(2)?,
                ))
            })
            .unwrap()
            .collect::<duckdb::Result<Vec<_>>>()
            .unwrap();
        assert_eq!(
            pages
                .iter()
                .map(|(page, block, _)| (*page, *block))
                .collect::<Vec<_>>(),
            vec![(1, 0), (1, 1), (1, 2), (2, 0), (2, 1), (2, 2)]
        );
        assert!(pages[..3].iter().all(|(_, _, id)| *id == pages[0].2));
        assert!(pages[3..].iter().all(|(_, _, id)| *id == pages[3].2));
        assert_ne!(pages[0].2, pages[3].2);
    }
    #[test]
    fn removing_page_keeps_location_ownership_until_the_location_is_removed() {
        let temp = tempfile::tempdir().unwrap();
        let mut project = Project::untitled().unwrap();
        let input = prepared(temp.path(), "paper");
        let id = input.pdf.as_ref().unwrap().id.clone();
        project.database.import_sources(vec![input]).unwrap();
        let copy = project.database.clone_node("paper").unwrap();
        project.database.materialize(&copy).unwrap();
        project.database.delete_node("paper").unwrap();
        project.database.delete_node("paper_raw").unwrap();
        project
            .database
            .change_column(
                copy.clone().into(),
                mutations::ColumnChange::Delete {
                    column: "page".into(),
                },
            )
            .unwrap();
        assert!(source_files::info(&project.database.conn, &id).is_ok());
        let annotations = arrow_metadata::Annotations::load(
            &project.database.conn,
            &Relation {
                schema: "data".into(),
                name: copy.clone(),
            },
        )
        .unwrap();
        assert!(
            annotations
                .0
                .iter()
                .any(|a| a.extension == source_files::LOCATION_EXTENSION)
        );
        assert!(
            !annotations
                .0
                .iter()
                .any(|a| a.extension == source_files::PAGE_EXTENSION)
        );
        project
            .database
            .change_column(
                copy.into(),
                mutations::ColumnChange::Delete {
                    column: "location".into(),
                },
            )
            .unwrap();
        assert!(source_files::info(&project.database.conn, &id).is_err());
    }
    #[test]
    fn blocks_originals_deduplication_copy_and_last_owner_cleanup() {
        let temp = tempfile::tempdir().unwrap();
        let mut project = Project::untitled().unwrap();
        let input = prepared(temp.path(), "paper");
        let id = input.pdf.as_ref().unwrap().id.clone();
        project.database.import_sources(vec![input]).unwrap();
        let conn = &project.database.conn;
        assert_eq!(project.info().unwrap().schema_version, 3);
        assert_eq!(
            conn.query_row("SELECT count(*) FROM paper", [], |r| r.get::<_, i64>(0))
                .unwrap(),
            3
        );
        assert_eq!(
            conn.query_row("SELECT document FROM paper LIMIT 1", [], |r| {
                r.get::<_, String>(0)
            })
            .unwrap(),
            "猫 😀\nwhole block"
        );
        assert_eq!(
            conn.query_row("SELECT count(*) FROM wordflow.source_references", [], |r| r
                .get::<_, i64>(0))
                .unwrap(),
            2
        );
        project
            .database
            .import_sources(vec![prepared(temp.path(), "paper")])
            .unwrap();
        assert_eq!(
            project
                .database
                .conn
                .query_row("SELECT count(*) FROM wordflow.source_files", [], |r| r
                    .get::<_, i64>(0))
                .unwrap(),
            1
        );
        let copied = project.database.clone_node("paper").unwrap();
        project.database.rename_node(&copied, "renamed").unwrap();
        let request = exports::ExportRequest::SelectedProject {
            objects: vec![ObjectTarget::from("renamed")],
        };
        let file = project
            .database
            .write_export(&request, tempfile::NamedTempFile::new().unwrap(), None)
            .unwrap();
        let mut exported = Project::open(file.path()).unwrap();
        assert_eq!(
            source_files::info(&exported.database.conn, &id)
                .unwrap()
                .page_count,
            1
        );
        assert_eq!(exported.info().unwrap().schema_version, 3);
        let annotations = arrow_metadata::Annotations::load(
            &exported.database.conn,
            &Relation {
                schema: "data".into(),
                name: "renamed".into(),
            },
        )
        .unwrap();
        for extension in [
            source_files::LOCATION_EXTENSION,
            source_files::PAGE_EXTENSION,
        ] {
            assert!(
                annotations
                    .0
                    .iter()
                    .any(|annotation| annotation.extension == extension)
            );
        }
        let bytes: Vec<u8> = exported
            .database
            .conn
            .query_row("SELECT content FROM wordflow.source_files", [], |r| {
                r.get(0)
            })
            .unwrap();
        assert_eq!(hex::encode(Sha256::digest(bytes)), id);
        exported.database.delete_node("renamed").unwrap();
        assert_eq!(
            exported
                .database
                .conn
                .query_row("SELECT count(*) FROM wordflow.source_files", [], |r| r
                    .get::<_, i64>(0))
                .unwrap(),
            0
        );
        project.database.delete_node("paper").unwrap();
        assert!(source_files::info(&project.database.conn, &id).is_ok());
    }
    #[test]
    fn incomplete_and_invalid_block_results_never_upgrade_a_project() {
        let temp = tempfile::tempdir().unwrap();
        let pdf = temp.path().join("two.pdf");
        original(&pdf, 2);
        let jsonl = temp.path().join("two.jsonl");
        std::fs::write(&jsonl, result()).unwrap();
        let failure = normalize(
            pdf.clone(),
            jsonl.clone(),
            "a".repeat(64),
            "two.pdf".into(),
            &CancellationToken::new(),
        )
        .err()
        .unwrap();
        assert!(failure.message.contains("1 of 2 pages"));
        original(&pdf, 1);
        let mut invalid: Value = serde_json::from_str(&result()).unwrap();
        invalid["result"]["layoutParsingResults"][0]["prunedResult"]["parsing_res_list"][1]["block_id"] =
            json!(0);
        std::fs::write(&jsonl, invalid.to_string()).unwrap();
        assert!(
            normalize(
                pdf,
                jsonl,
                "a".repeat(64),
                "two.pdf".into(),
                &CancellationToken::new()
            )
            .err()
            .unwrap()
            .message
            .contains("Duplicate")
        );
        assert_eq!(
            Project::untitled().unwrap().info().unwrap().schema_version,
            1
        );
    }
    #[test]
    fn failed_publication_rolls_back_bytes_and_format_and_mapped_owners_survive() {
        let temp = tempfile::tempdir().unwrap();
        let mut project = Project::untitled().unwrap();
        let mut broken = prepared(temp.path(), "bad");
        broken.statement.sql = "SELECT error('publication failed')".into();
        assert!(project.database.import_sources(vec![broken]).is_err());
        assert_eq!(project.info().unwrap().schema_version, 1);
        assert!(!source_files::exists(&project.database.conn).unwrap());
        for name in ["first", "second"] {
            project
                .database
                .import_sources(vec![prepared(temp.path(), name)])
                .unwrap();
        }
        let request=serde_json::from_value(json!({"name":"stacked","sql":"SELECT page, location FROM first UNION ALL SELECT page, location FROM second","mappings":[{"source":"first","column":"location","output":"location"},{"source":"second","column":"location","output":"location"},{"source":"first","column":"page","output":"page"},{"source":"second","column":"page","output":"page"}]})).unwrap();
        project.database.create_view(request).unwrap();
        project
            .database
            .change_column(
                "stacked".into(),
                mutations::ColumnChange::Rename {
                    column: "location".into(),
                    name: "original".into(),
                },
            )
            .unwrap();
        project.database.materialize("stacked").unwrap();
        project
            .database
            .change_column(
                "stacked".into(),
                mutations::ColumnChange::Rename {
                    column: "page".into(),
                    name: "sheet".into(),
                },
            )
            .unwrap();
        let stacked_annotations = arrow_metadata::Annotations::load(
            &project.database.conn,
            &Relation {
                schema: "data".into(),
                name: "stacked".into(),
            },
        )
        .unwrap();
        let payload = |extension| -> Value {
            serde_json::from_str(
                stacked_annotations
                    .0
                    .iter()
                    .find(|a| a.extension == extension)
                    .unwrap()
                    .payload
                    .as_deref()
                    .unwrap(),
            )
            .unwrap()
        };
        let locations = payload(source_files::LOCATION_EXTENSION);
        let pages = payload(source_files::PAGE_EXTENSION);
        assert_eq!(locations["source_files"].as_array().unwrap().len(), 2);
        assert_eq!(pages["pdf_pages"].as_object().unwrap().len(), 2);
        assert!(stacked_annotations.0.iter().any(|a| a.path == ["sheet"]));
        assert_eq!(project.database.conn.query_row("SELECT count(*) FROM wordflow.source_references WHERE relation_name='stacked' AND field_path='[\"original\"]'",[],|r|r.get::<_,i64>(0)).unwrap(),2);
        project
            .database
            .conn
            .execute_batch(
                "CREATE TABLE wordflow.private_owner AS SELECT sheet, original FROM stacked",
            )
            .unwrap();
        let annotations = arrow_metadata::Annotations::load(
            &project.database.conn,
            &Relation {
                schema: "data".into(),
                name: "stacked".into(),
            },
        )
        .unwrap();
        annotations
            .store(
                &project.database.conn,
                &Relation {
                    schema: "wordflow".into(),
                    name: "private_owner".into(),
                },
            )
            .unwrap();
        for name in ["first", "second", "first_raw", "second_raw", "stacked"] {
            project.database.delete_node(name).unwrap();
        }
        assert_eq!(
            project
                .database
                .conn
                .query_row("SELECT count(*) FROM wordflow.source_files", [], |r| r
                    .get::<_, i64>(0))
                .unwrap(),
            2
        );
        project
            .database
            .conn
            .execute_batch("DROP TABLE wordflow.private_owner")
            .unwrap();
        source_files::collect_unused(&project.database.conn).unwrap();
        assert_eq!(
            project
                .database
                .conn
                .query_row("SELECT count(*) FROM wordflow.source_files", [], |r| r
                    .get::<_, i64>(0))
                .unwrap(),
            0
        );
    }

    #[tokio::test]
    async fn ambiguous_submission_is_never_repeated() {
        let calls = Arc::new(AtomicUsize::new(0));
        let submitted = calls.clone();
        let app = Router::new().route(
            "/jobs",
            post(move || {
                let calls = calls.clone();
                async move {
                    calls.fetch_add(1, Ordering::SeqCst);
                    (axum::http::StatusCode::BAD_GATEWAY, "truncated response")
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
        let temp = tempfile::tempdir().unwrap();
        let input = temp.path().join("input.pdf");
        original(&input, 1);
        let failure = Client::testing(jobs)
            .prepare(
                input,
                "input.pdf".into(),
                temp.path().to_owned(),
                &CancellationToken::new(),
                None,
            )
            .await
            .err()
            .unwrap();
        assert_eq!(failure.code, "ocr_submission_unknown");
        assert_eq!(submitted.load(Ordering::SeqCst), 1);
        shutdown.cancel();
        server.await.unwrap();
    }
    #[tokio::test]
    async fn streaming_http_flow_does_not_forward_credentials_to_result_downloads() {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        let submitted = Arc::new(AtomicUsize::new(0));
        let calls = submitted.clone();
        let url = format!("{base}/result");
        let app = Router::new()
            .route(
                "/jobs",
                post(
                    move |headers: axum::http::HeaderMap, body: axum::body::Bytes| async move {
                        assert_eq!(headers["authorization"], "Bearer synthetic-ocr-token");
                        assert!(String::from_utf8_lossy(&body).contains(MODEL));
                        calls.fetch_add(1, Ordering::SeqCst);
                        Json(json!({"code":0,"data":{"jobId":"fixture-job"}}))
                    },
                ),
            )
            .route(
                "/jobs/{id}",
                get(move || {
                    let url = url.clone();
                    async move {
                        Json(json!({"code":0,"data":{"state":"done","resultUrl":{"jsonUrl":url}}}))
                    }
                }),
            )
            .route(
                "/result",
                get(|headers: axum::http::HeaderMap| async move {
                    assert!(!headers.contains_key("authorization"));
                    result()
                }),
            );
        let shutdown = CancellationToken::new();
        let stopped = shutdown.clone();
        let server = tokio::spawn(async move {
            axum::serve(listener, app)
                .with_graceful_shutdown(stopped.cancelled_owned())
                .await
                .unwrap()
        });
        let temp = tempfile::tempdir().unwrap();
        let pdf = temp.path().join("input.pdf");
        original(&pdf, 1);
        let client = Client {
            token: Some("synthetic-ocr-token"),
            jobs: format!("{base}/jobs"),
            poll_interval: Duration::from_millis(1),
        };
        let tasks = crate::tasks::Tasks::new();
        let messages = Arc::new(std::sync::Mutex::new(Vec::new()));
        let observed = messages.clone();
        tasks.observe_progress(Arc::new(move |_, progress| {
            observed.lock().unwrap().push(progress.message.clone());
        }));
        let runtime = ProjectRuntime::new(CancellationToken::new());
        let temporary = temp.path().to_owned();
        let source = tasks
            .submit(
                runtime.operation().unwrap(),
                "Import PDF: input.pdf".into(),
                move |context| async move {
                    client
                        .prepare(
                            pdf,
                            "input.pdf".into(),
                            temporary,
                            context.cancellation(),
                            Some(&context),
                        )
                        .await
                },
            )
            .unwrap()
            .wait()
            .await
            .unwrap();
        let messages = messages.lock().unwrap().clone();
        for stage in [
            "Preparing PDF",
            "Uploading",
            "Downloading text and layout",
            "Validating text and layout",
        ] {
            assert!(
                messages
                    .iter()
                    .any(|message| message.starts_with(stage) && message.contains("input.pdf"))
            );
        }
        let mut project = Project::untitled().unwrap();
        project.database.import_sources(vec![source]).unwrap();
        assert_eq!(submitted.load(Ordering::SeqCst), 1);
        shutdown.cancel();
        server.await.unwrap();
    }
    #[tokio::test]
    async fn quota_and_provider_errors_are_classified_and_redacted() {
        let client = Client {
            token: Some("synthetic-ocr-token"),
            jobs: JOBS.into(),
            poll_interval: POLL_INTERVAL,
        };
        let response = reqwest::Response::from(
            axum::http::Response::builder()
                .status(403)
                .body(
                    serde_json::to_string(&json!({"code":12001,"msg":"quota synthetic-ocr-token"}))
                        .unwrap(),
                )
                .unwrap(),
        );
        let error = client
            .payload(response, &CancellationToken::new())
            .await
            .unwrap_err();
        assert_eq!(error.code, "ocr_quota_exhausted");
        assert!(!error.message.contains("synthetic-ocr-token"));
        let failed=reqwest::Response::from(axum::http::Response::builder().status(200).body(json!({"code":11003,"msg":"Parsing failed","data":{"errorMsg":"Page decoding failed"}}).to_string()).unwrap());
        assert!(
            client
                .payload(failed, &CancellationToken::new())
                .await
                .unwrap_err()
                .message
                .contains("Page decoding failed")
        );
        for (status, code, expected) in [
            (401, 10001, "ocr_authentication_failed"),
            (413, 10003, "ocr_provider_error"),
            (429, 10010, "ocr_busy"),
            (503, 0, "ocr_transient"),
        ] {
            let response = reqwest::Response::from(
                axum::http::Response::builder()
                    .status(status)
                    .body(
                        json!({"code":code,"msg":"provider rejected synthetic-ocr-token"})
                            .to_string(),
                    )
                    .unwrap(),
            );
            let error = client
                .payload(response, &CancellationToken::new())
                .await
                .unwrap_err();
            assert_eq!(error.code, expected);
            assert!(!error.message.contains("synthetic-ocr-token"));
        }
    }
    #[tokio::test]
    async fn temporary_poll_and_download_failures_retry_without_repeating_submission() {
        let submissions = Arc::new(AtomicUsize::new(0));
        let submitted = submissions.clone();
        let polls = Arc::new(AtomicUsize::new(0));
        let polled = polls.clone();
        let downloads = Arc::new(AtomicUsize::new(0));
        let downloaded = downloads.clone();
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        let result_url = format!("{base}/redirect");
        let app=Router::new().route("/jobs",post(move || {let submissions=submissions.clone();async move {submissions.fetch_add(1,Ordering::SeqCst);Json(json!({"code":0,"data":{"jobId":"accepted"}}))}}))
            .route("/jobs/{id}",get(move || {let polls=polls.clone();let url=result_url.clone();async move {
                if polls.fetch_add(1,Ordering::SeqCst)==0 {(axum::http::StatusCode::SERVICE_UNAVAILABLE,Json(json!({"code":0,"msg":"temporarily unavailable"})))} else {(axum::http::StatusCode::OK,Json(json!({"code":0,"data":{"state":"done","resultUrl":{"jsonUrl":url}}})))}
            }}))
            .route("/redirect",get(|headers:axum::http::HeaderMap|async move {assert!(!headers.contains_key("authorization"));axum::response::Redirect::temporary("/result")}))
            .route("/result",get(move |headers:axum::http::HeaderMap| {let downloads=downloads.clone();async move {
                assert!(!headers.contains_key("authorization"));
                if downloads.fetch_add(1,Ordering::SeqCst)==0 {(axum::http::StatusCode::SERVICE_UNAVAILABLE,"retry later".to_owned())} else {(axum::http::StatusCode::OK,result())}
            }}));
        let shutdown = CancellationToken::new();
        let stopped = shutdown.clone();
        let server = tokio::spawn(async move {
            axum::serve(listener, app)
                .with_graceful_shutdown(stopped.cancelled_owned())
                .await
                .unwrap()
        });
        let temp = tempfile::tempdir().unwrap();
        let input = temp.path().join("input.pdf");
        original(&input, 1);
        Client::testing(format!("{base}/jobs"))
            .prepare(
                input,
                "input.pdf".into(),
                temp.path().to_owned(),
                &CancellationToken::new(),
                None,
            )
            .await
            .unwrap();
        assert_eq!(submitted.load(Ordering::SeqCst), 1);
        assert_eq!(polled.load(Ordering::SeqCst), 2);
        assert_eq!(downloaded.load(Ordering::SeqCst), 2);
        shutdown.cancel();
        server.await.unwrap();
    }
}
