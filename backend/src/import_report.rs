//! Per-output import outcomes, retained by the owning runtime task.
use crate::{Error, error::Result};
use serde::Serialize;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, utoipa::ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum ImportOutcome {
    Imported,
    Failed,
    Skipped,
    NotStarted,
}

#[derive(Clone, Debug, Serialize, utoipa::ToSchema)]
pub struct ImportItem {
    pub source: String,
    pub sheet: Option<String>,
    pub outcome: ImportOutcome,
    pub table_names: Vec<String>,
    pub error: Option<Error>,
}

#[derive(Clone, Debug, Default, Serialize, utoipa::ToSchema)]
pub struct ImportReport {
    pub items: Vec<ImportItem>,
}

impl ImportReport {
    pub(crate) fn pending(inputs: impl IntoIterator<Item = (String, Option<String>)>) -> Self {
        Self {
            items: inputs
                .into_iter()
                .map(|(source, sheet)| ImportItem {
                    source,
                    sheet,
                    outcome: ImportOutcome::NotStarted,
                    table_names: Vec::new(),
                    error: None,
                })
                .collect(),
        }
    }
    pub(crate) fn complete(&mut self, index: usize, result: &Result<Vec<String>>) {
        let item = &mut self.items[index];
        match result {
            Ok(names) => {
                item.outcome = ImportOutcome::Imported;
                item.table_names.clone_from(names);
            }
            Err(error) => {
                item.outcome = ImportOutcome::Failed;
                item.error = Some(error.clone());
            }
        }
        self.publish();
    }
    pub(crate) fn publish(&self) {
        if let Some(context) = crate::tasks::current() {
            context.import_report(self.clone());
            let imported = self
                .items
                .iter()
                .filter(|i| i.outcome == ImportOutcome::Imported)
                .count();
            let failed = self
                .items
                .iter()
                .filter(|i| i.outcome == ImportOutcome::Failed)
                .count();
            if failed > 0 {
                context.notice(format!(
                    "Imported {imported} outputs; {failed} failed. See import details."
                ));
            }
        }
    }
    pub(crate) fn finish(&self) -> Result<Vec<String>> {
        self.publish();
        let names: Vec<_> = self
            .items
            .iter()
            .flat_map(|item| item.table_names.clone())
            .collect();
        if names.is_empty() {
            return Err(self
                .items
                .iter()
                .find_map(|i| i.error.clone())
                .unwrap_or_else(|| {
                    Error::invalid("The selection contains no supported input with readable data")
                }));
        }
        Ok(names)
    }
}
