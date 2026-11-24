# Parameter panel disclosure

`features/tools/common/components/AdvancedParameters` composes the existing
Collapsible primitive. Each mounted form owns expansion state through
`useAdvancedParameters`; it is never saved in an analysis request or project file.

New forms collapse default advanced controls. After asynchronous restoration and
contextual defaults load, relevant non-default values expand automatically.
A user's toggle then wins for that mounted form. Scope changes use independent
state. Advanced validation errors reveal the section and focus an invalid field
when one is identified. Primary actions, output names, recovery controls and
blocking warnings remain outside the disclosure.

Content stays mounted while collapsed to preserve local drafts. Hidden controls
are inert and their input destinations unregister. In Concordance, Trends,
AI Annotation and Topic Modelling, Advanced also controls execution. Basic
submits the visible settings and lets Rust apply defaults. Advanced restores
the draft values. Existing results remain visible when the mode changes.
Other panels use disclosure only.

## Control inventory

| Panel | Advanced controls |
|---|---|
| Concordance | Regex, ignore punctuation, before/after context lengths |
| Trends | Interval step, timezone when applicable, numeric origin, count reference and tokeniser |
| Scatter | Row label |
| Topic Modelling | Maximum segment tokens, maximum topic size, random seed |
| Annotation setup | Correction-column selection and creation |
| AI Annotation | Inference tuning, batching, retries, concurrency, Examples and example sampling |
| Builder Aggregate | Text-join separator and ordering |
| Builder Sample | Random seed and No Random Seed |
| Builder Deduplicate | Optional text normalization |
| Builder Stack | Remove identical complete rows |
| Export | Include hidden and other-schema objects when selecting objects |

Frequency, Quotation, Compare, Heatmap, Sankey, and Builder Filter, Group, Join,
Build and SQL have no advanced-only controls and omit the section. Inputs,
tokenizers, ordinary matching options, plot grouping and encodings, model and
segmentation choices, requested topic count, Codebook mappings, grouping methods,
summary choices and export scope/format remain visible.

Result presentation and post-run adjustment controls have their own settings.
