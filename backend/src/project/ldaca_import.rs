//! Lossless collection sources and live SQL publication, owned by the project database.
use super::*;
use std::collections::{BTreeMap, BTreeSet};
use wordflow_rs::data::{
    RoCrate, metadata,
    profiles::{self, Document},
};

#[derive(Serialize, Deserialize)]
struct Member {
    id: String,
    documents: Vec<Document>,
    expand: Vec<String>,
}

pub(crate) fn stage_member(
    directory: &Path,
    index: usize,
    id: &str,
    krate: &RoCrate,
    documents: &[Document],
    downloaded: &wordflow_rs::data::client::DownloadedTexts,
    profile: &str,
) -> Result<()> {
    let member = directory.join(index.to_string());
    std::fs::create_dir(&member)?;
    std::fs::write(
        member.join("metadata.json"),
        serde_json::to_vec(krate.metadata())?,
    )?;
    let config = profiles::load_wordflow_config(profile).map_err(portal_error)?;
    let expand = config
        .tables
        .get("RepositoryObject")
        .map(|c| c.expand_props.clone())
        .unwrap_or_default();
    for (i, document) in documents.iter().enumerate() {
        let text = downloaded
            .texts
            .get(&document.path)
            .ok_or_else(|| Error::invalid("Missing downloaded document"))?;
        profiles::original_document_table(document, text, config.allow_missing_csv_fields)
            .map_err(portal_error)?
            .write(
                &member.join(format!("{i}.parquet")),
                wordflow_rs::data::table::ExportFormat::Parquet,
            )
            .map_err(portal_error)?;
    }
    std::fs::write(
        member.join("member.json"),
        serde_json::to_vec(&Member {
            id: id.into(),
            documents: documents.to_vec(),
            expand,
        })?,
    )?;
    Ok(())
}
fn portal_error(error: wordflow_rs::data::Error) -> Error {
    Error::new("portal_error", error.to_string())
}
fn field(alias: &str, key: &str) -> String {
    let path = query::literal(&format!("$.{}", serde_json::json!(key)));
    // Scalar JSON-LD wrappers are common in ONI. Arrays remain intact.
    format!(
        "coalesce(json_extract_string({alias}.properties,{path} || '.\"@value\"'),json_extract_string({alias}.properties,{path} || '.\"@id\"'),json_extract_string({alias}.properties,{path}))"
    )
}
fn alias(name: &str, used: &mut BTreeSet<String>) -> String {
    let mut clean = String::new();
    for ch in name.chars() {
        if ch.is_alphanumeric() {
            clean.push(ch.to_ascii_lowercase());
        } else if !clean.ends_with('_') {
            clean.push('_');
        }
    }
    let clean = clean.trim_matches('_');
    let base = if clean.is_empty() { "column" } else { clean };
    let mut result = base.to_owned();
    let mut i = 2;
    while !used.insert(result.to_lowercase()) {
        result = format!("{base}_{i}");
        i += 1;
    }
    result
}

impl Database {
    pub(super) fn publish_ldaca(&mut self, staged: &Path, proposed: &str) -> Result<Vec<String>> {
        let mut members = std::fs::read_dir(staged)?
            .map(|entry| entry.map(|entry| entry.path()))
            .collect::<std::io::Result<Vec<_>>>()?;
        members.sort();
        if members.is_empty() {
            return Err(Error::invalid("The collection contains no importable data"));
        }
        let tx = self.conn.transaction()?;
        let name = unique_object_name(&tx, "data", proposed, true, &[])?;
        let mut scope = ChangeScope::resource(Resource::Graph);
        let mut allocated = vec![name.clone()];
        let mut allocate = |suffix: &str| -> Result<String> {
            let relation =
                unique_object_name(&tx, "data", &format!("{name}_{suffix}"), true, &allocated)?;
            tx.execute(
                "INSERT INTO wordflow.nodes(table_name,visible) VALUES (?,false)",
                [&relation],
            )?;
            scope.objects.push(Relation {
                schema: "data".into(),
                name: relation.clone(),
            });
            allocated.push(relation.clone());
            Ok(relation)
        };
        let crates = allocate("crates")?;
        let entities = allocate("entities")?;
        let links = allocate("relationships")?;
        let documents = allocate("documents")?;
        let texts = allocate("texts")?;
        let table = |name: &str| format!("data.{}", query::quote(name));
        tx.execute_batch(&format!(
            "CREATE TABLE {} (crate_id VARCHAR PRIMARY KEY, metadata JSON);
             CREATE TABLE {} (crate_id VARCHAR, entity_id VARCHAR, properties JSON, PRIMARY KEY(crate_id,entity_id));
             CREATE TABLE {} (crate_id VARCHAR, source_id VARCHAR, property VARCHAR, ordinal BIGINT, target_id VARCHAR);
             CREATE TABLE {} (document_id BIGINT PRIMARY KEY, crate_id VARCHAR, item_id VARCHAR, file_id VARCHAR, path VARCHAR);
             CREATE TABLE {} (document_id BIGINT PRIMARY KEY, text VARCHAR);",
            table(&crates),table(&entities),table(&links),table(&documents),table(&texts)))?;
        let mut item_fields = BTreeSet::new();
        let mut file_fields = BTreeSet::new();
        let mut context_fields = BTreeSet::new();
        let mut types = BTreeMap::<String, BTreeSet<String>>::new();
        let mut sources = Vec::new();
        let mut plain_documents = false;
        let mut document_id = 0i64;
        for member_path in members {
            check_cancellation(&self.cancellation)?;
            let member: Member =
                serde_json::from_slice(&std::fs::read(member_path.join("member.json"))?)?;
            let krate =
                RoCrate::from_path(&member_path.join("metadata.json")).map_err(portal_error)?;
            tx.execute(
                &format!("INSERT INTO {} VALUES (?,?::JSON)", table(&crates)),
                params![member.id, serde_json::to_string(krate.metadata())?],
            )?;
            for (id, entity) in krate.entities() {
                tx.execute(
                    &format!("INSERT INTO {} VALUES (?,?,?::JSON)", table(&entities)),
                    params![member.id, id, serde_json::to_string(entity)?],
                )?;
                for kind in metadata::entity_types(entity) {
                    types
                        .entry(kind)
                        .or_default()
                        .extend(entity.keys().cloned());
                }
                for (property, value) in entity {
                    for (ordinal, value) in metadata::as_list(value).into_iter().enumerate() {
                        if let Some(target) = metadata::reference(value) {
                            tx.execute(
                                &format!("INSERT INTO {} VALUES (?,?,?,?,?)", table(&links)),
                                params![member.id, id, property, ordinal as i64, target],
                            )?;
                            if let Some(target) = krate.entity(target)
                                && (member.expand.contains(property)
                                    || metadata::entity_types(target)
                                        .iter()
                                        .any(|kind| matches!(kind.as_str(), "Person" | "Speaker")))
                            {
                                for key in target.keys().filter(|key| !key.starts_with('@')) {
                                    context_fields.insert((property.clone(), key.clone()));
                                }
                            }
                        }
                    }
                }
            }
            for (i, document) in member.documents.iter().enumerate() {
                check_cancellation(&self.cancellation)?;
                let item = document
                    .annotation_of
                    .as_deref()
                    .or_else(|| {
                        krate
                            .root(&member.id)
                            .and_then(|root| root.get("@id")?.as_str())
                    })
                    .unwrap_or(&member.id);
                if let Some(entity) = krate.entity(item) {
                    item_fields.extend(entity.keys().filter(|k| !k.starts_with('@')).cloned());
                }
                if let Some(entity) = krate.entity(&document.file_id) {
                    file_fields.extend(entity.keys().filter(|k| !k.starts_with('@')).cloned());
                }
                tx.execute(
                    &format!("INSERT INTO {} VALUES (?,?,?,?,?)", table(&documents)),
                    params![
                        document_id,
                        member.id,
                        item,
                        document.file_id,
                        document.path
                    ],
                )?;
                let file = member_path.join(format!("{i}.parquet"));
                if document.encoding_format.eq_ignore_ascii_case("text/plain") {
                    plain_documents = true;
                    tx.execute(
                        &format!(
                            "INSERT INTO {} SELECT ?,text FROM read_parquet(?)",
                            table(&texts)
                        ),
                        params![document_id, file.to_string_lossy()],
                    )?;
                } else {
                    let source = allocate(&format!("transcript_{document_id}"))?;
                    tx.execute(
                        &format!(
                            "CREATE TABLE {} AS SELECT * FROM read_parquet(?)",
                            table(&source)
                        ),
                        [file.to_string_lossy()],
                    )?;
                    sources.push((source, Some(document_id)));
                }
                document_id += 1;
            }
        }
        if document_id == 0 {
            return Err(Error::invalid(
                "The collection contains no importable documents",
            ));
        }
        if plain_documents {
            sources.insert(0, (texts.clone(), None));
        }
        // Context is grouped before joining documents, so multiple participants cannot multiply rows.
        let context = allocate("context")?;
        let mut used = BTreeSet::from(["crate_id".into(), "source_id".into()]);
        let mut context_columns = Vec::new();
        let mut aggregates = Vec::new();
        for (property, key) in context_fields {
            let column = alias(
                &format!(
                    "{}_{}",
                    property.split(':').next_back().unwrap_or(&property),
                    key.split(':').next_back().unwrap_or(&key)
                ),
                &mut used,
            );
            let value = field("e", &key);
            let values = format!(
                "list({value} ORDER BY r.ordinal) FILTER (WHERE r.property={} AND {value} IS NOT NULL)",
                query::literal(&property)
            );
            aggregates.push(format!("CASE WHEN len({values})=1 THEN ({values})[1] ELSE to_json({values})::VARCHAR END AS {}",query::quote(&column)));
            context_columns.push(column);
        }
        let extra = if aggregates.is_empty() {
            String::new()
        } else {
            format!(",{}", aggregates.join(","))
        };
        tx.execute_batch(&format!("CREATE VIEW {} AS SELECT r.crate_id,r.source_id{extra} FROM {} r JOIN {} e ON e.crate_id=r.crate_id AND e.entity_id=r.target_id GROUP BY r.crate_id,r.source_id",table(&context),table(&links),table(&entities)))?;
        // Type-specific source views retain portal property names. The raw JSON also retains @context and wrappers.
        for (kind, keys) in types {
            let source = allocate(&format!("source_{}", alias(&kind, &mut BTreeSet::new())))?;
            let mut used = BTreeSet::from(["crate_id".into()]);
            let columns = keys
                .into_iter()
                .map(|key| {
                    format!(
                        "{} AS {}",
                        field("e", &key),
                        query::quote(&if used.insert(key.to_lowercase()) {
                            key.clone()
                        } else {
                            alias(&key, &mut used)
                        })
                    )
                })
                .collect::<Vec<_>>()
                .join(",");
            let kind = query::literal(&serde_json::to_string(&kind)?);
            tx.execute_batch(&format!("CREATE VIEW {} AS SELECT e.crate_id,{columns} FROM {} e WHERE json_contains(json_extract(e.properties,'$.\"@type\"'),{kind})",table(&source),table(&entities)))?;
        }
        let mut used = BTreeSet::new();
        let mut metadata_columns = Vec::new();
        // Reserve original transcript headers before assigning metadata aliases.
        for (source, id) in &sources {
            let mut statement = tx.prepare("SELECT column_name FROM information_schema.columns WHERE table_schema='data' AND table_name=?")?;
            for column in statement.query_map([source], |row| row.get::<_, String>(0))? {
                let column = column?;
                if id.is_some() || column != "document_id" {
                    used.insert(column.to_lowercase());
                }
            }
        }
        for key in ["crate_id", "item_id", "file_id", "path"] {
            let name = alias(key, &mut used);
            metadata_columns.push(format!("d.{key} AS {}", query::quote(&name)));
        }
        for (prefix, fields) in [("item", item_fields), ("file", file_fields)] {
            for key in fields {
                let name = alias(
                    &format!("{prefix}_{}", key.split(':').next_back().unwrap_or(&key)),
                    &mut used,
                );
                metadata_columns.push(format!(
                    "{} AS {}",
                    field(prefix, &key),
                    query::quote(&name)
                ));
            }
        }
        for column in context_columns {
            let name = alias(&column, &mut used);
            metadata_columns.push(format!(
                "context.{} AS {}",
                query::quote(&column),
                query::quote(&name)
            ));
        }
        let metadata_columns = metadata_columns.join(",");
        let branches = sources.iter().map(|(source,id)| {
            let join = id.map(|id|format!("d.document_id={id}")).unwrap_or_else(||"d.document_id=c.document_id".into());
            let content = if id.is_none() { "c.* EXCLUDE(document_id)" } else { "c.*" };
            format!("SELECT {content},{metadata_columns} FROM {} c JOIN {} d ON {join} LEFT JOIN {} item ON item.crate_id=d.crate_id AND item.entity_id=d.item_id LEFT JOIN {} file ON file.crate_id=d.crate_id AND file.entity_id=d.file_id LEFT JOIN {} context ON context.crate_id=d.crate_id AND context.source_id=d.item_id",table(source),table(&documents),table(&entities),table(&entities),table(&context))
        }).collect::<Vec<_>>().join(" UNION ALL BY NAME ");
        tx.execute_batch(&format!("CREATE VIEW {} AS {branches}", table(&name)))?;
        tx.execute(
            "INSERT INTO wordflow.nodes(table_name,visible) VALUES (?,true)",
            [&name],
        )?;
        // Match actual transcript text headers, preserving their original spelling.
        let columns = {
            let mut statement = tx.prepare("SELECT column_name FROM information_schema.columns WHERE table_schema='data' AND table_name=? AND data_type='VARCHAR' AND lower(column_name) IN ('text','speech','utterance','transcript') ORDER BY CASE lower(column_name) WHEN 'text' THEN 0 WHEN 'speech' THEN 1 WHEN 'utterance' THEN 2 ELSE 3 END")?;
            statement
                .query_map([&name], |row| row.get::<_, String>(0))?
                .collect::<std::result::Result<Vec<_>, _>>()?
        };
        let column = if columns.len() > 1 {
            let column = alias("document", &mut used);
            let content = columns
                .iter()
                .map(|name| query::quote(name))
                .collect::<Vec<_>>()
                .join(",");
            tx.execute_batch(&format!(
                "CREATE OR REPLACE VIEW {} AS SELECT *,coalesce({content}) AS {} FROM ({branches})",
                table(&name),
                query::quote(&column)
            ))?;
            Some(column)
        } else {
            columns.into_iter().next()
        };
        if let Some(column) = column {
            tx.execute(
                "UPDATE wordflow.nodes SET document_column=? WHERE table_name=?",
                params![column, name],
            )?;
        }
        scope.objects.push(Relation {
            schema: "data".into(),
            name: name.clone(),
        });
        check_cancellation(&self.cancellation)?;
        PendingChange::new(&tx, scope, &self.cancellation).commit(
            tx,
            &self.changes,
            &self.cancellation,
        )?;
        Ok(vec![name])
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use wordflow_rs::data::client::DownloadedTexts;
    fn stage(directory: &Path, index: usize, csv: bool) {
        let id = format!("arcp://test/{index}");
        let krate = RoCrate::from_value(serde_json::json!({
            "@context": {"original":"https://example.org/schema"},
            "@graph":[
                {"@id":id,"@type":["Dataset","RepositoryObject"],"name":format!("Member {index}"),"ldac:mainText":{"@id":"file"},"ldac:speaker":[{"@id":"speaker-a"},{"@id":"speaker-b"}]},
                {"@id":"file","@type":"File","name":"Original file","encodingFormat":if csv {"text/csv"} else {"text/plain"}},
                {"@id":"speaker-a","@type":"Person","name":format!("Speaker {index}"),"age":21},
                {"@id":"speaker-b","@type":"Person","name":"Second speaker","age":30},
                {"@id":"unselected","@type":"CreativeWork","unusual:original":"preserve me"}
            ]
        })).unwrap();
        let document = Document {
            file_id: "file".into(),
            path: "source.txt".into(),
            name: "Original file".into(),
            encoding_format: if csv { "text/csv" } else { "text/plain" }.into(),
            content_size: None,
            annotation_of: Some(id.clone()),
            work_name: None,
            date_created: None,
            metadata: Default::default(),
        };
        let text = if csv {
            "Speech,code,item_name,path\nhello,001,source name,source path\nworld,002,another,another path\n"
        } else {
            ""
        };
        stage_member(
            directory,
            index,
            &id,
            &krate,
            &[document],
            &DownloadedTexts {
                texts: [("source.txt".into(), text.into())].into_iter().collect(),
                replaced_paths: vec![],
                bytes: text.len() as u64,
            },
            "arcp://generic",
        )
        .unwrap();
    }

    #[tokio::test]
    async fn sources_are_hidden_joined_live_and_survive_reopening_without_row_multiplication() {
        let root = tempfile::tempdir().unwrap();
        let file = root.path().join("sources.wfpj");
        let runtime = ProjectRuntime::new(CancellationToken::new());
        runtime.create(Some(file.clone())).await.unwrap();
        for _ in 0..2 {
            let staged = tempfile::tempdir().unwrap();
            stage(staged.path(), 0, true);
            stage(staged.path(), 1, true);
            runtime
                .import_ldaca(staged, "Corpus 'quoted'".into())
                .await
                .unwrap();
        }
        runtime.close().await.unwrap();
        let runtime = ProjectRuntime::new(CancellationToken::new());
        runtime.open(file).await.unwrap();
        runtime.with_project(|p| {
            let name: String = p.conn.query_row("SELECT table_name FROM wordflow.nodes WHERE visible ORDER BY table_name LIMIT 1",[],|r|r.get(0))?;
            let table = format!("data.{}",query::quote(&name));
            assert_eq!(p.conn.query_row(&format!("SELECT count(*) FROM {table}"),[],|r|r.get::<_,i64>(0))?,4);
            assert_eq!(p.conn.query_row(&format!("SELECT code FROM {table} ORDER BY code LIMIT 1"),[],|r|r.get::<_,String>(0))?,"001");
            let column: String=p.conn.query_row("SELECT document_column FROM wordflow.nodes WHERE table_name=?",[&name],|r|r.get(0))?;
            assert_eq!(column,"Speech");
            let names: (String,String,String) = p.conn.query_row(&format!("SELECT item_name,item_name_2,path FROM {table} ORDER BY item_name_2 LIMIT 1"),[],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?)))?;
            assert_eq!(names.1,"Member 0");
            assert!(names.2.contains("path"));
            let speakers:String = p.conn.query_row(&format!("SELECT speaker_name FROM {table} WHERE item_name_2='Member 1' LIMIT 1"),[],|r|r.get(0))?;
            assert_eq!(serde_json::from_str::<Vec<String>>(&speakers)?,vec!["Speaker 1","Second speaker"]);
            let graph = p.dependency_graph()?;
            assert_eq!(graph.nodes.iter().filter(|n|n.visible).count(),2);
            assert!(graph.nodes.iter().any(|n|n.object.name.ends_with("source_person") && !n.visible));
            assert!(graph.edges.iter().any(|e|e.target.name==name && e.source.name.ends_with("transcript_0")));
            assert!(graph.edges.iter().any(|e|e.target.name==name && e.source.name.ends_with("context")));
            p.conn.execute_batch(&format!("UPDATE data.{} SET \"Speech\"='edited' WHERE code='001'",query::quote(&format!("{name}_transcript_0"))))?;
            assert_eq!(p.conn.query_row(&format!("SELECT count(*) FROM {table} WHERE Speech='edited'"),[],|r|r.get::<_,i64>(0))?,1);
            let original:String=p.conn.query_row(&format!("SELECT json_extract_string(metadata,'$.\"@context\".original') FROM data.{} LIMIT 1",query::quote(&format!("{name}_crates"))),[],|r|r.get(0))?;
            assert_eq!(original,"https://example.org/schema");
            assert_eq!(p.conn.query_row(&format!("SELECT count(*) FROM data.{} WHERE entity_id='unselected'",query::quote(&format!("{name}_entities"))),[],|r|r.get::<_,i64>(0))?,2);
            Ok(())
        }).await.unwrap();
    }
    #[tokio::test]
    async fn empty_text_is_preserved_and_a_failed_publication_rolls_back_all_sources() {
        let runtime = ProjectRuntime::new(CancellationToken::new());
        runtime.create(None).await.unwrap();
        let staged = tempfile::tempdir().unwrap();
        stage(staged.path(), 0, false);
        runtime
            .import_ldaca(staged, "Empty text".into())
            .await
            .unwrap();
        runtime
            .with_project(|p| {
                assert_eq!(
                    p.conn
                        .query_row("SELECT text FROM data.\"Empty text\"", [], |r| r
                            .get::<_, String>(0))?,
                    ""
                );
                assert_eq!(
                    p.conn.query_row(
                        "SELECT document_column FROM wordflow.nodes WHERE table_name='Empty text'",
                        [],
                        |r| r.get::<_, String>(0)
                    )?,
                    "text"
                );
                Ok(())
            })
            .await
            .unwrap();
        let staged = tempfile::tempdir().unwrap();
        stage(staged.path(), 0, true);
        std::fs::write(staged.path().join("0/0.parquet"), b"broken parquet").unwrap();
        assert!(runtime.import_ldaca(staged, "Broken".into()).await.is_err());
        runtime.with_project(|p| {
            assert_eq!(p.conn.query_row("SELECT count(*) FROM information_schema.tables WHERE table_schema='data' AND table_name LIKE 'Broken%'",[],|r|r.get::<_,i64>(0))?,0);
            assert_eq!(p.conn.query_row("SELECT count(*) FROM wordflow.nodes WHERE table_name LIKE 'Broken%'",[],|r|r.get::<_,i64>(0))?,0);
            Ok(())
        }).await.unwrap();
    }
}
