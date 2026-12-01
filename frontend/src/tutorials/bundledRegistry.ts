/** Canonical targets for the bundled Help, Information and References pages. */

export interface DocTarget {
  file: string;
  anchor: string;
  label?: string;
}

export type DocLinkKind = 'tutorial' | 'info' | 'reference';

export interface RegistryShape {
  tutorial: Record<string, DocTarget>;
  info: Record<string, DocTarget>;
  reference: Record<string, DocTarget>;
}

const tutorial = {
  'settings.overview': {
    file: 'tutorials/settings.md',
    anchor: 'help-settings-overview',
    label: 'Settings',
  },
  'settings.appearance': {
    file: 'tutorials/settings.md',
    anchor: 'help-settings-appearance',
    label: 'Appearance',
  },
  'settings.updates': {
    file: 'tutorials/settings.md',
    anchor: 'help-settings-updates',
    label: 'Desktop Updates',
  },
  'settings.diagnostics': {
    file: 'tutorials/settings.md',
    anchor: 'help-settings-diagnostics',
    label: 'Diagnostics',
  },
  'settings.ai': {
    file: 'tutorials/settings.md',
    anchor: 'help-settings-ai',
    label: 'AI connections',
  },
  'settings.portal': {
    file: 'tutorials/settings.md',
    anchor: 'help-settings-portal',
    label: 'Portal access',
  },
  'settings.storage': {
    file: 'tutorials/settings.md',
    anchor: 'help-settings-storage',
    label: 'Storage locations',
  },
  'settings.caches': {
    file: 'tutorials/settings.md',
    anchor: 'help-settings-caches',
    label: 'Reusable caches',
  },
  'settings.guidance': {
    file: 'tutorials/settings.md',
    anchor: 'help-settings-guidance',
    label: 'Contextual guidance',
  },
  'settings.reset-hints': {
    file: 'tutorials/settings.md',
    anchor: 'help-settings-reset-hints',
    label: 'Reset hint history',
  },
  'glossary.overview': {
    file: 'tutorials/glossary.md',
    anchor: 'help-glossary',
    label: 'Glossary',
  },
  'ui.tool-choice': {
    file: 'tutorials/ui.md',
    anchor: 'help-ui-tool-choice',
    label: 'Tool Choice',
  },
  'ui.data-selection': {
    file: 'tutorials/ui.md',
    anchor: 'help-ui-data-selection',
    label: 'Data Selection',
  },
  'ui.task-centre': {
    file: 'tutorials/ui.md',
    anchor: 'help-ui-task-centre',
    label: 'Task Centre',
  },
  'ui.project-graph-view': {
    file: 'tutorials/ui.md',
    anchor: 'help-ui-project-graph-view',
    label: 'Project Graph',
  },
  'ui.data-viewer': {
    file: 'tutorials/ui.md',
    anchor: 'help-ui-data-viewer',
    label: 'Data View',
  },
  'ui.project-files': {
    file: 'tutorials/ui.md',
    anchor: 'help-ui-project-files',
    label: 'Project files',
  },
  'ui.help-feedback': {
    file: 'tutorials/ui.md',
    anchor: 'help-ui-help-feedback',
    label: 'Help and Feedback',
  },
  'data-loader.tab': {
    file: 'tutorials/data-loader.md',
    anchor: 'help-data-loader-section',
    label: 'Data loader overview',
  },
  'data-loader.files.section': {
    file: 'tutorials/data-loader.md',
    anchor: 'help-data-loader-files-section',
    label: 'Files and uploads section',
  },
  'data-loader.upload.button': {
    file: 'tutorials/data-loader.md',
    anchor: 'help-data-loader-upload-button',
    label: 'Upload files',
  },
  'data-loader.import-sample.button': {
    file: 'tutorials/data-loader.md',
    anchor: 'help-data-loader-import-sample-button',
    label: 'Import sample data',
  },
  'data-loader.import-ldaca.button': {
    file: 'tutorials/data-loader.md',
    anchor: 'help-data-loader-import-ldaca-button',
    label: 'Import from LDaCA',
  },
  'data-loader.add.button': {
    file: 'tutorials/data-loader.md',
    anchor: 'help-data-loader-add-button',
    label: 'Add file to project',
  },
  'preprocessing.join.tab': {
    file: 'tutorials/preprocessing.md',
    anchor: 'help-preprocessing-join-section',
    label: 'Join sub-tab overview',
  },
  'preprocessing.join.column': {
    file: 'tutorials/preprocessing.md',
    anchor: 'help-preprocessing-join-column-picker',
    label: 'Join column picker',
  },
  'preprocessing.join.join-type': {
    file: 'tutorials/preprocessing.md',
    anchor: 'help-preprocessing-join-type',
    label: 'Join type selector',
  },
  'preprocessing.join.new-node-name': {
    file: 'tutorials/preprocessing.md',
    anchor: 'help-preprocessing-join-node-name',
    label: 'Join output name',
  },
  'preprocessing.common.node-selection': {
    file: 'tutorials/preprocessing.md',
    anchor: 'help-preprocessing-common-node-selection',
    label: 'Data block selection',
  },
  'preprocessing.common.apply-button': {
    file: 'tutorials/preprocessing.md',
    anchor: 'help-preprocessing-common-apply-button',
    label: 'Apply action',
  },
  'preprocessing.common.preview': {
    file: 'tutorials/preprocessing.md',
    anchor: 'help-preprocessing-common-preview',
    label: 'Preview table',
  },
  'preprocessing.filter.tab': {
    file: 'tutorials/preprocessing.md',
    anchor: 'help-preprocessing-filter-section',
    label: 'Filter sub-tab overview',
  },
  'preprocessing.filter.conditions': {
    file: 'tutorials/preprocessing.md',
    anchor: 'help-preprocessing-filter-conditions',
    label: 'Filter conditions',
  },
  'preprocessing.filter.new-node-name': {
    file: 'tutorials/preprocessing.md',
    anchor: 'help-preprocessing-filter-new-node-name',
    label: 'Filter output name',
  },
  'preprocessing.slice.tab': {
    file: 'tutorials/preprocessing.md',
    anchor: 'help-preprocessing-slice-section',
    label: 'Sample sub-tab overview',
  },
  'preprocessing.slice.offset': {
    file: 'tutorials/preprocessing.md',
    anchor: 'help-preprocessing-slice-offset',
    label: 'Row range start',
  },
  'preprocessing.slice.length': {
    file: 'tutorials/preprocessing.md',
    anchor: 'help-preprocessing-slice-length',
    label: 'Row range length',
  },
  'preprocessing.slice.new-node-name': {
    file: 'tutorials/preprocessing.md',
    anchor: 'help-preprocessing-slice-new-node-name',
    label: 'Sample output name',
  },
  'preprocessing.concat.tab': {
    file: 'tutorials/preprocessing.md',
    anchor: 'help-preprocessing-concat-section',
    label: 'Stack sub-tab overview',
  },
  'preprocessing.concat.new-node-name': {
    file: 'tutorials/preprocessing.md',
    anchor: 'help-preprocessing-concat-new-node-name',
    label: 'Stack output name',
  },
  'preprocessing.concat.deduplicate': {
    file: 'tutorials/preprocessing.md',
    anchor: 'help-preprocessing-concat-deduplicate',
    label: 'Deduplicate stacked rows',
  },
  'preprocessing.concat.schema-status': {
    file: 'tutorials/preprocessing.md',
    anchor: 'help-preprocessing-concat-schema-status',
    label: 'Schema status',
  },
  'preprocessing.build.tab': {
    file: 'tutorials/preprocessing.md',
    anchor: 'help-preprocessing-build-section',
    label: 'Build sub-tab overview',
  },
  'preprocessing.build.builder': {
    file: 'tutorials/preprocessing.md',
    anchor: 'help-preprocessing-build-builder',
    label: 'Expression builder',
  },
  'preprocessing.build.expression': {
    file: 'tutorials/preprocessing.md',
    anchor: 'help-preprocessing-build-expression',
    label: 'Advanced expression',
  },
  'preprocessing.build.column-name': {
    file: 'tutorials/preprocessing.md',
    anchor: 'help-preprocessing-build-column-name',
    label: 'Computed column name',
  },
  'preprocessing.find.tab': {
    file: 'tutorials/preprocessing.md',
    anchor: 'help-preprocessing-find-replace',
    label: 'Find sub-tab overview',
  },
  'preprocessing.sql.tab': {
    file: 'tutorials/preprocessing.md',
    anchor: 'help-preprocessing-sql-section',
    label: 'SQL console',
  },
  'analysis.token-frequency.tab': {
    file: 'tutorials/token-frequency.md',
    anchor: 'help-token-frequency-section',
    label: 'Token frequency overview',
  },
  'analysis.token-frequency.parameters': {
    file: 'tutorials/token-frequency.md',
    anchor: 'help-token-frequency-parameters',
    label: 'Token frequency parameters',
  },
  'analysis.token-frequency.results': {
    file: 'tutorials/token-frequency.md',
    anchor: 'help-token-frequency-results',
    label: 'Token frequency results',
  },
  'analysis.token-frequency.clear-results': {
    file: 'tutorials/token-frequency.md',
    anchor: 'help-token-frequency-clear-results',
    label: 'Clear results',
  },
  'analysis.token-frequency.reference': {
    file: 'tutorials/token-frequency.md',
    anchor: 'help-token-frequency-reference',
    label: 'Study and reference corpora',
  },
  'analysis.token-frequency.token-limit': {
    file: 'tutorials/token-frequency.md',
    anchor: 'help-token-frequency-token-limit',
    label: 'Cloud display limit',
  },
  'analysis.token-frequency.list-limit': {
    file: 'tutorials/token-frequency.md',
    anchor: 'help-token-frequency-list-limit',
    label: 'List display limit',
  },
  'analysis.token-frequency.token-filter': {
    file: 'tutorials/token-frequency.md',
    anchor: 'help-token-frequency-token-filter',
    label: 'Filter tokens',
  },
  'analysis.token-frequency.unified-word-cloud': {
    file: 'tutorials/token-frequency.md',
    anchor: 'help-token-frequency-unified-word-cloud',
    label: 'Juxtorpus',
  },
  'analysis.token-frequency.statistical-measures': {
    file: 'tutorials/token-frequency.md',
    anchor: 'help-token-frequency-statistical-measures',
    label: 'Statistical measures',
  },
  'analysis.token-frequency.stop-words': {
    file: 'tutorials/token-frequency.md',
    anchor: 'help-token-frequency-stop-words',
    label: 'Stop words',
  },
  'analysis.token-frequency.run': {
    file: 'tutorials/token-frequency.md',
    anchor: 'help-token-frequency-run',
    label: 'Run token frequency',
  },
  'analysis.concordance.tab': {
    file: 'tutorials/concordance.md',
    anchor: 'help-concordance-section',
    label: 'Concordance overview',
  },
  'analysis.concordance.workflow': {
    file: 'tutorials/concordance.md',
    anchor: 'help-concordance-run',
    label: 'Preview and Run Concordance',
  },
  'analysis.concordance.parameters': {
    file: 'tutorials/concordance.md',
    anchor: 'help-concordance-parameters',
    label: 'Concordance parameters',
  },
  'analysis.concordance.results': {
    file: 'tutorials/concordance.md',
    anchor: 'help-concordance-results',
    label: 'Concordance results',
  },
  'analysis.concordance.clear-results': {
    file: 'tutorials/concordance.md',
    anchor: 'help-concordance-clear-results',
    label: 'Clear results',
  },
  'analysis.concordance.search-term': {
    file: 'tutorials/concordance.md',
    anchor: 'help-concordance-search-term',
    label: 'Concordance search term',
  },
  'analysis.concordance.search-mode': {
    file: 'tutorials/concordance.md',
    anchor: 'help-concordance-search-mode',
    label: 'Concordance search mode',
  },
  'analysis.concordance.regex-toggle': {
    file: 'tutorials/concordance.md',
    anchor: 'help-concordance-regex-toggle',
    label: 'Regex mode toggle',
  },
  'analysis.topic-modeling.tab': {
    file: 'tutorials/topic-modeling.md',
    anchor: 'help-topic-modeling-section',
    label: 'Topic modelling overview',
  },
  'analysis.topic-modeling.workflow': {
    file: 'tutorials/topic-modeling.md',
    anchor: 'help-topic-modeling-run',
    label: 'Run Topic Modelling',
  },
  'analysis.topic-modeling.parameters': {
    file: 'tutorials/topic-modeling.md',
    anchor: 'help-topic-modeling-parameters',
    label: 'Topic modelling parameters',
  },
  'analysis.topic-modeling.clear-results': {
    file: 'tutorials/topic-modeling.md',
    anchor: 'help-topic-modeling-clear-results',
    label: 'Clear results',
  },
  'analysis.topic-modeling.results': {
    file: 'tutorials/topic-modeling.md',
    anchor: 'help-topic-modeling-results',
    label: 'Topic modelling results',
  },
  'analysis.topic-modeling.sampling': {
    file: 'tutorials/topic-modeling.md',
    anchor: 'help-topic-modeling-sampling',
    label: 'Sampling',
  },
  'analysis.topic-modeling.options': {
    file: 'tutorials/topic-modeling.md',
    anchor: 'help-topic-modeling-options',
    label: 'Topic parameters',
  },
  'analysis.topic-modeling.segmentation-method': {
    file: 'tutorials/topic-modeling.md',
    anchor: 'help-topic-modeling-segmentation-method',
    label: 'Segmentation method',
  },
  'analysis.topic-modeling.max-segment-tokens': {
    file: 'tutorials/topic-modeling.md',
    anchor: 'help-topic-modeling-max-segment-tokens',
    label: 'Maximum tokens per segment',
  },
  'analysis.topic-modeling.number-of-clusters': {
    file: 'tutorials/topic-modeling.md',
    anchor: 'help-topic-modeling-number-of-clusters',
    label: 'Number of topics',
  },
  'analysis.topic-modeling.random-seed': {
    file: 'tutorials/topic-modeling.md',
    anchor: 'help-topic-modeling-random-seed',
    label: 'Random seed',
  },
  'analysis.topic-modeling.words-per-topic': {
    file: 'tutorials/topic-modeling.md',
    anchor: 'help-topic-modeling-words-per-topic',
    label: 'Words per topic',
  },
  'analysis.plots.parameters': {
    file: 'tutorials/plots.md',
    anchor: 'plots-parameters',
    label: 'Plots parameters',
  },
  'analysis.plots.grouping': {
    file: 'tutorials/plots.md',
    anchor: 'plots-grouping',
    label: 'Grouping',
  },
  'analysis.plots.minimum-rows': {
    file: 'tutorials/plots.md',
    anchor: 'plots-minimum-rows',
    label: 'Minimum rows per group',
  },
  'analysis.sequential-analysis.tab': {
    file: 'tutorials/sequential-analysis.md',
    anchor: 'help-sequential-section',
    label: 'Sequential analysis overview',
  },
  'analysis.sequential-analysis.parameters': {
    file: 'tutorials/sequential-analysis.md',
    anchor: 'help-sequential-parameters',
    label: 'Sequential analysis parameters',
  },
  'analysis.sequential-analysis.results': {
    file: 'tutorials/sequential-analysis.md',
    anchor: 'help-sequential-results',
    label: 'Sequential analysis results',
  },
  'analysis.sequential-analysis.clear-results': {
    file: 'tutorials/sequential-analysis.md',
    anchor: 'help-sequential-clear-results',
    label: 'Clear results',
  },
  'analysis.sequential-analysis.time-column': {
    file: 'tutorials/sequential-analysis.md',
    anchor: 'help-sequential-time-column',
    label: 'Time column selector',
  },
  'analysis.sequential-analysis.frequency': {
    file: 'tutorials/sequential-analysis.md',
    anchor: 'help-sequential-frequency',
    label: 'Frequency selector',
  },
  'analysis.quotation.tab': {
    file: 'tutorials/quotation.md',
    anchor: 'help-quotation-section',
    label: 'Quotation extraction overview',
  },
  'analysis.annotation.code-designer': {
    file: 'tutorials/annotation.md',
    anchor: 'help-annotation-code-designer',
    label: 'AI Code Designer',
  },
  'analysis.annotation.tab': {
    file: 'tutorials/annotation.md',
    anchor: 'help-annotation-section',
    label: 'Annotation overview',
  },
  'analysis.annotation.workflow': {
    file: 'tutorials/annotation.md',
    anchor: 'help-annotation-preview',
    label: 'Preview and Run AI Annotation',
  },
  'analysis.annotation.table-toolbar': {
    file: 'tutorials/annotation.md',
    anchor: 'help-annotation-table-toolbar',
    label: 'Annotation table toolbar',
  },
  'analysis.annotation.manual': {
    file: 'tutorials/annotation.md',
    anchor: 'help-annotation-manual',
    label: 'Manual Annotation workflow',
  },
  'analysis.annotation.parameters': {
    file: 'tutorials/annotation.md',
    anchor: 'help-annotation-setup',
    label: 'Annotation setup',
  },
  'analysis.quotation.workflow': {
    file: 'tutorials/quotation.md',
    anchor: 'help-quotation-run',
    label: 'Preview and Run Quotation',
  },
  'analysis.quotation.parameters': {
    file: 'tutorials/quotation.md',
    anchor: 'help-quotation-parameters',
    label: 'Quotation parameters',
  },
  'analysis.quotation.results': {
    file: 'tutorials/quotation.md',
    anchor: 'help-quotation-results',
    label: 'Quotation results',
  },
  'analysis.quotation.clear-results': {
    file: 'tutorials/quotation.md',
    anchor: 'help-quotation-clear-results',
    label: 'Clear results',
  },
  'analysis.quotation.context-length': {
    file: 'tutorials/quotation.md',
    anchor: 'help-quotation-context-length',
    label: 'Quotation context length',
  },
  'analysis.export.tab': {
    file: 'tutorials/export.md',
    anchor: 'help-export-section',
    label: 'Export overview',
  },
  'analysis.export.parameters': {
    file: 'tutorials/export.md',
    anchor: 'help-export-parameters',
    label: 'Export parameters',
  },
  'analysis.export.results': {
    file: 'tutorials/export.md',
    anchor: 'help-export-results',
    label: 'Export results',
  },
  'analysis.export.format': {
    file: 'tutorials/export.md',
    anchor: 'help-export-format',
    label: 'Export format selector',
  },
  'analysis.export.run': {
    file: 'tutorials/export.md',
    anchor: 'help-export-run',
    label: 'Export action',
  },
} as const satisfies Record<string, DocTarget>;

const info = {
  'general.overview': {
    file: 'information/general.md',
    anchor: 'info-general-overview',
    label: 'About Wordflow',
  },
  'data-loader.overview': {
    file: 'information/data-loader.md',
    anchor: 'info-data-loader-overview',
    label: 'About the Data Loader',
  },
  'preprocessing.overview': {
    file: 'information/preprocessing.md',
    anchor: 'info-preprocessing-overview',
    label: 'About Data Preprocessing',
  },
  'concordance.overview': {
    file: 'information/concordance.md',
    anchor: 'info-concordance-overview',
    label: 'About Concordance Search',
  },
  'quotation.overview': {
    file: 'information/quotation.md',
    anchor: 'info-quotation-overview',
    label: 'About Quotation Extraction',
  },
  'sequential-analysis.overview': {
    file: 'information/sequential-analysis.md',
    anchor: 'info-sequential-analysis-overview',
    label: 'About Sequential Analysis',
  },
  'token-frequency.overview': {
    file: 'information/token-frequency.md',
    anchor: 'info-token-frequency-overview',
    label: 'About Token Frequency Analysis',
  },
  'topic-modeling.overview': {
    file: 'information/topic-modeling.md',
    anchor: 'info-topic-modeling-overview',
    label: 'About Topic Modelling',
  },
  'export.overview': {
    file: 'information/export.md',
    anchor: 'info-export-overview',
    label: 'About Exporting Data',
  },
  'annotation.overview': {
    file: 'information/annotation.md',
    anchor: 'info-annotation-overview',
    label: 'About Annotation',
  },
} as const satisfies Record<string, DocTarget>;

const reference = {
  'general.platform': {
    file: 'references/general.md',
    anchor: 'ref-general-platform',
    label: 'Cite LDaCA Wordflow',
  },
} as const satisfies Record<string, DocTarget>;

/** Canonical registry for bundled Help, Information and References. */
export const BUNDLED_REGISTRY: RegistryShape = { tutorial, info, reference };

/** Files referenced by the bundled content targets. */
export const BUNDLED_FILES: ReadonlySet<string> = new Set(
  [...Object.values(tutorial), ...Object.values(info), ...Object.values(reference)].map(
    (t) => t.file,
  ),
);

export type BundledTutorialKey = keyof typeof tutorial;
export type BundledInfoKey = keyof typeof info;
export type BundledReferenceKey = keyof typeof reference;

/** Fallback target for opening the tutorial index from generic help affordances. */
export const TUTORIAL_INDEX_TARGET: DocTarget = {
  file: 'tutorials/index.md',
  anchor: 'help-tutorial-index',
  label: 'Tutorial index',
};
