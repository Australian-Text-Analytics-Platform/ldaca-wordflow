//! Embedded source bytes and provenance-field ownership, independent of analyses.
use super::*;

pub(super) const EXTENSION: &str = "org.ldaca.wordflow.pdf_source.v1";
pub(super) const LOCATION_EXTENSION: &str = "org.ldaca.wordflow.pdf_location.v1";
pub(super) const PAGE_EXTENSION: &str = "org.ldaca.wordflow.pdf_page.v1";

pub(super) fn owns_source(extension: &str) -> bool {
    matches!(extension, EXTENSION | LOCATION_EXTENSION)
}
pub(super) struct PreparedPdf {
    pub path: PathBuf,
    pub id: String,
    pub filename: String,
    pub page_count: usize,
}
#[derive(Serialize, utoipa::ToSchema)]
pub(crate) struct SourceFileInfo {
    pub id: String,
    pub filename: String,
    pub media_type: String,
    pub byte_length: u64,
    pub page_count: u64,
}

pub(super) fn exists(conn: &Connection) -> Result<bool> {
    Ok(conn.query_row("SELECT EXISTS(SELECT 1 FROM duckdb_tables() WHERE database_name=current_database() AND schema_name='wordflow' AND table_name='source_files')", [], |r| r.get(0))?)
}
pub(super) fn ensure_format(conn: &Connection) -> Result<()> {
    if exists(conn)? {
        return Ok(());
    }
    document_matches::publication_format(conn)?;
    conn.execute_batch("CREATE TABLE wordflow.project_v3(singleton BOOLEAN PRIMARY KEY DEFAULT true CHECK(singleton),schema_version INTEGER NOT NULL CHECK(schema_version=3),description VARCHAR NOT NULL DEFAULT '',created_at TIMESTAMPTZ NOT NULL DEFAULT current_timestamp);
        INSERT INTO wordflow.project_v3 SELECT singleton,3,description,created_at FROM wordflow.project;
        DROP TABLE wordflow.project; ALTER TABLE wordflow.project_v3 RENAME TO project;
        CREATE TABLE wordflow.source_files(id VARCHAR PRIMARY KEY,filename VARCHAR NOT NULL,media_type VARCHAR NOT NULL,byte_length UBIGINT NOT NULL,page_count UBIGINT NOT NULL,content BLOB NOT NULL,ownership_stamp UUID NOT NULL DEFAULT uuid());
        CREATE TABLE wordflow.source_references(schema_name VARCHAR NOT NULL,relation_name VARCHAR NOT NULL,field_path VARCHAR NOT NULL,source_id VARCHAR NOT NULL,PRIMARY KEY(schema_name,relation_name,field_path,source_id));")?;
    Ok(())
}
pub(super) fn store(conn: &Connection, pdf: &PreparedPdf) -> Result<()> {
    ensure_format(conn)?;
    conn.execute("INSERT INTO wordflow.source_files(id,filename,media_type,byte_length,page_count,content) SELECT ?,?,'application/pdf',size,?,content FROM read_blob(?) ON CONFLICT DO NOTHING", params![pdf.id,pdf.filename,pdf.page_count as u64,pdf.path.to_string_lossy()])?;
    Ok(())
}
pub(super) fn annotate(
    conn: &Connection,
    relation: &Relation,
    path: &[String],
    extension: &str,
    payload: Option<&str>,
) -> Result<()> {
    if !exists(conn)? {
        return Ok(());
    }
    let path = arrow_metadata::field_path(path)?;
    conn.execute("DELETE FROM wordflow.source_references WHERE schema_name=? AND relation_name=? AND field_path=?",params![relation.schema,relation.name,path])?;
    if owns_source(extension) {
        for id in source_ids(payload)? {
            // Claim the source scalar so concurrent last-owner collection conflicts
            // with this new owner instead of committing a dangling reference.
            // A changed scalar is required: DuckDB elides unchanged-value updates.
            conn.execute(
                "UPDATE wordflow.source_files SET ownership_stamp=uuid() WHERE id=?",
                [&id],
            )?;
            conn.execute("INSERT INTO wordflow.source_references SELECT ?,?,?,id FROM wordflow.source_files WHERE id=? ON CONFLICT DO NOTHING",params![relation.schema,relation.name,path,id])?;
        }
    }
    Ok(())
}
pub(super) fn source_ids(payload: Option<&str>) -> Result<Vec<String>> {
    let value: Value = serde_json::from_str(payload.unwrap_or("{}"))?;
    Ok(value
        .get("source_files")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
        .map(str::to_owned)
        .collect())
}
/// Stacks retain every source and stable page reference, independently of names.
pub(super) fn merge_metadata<'a>(
    payloads: impl Iterator<Item = Option<&'a str>>,
) -> Result<String> {
    let mut sources = std::collections::BTreeSet::new();
    let mut pages = serde_json::Map::new();
    for payload in payloads {
        let value: Value = serde_json::from_str(payload.unwrap_or("{}"))?;
        sources.extend(
            value
                .get("source_files")
                .and_then(Value::as_array)
                .into_iter()
                .flatten()
                .filter_map(Value::as_str)
                .map(str::to_owned),
        );
        if let Some(references) = value.get("pdf_pages").and_then(Value::as_object) {
            for (id, page) in references {
                if pages.get(id).is_some_and(|previous| previous != page) {
                    return Err(Error::invalid("Conflicting PDF page reference metadata"));
                }
                pages.insert(id.clone(), page.clone());
            }
        }
    }
    Ok(serde_json::json!({"source_files":sources,"pdf_pages":pages}).to_string())
}
pub(super) fn rename(conn: &Connection, before: &Relation, after: &str) -> Result<()> {
    if exists(conn)? {
        conn.execute("UPDATE wordflow.source_references SET relation_name=? WHERE schema_name=? AND relation_name=?",params![after,before.schema,before.name])?;
    }
    Ok(())
}
pub(super) fn collect_unused(conn: &Connection) -> Result<()> {
    if !exists(conn)? {
        return Ok(());
    }
    // Relation ownership, including hidden raw and private result relations, outlives visible rows.
    conn.execute_batch("DELETE FROM wordflow.source_references r WHERE NOT EXISTS (
        SELECT 1 FROM wordflow.arrow_metadata a WHERE a.schema_name=r.schema_name AND a.relation_name=r.relation_name AND a.field_path=r.field_path AND a.extension_name IN ('org.ldaca.wordflow.pdf_source.v1','org.ldaca.wordflow.pdf_location.v1'))
        OR NOT EXISTS (SELECT 1 FROM duckdb_columns() c WHERE c.database_name=current_database() AND c.schema_name=r.schema_name AND c.table_name=r.relation_name AND c.column_name=json_extract_string(r.field_path,'$[0]'));
        UPDATE wordflow.source_files f SET ownership_stamp=uuid() WHERE NOT EXISTS(SELECT 1 FROM wordflow.source_references r WHERE r.source_id=f.id);
        DELETE FROM wordflow.source_files f WHERE NOT EXISTS(SELECT 1 FROM wordflow.source_references r WHERE r.source_id=f.id);")?;
    Ok(())
}
pub(super) fn info(conn: &Connection, id: &str) -> Result<SourceFileInfo> {
    if !exists(conn)? {
        return Err(Error::new("file_not_found", "Embedded PDF not found"));
    }
    conn.query_row("SELECT id,filename,media_type,byte_length,page_count FROM wordflow.source_files WHERE id=?",[id],|r| Ok(SourceFileInfo {id:r.get(0)?,filename:r.get(1)?,media_type:r.get(2)?,byte_length:r.get(3)?,page_count:r.get(4)?}))
        .optional()?.ok_or_else(|| Error::new("file_not_found", "Embedded PDF not found"))
}

impl ProjectRuntime {
    pub(crate) async fn source_file_info(&self, id: String) -> Result<SourceFileInfo> {
        self.with_project(move |p| info(&p.conn, &id)).await
    }
    pub(crate) async fn source_file_content(&self, id: String) -> Result<tempfile::NamedTempFile> {
        self.with_project(move |p| {
            info(&p.conn, &id)?;
            let bytes: Vec<u8> = p.conn.query_row(
                "SELECT content FROM wordflow.source_files WHERE id=?",
                [id],
                |r| r.get(0),
            )?;
            let mut output = temporary_file(&p.conn)?;
            std::io::Write::write_all(&mut output, &bytes)?;
            Ok(output)
        })
        .await
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use sha2::{Digest, Sha256};
    #[test]
    fn stacked_page_references_merge_without_accepting_conflicting_numbers() {
        let first = serde_json::json!({"source_files":["a"],"pdf_pages":{"page-a":1}}).to_string();
        let second =
            serde_json::json!({"source_files":["a","b"],"pdf_pages":{"page-b":2}}).to_string();
        let merged: Value = serde_json::from_str(
            &merge_metadata([Some(first.as_str()), Some(second.as_str())].into_iter()).unwrap(),
        )
        .unwrap();
        assert_eq!(merged["source_files"], serde_json::json!(["a", "b"]));
        assert_eq!(
            merged["pdf_pages"],
            serde_json::json!({"page-a":1,"page-b":2})
        );
        let conflicting = serde_json::json!({"pdf_pages":{"page-a":2}}).to_string();
        assert!(
            merge_metadata([Some(first.as_str()), Some(conflicting.as_str())].into_iter()).is_err()
        );
    }
    #[test]
    fn new_ownership_conflicts_with_concurrent_last_owner_collection() {
        let root = tempfile::tempdir().unwrap();
        let path = root.path().join("source.pdf");
        std::fs::write(&path, b"synthetic original").unwrap();
        for owner_first in [true, false] {
            let mut project = Project::untitled().unwrap();
            let pdf = PreparedPdf {
                path: path.clone(),
                id: "a".repeat(64),
                filename: "source.pdf".into(),
                page_count: 1,
            };
            let owner = Relation {
                schema: "data".into(),
                name: "new_owner".into(),
            };
            {
                let tx = project.database.conn.transaction().unwrap();
                store(&tx, &pdf).unwrap();
                tx.execute_batch("CREATE TABLE data.new_owner(original STRUCT(file_id VARCHAR))")
                    .unwrap();
                tx.commit().unwrap();
            }
            let first = project.database.conn.try_clone().unwrap();
            let second = project.database.conn.try_clone().unwrap();
            first
                .execute_batch("BEGIN; SELECT count(*) FROM wordflow.source_files")
                .unwrap();
            second
                .execute_batch("BEGIN; SELECT count(*) FROM wordflow.source_files")
                .unwrap();
            let annotations = arrow_metadata::Annotations(vec![arrow_metadata::Annotation {
                path: vec!["original".into()],
                extension: EXTENSION.into(),
                payload: Some(serde_json::json!({"source_files":[pdf.id]}).to_string()),
            }]);
            if owner_first {
                annotations.store(&first, &owner).unwrap();
                assert!(collect_unused(&second).is_err());
                second.execute_batch("ROLLBACK").unwrap();
                first.execute_batch("COMMIT").unwrap();
                assert!(info(&project.database.conn, &pdf.id).is_ok());
            } else {
                collect_unused(&second).unwrap();
                second.execute_batch("COMMIT").unwrap();
                assert!(annotations.store(&first, &owner).is_err());
                first.execute_batch("ROLLBACK").unwrap();
                assert!(info(&project.database.conn, &pdf.id).is_err());
            }
        }
    }
    #[test]
    fn pinned_engine_round_trips_fifty_mib_through_rollback_dedup_save_as_and_export() {
        let root = tempfile::tempdir().unwrap();
        let path = root.path().join("large.pdf");
        let mut bytes = vec![0_u8; 50 * 1024 * 1024];
        let mut state = 17_u32;
        for byte in &mut bytes {
            state ^= state << 13;
            state ^= state >> 17;
            state ^= state << 5;
            *byte = state as u8;
        }
        let id = hex::encode(Sha256::digest(&bytes));
        std::fs::write(&path, &bytes).unwrap();
        drop(bytes);
        let pdf = PreparedPdf {
            path,
            id: id.clone(),
            filename: "large.pdf".into(),
            page_count: 1,
        };
        let mut project = Project::untitled().unwrap();
        {
            let tx = project.database.conn.transaction().unwrap();
            store(&tx, &pdf).unwrap();
            assert_eq!(info(&tx, &id).unwrap().byte_length, 50 * 1024 * 1024);
        }
        assert!(!exists(&project.database.conn).unwrap());
        assert_eq!(project.info().unwrap().schema_version, 1);
        {
            let tx = project.database.conn.transaction().unwrap();
            store(&tx, &pdf).unwrap();
            store(&tx, &pdf).unwrap();
            tx.execute_batch("CREATE TABLE data.owner(original STRUCT(file_id VARCHAR,page BIGINT,width BIGINT,height BIGINT,bbox DOUBLE[],polygon DOUBLE[][])); INSERT INTO wordflow.nodes(table_name) VALUES ('owner')").unwrap();
            arrow_metadata::Annotations(vec![arrow_metadata::Annotation {
                path: vec!["original".into()],
                extension: EXTENSION.into(),
                payload: Some(serde_json::json!({"source_files":[id]}).to_string()),
            }])
            .store(
                &tx,
                &Relation {
                    schema: "data".into(),
                    name: "owner".into(),
                },
            )
            .unwrap();
            tx.commit().unwrap();
        }
        assert_eq!(
            project
                .database
                .conn
                .query_row("SELECT count(*) FROM wordflow.source_files", [], |r| r
                    .get::<_, i64>(0))
                .unwrap(),
            1
        );
        let moved = root.path().join("moved.wfpj");
        project.save_as(&moved).unwrap();
        std::fs::remove_file(&pdf.path).unwrap();
        for request in [
            exports::ExportRequest::CompleteProject,
            exports::ExportRequest::SelectedProject {
                objects: vec!["owner".into()],
            },
        ] {
            let file = project
                .database
                .write_export(&request, tempfile::NamedTempFile::new().unwrap(), None)
                .unwrap();
            let copy = Project::open(file.path()).unwrap();
            let content: Vec<u8> = copy
                .database
                .conn
                .query_row(
                    "SELECT content FROM wordflow.source_files WHERE id=?",
                    [&id],
                    |r| r.get(0),
                )
                .unwrap();
            assert_eq!(content.len(), 50 * 1024 * 1024);
            assert_eq!(hex::encode(Sha256::digest(content)), id);
        }
        drop(project);
        assert_eq!(
            Project::open(&moved)
                .unwrap()
                .info()
                .unwrap()
                .schema_version,
            3
        );
    }
}
