//! Annotation captures eligible exact texts once and commits each completed provider batch.
use super::*;
use crate::ai::inference::{Example, Inference, Label, Prediction};
use duckdb::arrow::{
    array::{Array, StringArray},
    datatypes::Schema,
    record_batch::RecordBatch,
};

#[derive(Clone, Copy, Debug, Default, Deserialize, Serialize, utoipa::ToSchema)]
#[serde(rename_all = "snake_case")]
pub(crate) enum Processing {
    All,
    #[default]
    Missing,
}
#[derive(Clone, Copy, Debug, Default, Deserialize, Serialize, utoipa::ToSchema)]
#[serde(rename_all = "snake_case")]
pub(crate) enum ExampleSelection {
    #[default]
    Random,
    First,
    Last,
}
#[derive(Clone, Debug, Deserialize, Serialize, utoipa::ToSchema)]
#[schema(as = AnnotationExamples)]
#[serde(deny_unknown_fields)]
pub(crate) struct Examples {
    pub source: ObjectTarget,
    pub text: String,
    pub label: String,
    pub selection: ExampleSelection,
    pub per_code: usize,
    pub seed: u64,
}
#[derive(Clone, Debug, Deserialize, Serialize, utoipa::ToSchema)]
#[schema(as = AnnotationRequest)]
#[serde(deny_unknown_fields)]
pub(crate) struct Request {
    pub setup: ManualSetup,
    pub inference: Inference,
    pub examples: Option<Examples>,
    #[serde(default)]
    pub processing: Processing,
}
#[derive(Clone, Deserialize, utoipa::ToSchema)]
#[schema(as = AnnotationPreviewRequest)]
#[serde(deny_unknown_fields)]
pub(crate) struct PreviewRequest {
    pub request: Request,
    pub page: u64,
    pub page_size: u64,
}
#[derive(Clone, Debug, Serialize, Deserialize, utoipa::ToSchema)]
pub(crate) struct Context {
    pub codes: Vec<Label>,
    pub examples: Vec<Example>,
    pub excluded_examples: u64,
}
#[derive(Clone, Debug, Serialize, Deserialize, utoipa::ToSchema)]
#[schema(as = AnnotationReport)]
pub(crate) struct Report {
    pub processed: u64,
    pub preserved: u64,
    pub skipped: u64,
    pub failed: u64,
    pub context: Uuid,
    pub diagnostics: Uuid,
}
pub(in crate::project) struct Run {
    pub db: Database,
    pub request: Request,
    pub context: Context,
    tab: Uuid,
    relation: Relation,
    row_type: String,
    total: u64,
    eligible: u64,
    skipped: u64,
    after: u64,
    processed: u64,
    failed: u64,
}
pub(in crate::project) struct Batch {
    pub refs: Vec<String>,
    pub texts: Vec<String>,
}
pub(in crate::project) struct Preview {
    pub db: Database,
    pub request: PreviewRequest,
    pub context: Context,
    pub texts: Vec<String>,
    pub text_rows: Vec<usize>,
    batches: Vec<RecordBatch>,
    schema: Arc<Schema>,
    rows: usize,
    has_next: bool,
    row_refs: Vec<Option<String>>,
    stamp: changes::MutationStamp,
    relation: Relation,
}
pub(super) fn fields(conn: &Connection, source: &ObjectTarget, names: &[&str]) -> Result<Relation> {
    let relation = source.resolve(conn)?.relation;
    let columns = mutations::columns(conn, &relation)?;
    for name in names {
        if !columns
            .iter()
            .any(|(column, ty)| column == name && ty == "VARCHAR")
        {
            return Err(Error::invalid(format!(
                "Column {name} must be a string column"
            )));
        }
    }
    Ok(relation)
}
impl Request {
    pub(in crate::project) fn validate(
        &self,
        conn: &Connection,
        tab: Uuid,
        writes: bool,
    ) -> Result<Relation> {
        if analyses::read_tab(conn, tab)?.kind != "annotation" {
            return Err(Error::invalid("This tab is not Annotation"));
        }
        let relation = fields(conn, &self.setup.source, &[&self.setup.document])?;
        if self.setup.codebook.is_none() {
            return Err(Error::invalid("Choose a Codebook"));
        }
        if writes {
            EditRequest::Manual {
                setup: self.setup.clone(),
            }
            .validate(conn)?;
            let is_table: bool = conn.query_row("SELECT count(*)=1 FROM duckdb_tables() WHERE database_name=current_database() AND schema_name=? AND table_name=?", params![relation.schema, relation.name], |r| r.get(0))?;
            if !is_table {
                return Err(Error::invalid(
                    "Materialise this View in place before running Annotation",
                ));
            }
            if self.setup.annotation.eq_ignore_ascii_case("rowid") {
                return Err(Error::invalid(
                    "The row identifier cannot be an annotation destination",
                ));
            }
        }
        Ok(relation)
    }
    pub(in crate::project) fn capture_context(&self, conn: &Connection) -> Result<Context> {
        let book = self
            .setup
            .codebook
            .as_ref()
            .ok_or_else(|| Error::invalid("Choose a Codebook"))?;
        let relation = self.setup.source.resolve(conn)?.relation;
        let levels = category_order(conn, &relation, &self.setup.annotation)?;
        let codes = read_codebook(conn, book)?
            .into_iter()
            .filter(|c| levels.is_empty() || levels.contains(&c.code))
            .map(|c| Label {
                code: c.code,
                description: c.description,
            })
            .collect::<Vec<_>>();
        if !levels.is_empty() && codes.is_empty() {
            return Err(Error::invalid(
                "No Codebook codes match the annotation categories",
            ));
        }
        let mut context = Context {
            codes,
            examples: Vec::new(),
            excluded_examples: 0,
        };
        let Some(examples) = &self.examples else {
            return Ok(context);
        };
        if examples.per_code == 0 || examples.per_code > 10 {
            return Err(Error::invalid("Choose 1–10 examples per code"));
        }
        let relation = fields(conn, &examples.source, &[&examples.text])?;
        if !mutations::columns(conn, &relation)?
            .iter()
            .any(|(name, kind)| name == &examples.label && is_label_type(kind))
        {
            return Err(Error::invalid(
                "Choose a text or categorical example label column",
            ));
        }
        let text = query::quote(&examples.text);
        let label = trimmed(&format!(
            "CAST({} AS VARCHAR)",
            query::quote(&examples.label)
        ));
        let usable_text = trimmed(&text);
        let codes = context
            .codes
            .iter()
            .map(|c| query::literal(&c.code))
            .collect::<Vec<_>>();
        let valid = if codes.is_empty() {
            "FALSE".into()
        } else {
            format!("{label} IN ({})", codes.join(","))
        };
        context.excluded_examples = conn.query_row(&format!("SELECT count(*) FROM {} WHERE {label} IS NOT NULL AND {label}<>'' AND NOT ({valid})",relation.sql()),[],|r|r.get(0))?;
        let order = match examples.selection {
            ExampleSelection::First => "position ASC".into(),
            ExampleSelection::Last => "position DESC".into(),
            ExampleSelection::Random => {
                format!("hash(position, {}) ASC, position ASC", examples.seed)
            }
        };
        // Duplicate texts remain distinct examples; original scan order breaks seeded ties.
        let sql = format!(
            "WITH source AS (SELECT row_number() OVER () AS position, {text} AS text, {label} AS label FROM {} WHERE {text} IS NOT NULL AND {usable_text}<>'' AND ({valid})), selected AS (SELECT *, row_number() OVER(PARTITION BY label ORDER BY {order}) AS rank FROM source) SELECT text,label FROM selected WHERE rank <= {} ORDER BY position",
            relation.sql(),
            examples.per_code
        );
        context.examples = conn
            .prepare(&sql)?
            .query_map([], |r| {
                Ok(Example {
                    text: r.get(0)?,
                    label: r.get(1)?,
                })
            })?
            .collect::<duckdb::Result<Vec<_>>>()?;
        Ok(context)
    }
}
fn eligible(request: &Request) -> String {
    let document = trimmed(&query::quote(&request.setup.document));
    let label = trimmed(&format!(
        "CAST({} AS VARCHAR)",
        query::quote(&request.setup.annotation)
    ));
    let missing = match request.processing {
        Processing::All => "TRUE".into(),
        Processing::Missing => format!("({label} IS NULL OR {label}='')"),
    };
    format!("{document} IS NOT NULL AND {document}<>'' AND {missing}")
}
#[derive(Serialize, utoipa::ToSchema)]
pub(crate) struct AnnotationPreflight {
    pub fit: LabelFit,
    pub affected: u64,
    pub confirmation: String,
}

pub(in crate::project) fn request_signature(tab: Uuid, request: &Request) -> Result<String> {
    use sha2::{Digest, Sha256};
    Ok(hex::encode(Sha256::digest(serde_json::to_vec(&(
        tab, request,
    ))?)))
}

impl Request {
    fn confirmation(
        &self,
        conn: &Connection,
        changes: &changes::Notifications,
        relation: &Relation,
        signature: &str,
        source_stamp: changes::MutationStamp,
        codes: &[Code],
    ) -> Result<String> {
        use sha2::{Digest, Sha256};
        let mut codes = codes
            .iter()
            .map(|c| (&c.code, &c.description))
            .collect::<Vec<_>>();
        codes.sort_unstable();
        let book = self
            .setup
            .codebook
            .as_ref()
            .ok_or_else(|| Error::invalid("Choose a Codebook"))?;
        let book_relation = book.source.resolve(conn)?.relation;
        let payload = serde_json::to_vec(&(
            changes.identity(),
            signature,
            source_stamp,
            changes.stamp(&book_relation),
            codes,
        ))?;
        if source_stamp != changes.stamp(relation) {
            return Err(stale_confirmation());
        }
        Ok(hex::encode(Sha256::digest(payload)))
    }

    pub(in crate::project) fn preflight(
        &self,
        db: &mut Database,
        tab: Uuid,
    ) -> Result<AnnotationPreflight> {
        let relation = self.validate(&db.conn, tab, true)?;
        let source_stamp = db.changes.stamp(&relation);
        let tx = db.conn.transaction()?;
        let book = self
            .setup
            .codebook
            .as_ref()
            .ok_or_else(|| Error::invalid("Choose a Codebook"))?;
        let codes = read_codebook(&tx, book)?;
        let levels = category_order(&tx, &relation, &self.setup.annotation)?;
        let allowed = codes
            .iter()
            .filter(|code| levels.is_empty() || levels.contains(&code.code))
            .map(|code| code.code.as_str())
            .collect::<Vec<_>>();
        if !levels.is_empty() && allowed.is_empty() {
            return Err(Error::invalid(
                "No Codebook codes match the annotation categories",
            ));
        }
        let (fit, affected) = label_fit(
            &tx,
            &relation.sql(),
            &self.setup.annotation,
            &normalized_label(&self.setup.annotation, !levels.is_empty()),
            Some(&allowed),
            &eligible(self),
        )?;
        let confirmation = self.confirmation(
            &tx,
            &db.changes,
            &relation,
            &request_signature(tab, self)?,
            source_stamp,
            &codes,
        )?;
        Ok(AnnotationPreflight {
            fit,
            affected,
            confirmation,
        })
    }
}

fn stale_confirmation() -> Error {
    Error::new(
        "annotation_confirmation_stale",
        "The destination or Codebook changed. Check the current values and confirm again.",
    )
}

impl Run {
    pub(in crate::project) fn capture(
        mut db: Database,
        request: Request,
        tab: Uuid,
        confirmation: Option<(String, String)>,
    ) -> Result<Self> {
        let relation = request.validate(&db.conn, tab, true)?;
        let row_type = mutations::columns(&db.conn, &relation)?
            .into_iter()
            .find(|(name, _)| name.eq_ignore_ascii_case("rowid"))
            .map(|(_, ty)| ty)
            .unwrap_or_else(|| "BIGINT".into());
        if !cell_edit::editable_type(&row_type) && row_type != "UUID" {
            return Err(Error::invalid(
                "The rowid column has an unsupported editing identifier type",
            ));
        }
        cell_edit::validate_identifiers(&db.conn, &relation)?;
        let source_stamp = db.changes.stamp(&relation);
        let tx = db.conn.transaction()?;
        if let Some((expected, signature)) = confirmation {
            let book = request
                .setup
                .codebook
                .as_ref()
                .ok_or_else(|| Error::invalid("Choose a Codebook"))?;
            let codes = read_codebook(&tx, book)?;
            if request.confirmation(
                &tx,
                &db.changes,
                &relation,
                &signature,
                source_stamp,
                &codes,
            )? != expected
            {
                return Err(stale_confirmation());
            }
        }
        let context = request.capture_context(&tx)?;
        let document = trimmed(&query::quote(&request.setup.document));
        let (total, eligible_count, skipped) = tx.query_row(&format!("SELECT count(*),count(*) FILTER(WHERE {}),count(*) FILTER(WHERE {document} IS NULL OR {document}='') FROM {}",eligible(&request),relation.sql()),[],|r| Ok((r.get(0)?,r.get(1)?,r.get(2)?)))?;
        tx.execute_batch(&format!(
            "CREATE TEMP TABLE annotation_eligible AS SELECT CAST(rowid AS VARCHAR) AS row_ref, encode({}) AS text FROM {} WHERE {};              CREATE TEMP TABLE annotation_inputs AS SELECT row_number() OVER ()::UBIGINT AS id,decode(text) AS text FROM (SELECT DISTINCT text FROM annotation_eligible);              CREATE TEMP TABLE annotation_predictions(row_ref VARCHAR PRIMARY KEY,label VARCHAR,failure VARCHAR)",
            query::quote(&request.setup.document), relation.sql(), eligible(&request)
        ))?;
        tx.commit()?;
        Ok(Self {
            db,
            request,
            context,
            tab,
            relation,
            row_type,
            total,
            eligible: eligible_count,
            skipped,
            after: 0,
            processed: 0,
            failed: 0,
        })
    }
    pub(in crate::project) fn next(&mut self) -> Result<Batch> {
        check_cancellation(&self.db.cancellation)?;
        let limit = self.request.inference.batch_size * self.request.inference.concurrency;
        let sql = format!(
            "SELECT id::VARCHAR,text FROM annotation_inputs WHERE id>{} ORDER BY id LIMIT {limit}",
            self.after
        );
        let rows = self
            .db
            .conn
            .prepare(&sql)?
            .query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))?
            .collect::<duckdb::Result<Vec<_>>>()?;
        if let Some((id, _)) = rows.last() {
            self.after = id
                .parse()
                .map_err(|_| Error::invalid("Invalid captured text identity"))?;
        }
        let (refs, texts) = rows.into_iter().unzip();
        Ok(Batch { refs, texts })
    }
    pub(in crate::project) fn stage(
        &mut self,
        refs: Vec<String>,
        predictions: Vec<Prediction>,
    ) -> Result<()> {
        if refs.len() != predictions.len() {
            return Err(Error::new(
                "worker_failed",
                "Annotation lost prediction alignment",
            ));
        }
        let selected = refs
            .iter()
            .map(|id| query::literal(id))
            .collect::<Vec<_>>()
            .join(",");
        if selected.is_empty() {
            return Ok(());
        }
        let tx = self.db.conn.transaction()?;
        analyses::claim_tab(&tx, self.tab, "annotation")?;
        let pending = PendingChange::new(
            &tx,
            ChangeScope::object(self.relation.clone()),
            &self.db.cancellation,
        );
        let (mut processed, mut failed) = (0, 0);
        {
            let mut appender = tx.appender("annotation_predictions")?;
            for (row_ref, prediction) in refs.into_iter().zip(predictions) {
                check_cancellation(&self.db.cancellation)?;
                let count: u64 = tx.query_row("SELECT count(*) FROM annotation_eligible e JOIN annotation_inputs i ON e.text=encode(i.text) WHERE i.id=CAST(? AS UBIGINT)",[&row_ref], |r| r.get(0))?;
                let (label, error) = match prediction {
                    Prediction::Success { label } => {
                        processed += count;
                        (label, None)
                    }
                    Prediction::Failed { error } => {
                        failed += count;
                        (None, Some(serde_json::to_string(&error)?))
                    }
                };
                appender.append_row(params![row_ref, label, error])?;
            }
            appender.flush()?;
        }
        let label = query::quote(&self.request.setup.annotation);
        tx.execute_batch(&format!(
            "UPDATE {} AS target SET {label}=cast_to_type(p.label, target.{label}) FROM annotation_predictions p JOIN annotation_inputs i ON i.id=CAST(p.row_ref AS UBIGINT) JOIN annotation_eligible e ON e.text=encode(i.text) WHERE p.failure IS NULL AND p.row_ref IN ({selected}) AND target.rowid=CAST(e.row_ref AS {}) AND CAST(target.rowid AS VARCHAR)=e.row_ref AND encode(target.{})=e.text",
            self.relation.sql(), self.row_type, query::quote(&self.request.setup.document)
        ))?;
        pending.commit(tx, &self.db.changes, &self.db.cancellation)?;
        self.processed += processed;
        self.failed += failed;
        Ok(())
    }
    pub(in crate::project) fn fraction(&self) -> f64 {
        if self.eligible == 0 {
            1.0
        } else {
            (self.processed + self.failed) as f64 / self.eligible as f64
        }
    }
    pub(in crate::project) fn publish(mut self, tab: Uuid, id: Uuid) -> Result<analyses::Analysis> {
        check_cancellation(&self.db.cancellation)?;
        let context_id = Uuid::new_v4();
        let diagnostics_id = Uuid::new_v4();
        let report = Report {
            processed: self.processed,
            preserved: self.total - self.eligible - self.skipped,
            skipped: self.skipped,
            failed: self.failed,
            context: context_id,
            diagnostics: diagnostics_id,
        };
        let context = serde_json::to_vec(&self.context)?;
        self.db.publish_analysis_with_scope(analyses::AcceptedAnalysis {id,tab_id:tab,kind:"annotation"},None,|conn| {
            analyses::register_blob(conn,id,context_id,"inference_context","application/json",&context)?;
            // Diagnostics retain historical references only; live review never joins them to current rows.
            let diagnostics = analyses::artifact_table(diagnostics_id);
            conn.execute_batch(&format!("CREATE TABLE wordflow.{} AS SELECT e.row_ref,p.failure FROM annotation_predictions p JOIN annotation_inputs i ON i.id=CAST(p.row_ref AS UBIGINT) JOIN annotation_eligible e ON e.text=encode(i.text) WHERE p.failure IS NOT NULL", query::quote(&diagnostics)))?;
            analyses::register_table(conn,id,diagnostics_id,"diagnostics")?;
            Ok(serde_json::to_value(report)?)
        })
    }
}
impl Preview {
    pub(in crate::project) fn capture(
        mut db: Database,
        request: PreviewRequest,
        tab: Uuid,
    ) -> Result<Self> {
        if request.page == 0 || request.page_size == 0 {
            return Err(Error::invalid("Choose a valid Preview page and page size"));
        }
        let relation = request.request.validate(&db.conn, tab, false)?;
        let stamp = db.changes.stamp(&relation);
        let offset = (request.page - 1)
            .checked_mul(request.page_size)
            .ok_or_else(|| Error::invalid("Preview page is too large"))?;
        let tx = db.conn.transaction()?;
        let context = request.request.capture_context(&tx)?;
        let is_table: bool = tx.query_row("SELECT count(*)=1 FROM duckdb_tables() WHERE database_name=current_database() AND schema_name=? AND table_name=?", params![relation.schema, relation.name], |r|r.get(0))?;
        let identity = if is_table {
            ", CAST(rowid AS VARCHAR)"
        } else {
            ""
        };
        let mut statement = tx.prepare(&format!(
            "SELECT *{identity} FROM {} LIMIT {} OFFSET {offset}",
            relation.sql(),
            request.page_size.saturating_add(1)
        ))?;
        let data = statement.query_arrow([])?;
        let raw_schema = data.get_schema();
        let field_count = raw_schema.fields().len() - usize::from(is_table);
        let projection = (0..field_count).collect::<Vec<_>>();
        let schema = raw_schema.project(&projection).map_err(arrow_error)?;
        let schema = Arc::new(
            arrow_metadata::Annotations::load(&tx, &relation)?
                .enrich(&schema, schema.fields().len())?,
        );
        let index = schema
            .index_of(&request.request.setup.document)
            .map_err(arrow_error)?;
        let mut batches = Vec::new();
        let mut texts = Vec::new();
        let mut text_rows = Vec::new();
        let mut rows = 0;
        let mut has_next = false;
        let mut row_refs = Vec::new();
        for batch in data {
            let available = (request.page_size as usize).saturating_sub(rows);
            has_next |= batch.num_rows() > available;
            let batch = batch.slice(0, batch.num_rows().min(available));
            if is_table {
                let identity = batch
                    .column(field_count)
                    .as_any()
                    .downcast_ref::<StringArray>()
                    .ok_or_else(|| Error::invalid("Unexpected row identifier representation"))?;
                row_refs.extend(identity.iter().map(|value| value.map(str::to_owned)));
            }
            let batch = batch.project(&projection).map_err(arrow_error)?;
            let column = batch
                .column(index)
                .as_any()
                .downcast_ref::<StringArray>()
                .ok_or_else(|| {
                    Error::invalid("Document text did not have the expected Arrow string type")
                })?;
            for i in 0..batch.num_rows() {
                if !column.is_null(i) && !column.value(i).trim().is_empty() {
                    text_rows.push(rows + i);
                    texts.push(column.value(i).into());
                }
            }
            rows += batch.num_rows();
            batches.push(arrow_metadata::enrich_batch(batch, schema.clone())?);
        }
        drop(statement);
        tx.commit()?;
        Ok(Self {
            db,
            request,
            context,
            texts,
            text_rows,
            batches,
            schema,
            rows,
            has_next,
            row_refs,
            stamp,
            relation,
        })
    }
    pub(in crate::project) fn finish(
        self,
        predictions: Vec<Prediction>,
    ) -> Result<tempfile::NamedTempFile> {
        check_cancellation(&self.db.cancellation)?;
        if predictions.len() != self.text_rows.len() {
            return Err(Error::new(
                "worker_failed",
                "Annotation lost prediction alignment",
            ));
        }
        let mut rows = vec![None; self.rows];
        for (index, prediction) in self.text_rows.into_iter().zip(predictions) {
            rows[index] = Some(prediction);
        }
        let mut metadata = self.schema.metadata().clone();
        metadata.insert(
            "wordflow:annotation-preview".into(),
            serde_json::to_string(&PreviewMetadata {
                predictions: rows,
                row_refs: self.row_refs,
                mutation_stamp: self.stamp,
                outdated: self.stamp != self.db.changes.stamp(&self.relation),
                has_next: self.has_next,
                page: self.request.page,
                skipped: self.rows - self.texts.len(),
                excluded_examples: self.context.excluded_examples,
                category_order: category_order(
                    &self.db.conn,
                    &self.relation,
                    &self.request.request.setup.annotation,
                )?,
            })?,
        );
        let schema = Arc::new(Schema::new_with_metadata(
            self.schema.fields().clone(),
            metadata,
        ));
        let mut file = temporary_file(&self.db.conn)?;
        let mut writer = StreamWriter::try_new(file.as_file_mut(), &schema).map_err(arrow_error)?;
        for batch in self.batches {
            writer
                .write(&arrow_metadata::enrich_batch(batch, schema.clone())?)
                .map_err(arrow_error)?;
        }
        writer.finish().map_err(arrow_error)?;
        Ok(file)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn fixture() -> (Project, Uuid, Request) {
        let mut project = Project::untitled().unwrap();
        project.database.conn.execute_batch("CREATE TABLE data.docs(rowid VARCHAR PRIMARY KEY,text VARCHAR,label VARCHAR,extra INTEGER CHECK(extra>0)); INSERT INTO data.docs VALUES ('01','same','old',1),('1','same',NULL,2),('2','', 'keep',3),('3',NULL,'keep',4),('4','no code','old',5); CREATE TABLE data.codes(code VARCHAR,description VARCHAR); INSERT INTO data.codes VALUES ('A','first'),('B','second'); INSERT INTO wordflow.nodes(table_name) VALUES ('docs'),('codes')").unwrap();
        let tab = project
            .database
            .create_analysis_tab(analyses::CreateTab {
                kind: "annotation".into(),
                name: None,
            })
            .unwrap()
            .id;
        let request = Request {
            setup: ManualSetup {
                source: "docs".into(),
                document: "text".into(),
                annotation: "label".into(),
                correction: None,
                codebook: Some(Codebook {
                    source: "codes".into(),
                    code: "code".into(),
                    description: "description".into(),
                }),
            },
            inference: Inference {
                provider: Uuid::new_v4(),
                model: "fixture".into(),
                task_context: None,
                prompt: "test".into(),
                temperature: None,
                reasoning: Default::default(),
                thinking: None,
                batch_size: 2,
                retries: 0,
                concurrency: 2,
            },
            examples: None,
            processing: Processing::All,
        };
        (project, tab, request)
    }
    #[test]
    fn preflight_counts_incompatible_labels_and_rejects_a_changed_codebook() {
        let (mut project, tab, mut request) = fixture();
        request.processing = Processing::Missing;
        let before = request.preflight(&mut project.database, tab).unwrap();
        assert_eq!(
            (
                before.fit.missing,
                before.fit.valid,
                before.fit.incompatible,
                before.affected
            ),
            (1, 0, 4, 1)
        );
        assert_eq!(before.fit.examples, ["keep", "old"]);
        let signature = request_signature(tab, &request).unwrap();
        project
            .database
            .conn
            .execute_batch("UPDATE data.codes SET description='updated' WHERE code='A'")
            .unwrap();
        let connection = project
            .database
            .connection(CancellationToken::new())
            .unwrap();
        let error = Run::capture(
            connection,
            request,
            tab,
            Some((before.confirmation, signature)),
        )
        .err()
        .expect("changed Codebook must require fresh confirmation");
        assert_eq!(error.code, "annotation_confirmation_stale");
        assert!(
            project
                .database
                .analysis_tab(tab)
                .unwrap()
                .analysis
                .is_none()
        );
    }

    #[test]
    fn run_writes_enum_labels_and_missing_predictions_as_sql_null() {
        let (project, tab, request) = fixture();
        project.database.conn.execute_batch(
            "UPDATE data.docs SET label=NULL; ALTER TABLE data.docs ALTER COLUMN label SET DATA TYPE ENUM ('A', 'B', 'C') USING label::VARCHAR"
        ).unwrap();
        assert!(request.validate(&project.database.conn, tab, true).is_ok());
        let mut run = Run::capture(
            project
                .database
                .connection(CancellationToken::new())
                .unwrap(),
            request,
            tab,
            None,
        )
        .unwrap();
        let batch = run.next().unwrap();
        let predictions = batch
            .texts
            .iter()
            .map(|text| Prediction::Success {
                label: (text == "same").then(|| "B".to_owned()),
            })
            .collect();
        run.stage(batch.refs, predictions).unwrap();
        let labels = project
            .database
            .conn
            .prepare("SELECT label::VARCHAR FROM data.docs ORDER BY rowid")
            .unwrap()
            .query_map([], |row| row.get::<_, Option<String>>(0))
            .unwrap()
            .collect::<duckdb::Result<Vec<_>>>()
            .unwrap();
        assert_eq!(
            labels,
            vec![Some("B".into()), Some("B".into()), None, None, None]
        );
    }

    #[test]
    fn bounded_batches_send_each_distinct_eligible_text_once() {
        let (project, tab, mut request) = fixture();
        request.inference.batch_size = 1;
        request.inference.concurrency = 1;
        let mut run = Run::capture(
            project
                .database
                .connection(CancellationToken::new())
                .unwrap(),
            request,
            tab,
            None,
        )
        .unwrap();
        let mut ids = Vec::new();
        loop {
            let batch = run.next().unwrap();
            assert!(batch.refs.len() <= 1);
            if batch.refs.is_empty() {
                break;
            }
            ids.extend(batch.texts);
        }
        ids.sort();
        assert_eq!(ids, ["no code", "same"]);
    }
    #[test]
    #[ignore = "explicit local Annotation database benchmark"]
    fn annotation_database_benchmark() {
        let (mut project, tab, mut request) = fixture();
        project.database.conn.execute_batch("DELETE FROM data.docs; INSERT INTO data.docs SELECT 'row-'||lpad(i::VARCHAR, 8, '0'),repeat('Synthetic text. ',10),NULL,1 FROM range(100000) r(i)").unwrap();
        project.database.conn.execute_batch("ALTER TABLE data.docs ADD COLUMN reference VARCHAR; UPDATE data.docs SET reference=CASE WHEN CAST(right(rowid,1) AS INTEGER)%2=0 THEN 'A' ELSE 'B' END").unwrap();
        request.inference.batch_size = 100;
        request.inference.concurrency = 10;
        let started = std::time::Instant::now();
        let mut run = Run::capture(
            project
                .database
                .connection(CancellationToken::new())
                .unwrap(),
            request,
            tab,
            None,
        )
        .unwrap();
        let captured = started.elapsed();
        let id = run
            .db
            .begin_analysis_run(
                tab,
                "annotation",
                serde_json::to_value(&run.request).unwrap(),
            )
            .unwrap();
        let mut peak_batch = 0;
        loop {
            let batch = run.next().unwrap();
            if batch.refs.is_empty() {
                break;
            }
            peak_batch = peak_batch.max(batch.refs.len());
            let predictions = vec![
                Prediction::Success {
                    label: Some("A".into())
                };
                batch.refs.len()
            ];
            run.stage(batch.refs, predictions).unwrap();
        }
        let staged = started.elapsed();
        let report = run.publish(tab, id).unwrap();
        assert_eq!(report.result.unwrap().payload["processed"], 100000);
        let published = started.elapsed();
        let page = project
            .database
            .query_annotation(
                id,
                super::super::review::Query::Rows {
                    page: 1,
                    page_size: 10,
                    sorting: vec![],
                    review: Review {
                        compare: vec!["reference".into()],
                        changes: vec![],
                        filter: Some(RowFilter {
                            column: "reference".into(),
                            differs: true,
                            existence: Existence::Present,
                        }),
                    },
                    correction: None,
                },
            )
            .unwrap();
        let super::super::review::Output::Page(file) = page else {
            panic!("Expected an Arrow review page");
        };
        let reader =
            arrow_ipc::reader::StreamReader::try_new(file.reopen().unwrap(), None).unwrap();
        let summary: Value =
            serde_json::from_str(&reader.schema().metadata()["wordflow:annotation-review"])
                .unwrap();
        assert_eq!(summary["filtered_rows"], 50000);
        assert_eq!(summary["comparisons"][0]["included"], 100000);
        eprintln!(
            "Annotation 100000 rows: capture={captured:?}, through staging={staged:?}, published={published:?}, comparison/filter/page={:?}, largest text batch={peak_batch}",
            started.elapsed() - published
        );
    }
    #[test]
    fn completed_batches_commit_duplicate_rows_before_the_final_report() {
        let (project, tab, request) = fixture();
        let mut run = Run::capture(
            project
                .database
                .connection(CancellationToken::new())
                .unwrap(),
            request,
            tab,
            None,
        )
        .unwrap();
        let id = run
            .db
            .begin_analysis_run(
                tab,
                "annotation",
                serde_json::to_value(&run.request).unwrap(),
            )
            .unwrap();
        let batch = run.next().unwrap();
        assert_eq!(batch.texts.len(), 2);
        let predictions = batch
            .texts
            .iter()
            .map(|text| {
                if text == "same" {
                    Prediction::Success {
                        label: Some("A".into()),
                    }
                } else {
                    Prediction::Failed {
                        error: Error::invalid("bad row"),
                    }
                }
            })
            .collect();
        run.stage(batch.refs, predictions).unwrap();
        assert_eq!(
            project
                .database
                .conn
                .query_row(
                    "SELECT count(*) FROM data.docs WHERE text='same' AND label='A'",
                    [],
                    |r| r.get::<_, u64>(0)
                )
                .unwrap(),
            2
        );
        let analysis = run.publish(tab, id).unwrap();
        let report: Report = serde_json::from_value(analysis.result.unwrap().payload).unwrap();
        assert_eq!(
            (
                report.processed,
                report.failed,
                report.skipped,
                report.preserved
            ),
            (2, 1, 2, 0)
        );
        assert_eq!(
            project
                .database
                .conn
                .query_row("SELECT label FROM data.docs WHERE rowid='01'", [], |r| {
                    r.get::<_, String>(0)
                })
                .unwrap(),
            "A"
        );
        assert!(
            project
                .database
                .conn
                .query_row(
                    "SELECT label='old' FROM data.docs WHERE rowid='4'",
                    [],
                    |r| r.get::<_, bool>(0)
                )
                .unwrap()
        );
        assert_eq!(
            project
                .database
                .conn
                .query_row("SELECT sum(extra) FROM data.docs", [], |r| r
                    .get::<_, i64>(0))
                .unwrap(),
            15
        );
    }
    #[test]
    fn missing_mode_preserves_nonblank_invalid_labels_and_clear_retains_labels() {
        let (mut project, tab, mut request) = fixture();
        request.processing = Processing::Missing;
        let mut run = Run::capture(
            project
                .database
                .connection(CancellationToken::new())
                .unwrap(),
            request,
            tab,
            None,
        )
        .unwrap();
        let id = run
            .db
            .begin_analysis_run(
                tab,
                "annotation",
                serde_json::to_value(&run.request).unwrap(),
            )
            .unwrap();
        let batch = run.next().unwrap();
        assert_eq!(batch.refs, vec!["1"]);
        run.stage(
            batch.refs,
            vec![Prediction::Success {
                label: Some("B".into()),
            }],
        )
        .unwrap();
        let report: Report =
            serde_json::from_value(run.publish(tab, id).unwrap().result.unwrap().payload).unwrap();
        assert_eq!(
            (report.processed, report.preserved, report.skipped),
            (1, 2, 2)
        );
        project.database.clear_analysis_tab(tab).unwrap();
        assert_eq!(
            project
                .database
                .conn
                .query_row("SELECT label FROM data.docs WHERE rowid='1'", [], |r| {
                    r.get::<_, String>(0)
                })
                .unwrap(),
            "B"
        );
        assert!(project.database.analysis(id).unwrap().result.is_none());
    }
    #[test]
    fn batch_failure_rolls_back_and_completed_labels_survive_tab_deletion() {
        for delete in [false, true] {
            let (mut project, tab, request) = fixture();
            let mut run = Run::capture(
                project
                    .database
                    .connection(CancellationToken::new())
                    .unwrap(),
                request,
                tab,
                None,
            )
            .unwrap();
            let id = run
                .db
                .begin_analysis_run(
                    tab,
                    "annotation",
                    serde_json::to_value(&run.request).unwrap(),
                )
                .unwrap();
            let batch = run.next().unwrap();
            if !delete {
                project.database.conn.execute_batch("DROP TABLE data.docs; CREATE TABLE data.docs(rowid VARCHAR PRIMARY KEY,text VARCHAR,label VARCHAR CHECK(label='old'),extra INTEGER); INSERT INTO data.docs VALUES ('01','same','old',1),('1','same',NULL,2),('4','no code','old',5)").unwrap();
            }
            let predictions = vec![
                Prediction::Success {
                    label: Some("A".into())
                };
                batch.refs.len()
            ];
            let staged = run.stage(batch.refs, predictions);
            if delete {
                staged.unwrap();
                project.database.delete_analysis_tab(tab).unwrap();
                assert!(run.publish(tab, id).is_err());
            } else {
                assert!(staged.is_err());
                assert_eq!(run.processed, 0);
            }
            assert_eq!(
                project
                    .database
                    .conn
                    .query_row("SELECT label FROM data.docs WHERE rowid='01'", [], |r| {
                        r.get::<_, String>(0)
                    })
                    .unwrap(),
                if delete { "A" } else { "old" }
            );
        }
    }
    #[test]
    fn cancellation_preserves_completed_batches_and_missing_retry_limits_duplicate_updates() {
        let (mut project, tab, mut request) = fixture();
        request.processing = Processing::Missing;
        project
            .database
            .conn
            .execute_batch("INSERT INTO data.docs VALUES ('5','same',NULL,6)")
            .unwrap();
        let cancellation = CancellationToken::new();
        let mut run = Run::capture(
            project.database.connection(cancellation.clone()).unwrap(),
            request,
            tab,
            None,
        )
        .unwrap();
        let batch = run.next().unwrap();
        assert_eq!(batch.texts, ["same"]);
        run.stage(
            batch.refs,
            vec![Prediction::Success {
                label: Some("B".into()),
            }],
        )
        .unwrap();
        cancellation.cancel();
        assert!(run.next().is_err());
        drop(run);
        project.database.delete_analysis_tab(tab).unwrap();
        assert_eq!(
            project
                .database
                .conn
                .query_row("SELECT count(*) FROM data.docs WHERE label='B'", [], |r| {
                    r.get::<_, u64>(0)
                })
                .unwrap(),
            2
        );
        assert_eq!(
            project
                .database
                .conn
                .query_row("SELECT label FROM data.docs WHERE rowid='01'", [], |r| {
                    r.get::<_, String>(0)
                })
                .unwrap(),
            "old"
        );
    }
    #[test]
    fn preview_captures_one_page_with_aligned_identity_and_writes_no_analysis() {
        let (project, tab, mut request) = fixture();
        request.setup.annotation = String::new();
        let preview = Preview::capture(
            project
                .database
                .connection(CancellationToken::new())
                .unwrap(),
            PreviewRequest {
                request,
                page: 1,
                page_size: 10,
            },
            tab,
        )
        .unwrap();
        assert_eq!(preview.texts, vec!["same", "same", "no code"]);
        assert_eq!(
            preview.row_refs,
            vec![
                Some("01".into()),
                Some("1".into()),
                Some("2".into()),
                Some("3".into()),
                Some("4".into())
            ]
        );
        let file = preview
            .finish(vec![Prediction::Success { label: None }; 3])
            .unwrap();
        let reader =
            arrow_ipc::reader::StreamReader::try_new(file.reopen().unwrap(), None).unwrap();
        let metadata: Value =
            serde_json::from_str(&reader.schema().metadata()["wordflow:annotation-preview"])
                .unwrap();
        assert_eq!(metadata["skipped"], 2);
        assert_eq!(metadata["predictions"][0]["status"], "success");
        assert!(metadata["predictions"][2].is_null());
        assert!(
            project
                .database
                .analysis_tab(tab)
                .unwrap()
                .analysis
                .is_none()
        );
    }
}

#[derive(Serialize, utoipa::ToSchema)]
#[schema(as = AnnotationPreviewMetadata)]
pub(crate) struct PreviewMetadata {
    predictions: Vec<Option<Prediction>>,
    row_refs: Vec<Option<String>>,
    mutation_stamp: changes::MutationStamp,
    outdated: bool,
    has_next: bool,
    page: u64,
    skipped: usize,
    excluded_examples: u64,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    category_order: Vec<String>,
}
