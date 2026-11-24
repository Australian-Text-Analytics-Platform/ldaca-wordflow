#![cfg(feature = "data")]
#![allow(clippy::unwrap_used)]
use arrow_array::RecordBatch;
use serde_json::{json, Value};
use std::{collections::HashSet, fs::File, path::Path};
use wordflow_rs::data::table::ExportFormat;
use wordflow_rs::data::{RoCrate, TableSet};

fn tables() -> TableSet {
    let refs: Vec<_> = (0..12).map(|n| json!({"@id":format!("p{n}")})).collect();
    RoCrate::from_value(json!({"@graph":[
        {"@id":"w","@type":"Work/name","name":"Café, \"quote\"\nnext","authors":refs},
        {"@id":"v","@type":"Work:name","name":"東京"}
    ]}))
    .unwrap()
    .select_tables(&["Work/name".into(), "Work:name".into()])
    .unwrap()
}

fn read(path: &Path, format: &str, schema: arrow_schema::SchemaRef) -> Vec<RecordBatch> {
    let file = File::open(path).unwrap();
    match format {
        "parquet" => {
            let builder =
                parquet::arrow::arrow_reader::ParquetRecordBatchReaderBuilder::try_new(file)
                    .unwrap();
            // Parquet exposes file-level metadata on the builder, while its array
            // reader constructs batches without that metadata. Check both layers.
            assert_eq!(builder.schema(), &schema);
            builder
                .build()
                .unwrap()
                .map(|batch| batch.unwrap().with_schema(schema.clone()).unwrap())
                .collect()
        }
        "ipc" => arrow_ipc::reader::FileReader::try_new(file, None)
            .unwrap()
            .map(Result::unwrap)
            .collect(),
        "csv" => arrow_csv::ReaderBuilder::new(schema)
            .with_header(true)
            .build(file)
            .unwrap()
            .map(Result::unwrap)
            .collect(),
        _ => unreachable!(),
    }
}

fn roundtrip(format: &str) {
    let tables = tables();
    let table = &tables.tables["Work/name"];
    let directory = tempfile::tempdir().unwrap();
    let path = directory.path().join(format!("data.{format}"));
    table
        .write(
            &path,
            match format {
                "parquet" => ExportFormat::Parquet,
                "ipc" => ExportFormat::Ipc,
                _ => ExportFormat::Csv,
            },
        )
        .unwrap();
    assert_eq!(read(&path, format, table.schema.clone()), table.batches);
    let original = std::fs::read(&path).unwrap();
    assert!(table
        .write(
            &path,
            match format {
                "parquet" => ExportFormat::Parquet,
                "ipc" => ExportFormat::Ipc,
                _ => ExportFormat::Csv,
            }
        )
        .is_err());
    assert_eq!(std::fs::read(&path).unwrap(), original);
    assert_eq!(std::fs::read_dir(directory.path()).unwrap().count(), 1);
}

#[test]
fn parquet_roundtrip_preserves_values_schema_and_existing_file() {
    roundtrip("parquet");
}
#[test]
fn ipc_roundtrip_preserves_values_schema_and_existing_file() {
    roundtrip("ipc");
}
#[test]
fn csv_roundtrip_preserves_quotes_unicode_and_existing_file() {
    roundtrip("csv");
}

#[test]
fn directory_manifest_resolves_colliding_type_names_and_relationships() {
    let tables = tables();
    let directory = tempfile::tempdir().unwrap();
    let destination = directory.path().join("export");
    tables
        .write_dir(&destination, ExportFormat::Parquet)
        .unwrap();
    let manifest_bytes = std::fs::read(destination.join("manifest.json")).unwrap();
    let manifest: Vec<Value> = serde_json::from_slice(&manifest_bytes).unwrap();
    assert_eq!(manifest.len(), tables.tables.len());
    let mut files = HashSet::new();
    for entry in &manifest {
        let name = entry["name"].as_str().unwrap();
        let file = entry["file"].as_str().unwrap();
        assert_eq!(Path::new(file).components().count(), 1);
        assert!(files.insert(file));
        let expected = &tables.tables[name];
        assert_eq!(entry["metadata"], json!(expected.schema.metadata()));
        assert_eq!(entry["schema"], expected.schema_json());
        assert_eq!(
            read(&destination.join(file), "parquet", expected.schema.clone()),
            expected.batches
        );
    }
    assert!(tables
        .write_dir(&destination, ExportFormat::Parquet)
        .is_err());
    assert_eq!(
        std::fs::read(destination.join("manifest.json")).unwrap(),
        manifest_bytes
    );
}

#[test]
fn original_transcript_preserves_headers_string_values_and_empty_tables() {
    use wordflow_rs::data::profiles::{original_document_table, Document};
    let document: Document = serde_json::from_value(json!({
        "file_id":"file", "path":"source.csv", "name":"source", "encoding_format":"text/csv"
    }))
    .unwrap();
    let table =
        original_document_table(&document, "Speech,code\n\"hello, world\",001\n", false).unwrap();
    assert_eq!(
        table
            .schema
            .fields()
            .iter()
            .map(|f| f.name().as_str())
            .collect::<Vec<_>>(),
        vec!["Speech", "code"]
    );
    let values = table.batches[0]
        .column(1)
        .as_any()
        .downcast_ref::<arrow_array::StringArray>()
        .unwrap();
    assert_eq!(values.value(0), "001");
    let empty = original_document_table(&document, "Speech,code\n", false).unwrap();
    assert_eq!(empty.num_rows(), 0);
    assert_eq!(empty.schema.fields().len(), 2);
    assert!(original_document_table(&document, "text,TEXT\na,b\n", false).is_err());
    assert!(original_document_table(&document, "text,code\na,b,c\n", false).is_err());
    assert!(original_document_table(&document, "Speech,events\nhello\n", false).is_err());
    assert!(
        wordflow_rs::data::profiles::load_wordflow_config("arcp://name,doi10.25949%2F24769434.v1")
            .unwrap()
            .allow_missing_csv_fields
    );
    let sparse =
        original_document_table(&document, "Speech,events\nhello\nworld,\n", true).unwrap();
    use arrow_array::Array;
    assert!(sparse.batches[0].column(1).is_null(0));
    assert!(!sparse.batches[0].column(1).is_null(1));
    assert!(
        original_document_table(&document, "Speech,events\nhello,event,extra\n", true).is_err()
    );
}

#[test]
fn has_part_text_fallback_retains_item_identity_when_main_format_is_unsupported() {
    let krate=RoCrate::from_value(json!({"@graph":[
        {"@id":"item","@type":"RepositoryObject","name":"Original work",
         "ldac:mainText":{"@id":"tei"},"hasPart":[{"@id":"tei"},{"@id":"plain"}]},
        {"@id":"tei","@type":"File","encodingFormat":"application/tei+xml"},
        {"@id":"plain","@type":"File","encodingFormat":"text/plain","ldac:annotationOf":{"@id":"citation"}},
        {"@id":"citation","@type":"CreativeWork","name":"Bibliographic citation"}
    ]})).unwrap();
    let documents = wordflow_rs::data::profiles::select_documents(&krate);
    assert_eq!(documents.len(), 1);
    assert_eq!(documents[0].annotation_of.as_deref(), Some("item"));
}
