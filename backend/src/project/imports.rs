//! One file/folder/ZIP inspection with independently prepared import outputs.
use super::*;
use calamine::Reader;
use std::{collections::BTreeSet, fs::File, io::Read, path::Component};
pub(super) mod readers;
#[cfg(test)]
mod tests;

pub(crate) const TEXT_EXTENSIONS: &[&str] = &["txt", "text", "md", "rst", "log"];

#[derive(Clone, Debug, Deserialize, Serialize, utoipa::ToSchema)]
#[serde(deny_unknown_fields)]
pub struct FileImportSelection {
    pub path: String,
    pub sheet: Option<String>,
}
#[derive(Clone, Debug, Deserialize, Serialize, utoipa::ToSchema)]
#[serde(deny_unknown_fields)]
pub struct FileImportRequest {
    #[schema(value_type = Vec<String>)]
    pub paths: Vec<PathBuf>,
    /// Relative paths in the inspection are anchored here for a server library.
    #[schema(value_type = Option<String>)]
    pub root: Option<PathBuf>,
    pub selected: Option<Vec<FileImportSelection>>,
    #[serde(default)]
    pub cloud_upload_acknowledged: bool,
}
#[derive(Clone, Debug, Serialize, utoipa::ToSchema)]
pub struct ImportFile {
    pub path: String,
    pub format: String,
    pub sheets: Vec<String>,
}
#[derive(Clone, Debug, Serialize, utoipa::ToSchema)]
pub struct SkippedImportFile {
    pub path: String,
    pub reason: String,
}
#[derive(Clone, Debug, Serialize, utoipa::ToSchema)]
pub struct FileImportPlan {
    pub files: Vec<ImportFile>,
    pub text_name: String,
    pub collection: bool,
    pub skipped: Vec<SkippedImportFile>,
    #[schema(required = false)]
    pub report: crate::ImportReport,
}
#[derive(Debug, Serialize, utoipa::ToSchema)]
pub struct FileImportResult {
    pub table_names: Vec<String>,
    pub skipped: Vec<SkippedImportFile>,
    #[schema(required = false)]
    pub report: crate::ImportReport,
}
pub(super) struct PreparedSource {
    pub name: String,
    pub statement: SqlStatement,
    pub arrow_schema: Option<duckdb::arrow::datatypes::SchemaRef>,
    pub pdf: Option<super::source_files::PreparedPdf>,
}
#[derive(Clone)]
struct InputFile {
    path: PathBuf,
    relative: String,
    format: String,
    sheets: Vec<String>,
}
pub(super) struct Plan {
    temporary: tempfile::TempDir,
    files: Vec<InputFile>,
    sample_import: bool,
    archive_prefixes: Vec<String>,
    pub inspection: FileImportPlan,
}
fn import_error(error: impl std::fmt::Display) -> Error {
    Error::new("import_error", error.to_string())
}
fn extension(path: &Path) -> String {
    path.extension()
        .and_then(|v| v.to_str())
        .unwrap_or_default()
        .to_ascii_lowercase()
}
fn hidden(path: &Path) -> bool {
    path.components().any(|p| matches!(p, Component::Normal(v) if v.to_str().is_none_or(|v| v.starts_with('.') || v == "__MACOSX")))
}
fn is_link(metadata: &std::fs::Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        metadata.file_type().is_symlink() || metadata.file_attributes() & 0x400 != 0
    }
    #[cfg(not(windows))]
    {
        metadata.file_type().is_symlink()
    }
}
fn checked_path(path: &Path) -> Result<PathBuf> {
    let absolute = std::path::absolute(path)?;
    // macOS file pickers and temporary paths use these OS-owned aliases.
    #[cfg(target_os = "macos")]
    let absolute = ["/var", "/tmp"]
        .iter()
        .find_map(|prefix| {
            absolute.strip_prefix(prefix).ok().map(|suffix| {
                Path::new("/private")
                    .join(prefix.trim_start_matches('/'))
                    .join(suffix)
            })
        })
        .unwrap_or(absolute);
    // Check each component before canonicalisation so a selected path cannot hide a link.
    let mut current = PathBuf::new();
    for part in absolute.components() {
        current.push(part);
        if is_link(&std::fs::symlink_metadata(&current)?) {
            return Err(Error::invalid(format!(
                "Links are not imported: {}",
                path.display()
            )));
        }
    }
    Ok(std::fs::canonicalize(absolute)?)
}
fn relative(path: &Path) -> String {
    path.to_string_lossy().replace('\\', "/")
}
pub(crate) fn supported(format: &str) -> bool {
    TEXT_EXTENSIONS.contains(&format)
        || matches!(
            format,
            "pdf"
                | "csv"
                | "tsv"
                | "json"
                | "jsonl"
                | "ndjson"
                | "parquet"
                | "avro"
                | "arrow"
                | "ipc"
                | "feather"
                | "xlsx"
                | "xls"
                | "xlsm"
                | "xlsb"
                | "ods"
        )
}
fn workbook(format: &str) -> bool {
    matches!(format, "xlsx" | "xls" | "xlsm" | "xlsb" | "ods")
}
fn stem(path: &str) -> String {
    Path::new(path)
        .file_stem()
        .and_then(|v| v.to_str())
        .unwrap_or("data")
        .into()
}

impl Plan {
    pub(super) fn collect(
        request: &FileImportRequest,
        temporary: &Path,
        cancellation: &CancellationToken,
    ) -> Result<Self> {
        Self::collect_with_archive_names(request, temporary, cancellation, false)
    }
    pub(super) fn collect_with_archive_names(
        request: &FileImportRequest,
        temporary: &Path,
        cancellation: &CancellationToken,
        namespace_archives: bool,
    ) -> Result<Self> {
        if request.paths.is_empty() {
            return Err(Error::invalid("Choose at least one file or folder"));
        }
        let mut unavailable = Vec::new();
        let mut paths = Vec::new();
        for path in &request.paths {
            match checked_path(path) {
                Ok(path) => paths.push(path),
                Err(error) if error.code == "io_error" => {
                    unavailable.push((std::path::absolute(path)?, error))
                }
                Err(error) => return Err(error),
            }
        }
        paths.extend(unavailable.iter().map(|(path, _)| path.clone()));
        paths.sort();
        paths.dedup();
        let parents = paths
            .iter()
            .filter(|p| p.is_dir())
            .cloned()
            .collect::<Vec<_>>();
        paths.retain(|path| {
            !parents
                .iter()
                .any(|parent| path != parent && path.starts_with(parent))
        });
        let supplied_root = request.root.as_ref().map(|p| checked_path(p)).transpose()?;
        if supplied_root
            .as_ref()
            .is_some_and(|root| paths.iter().any(|p| !p.starts_with(root)))
        {
            return Err(Error::invalid(
                "Selected files must be within the import root",
            ));
        }
        let folders = paths.iter().filter(|p| p.is_dir()).count();
        let text_name = if request.root.is_some() {
            if folders > 0 {
                "folder_selection".into()
            } else {
                "selected_files".into()
            }
        } else if paths.len() == 1 {
            if folders == 1 {
                paths[0]
                    .file_name()
                    .and_then(|v| v.to_str())
                    .unwrap_or("folder_selection")
                    .into()
            } else if extension(&paths[0]) == "zip" {
                stem(&relative(&paths[0]))
            } else {
                "selected_files".into()
            }
        } else if folders > 0 {
            "folder_selection".into()
        } else {
            "selected_files".into()
        };
        let root = supplied_root.unwrap_or_else(|| {
            let mut root = if paths.len() == 1 && folders == 1 {
                paths[0].clone()
            } else {
                paths[0].parent().unwrap_or(Path::new("/")).to_owned()
            };
            while paths.iter().any(|p| !p.starts_with(&root)) {
                root.pop();
            }
            root
        });
        let mut plan = Self {
            temporary: tempfile::tempdir_in(temporary)?,
            files: Vec::new(),
            sample_import: namespace_archives,
            archive_prefixes: Vec::new(),
            inspection: FileImportPlan {
                files: Vec::new(),
                text_name,
                collection: folders > 0 || paths.iter().any(|p| extension(p) == "zip"),
                skipped: Vec::new(),
                report: Default::default(),
            },
        };
        for (path, error) in &unavailable {
            plan.discovery_failure(
                path.clone(),
                relative(path.strip_prefix(&root).unwrap_or(path)),
                error.clone(),
            );
        }
        for path in &paths {
            if unavailable.iter().any(|(missing, _)| missing == path) {
                continue;
            }
            if path.is_dir() {
                if let Err(error) = plan.walk(path, &root, cancellation) {
                    if error.code == "invalid_request" || error.code == "interrupted" {
                        return Err(error);
                    }
                    plan.discovery_failure(
                        path.clone(),
                        relative(path.strip_prefix(&root).unwrap_or(path)),
                        error,
                    );
                }
            } else if extension(path) == "zip" {
                let prefix = if namespace_archives {
                    let name = relative(path.strip_prefix(&root).unwrap_or(path));
                    format!(
                        "{}/",
                        name.rsplit_once('.')
                            .map_or(name.as_str(), |(stem, _)| stem)
                    )
                } else if paths.len() == 1 {
                    String::new()
                } else {
                    format!(
                        "{}/",
                        stem(&relative(path.strip_prefix(&root).unwrap_or(path)))
                    )
                };
                if namespace_archives {
                    plan.archive_prefixes.push(prefix.clone());
                }
                if let Err(error) = plan.zip(path, &prefix, cancellation) {
                    if error.code == "invalid_request" || error.code == "interrupted" {
                        return Err(error);
                    }
                    plan.discovery_failure(
                        path.clone(),
                        relative(path.strip_prefix(&root).unwrap_or(path)),
                        error,
                    );
                }
            } else {
                plan.add(
                    path.clone(),
                    relative(path.strip_prefix(&root).unwrap_or(path)),
                    cancellation,
                )?;
            }
        }
        plan.files.sort_by(|a, b| a.relative.cmp(&b.relative));
        plan.inspection.files = plan
            .files
            .iter()
            .map(|f| ImportFile {
                path: f.relative.clone(),
                format: f.format.clone(),
                sheets: f.sheets.clone(),
            })
            .collect();
        if plan.files.is_empty() {
            return Err(Error::invalid("The selection contains no supported input"));
        }
        Ok(plan)
    }
    fn discovery_failure(&mut self, path: PathBuf, relative: String, error: Error) {
        self.inspection.report.items.push(crate::ImportItem {
            source: relative.clone(),
            sheet: None,
            outcome: crate::ImportOutcome::Failed,
            table_names: Vec::new(),
            error: Some(error),
        });
        if !self.files.iter().any(|file| file.relative == relative) {
            self.files.push(InputFile {
                format: extension(&path),
                path,
                relative,
                sheets: Vec::new(),
            });
        }
    }
    fn walk(&mut self, folder: &Path, root: &Path, cancellation: &CancellationToken) -> Result<()> {
        for entry in std::fs::read_dir(folder)? {
            check_cancellation(cancellation)?;
            let entry = match entry {
                Ok(entry) => entry,
                Err(error) => {
                    self.discovery_failure(
                        folder.to_owned(),
                        relative(folder.strip_prefix(root).unwrap_or(folder)),
                        error.into(),
                    );
                    continue;
                }
            };
            let rel = entry
                .path()
                .strip_prefix(root)
                .map(relative)
                .map_err(import_error)?;
            if hidden(Path::new(&rel)) {
                continue;
            }
            let metadata = match std::fs::symlink_metadata(entry.path()) {
                Ok(metadata) => metadata,
                Err(error) => {
                    self.discovery_failure(entry.path(), rel, error.into());
                    continue;
                }
            };
            if is_link(&metadata) {
                continue;
            }
            if metadata.is_dir() {
                if let Err(error) = self.walk(&entry.path(), root, cancellation) {
                    if matches!(error.code.as_str(), "invalid_request" | "interrupted") {
                        return Err(error);
                    }
                    self.discovery_failure(entry.path(), rel, error);
                }
            } else if metadata.is_file() {
                self.add(entry.path(), rel, cancellation)?;
            }
        }
        Ok(())
    }
    fn add(
        &mut self,
        path: PathBuf,
        relative: String,
        cancellation: &CancellationToken,
    ) -> Result<()> {
        check_cancellation(cancellation)?;
        if hidden(Path::new(&relative)) {
            return Ok(());
        }
        let format = extension(&path);
        if !supported(&format) {
            self.inspection.skipped.push(SkippedImportFile {
                path: relative,
                reason: if format == "zip" {
                    "Nested ZIP archives are not imported".into()
                } else {
                    format!(
                        "Unsupported file format: {}",
                        if format.is_empty() {
                            "no extension"
                        } else {
                            &format
                        }
                    )
                },
            });
            return Ok(());
        }
        let sheets = if workbook(&format) {
            match calamine::open_workbook_auto(&path) {
                Ok(book) => book.sheet_names().to_vec(),
                Err(error) => {
                    self.inspection.report.items.push(crate::ImportItem {
                        source: relative.clone(),
                        sheet: None,
                        outcome: crate::ImportOutcome::Failed,
                        table_names: Vec::new(),
                        error: Some(import_error(error)),
                    });
                    Vec::new()
                }
            }
        } else {
            Vec::new()
        };
        self.files.push(InputFile {
            path,
            relative,
            format,
            sheets,
        });
        Ok(())
    }
    fn zip(&mut self, path: &Path, prefix: &str, cancellation: &CancellationToken) -> Result<()> {
        let mut archive = zip::ZipArchive::new(File::open(path)?).map_err(import_error)?;
        for index in 0..archive.len() {
            check_cancellation(cancellation)?;
            let mut entry = match archive.by_index(index) {
                Ok(entry) => entry,
                Err(error) => {
                    self.discovery_failure(
                        path.to_owned(),
                        format!(
                            "{prefix}{}#entry-{}",
                            relative(path.file_name().map(Path::new).unwrap_or(path)),
                            index + 1
                        ),
                        import_error(error),
                    );
                    continue;
                }
            };
            if entry.is_dir() || entry.is_symlink() {
                continue;
            }
            let Some(enclosed) = entry.enclosed_name() else {
                return Err(Error::invalid("ZIP contains a path outside the archive"));
            };
            if hidden(&enclosed) {
                continue;
            }
            let rel = format!("{prefix}{}", relative(&enclosed));
            let format = extension(&enclosed);
            if !supported(&format) {
                self.add(enclosed, rel, cancellation)?;
                continue;
            }
            let extracted =
                self.temporary
                    .path()
                    .join(format!("zip-{index}-{}.{}", self.files.len(), format));
            let copied = (|| -> Result<()> {
                let mut output = File::create(&extracted)?;
                // No application size/count cap; cancellation remains available throughout extraction.
                let mut buffer = [0_u8; 64 * 1024];
                loop {
                    check_cancellation(cancellation)?;
                    let len = entry.read(&mut buffer)?;
                    if len == 0 {
                        break;
                    }
                    std::io::Write::write_all(&mut output, &buffer[..len])?;
                }
                Ok(())
            })();
            if let Err(error) = copied {
                if error.code == "interrupted" {
                    return Err(error);
                }
                self.discovery_failure(extracted, rel, error);
                continue;
            }
            self.add(extracted, rel, cancellation)?;
        }
        Ok(())
    }
    pub(super) fn redact_inspection_errors(&mut self) {
        let mut items = std::mem::take(&mut self.inspection.report.items);
        for item in &mut items {
            if let Some(error) = &mut item.error {
                self.redact_error(error);
            }
        }
        self.inspection.report.items = items;
    }
    pub(super) fn redact_error(&self, error: &mut Error) {
        for file in &self.files {
            error.message = error
                .message
                .replace(file.path.to_string_lossy().as_ref(), &file.relative);
        }
        error.message = error.message.replace(
            self.temporary.path().to_string_lossy().as_ref(),
            "[sample preparation]",
        );
    }
    pub(super) fn units(
        &self,
        selected: Option<&[FileImportSelection]>,
    ) -> Result<Vec<ImportUnit>> {
        if let Some(selected) = selected {
            for selection in selected {
                let file = self
                    .files
                    .iter()
                    .find(|f| f.relative == selection.path)
                    .ok_or_else(|| {
                        Error::invalid(
                            "An import selection is no longer available. Inspect the files again.",
                        )
                    })?;
                if selection
                    .sheet
                    .as_ref()
                    .is_some_and(|sheet| !file.sheets.contains(sheet))
                {
                    return Err(Error::invalid(
                        "A selected workbook sheet is no longer available",
                    ));
                }
            }
        }
        let chosen = |file: &InputFile, sheet: Option<&str>| {
            selected.is_none_or(|list| {
                list.iter()
                    .any(|s| s.path == file.relative && s.sheet.as_deref() == sheet)
            })
        };
        let mut units = Vec::new();
        let mut texts = std::collections::BTreeMap::<String, Vec<usize>>::new();
        for (index, file) in self.files.iter().enumerate() {
            if TEXT_EXTENSIONS.contains(&file.format.as_str()) {
                if chosen(file, None) {
                    let group = if self.sample_import {
                        self.archive_prefixes
                            .iter()
                            .find(|prefix| file.relative.starts_with(prefix.as_str()))
                            .map(|prefix| prefix.trim_end_matches('/').to_owned())
                            .unwrap_or_else(|| file.relative.clone())
                    } else {
                        self.inspection.text_name.clone()
                    };
                    texts.entry(group).or_default().push(index);
                }
            } else if workbook(&file.format) && !file.sheets.is_empty() {
                for sheet in &file.sheets {
                    if chosen(file, Some(sheet)) {
                        units.push(ImportUnit {
                            source: file.relative.clone(),
                            sheet: Some(sheet.clone()),
                            files: vec![index],
                        });
                    }
                }
            } else if chosen(file, None) {
                units.push(ImportUnit {
                    source: file.relative.clone(),
                    sheet: None,
                    files: vec![index],
                });
            }
        }
        for (source, files) in texts {
            units.push(ImportUnit {
                source,
                sheet: None,
                files,
            });
        }
        Ok(units)
    }
    pub(super) fn pdf_input(&self, unit: &ImportUnit) -> Option<(PathBuf, String, PathBuf)> {
        let file = &self.files[unit.files[0]];
        (file.format == "pdf"
            && !self
                .inspection
                .report
                .items
                .iter()
                .any(|item| item.source == unit.source && item.error.is_some()))
        .then(|| {
            (
                file.path.clone(),
                file.relative.clone(),
                self.temporary.path().to_owned(),
            )
        })
    }
    pub(super) fn prepare_unit(
        &mut self,
        unit: &ImportUnit,
        cancellation: &CancellationToken,
    ) -> Result<PreparedSource> {
        check_cancellation(cancellation)?;
        let file = &self.files[unit.files[0]];
        if let Some(error) = self
            .inspection
            .report
            .items
            .iter()
            .find(|item| {
                item.source == unit.source
                    || unit
                        .files
                        .iter()
                        .any(|index| self.files[*index].relative == item.source)
            })
            .and_then(|item| {
                item.error.clone().map(|error| Error {
                    message: format!("{}: {}", item.source, error.message),
                    ..error
                })
            })
        {
            return Err(error);
        }
        let output = self.temporary.path().join(format!(
            "unit-{}-{}.parquet",
            unit.files[0],
            unit.sheet
                .as_deref()
                .unwrap_or("data")
                .chars()
                .filter(|c| c.is_alphanumeric())
                .collect::<String>()
        ));
        if TEXT_EXTENSIONS.contains(&file.format.as_str()) {
            let files = unit
                .files
                .iter()
                .map(|i| &self.files[*i])
                .collect::<Vec<_>>();
            if readers::texts(&files, &output, &mut self.inspection.skipped, cancellation)? == 0 {
                return Err(Error::invalid("No readable text files"));
            }
            return Ok(readers::parquet_source(
                if self.sample_import {
                    stem(&unit.source)
                } else {
                    self.inspection.text_name.clone()
                },
                &output,
                None,
            ));
        }
        if let Some(sheet) = &unit.sheet {
            let mut book = calamine::open_workbook_auto(&file.path).map_err(import_error)?;
            let range = book.worksheet_range(sheet).map_err(import_error)?;
            readers::spreadsheet(range, &output, cancellation)?;
            return Ok(readers::parquet_source(
                format!("{}_{}", stem(&file.relative), sheet),
                &output,
                None,
            ));
        }
        if file.format == "pdf" {
            return Err(Error::new(
                "ocr_unavailable",
                "PDF import requires PaddleOCR",
            ));
        }
        readers::table(file, self.temporary.path(), unit.files[0], cancellation)
    }
    #[cfg(test)]
    pub(super) fn prepare(
        &mut self,
        selected: Option<&[FileImportSelection]>,
        cancellation: &CancellationToken,
    ) -> Result<Vec<PreparedSource>> {
        self.units(selected)?
            .iter()
            .map(|unit| self.prepare_unit(unit, cancellation))
            .collect()
    }
}
#[derive(Clone)]
pub(super) struct ImportUnit {
    pub source: String,
    pub sheet: Option<String>,
    files: Vec<usize>,
}
