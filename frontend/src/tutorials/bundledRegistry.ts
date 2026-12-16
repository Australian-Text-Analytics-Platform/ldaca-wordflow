/**
 * Bundled fallback registry. Ships inside the app bundle and is used:
 *  - when `VITE_DOCS_ORIGIN` is unset (offline-only build),
 *  - while the remote `registry.json` fetch is in flight on first paint,
 *  - if the remote fetch fails and no cache is present.
 *
 * The runtime merges remote-over-bundled, so anything in the bundle here is
 * shadowed once the remote registry arrives. To drop an entry from the
 * bundle, delete it here — the remote registry continues to serve it.
 *
 * This registry remains complete because bundled docs are the offline source
 * of truth; a matching remote minor tag may shadow entries for urgent fixes.
 */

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
  /**
   * Optional registry metadata. Set on the remote payload only — bundled
   * fallback never carries an EOL date.
   */
  meta?: {
    version?: string;
    /** Date (ISO-8601) when this docs version is no longer supported. */
    eolDate?: string;
  };
}

const tutorial = {
  'ui.tool-choice': {
    file: 'tutorials/ui.md',
    anchor: 'help-ui-tool-choice',
    label: 'Views',
  },
  'ui.data-selection': {
    file: 'tutorials/ui.md',
    anchor: 'help-ui-data-selection',
    label: 'Data Blocks',
  },
  'ui.task-centre': {
    file: 'tutorials/ui.md',
    anchor: 'help-ui-task-centre',
    label: 'Tasks',
  },
  'ui.workspace-graph-view': {
    file: 'tutorials/ui.md',
    anchor: 'help-ui-workspace-graph-view',
    label: 'Project Graph',
  },
  'ui.data-viewer': {
    file: 'tutorials/ui.md',
    anchor: 'help-ui-data-viewer',
    label: 'Data Editor',
  },
  'ui.working-directory': {
    file: 'tutorials/ui.md',
    anchor: 'help-ui-working-directory',
    label: 'Data folder',
  },
  'ui.help-feedback': {
    file: 'tutorials/ui.md',
    anchor: 'help-ui-help-feedback',
    label: 'Help and Feedback',
  },
  'ui.change-project': {
    file: 'tutorials/ui.md',
    anchor: 'help-ui-change-project',
    label: 'Switch Project',
  },
  'ui.data-editor.column-tools': {
    file: 'tutorials/ui.md',
    anchor: 'help-ui-data-editor-column-tools',
    label: 'Data Editor column tools',
  },
  'ui.analysis-layout': {
    file: 'tutorials/ui.md',
    anchor: 'help-ui-analysis-layout',
    label: 'Parameters and results layout',
  },
  'ui.tool-mode': {
    file: 'tutorials/ui.md',
    anchor: 'help-ui-tool-mode',
    label: 'Basic and Advanced',
  },
  'ui.preview-run-clear': {
    file: 'tutorials/ui.md',
    anchor: 'help-ui-preview-run-clear',
    label: 'How Preview, Run and Clear work',
  },
  'ui.regular-expressions': {
    file: 'tutorials/ui.md',
    anchor: 'help-ui-regular-expressions',
    label: 'Regular expressions',
  },
  'data-loader.active-workspace.section': {
    file: 'tutorials/data-loader.md',
    anchor: 'help-data-loader-active-workspace',
    label: 'Active Project overview',
  },
  'data-loader.tab': {
    file: 'tutorials/data-loader.md',
    anchor: 'help-data-loader-section',
    label: 'Data loader overview',
  },
  'data-loader.workspace-manager.section': {
    file: 'tutorials/data-loader.md',
    anchor: 'help-data-loader-workspace-manager',
    label: 'Project manager overview',
  },
  'data-loader.create-workspace.name': {
    file: 'tutorials/data-loader.md',
    anchor: 'help-data-loader-create-workspace-name',
    label: 'Project name input',
  },
  'data-loader.create-workspace.button': {
    file: 'tutorials/data-loader.md',
    anchor: 'help-data-loader-create-workspace-button',
    label: 'Create Project button',
  },
  'data-loader.rename-workspace.input': {
    file: 'tutorials/data-loader.md',
    anchor: 'help-data-loader-rename-workspace-input',
    label: 'Rename Project input',
  },
  'data-loader.unload.button': {
    file: 'tutorials/data-loader.md',
    anchor: 'help-data-loader-unload-button',
    label: 'Close Project',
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
    label: 'Import LDaCA collections',
  },
  'data-loader.add.button': {
    file: 'tutorials/data-loader.md',
    anchor: 'help-data-loader-add-button',
    label: 'Add file to Project',
  },
  'data-loader.add-folder': {
    file: 'tutorials/data-loader.md',
    anchor: 'help-data-loader-add-folder',
    label: 'Add a folder or ZIP',
  },
  'data-loader.file-organisation': {
    file: 'tutorials/data-loader.md',
    anchor: 'help-data-loader-file-organisation',
    label: 'Organising files',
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
    label: 'Data Block selection',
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
    label: 'Row range start row',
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
  'preprocessing.segment.tab': {
    file: 'tutorials/preprocessing.md',
    anchor: 'help-preprocessing-segment-section',
    label: 'Segment overview',
  },
  'preprocessing.split-group.tab': {
    file: 'tutorials/preprocessing.md',
    anchor: 'help-preprocessing-split-group-section',
    label: 'Group overview',
  },
  'preprocessing.summarise.tab': {
    file: 'tutorials/preprocessing.md',
    anchor: 'help-preprocessing-summarise-section',
    label: 'Aggregate overview',
  },
  'preprocessing.dedupe.tab': {
    file: 'tutorials/preprocessing.md',
    anchor: 'help-preprocessing-dedupe-section',
    label: 'Deduplicate overview',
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
    label: 'Column check',
  },
  'analysis.token-frequency.tab': {
    file: 'tutorials/token-frequency.md',
    anchor: 'help-token-frequency-section',
    label: 'Frequency overview',
  },
  'analysis.token-frequency.parameters': {
    file: 'tutorials/token-frequency.md',
    anchor: 'help-token-frequency-parameters',
    label: 'Frequency parameters',
  },
  'analysis.token-frequency.results': {
    file: 'tutorials/token-frequency.md',
    anchor: 'help-token-frequency-results',
    label: 'Frequency results',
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
    label: 'Run Frequency',
  },
  'analysis.concordance.run': {
    file: 'tutorials/concordance.md',
    anchor: 'help-concordance-run',
    label: 'Preview and Run Concordance',
  },
  'analysis.concordance.tab': {
    file: 'tutorials/concordance.md',
    anchor: 'help-concordance-section',
    label: 'Concordance overview',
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
  'analysis.topic-modeling.run': {
    file: 'tutorials/topic-modeling.md',
    anchor: 'help-topic-modeling-run',
    label: 'Run Topic Modelling',
  },
  'analysis.topic-modeling.tab': {
    file: 'tutorials/topic-modeling.md',
    anchor: 'help-topic-modeling-section',
    label: 'Topic modelling overview',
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
  'analysis.topic-modeling.embedding-model': {
    file: 'tutorials/topic-modeling.md',
    anchor: 'help-topic-modeling-embedding-model',
    label: 'Embedding model',
  },
  'analysis.topic-modeling.segmentation-method': {
    file: 'tutorials/topic-modeling.md',
    anchor: 'help-topic-modeling-segmentation-method',
    label: 'Passages',
  },
  'analysis.topic-modeling.ungrouped-passages': {
    file: 'tutorials/topic-modeling.md',
    anchor: 'help-topic-modeling-ungrouped-passages',
    label: 'Ungrouped passages',
  },
  'analysis.topic-modeling.max-segment-tokens': {
    file: 'tutorials/topic-modeling.md',
    anchor: 'help-topic-modeling-max-segment-tokens',
    label: 'Maximum tokens per passage',
  },
  'analysis.topic-modeling.remote-gpu': {
    file: 'tutorials/topic-modeling.md',
    anchor: 'help-topic-modeling-remote-gpu',
    label: 'Remote GPU',
  },
  'analysis.topic-modeling.topic-size': {
    file: 'tutorials/topic-modeling.md',
    anchor: 'help-topic-modeling-min-cluster-size',
    label: 'Topic size',
  },
  'analysis.topic-modeling.max-topic-size': {
    file: 'tutorials/topic-modeling.md',
    anchor: 'help-topic-modeling-max-cluster-size',
    label: 'Max topic size',
  },
  'analysis.topic-modeling.ungrouped': {
    file: 'tutorials/topic-modeling.md',
    anchor: 'help-topic-modeling-ungrouped',
    label: 'Ungrouped',
  },
  'analysis.topic-modeling.top-topics-per-row': {
    file: 'tutorials/topic-modeling.md',
    anchor: 'help-topic-modeling-top-topics-per-row',
    label: 'Top topics per document',
  },
  'analysis.topic-modeling.number-of-clusters': {
    file: 'tutorials/topic-modeling.md',
    anchor: 'help-topic-modeling-number-of-clusters',
    label: 'Number of topics',
  },
  'analysis.topic-modeling.topic-sampling': {
    file: 'tutorials/topic-modeling.md',
    anchor: 'help-topic-modeling-topic-sampling',
    label: 'Topic sampling',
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
  'analysis.topic-modeling.color-by': {
    file: 'tutorials/topic-modeling.md',
    anchor: 'help-topic-modeling-color-by',
    label: 'Colour by',
  },
  'analysis.sequential-analysis.run': {
    file: 'tutorials/sequential-analysis.md',
    anchor: 'help-sequential-run',
    label: 'Run Trends',
  },
  'analysis.sequential-analysis.tab': {
    file: 'tutorials/sequential-analysis.md',
    anchor: 'help-sequential-section',
    label: 'Trends overview',
  },
  'analysis.sequential-analysis.parameters': {
    file: 'tutorials/sequential-analysis.md',
    anchor: 'help-sequential-parameters',
    label: 'Trends parameters',
  },
  'analysis.sequential-analysis.results': {
    file: 'tutorials/sequential-analysis.md',
    anchor: 'help-sequential-results',
    label: 'Trends results',
  },
  'analysis.sequential-analysis.clear-results': {
    file: 'tutorials/sequential-analysis.md',
    anchor: 'help-sequential-clear-results',
    label: 'Clear results',
  },
  'analysis.sequential-analysis.time-column': {
    file: 'tutorials/sequential-analysis.md',
    anchor: 'help-sequential-time-column',
    label: 'Time or number column',
  },
  'analysis.sequential-analysis.frequency': {
    file: 'tutorials/sequential-analysis.md',
    anchor: 'help-sequential-frequency',
    label: 'Frequency selector',
  },
  'analysis.sequential-analysis.group-by': {
    file: 'tutorials/sequential-analysis.md',
    anchor: 'help-sequential-group-by',
    label: 'Group By columns',
  },
  'analysis.sequential-analysis.spacing': {
    file: 'tutorials/sequential-analysis.md',
    anchor: 'help-sequential-x-axis',
    label: 'Spacing',
  },
  'analysis.sequential-analysis.legend': {
    file: 'tutorials/sequential-analysis.md',
    anchor: 'help-sequential-legend',
    label: 'Legend',
  },
  'analysis.sequential-analysis.minimum-group-count': {
    file: 'tutorials/sequential-analysis.md',
    anchor: 'help-sequential-minimum-group-count',
    label: 'Minimum group count',
  },
  'analysis.sequential-analysis.reference': {
    file: 'tutorials/sequential-analysis.md',
    anchor: 'help-sequential-reference',
    label: 'Reference Data Block',
  },
  'analysis.sequential-analysis.show-as': {
    file: 'tutorials/sequential-analysis.md',
    anchor: 'help-sequential-show-as',
    label: 'Show as',
  },
  'analysis.quotation.run': {
    file: 'tutorials/quotation.md',
    anchor: 'help-quotation-run',
    label: 'Preview and Run Quotation',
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
  'analysis.annotation.scale': {
    file: 'tutorials/annotation.md',
    anchor: 'help-annotation-scale',
    label: 'Ordered scales',
  },
  'analysis.annotation.table-toolbar': {
    file: 'tutorials/annotation.md',
    anchor: 'help-annotation-table-toolbar',
    label: 'The table toolbar',
  },
  'analysis.annotation.manual': {
    file: 'tutorials/annotation.md',
    anchor: 'help-annotation-manual',
    label: 'Manual annotation',
  },
  'analysis.annotation.run': {
    file: 'tutorials/annotation.md',
    anchor: 'help-annotation-preview',
    label: 'Preview and Run Annotation',
  },
  'analysis.annotation.tab': {
    file: 'tutorials/annotation.md',
    anchor: 'help-annotation-section',
    label: 'Annotation overview',
  },
  'analysis.annotation.parameters': {
    file: 'tutorials/annotation.md',
    anchor: 'help-annotation-setup',
    label: 'Annotation setup',
  },
  'analysis.annotation.thinking': {
    file: 'tutorials/annotation.md',
    anchor: 'help-annotation-thinking',
    label: 'Thinking',
  },
  'analysis.annotation.checked-models': {
    file: 'tutorials/annotation.md',
    anchor: 'help-annotation-checked-models',
    label: 'Models we have checked',
  },
  'analysis.annotation.ai-explanation': {
    file: 'tutorials/annotation.md',
    anchor: 'help-annotation-ai-explanation',
    label: 'AI explanation',
  },
  'analysis.annotation.row-viewer': {
    file: 'tutorials/annotation.md',
    anchor: 'help-annotation-row-viewer',
    label: 'Row viewer',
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
  'analysis.quotation.quote-types': {
    file: 'tutorials/quotation.md',
    anchor: 'help-quotation-quote-types',
    label: 'Quote types',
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
  'analysis.export.excel-limit': {
    file: 'tutorials/export.md',
    anchor: 'help-export-excel-limit',
    label: "Excel's cell limit",
  },
  'glossary.overview': {
    file: 'tutorials/glossary.md',
    anchor: 'help-glossary-section',
    label: 'Glossary',
  },
  'settings.overview': {
    file: 'tutorials/settings.md',
    anchor: 'help-settings-section',
    label: 'Settings',
  },
  'settings.appearance': {
    file: 'tutorials/settings.md',
    anchor: 'help-settings-appearance',
    label: 'Appearance',
  },
  'settings.preference-sync': {
    file: 'tutorials/settings.md',
    anchor: 'help-settings-preference-sync',
    label: 'Preference sync',
  },
  'settings.multi-tab': {
    file: 'tutorials/settings.md',
    anchor: 'help-settings-multi-tab',
    label: 'Enable multi-tab',
  },
  'settings.desktop-updates': {
    file: 'tutorials/settings.md',
    anchor: 'help-settings-desktop-updates',
    label: 'Desktop updates',
  },
  'settings.portal': {
    file: 'tutorials/settings.md',
    anchor: 'help-settings-portal',
    label: 'LDaCA access token',
  },
  'settings.servers-ai': {
    file: 'tutorials/settings.md',
    anchor: 'help-settings-servers-ai',
    label: 'Generative AI servers',
  },
  'settings.servers-topic': {
    file: 'tutorials/settings.md',
    anchor: 'help-settings-servers-topic',
    label: 'Topic Modelling servers',
  },
  'settings.data-folder': {
    file: 'tutorials/settings.md',
    anchor: 'help-settings-data-folder',
    label: 'Data folder',
  },
  'settings.tool-caches': {
    file: 'tutorials/settings.md',
    anchor: 'help-settings-tool-caches',
    label: 'Tool caches',
  },
  'settings.favourite-projects': {
    file: 'tutorials/settings.md',
    anchor: 'help-settings-favourite-projects',
    label: 'Favourite Projects',
  },
  'settings.views': {
    file: 'tutorials/settings.md',
    anchor: 'help-settings-views',
    label: 'Visible views',
  },
  'settings.guidance': {
    file: 'tutorials/settings.md',
    anchor: 'help-settings-guidance',
    label: 'Contextual Hints and Suggestions',
  },
  'settings.contextual-hints': {
    file: 'tutorials/settings.md',
    anchor: 'help-settings-contextual-hints',
    label: 'Contextual Hints',
  },
  'settings.reset-hints': {
    file: 'tutorials/settings.md',
    anchor: 'help-settings-reset-hints',
    label: 'Reset Contextual Hint history',
  },
  'settings.suggestions': {
    file: 'tutorials/settings.md',
    anchor: 'help-settings-suggestions',
    label: 'Suggestions',
  },
} as const satisfies Record<string, DocTarget>;

const info = {
  'general.overview': {
    file: 'information/general.md',
    anchor: 'info-general-overview',
    label: 'About Wordflow',
  },
  'general.new-versions': {
    file: 'information/general.md',
    anchor: 'info-general-new-versions',
    label: 'New versions',
  },
  'data-loader.overview': {
    file: 'information/data-loader.md',
    anchor: 'info-data-loader-overview',
    label: 'About the Data Loader',
  },
  'preprocessing.overview': {
    file: 'information/preprocessing.md',
    anchor: 'info-preprocessing-overview',
    label: 'About Data Builder',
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
    label: 'About Trends Analysis',
  },
  'token-frequency.overview': {
    file: 'information/token-frequency.md',
    anchor: 'info-token-frequency-overview',
    label: 'About Frequency Analysis',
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
    label: 'Cite Wordflow',
  },
  'general.stop-word-lists': {
    file: 'references/general.md',
    anchor: 'ref-stop-word-lists',
    label: 'Stop-word lists: sources and licences',
  },
} as const satisfies Record<string, DocTarget>;

/** Bundled docs registry consumed before or instead of the remote docs registry. */
export const BUNDLED_REGISTRY: RegistryShape = { tutorial, info, reference };

/** Files that ship inside `frontend/public/` and can serve as remote fallbacks. */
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
  label: 'Help home',
};
