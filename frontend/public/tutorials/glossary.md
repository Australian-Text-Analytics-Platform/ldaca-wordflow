<!-- markdownlint-disable MD033 -->

<h1 id="help-glossary">Glossary</h1>

## Projects and data

- **Project** — a Wordflow workspace stored as a `.wfpj` project, with its Data Blocks and saved analyses.
- **Data Block** — a dataset in a project. A **Table** stores rows. A **View** reads rows from its sources through a saved SQL query.
- **Document** — text taken from the chosen text column of an input row. **Metadata** is other information about that row, such as a date or a category.
- **Passage** — a span within a document. A match or quotation can have its own result row, so several result rows may come from one document.
- **Result** — an analysis output you can explore or export. Where offered, **Add to Project** makes rows available as Data Blocks for further work.

[Interface guide](./ui.md) · [Analysis lifecycle](./index.md#help-analysis-lifecycle)

## Text analysis and AI

- **Token** — a unit produced by a **tokenizer**. A tokenizer determines how text is split into units for analysis. Wordflow includes a built-in Plain words tokenizer and offers other models for different languages and segmentation needs. With lowercasing and punctuation removal enabled, Plain words turns `Hello, Queensland` into `hello` and `queensland`.
- **Stopword** — a configured term excluded from the displayed Frequency or Topic words when their stopword filter is enabled.
- **Concordance** — occurrences of a search term shown with the surrounding text.
- **Topic** — a group of related segments inferred during Topic Modelling, summarized by representative words.
- **Embedding** — a numeric representation of text used to compare text segments during Topic Modelling.
- **AI connection** — saved settings that let Wordflow use a model from a provider. Inference is a model request that produces a prediction or draft.
- **Annotation** — a label assigned to a document. A **Codebook** lists the permitted codes and their descriptions.

[Frequency](./token-frequency.md) · [Concordance](./concordance.md) · [Topic Modelling](./topic-modeling.md) · [Annotation](./annotation.md)
