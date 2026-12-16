# Analyses And User File Imports

Wordflow has two durable kinds of background work. Analyses belong to a
Workspace Tab. User File Imports belong directly to a user. They share
lifecycle vocabulary and event transport, but there is no generic Task
resource, repository, or API.

```mermaid
flowchart LR
    WORKSPACE["Workspace"] --> TAB["Tab"]
    TAB --> FOREST["Ordered Analysis forest"]
    FOREST --> ROOT["Root Analysis"]
    ROOT --> SUB["Optional Sub-Analysis"]
    SUB --> DEEP["Optional deeper Sub-Analysis"]
    ROOT --> RESULT["Typed Result"]
    RESULT --> CREATION["Optional Derived Data Block Creation"]
    CREATION --> OUTPUTS["Derived Data Blocks"]

    USER["User"] --> IMPORT["User File Import"]
    IMPORT --> FILES["Published User Files"]
```

## Shared Lifecycle Meaning

Analyses and User File Imports use `queued`, `running`, `succeeded`, `failed`,
and `cancelled`. Their strict domain models validate transitions, timestamps,
Failure, Progress, Result presence, and Revision.

A cancellation request is not terminal cancellation. Queued work can cancel
immediately; running work becomes `cancelled` only after execution has stopped.
If success and confirmed cancellation race, the first terminal state committed
under the owning gate wins. Intermediate Progress is an in-memory service
overlay and SSE event. It does not rewrite the durable resource or advance its
Revision.

## Analysis Forest

Each Tab owns an ordered list of Analysis identities. Those records form a
forest:

- an Analysis with no `parent_analysis_id` is a root;
- a Sub-Analysis names one parent in the same Tab;
- parent links may have arbitrary depth and must remain acyclic;
- every Analysis appears exactly once in its Tab's ordered collection.

An Analysis declares one execution scope:

- `preview` answers page-oriented exploration without publishing a Data Block;
- `run_all` processes the complete immutable input;
- `supporting` performs work owned by another Analysis, such as one source of a
  multi-source Concordance Run All.

Scope does not change lifecycle semantics. Preview and Run All are independent
roots unless a concrete workflow chooses a parent. A user may run Run All
without first running Preview, and any Analysis kind may use a Supporting
Sub-Analysis when orchestration requires it.

The immutable request, execution scope, parent, explicit supersession targets,
lifecycle, diagnostic Failure, terminal Result, Artifact references, and ordered
unique `output_node_ids` persist in each strict Analysis record. Draft
parameters remain client-only. Persisted kind-specific presentation
preferences belong to the Tab and are never copied into an immutable request
or Result.

## Submission, Supersession, Cancellation, And Clearing

Submission validates the complete request and commits the new Analysis as
`queued` before runtime capacity is available. Input snapshotting occurs only
when the scheduler selects it. Workers receive immutable private inputs rather
than a live Workspace.

A new Analysis may name terminal Analyses in the same Tab through
`supersedes_analysis_ids`. The predecessors remain readable while the
replacement is queued or running. Successful completion removes them; failed
or cancelled replacement preserves them. Annotation is the deliberate linear
exception: submitting a new Preview or Run All immediately removes the Tab's
previous Analysis and creates one replacement root. Annotation never owns
multiple live Analysis identities or Supporting Analyses.

Cancelling an Analysis cascades to its active descendants. A thin group
Analysis that has no scheduled worker is never signalled as though it owned a
process. Clearing a Tab cancels active work and removes the complete forest.
Deleting a Tab performs the same Analysis cleanup before removing the Tab.

## Results And Immutable Inputs

Successful Analyses store a strict kind-specific Result, edit a Data Block
through an explicit in-place contract, or publish output Data Blocks atomically.
Concordance and Quotation retain immutable Run All tables as Analysis-owned
Artifacts. Their Review pages remain tied to the submitted request and Result
rather than a current Workspace projection. Preview page queries are
side-effect free and are not persisted as cached Result pages.

Token Frequency and Concordance execute exclusively from the immutable request
and input snapshot. Tokenizer mappings never fall back to mutable Data Block
preferences. `native:plain_words_en` bypasses the token cache; other models use
the per-user content-addressed cache.

## Annotation

Manual Annotation is not an Analysis. Creating an annotation column, choosing a
code, and saving a Codebook are ordinary Data Block Edits.

The annotation column, the correction column, and an Example Data Block's
annotation column are text or category columns; the Codebook's code column is
text. A new annotation or correction column is an empty category column, an
`Enum` with no values. A category column keeps its order: a write changes its
values only when a label is new to it. Then every Codebook code the column
lacks joins it after the nearest code above it in the Codebook (the first codes
go before the Codebook code that follows them, or before values that are not
codes), and a written label that is not a code goes last. A column with no
values yet therefore takes the Codebook's order, and reordering the Codebook never
reorders a column. Manual labels, corrections, Run All, and writing a stopped
run's saved labels all follow this one rule (`annotation_category_order`). A
blank label cannot be a category and leaves the cell empty. An unordered
category column accepts any label and has no order to keep. The temporary label
Data Block of a run on a category column carries the Codebook's order as its
own category.

Manual Annotation's
**Compare To** selection is shared with Preview and Review for the same Data
Block. Compare To and Show metadata are disjoint roles, and the active
correction column is eligible for neither: a column has one place in the table,
and a correction is shown open and editable while a comparison starts masked.
Compare To lists the correction column disabled, so it is not taken for
missing; Show metadata leaves it out. A selected comparison is masked
when each table mounts: its reliability query, score, matrix, and row filter
are available immediately, while its per-row values and difference tint appear
only after it is explicitly revealed from its header. Only
string and categorical columns are comparison targets. Percent Agreement,
Cohen's Kappa, and nominal Krippendorff's Alpha are available; Cohen's Kappa is
the default. When the codebook is an Ordered scale, Kappa is weighted
(quadratic weights) and Alpha uses the ordinal distance between levels. A code
outside the scale counts as far from every other code as the two most distant
levels are from each other. Percent Agreement still counts exact matches. The selections and metric are device-local presentation state
keyed by source Data Block and shared across all three modes; reveal and filter
state are mount-local. Revealed Manual comparisons cover the whole current Data
Block. After a manual label is saved, the frontend adjusts the affected
aggregate pairs and recalculates the selected score without rescanning the Data
Block; failed saves do not change the comparison. Changes made through another
surface are reconciled when the comparison resource next refetches.

AI Annotation Preview is a Preview-scoped Analysis. Each requested page is
fresh inference over the retained snapshot. Predictions are never written
automatically. Reviewer corrections are explicit `set_cell` Data Block Edits
to the correction column currently selected by the Tab. The immutable request
retains the selection captured at submission for provenance, but never
overwrites newer Tab state. Selecting **None**, choosing the selected column
again, the x beside its name, or **Clear Results** clears
the live selection without deleting the column or its values. Preview renders
the prediction and selected editable correction as separate columns with an
intervening arrow. Preview comparisons reuse the same header-level presentation
as Review, but count only the fresh predictions and selected comparison-column
values on the current Preview page after reveal. Selected comparison columns
appear masked and read-only after the optional correction column. Revealing a
header shows its values and the selected reliability measure with its
conventional `%`, `κ`, or `α` sign, and exposes the exact current-page
confusion-matrix counts on hover or focus.

An optional Example Data Block supplies a pool of reviewed text-label pairs.
The immutable request owns a maximum per exact, case-sensitive label, a first,
last, or seeded-random method, and the seed. Preparation trims and removes blank
pairs, keeps label groups in first-seen order even when a label is absent from
the Codebook, and concatenates each selected group. Preview deterministically
reconstructs the same subset from its retained snapshot for every page query.

Annotation Run All is an independent Run-All-scoped Analysis. It processes the
complete snapshot and writes the selected annotation column in place. The
correction column never changes Run All predictions. **Reprocess all rows**
replaces the annotation column and is the default; **Fill missing only** sends
only blank annotation rows and preserves every existing label. Each text of a
provider batch is sent with a number from 1 (`{"id": 1, "text": "..."}`), and
each entry of the answer repeats the number of its text before the label
(`{"results": [{"id": 1, "label": "..."}]}`, issue 579): matched by position
alone, a model now and then gave a text the label of the one beside it. A
provider batch accepts only a complete answer whose numbers are those of its
texts, each once; entries in another order are put back in order. An answer
to several texts with no numbers at all is refused like any other unreadable
answer (read by position it could misplace a label unseen); only the answer to
a single text needs no number. A number that is there but unusable (a word, a
fraction, null) is refused too, and an entry with no label at all is refused,
not read as "not coded". Invalid responses
are retried, then recursively split so a degenerate large reply does not discard
otherwise valid rows. A terminal provider batch contributes null labels while
successful batches are still committed, keeping every output row aligned.
The durable Result records attempted rows, failed terminal batches, and failed
rows so partial completion remains explicit after the commit.
Run All prepares the request's example subset once before batching and reuses
it unchanged for every provider batch, retry, and recursive split.
Submitting it replaces the current Annotation Preview or Run All immediately;
a later Run All likewise replaces the earlier Run All.

**AI explanation** (request field `notes`: `"unclear"`, `"all"` or absent;
left out of the stored request when absent, and a stored `true` from before
the three choices reads as `"unclear"`) asks the model for a note of at most
20 words. It is chosen beside the Manual / AI switch (None, Unclear cases,
All), is not an advanced setting, and is kept per Tab. With `"unclear"` the
model writes a note with each label another careful coder could reasonably
have chosen differently (two or more codes fit, none fits well, the text is
too short or vague, irony or a condition, a kind of text the definitions don't
mention; when unsure it writes the note). With `"all"` it writes one with
every label, which may be as short as "Self-explanatory." for a plain text; the
schema then wants a string, but a missing note fails no row. In code and in
the answer the explanation is called a note. The rules and the answer shape
(`{"results": [{"id": 1, "note": null, "label": "..."}]}`, note before the
label so the label follows it) go in the system prompt, not in the Codebook; an adapter that
sends a JSON schema sends the matching one. With `"unclear"` a note is null for a clear label.
A malformed note is dropped without failing the batch, and one over 40 words
is cut. Preview returns notes on the page's label entries and keeps them with
the Tab's Preview labels; it writes nothing. Run All writes them to the text
column `<annotation column>___explanation` (three underscores, so a dataset's
own `<column>_explanation` is not taken for it), added right after the annotation
column when missing; a column of that name that is not text, or that is the
Run's text or correction column, makes the Run fail before any request, and a
Run without notes leaves such a column alone. The answer's room for notes
follows the texts in the request (64 tokens each, up to twice the usual room),
so a small context window keeps its room for texts. A note belongs to the label beside it: every row a
Run writes a label to gets its note cell written too (the note or null), so a
Run without notes empties the notes of the rows it labels and reports
`note_column` and `cleared_note_count` in its Result; a Run with notes reports
`note_column` and `note_count`. Failed rows keep label and note. The labels
kept during a Run and the *annotation in progress* Data Block carry the notes,
and writing an interrupted Run's labels follows the same rule. Those labels
are matched to rows by text; for a Run of rows without a label only, a row
takes one only when its own cell is empty (issue 583), as long as the Run is
still in the Project to say so. A manual label
edit sends `clear_column` so that row's note goes in the same Data Block Edit;
assigning the existing value changes nothing. An edit in a correction column
that has a notes column of its own (it was once a Run's annotation column)
clears that note in the same way; a column the table reads as its texts,
annotation or correction is never sent as `clear_column`. The notes column is never
offered as a correction or Compare To column.

The Manual, Preview and Review tables show an explanation with its text, not
as a column: an info icon at the end of the text (tooltip on hover or focus),
and a button in the text column's header that shows every explanation under
its text (one choice per Tab, `annotationExplanationsShown`). Manual and Review
read the annotation column's own explanations column, whoever made it (any
text column of that name), and no longer offer it under Show metadata; a row
whose label was just changed by hand shows none. Preview shows its own unsaved
explanations. The row viewer lists the explanation as "AI explanation".

Annotation Review shows the document and read-only completed annotation, plus
the selected editable correction column, with other columns available through
the metadata selector. Manual exposes the same correction selector while also
keeping the annotation editable. Preview and Review can use the selected
correction as the Example Data Block; Manual intentionally omits that shortcut.
The shared table footer provides rows-per-page selection and direct numbered pagination.
**Compare To** accepts one or more other columns and adds them as read-only
table columns after the optional correction column in Manual and Run All
Review. Each selected column starts masked; its header can reveal the values,
selected reliability score, exact confusion-matrix counts, difference tint,
and row filter. The annotation column header carries the same filter menu. A
filter holds two independent conditions, a difference toggle and an existence
choice (has value or empty), combined with AND; on the annotation column the
difference means "differs from at least one selected comparison column". At most
one column in a table carries a filter, filters work while the column is masked,
and deselecting the filtered column clears that mount-local filter. Filtered
pages and counts are evaluated by Workspace SQL before server pagination. The
metric is shared with Manual and Preview. Selected-column counts and scores
cover the complete current Data Block rather than only the visible Review page.

A cell holds a valid label only when its trimmed text exactly matches a Codebook
class. Null, blank, and non-Codebook values are empty for every comparison
purpose: they never count as differences, are excluded from reliability counts,
and match the empty existence condition. Without a Codebook only the blank rule
applies. Manual, Preview, and Review share one device-local table height per Tab,
bounded between the default height and three quarters of the viewport.

## Concordance And Quotation

Concordance and Quotation Preview use Preview-scoped Analyses. Each requested
page is computed from the retained immutable snapshot.
Quotation's stored Result is only a durable ready marker. Its document pages
are on-demand Arrow projections and are never persisted as table artifacts.

Quotation Run All is one Run-All-scoped Analysis with one immutable nested
document Result. Concordance Run All is a thin Run-All-scoped Analysis Group
with one Supporting Sub-Analysis and nested document Result per selected
source. Supporting work executes independently, but the group succeeds only
after every source Result is durable.

Review reads explicit projections of those Results. A
matching document is one stored row and owns a nested list of Concordance
Matches or quotation extracts. `CONC_dispersion` is derived by the frontend and
is never stored as a backend column. Concordance Table View reads matches;
Dispersion View filters and pages documents. Quotation retains its existing
document or match Review projections.

Each new Concordance Run All source Result records the total source documents,
matching documents, and Concordance Matches. Review presents one source-specific
summary in the footer of its result shell in both Table View and Dispersion View;
these totals do not change with pagination or Review filters. Combined View
retains separate source summaries rather than aggregating them. Older retained
Results without the source total are invalid in the current schema and are
isolated rather than interpreted through an older-shape fallback.

Each Concordance Match records L1 (`CONC_l1`), the token immediately left of the
match, and R1 (`CONC_r1`), the token immediately right of it, together with their
whole-Result frequencies. Text-mode requests may ignore punctuation for context
selection: tokens containing no Unicode alphanumeric characters do not consume
the left/right limits or become L1/R1, while contexts and extraction retain the
original source punctuation and whitespace. This option does not alter literal
or regular-expression match selection. Tokens mode retains its tokenizer-owned
punctuation filtering. Separated Preview sorts only selected source metadata;
generated scalar headers point readers to Run All. Separated Review may sort the
materialized match projection by public scalar Result fields using direct,
case-sensitive Polars ordering. The table intentionally leaves the document and
full left/right context headers plain, while combined tables remain unsorted.
Equal values in an explicit Review sort have no secondary ordering contract.

**Add to Workspace** submits a typed Supporting Analysis under the successful
Run All parent. Concordance Match Data Block Creation emits selected flat match
columns. Concordance Document Data Block Creation emits the required document
and newline-joined `CONC_extraction` plus optional metadata after applying the
Review term/bin filter. Trends Data Block Creation emits selected original
source columns after applying selected period indices, or all periods when no
period is selected, and excluding hidden group indices. It reads the successful
parent's private publication artifact, so later source edits cannot change the
derived result. A frontend Uncased legend may combine exact groups for display,
but hiding that entry expands back to every member `group_index` in the
Supporting Analysis request. Checked sources, including empty ones, are committed atomically.
Every created Data Block starts without a persisted color and therefore renders
with the default grey instead of inheriting its source Data Block's analysis
color. Run All itself never changes the Workspace graph.

## Other Analysis Kinds

Token Frequency, Trends, Topic Modelling, and other full-table functions submit
Run-All-scoped Analyses directly. Trends and Topic Modelling Data Block Creation
remain ordinary Supporting Analyses. Trends creates one filtered original-row
Data Block; Topic Modelling may create multiple ordered output Data Blocks.

A Trends request may name a reference Data Block, usually the one the analysed
Data Block was made from, with an optional text column and tokeniser model.
The reference is a snapshot input of the Analysis. Its rows per period, and
the words of the text column counted with the tokeniser, are grouped by the
period and by the group columns the reference shares; group columns it lacks
are recorded as ignored and their groups share the period's total. With a
reference the Result holds every period of either Data Block for every group,
so a period with reference text but no rows is a zero, and the publication
artifact still holds only the analysed rows. Submission refuses a reference
without the time column or with one of another kind; execution refuses one
with no rows in a period and group where the analysed Data Block has some, or
with fewer words there than the analysed rows. The rates themselves (per
million words, share of reference rows) and the composition share are display
scales computed by the client from the stored counts. The client sends a
reference only from a Tab in Advanced mode: the reference is one of Trends'
advanced settings, and a Tab in Basic mode sends the default for every
advanced setting, whatever its hidden draft holds.

A Topic Modelling Analysis request owns one embedding model, segmentation
method, maximum token count, and HDBSCAN minimum cluster size for all selected
Data Blocks. The maximum token count cannot exceed the embedding model's limit
(256 for the English model, 128 for the multilingual one). Minimum
cluster size defaults to 10 and must be at least 2. The successful Result
records the total Topic Segment count. Automatic, Line, and Sentence modes
produce non-overlapping source spans; oversized semantic units are subdivided
without discarding their tail.

A request with no maximum token count asks for Auto, the default
([ADR 0033](../adr/0033-topic-max-tokens-auto-is-decided-by-the-run.md)). The
run decides the size, not the client: before segmenting, it counts the tokens
of every unit the segmentation method keeps whole, in every text it reads,
without splitting any, and takes the smallest of 32, 64, 128 and 256 within
the model's limit that keeps at least 9 in 10 of those units whole. It then
segments once at that size, and the Result records the size the run used,
whether set or chosen. The client's estimate from the first 200 texts of each
selected Data Block only labels the control before a run and supports the
suggestion shown for a size set by hand.

Every segmentation method then uses the same embedding, reduction, clustering,
c-TF-IDF, and Result-construction pipeline. HDBSCAN uses the request's minimum
cluster size and treats each Topic Segment as one equal observation. Its
real Topics become the maximum-resolution leaves of a deterministic cosine
average-linkage tree over original Topic embeddings; outlier `-1` is never
merged. Document Topic Coverage is a separate rollup: each segment contributes
the Unicode-character length of its owned source span. Outlier coverage remains
in the normalization denominator and competes normally for dominance, with
smaller Topic IDs breaking ties. Bubble sizes are
integer row-membership counts: a positive real Topic counts when its share is
among the row's Top N real-topic shares. Zero shares and outlier `-1` are
excluded, while every cutoff tie is included, so totals across bubbles may
exceed the number of source rows.

A request also says what happens to the Topic Segments HDBSCAN leaves out
(`ungrouped_passages`): they stay Ungrouped (`keep`, the default), join the
Topic whose centre they are most similar to when they are at least as similar
as that Topic's own least similar segment (`fit`), or always join the nearest
Topic (`nearest`). Joining is decided once, after clustering and against the
natural Topics, and each joined segment is stored with a mark. A Topic stays
defined by the segments clustering put in it
([ADR 0034](../adr/0034-topics-are-defined-by-their-grouped-passages.md)): its
Representative Words, its centre, its map position and the merge tree come
from those segments only, so the same run with and without joining has the
same natural and merged Topics. A joined segment counts towards its Topic's
Document Topic Coverage and bubble size like any other, and the Result records
how many segments joined and how many stayed Ungrouped.

If fewer than `max(3, min_cluster_size)` Topic Segments are available, or
HDBSCAN finds only noise, the Result has no real Topics or projection Artifact.
Otherwise Topic Results retain 100 Representative Words per Topic in c-TF-IDF order,
each with its model-segment occurrence count. Result queries may cut the stored
tree from the natural real-Topic count down to one and recompute all derived
Topic JSON without changing the Analysis. Each Result advertises a Top-topics-
per-row range of 1 through K and defaults to `min(2, K)`; empty Results use 0.
Canonical real Topic IDs are contiguous and ordered by smallest descendant
leaf ID. Public and persisted Results contain required product data only;
execution engine, timing, backend, and seed diagnostics are structured logs.

Token Frequency and Topic Modelling Tabs may own one normalized stopword list;
Topic Modelling Tabs also own a 3-100 Words-per-topic cap initialized to 15 and
a nullable successful-Analysis projection selection containing cluster count
and Top topics per document. Only explicit Tab PATCH operations change these
settings. Analysis lifecycle operations and Clear Results preserve the first
two; removing or superseding the selected Topic Analysis clears its projection
selection.

## Persistence

Closing and reopening a Workspace restores Tabs, terminal Analysis forests,
immutable requests, stored Results, Artifacts, and retained query inputs.
Native data schema version 1 owns only the Workspace and Data Block contract.
Each top-level Analysis kind independently owns version 1 of its complete Tab,
request, lifecycle, Result, Artifact, and supporting-record contract. Supporting
request kinds inherit their top-level owner's version. A shared lifecycle
envelope change increments all six Analysis-kind versions without incrementing
the data version.

An unsupported Analysis-kind version makes that Tab or Analysis and its
dependent subtree unavailable while leaving compatible branches and Data Block
queries usable. Its native bytes remain opaque and are preserved across
unrelated commits. Portable archive data format version 1 accepts newer
Analysis-kind versions but deliberately omits their payloads, namespaced files,
and descendants. Native schema 23 has no special reader or classification and
fails the ordinary snapshot load path; archive format 22 is rejected without
runtime migration. Browser-local active Tab selection and Active Analysis Drafts
remain outside both storage forms.

## User File Import

A User File Import is retained under one user's `users/<user-id>/imports/`
area as one strict atomic JSON record. It represents publication of either a
complete sample collection or one Data Portal collection into User Files. Its
persisted request contains no provider credential.

A Data Portal submission may carry a write-only token for the initial provider
operation. The service resolves it before retaining the import and passes it
only through the private execution context.

User File Imports have their own service, scheduler, capacity, execution
handles, cancellation, persistence, and cleanup. They do not belong to a
Workspace and cannot create or mutate an Analysis. Deleting a terminal import
deletes only its history record, not published User Files.

## Event Refresh

Both resource types publish changes and live Progress through the authenticated
`/api/events` stream. Events are refresh signals, not a second state store.
Reconnects refetch resources, and slow subscribers receive `resync_required`
rather than historical replay.
