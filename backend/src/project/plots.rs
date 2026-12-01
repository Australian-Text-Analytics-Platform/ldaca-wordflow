//! Native plots retain one typed snapshot. All projections and publication use that snapshot.
use super::analyses::*;
use super::document_matches::{arrow_page, temporary_name};
use super::*;
mod contracts;
mod numeric_intervals;
mod projection;
pub(crate) use contracts::*;
pub(super) use numeric_intervals::register as register_numeric_intervals;
use projection::*;

fn saved(
    conn: &Connection,
    id: Uuid,
    mode: PlotMode,
) -> Result<(PlotRequest, PlotResultV1, Relation)> {
    let analysis = read_analysis(conn, id)?;
    let result: PlotResultV1 = serde_json::from_value(analysis.output(mode.kind())?.clone())?;
    let relation = artifact_relation(conn, id, result.rows)?;
    let mut request = analysis.request;
    for field in renames::plot_fields(mode.kind()) {
        if let Some(value) = request.get_mut(*field) {
            fn bind(value: &mut Value, bindings: &std::collections::BTreeMap<String, String>) {
                match value {
                    Value::String(name) => {
                        if let Some(captured) = bindings.get(name) {
                            *name = captured.clone();
                        }
                    }
                    Value::Array(values) => {
                        for value in values {
                            bind(value, bindings);
                        }
                    }
                    _ => {}
                }
            }
            bind(value, &result.field_bindings);
        }
    }
    Ok((PlotRequest::decode(mode, request)?, result, relation))
}
impl Database {
    pub(super) fn run_plot(
        &mut self,
        tab: Uuid,
        id: Uuid,
        mode: PlotMode,
        request: PlotRequest,
        progress: impl Fn(&str),
    ) -> Result<Analysis> {
        progress("Capturing source rows");
        self.conn.execute_batch("BEGIN TRANSACTION READ ONLY")?;
        let object = request.source().resolve(&self.conn)?;
        let columns = mutations::columns(&self.conn, &object.relation)?;
        validate(&request, &columns)?;
        let metadata =
            arrow_metadata::Annotations::load(&self.conn, &object.relation)?.prefixed("source");
        let temporary = temporary_name();
        self.conn.execute_batch(&format!("CREATE TEMP TABLE {temporary} AS SELECT row_number() OVER ()::UBIGINT AS row_id,s AS source FROM {} s",object.relation.sql()))?;
        let reference = if let PlotRequest::Trends(trends) = &request
            && let Some(reference) = &trends.reference
        {
            progress("Capturing reference totals");
            Some(self.capture_trends_reference(trends, reference, &columns)?)
        } else {
            None
        };
        progress("Calculating plot summary");
        let rows_sql = row_projection(&self.conn, &request, &columns, &temporary, false)?;
        let (count,usable,omitted,nonnegative): (u64,u64,u64,bool) = self.conn.query_row(&format!("SELECT count(*),count(*) FILTER(WHERE usable),count(*) FILTER(WHERE usable AND measurement IS NULL),coalesce(min(measurement)>=0,true) FROM ({rows_sql})"),[],|r| Ok((r.get(0)?,r.get(1)?,r.get(2)?,r.get(3)?)))?;
        if matches!(mode, PlotMode::Compare | PlotMode::Sankey) && !nonnegative {
            return Err(Error::invalid("Weights must be nonnegative"));
        }
        if let PlotRequest::Scatter(r) = &request
            && let Some(size) = &r.size
        {
            let negative: bool = self.conn.query_row(
                &format!(
                    "SELECT coalesce(bool_or(source.{} < 0),false) FROM {temporary}",
                    query::quote(size)
                ),
                [],
                |r| r.get(0),
            )?;
            if negative {
                return Err(Error::invalid("Bubble sizes must be nonnegative"));
            }
        }
        let document_column = if object.relation.schema == "data" {
            self.conn
                .query_row(
                    "SELECT document_column FROM wordflow.nodes WHERE lower(table_name)=lower(?)",
                    [&object.relation.name],
                    |r| r.get::<_, Option<String>>(0),
                )
                .optional()?
                .flatten()
        } else {
            None
        };
        self.conn.execute_batch("COMMIT")?;
        check_cancellation(&self.cancellation)?;
        progress("Saving results");
        self.publish_analysis(
            AcceptedAnalysis {
                id,
                tab_id: tab,
                kind: mode.kind(),
            },
            move |conn| {
                let artifact = Uuid::new_v4();
                let relation = Relation {
                    schema: "wordflow".into(),
                    name: artifact_table(artifact),
                };
                conn.execute_batch(&format!(
                    "CREATE TABLE {} AS SELECT * FROM {temporary}",
                    relation.sql()
                ))?;
                register_table(conn, id, artifact, "rows")?;
                metadata.store(conn, &relation)?;
                let reference = reference
                    .map(|(temporary, shared_groups)| -> Result<_> {
                        let rows = Uuid::new_v4();
                        conn.execute_batch(&format!(
                            "CREATE TABLE wordflow.{} AS SELECT * FROM {temporary}",
                            artifact_table(rows)
                        ))?;
                        register_table(conn, id, rows, "reference")?;
                        Ok(PlotReferenceSnapshot {
                            rows,
                            shared_groups,
                        })
                    })
                    .transpose()?;
                Ok(serde_json::to_value(PlotResultV1 {
                    field_bindings: Default::default(),
                    rows: artifact,
                    reference,
                    source: ObjectTarget {
                        schema: Some(object.relation.schema),
                        name: object.relation.name,
                    },
                    columns,
                    document_column,
                    row_count: count,
                    usable_rows: usable,
                    omitted_measurements: omitted,
                    nonnegative,
                })?)
            },
        )
    }
    fn capture_trends_reference(
        &self,
        trends: &TrendsRequest,
        reference: &TrendsReference,
        columns: &[(String, String)],
    ) -> Result<(String, Vec<usize>)> {
        if trends.measure != Measure::Count {
            return Err(Error::invalid("Trends reference rates require Count rows"));
        }
        let relation = reference.source.resolve(&self.conn)?.relation;
        let fields = mutations::columns(&self.conn, &relation)?;
        if column_type(&fields, &trends.axis)? != column_type(columns, &trends.axis)? {
            return Err(Error::invalid(
                "Choose a reference with the same axis column type",
            ));
        }
        let shared_groups = trends
            .groups
            .iter()
            .enumerate()
            .filter_map(|(index, name)| {
                let actual = column_type(&fields, name).ok()?;
                (Some(actual) == column_type(columns, name).ok()).then_some(index)
            })
            .collect::<Vec<_>>();
        let mut names = vec![trends.axis.as_str()];
        names.extend(
            shared_groups
                .iter()
                .map(|&i| trends.groups[i].as_str())
                .filter(|&name| name != trends.axis),
        );
        let names = names
            .into_iter()
            .map(query::quote)
            .map(|name| format!("{name}:=source.{name}"))
            .collect::<Vec<_>>()
            .join(",");
        let temporary = temporary_name();
        let words = match &reference.words {
            Some(words) => {
                if column_type(&fields, &words.column)? != "VARCHAR" {
                    return Err(Error::invalid(
                        "Choose a text column in the reference Data Block",
                    ));
                }
                let tokenizer = match &self.model_assets {
                    Some(assets) => wordflow_rs::text::Tokenizer::load_in(&words.tokenizer, assets),
                    None => wordflow_rs::text::Tokenizer::load(&words.tokenizer),
                }
                .map_err(|error| Error::invalid(error.to_string()))?;
                let function = format!("wordflow_reference_tokens_{}", Uuid::new_v4().simple());
                self.conn
                    .register_scalar_function_with_state::<text_functions::TokenCount>(
                        &function,
                        &(Some(tokenizer), self.cancellation.clone()),
                    )?;
                format!("{function}(source.{})", query::quote(&words.column))
            }
            None => "NULL::BIGINT".into(),
        };
        self.conn.execute_batch(&format!(
            "CREATE TEMP TABLE {temporary} AS SELECT struct_pack({names}) AS source,{words} AS reference_words FROM {} source",
            relation.sql()
        ))?;
        Ok((temporary, shared_groups))
    }
    pub(super) fn plot_page(
        &mut self,
        id: Uuid,
        mode: PlotMode,
        request: PlotQuery,
    ) -> Result<tempfile::NamedTempFile> {
        self.conn.execute_batch("BEGIN TRANSACTION READ ONLY")?;
        let (input, result, relation) = saved(&self.conn, id, mode)?;
        let reference = result
            .reference
            .as_ref()
            .map(|reference| artifact_relation(&self.conn, id, reference.rows))
            .transpose()?;
        let reference_table = reference.as_ref().map(Relation::sql);
        let sql = chart_projection(
            &self.conn,
            &input,
            &result.columns,
            &relation.sql(),
            &request,
            reference_table
                .as_deref()
                .zip(result.reference.as_ref())
                .map(|(table, snapshot)| ReferenceProjection {
                    table,
                    shared_groups: &snapshot.shared_groups,
                }),
        )?;
        let file = arrow_page(
            &self.conn,
            &sql,
            &[],
            &arrow_metadata::Annotations::default(),
            &self.cancellation,
        )?;
        self.conn.execute_batch("COMMIT")?;
        Ok(file)
    }
    pub(super) fn publish_plot(
        &mut self,
        id: Uuid,
        mode: PlotMode,
        request: PlotPublish,
    ) -> Result<ObjectTarget> {
        let tx = self.conn.transaction()?;
        let (input, result, relation) = saved(&tx, id, mode)?;
        if request.name.trim().is_empty() || request.name.contains('\0') {
            return Err(Error::invalid("Enter an output name"));
        }
        let mut selected = Vec::new();
        for column in input
            .columns()
            .into_iter()
            .chain(request.columns.iter().map(String::as_str))
        {
            let canonical = result
                .columns
                .iter()
                .find(|(name, _)| name.eq_ignore_ascii_case(column))
                .ok_or_else(|| Error::invalid("Unknown output column"))?
                .0
                .clone();
            if !selected.contains(&canonical) {
                selected.push(canonical);
            }
        }
        let rows = row_projection(
            &tx,
            &input,
            &result.columns,
            &relation.sql(),
            request.query.uncased,
        )?;
        let (predicate, parameters) =
            selection_predicate(&input, &request.query, &request.selection)?;
        let fields = selected
            .iter()
            .map(|c| format!("source.{} AS {}", query::quote(c), query::quote(c)))
            .collect::<Vec<_>>()
            .join(",");
        let target = Relation {
            schema: "data".into(),
            name: request.name.trim().into(),
        };
        tx.execute(&format!("CREATE TABLE {} AS WITH rows AS ({rows}), eligible AS (SELECT group_key FROM rows WHERE usable GROUP BY group_key HAVING count(*) >= {}) SELECT {fields} FROM rows WHERE usable AND group_key IN (SELECT group_key FROM eligible) AND ({predicate}) ORDER BY row_id",target.sql(),request.query.minimum_rows),params_from_iter(parameters.iter()))?;
        let document = result.document_column.filter(|c| selected.contains(c));
        tx.execute(
            "INSERT INTO wordflow.nodes(table_name,document_column) VALUES (?,?)",
            params![target.name, document],
        )?;
        arrow_metadata::Annotations::load(&tx, &relation)?
            .source_columns(&selected)
            .store(&tx, &target)?;
        if result.source.schema.as_deref() == Some("data") {
            tx.execute("INSERT INTO wordflow.edges(source_name,target_name) SELECT table_name,? FROM wordflow.nodes WHERE lower(table_name)=lower(?) AND table_name<>? ON CONFLICT DO NOTHING",params![target.name,result.source.name,target.name])?;
        }
        let mut scope = ChangeScope::resource(Resource::Graph);
        scope.objects.push(target.clone());
        PendingChange::new(&tx, scope, &self.cancellation).commit(
            tx,
            &self.changes,
            &self.cancellation,
        )?;
        Ok(ObjectTarget {
            schema: Some(target.schema),
            name: target.name,
        })
    }
}

#[cfg(test)]
mod tests;
