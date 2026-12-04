<!-- markdownlint-disable MD033 MD041 -->

[← Back to tutorial index](./index.md)
<h1 id="help-annotation-section">Annotation tutorial</h1>

Annotation assigns a single Codebook label to each document. **Manual** and **AI**
share the source and Codebook controls in each numbered tab. Labels belong to the
source Table; a saved AI result is a report of its Run.

Annotation setup keeps source, annotation output and Codebook mappings visible. Open its **Advanced** section to choose or create a correction column. AI Annotation has its own **Advanced** section for inference tuning and Examples; with Advanced off, Preview and Run use backend inference defaults and no examples. Reopen Advanced to recover your draft.

<h2 id="help-annotation-setup">Set up the source and Codebook</h2>

1. Add one Data Block and choose its document column.
2. Choose an annotation destination, or create a string column. AI Preview does
   not require a destination. To write labels into a View, explicitly choose
   **Materialise in place** first.
3. Add or drop one Data Block into the **Codebook** input card, then choose its
   code and description columns. Remove the card to use no Codebook. **Create Codebook**
   creates an empty Table; **Edit Codebook** opens staged editing. Views can be
   used as read-only Codebooks.
4. Optionally choose a separate correction column to retain reviewed decisions.

Codebook codes are trimmed, nonblank and unique ignoring case. There is no
application cap on the number of codes or code/description lengths. **Edit Codebook**
flags repeated codes, conflicting descriptions and descriptions shared by distinct
codes across all pages, including unsaved changes. Shared descriptions are advisory.
Existing invalid source labels remain visible until deliberately changed.

<h2 id="help-annotation-code-designer">AI Code Designer</h2>

Open **Edit Codebook** from either Manual or AI Annotation and expand **AI Code
Designer**. Write a research brief, choose up to 2–10 substantive classes, and
select a connection and model. The draft includes one additional catch-all
code. The brief and excerpts from the selected document column go to the chosen
model. Review the draft before using it.

**Advanced** controls the sample size, seed, supported thinking settings and
designer prompt. The seed makes a sample of distinct nonblank texts repeatable
for the same source. Each excerpt fits a budget of 150 words or about 300
Chinese or Japanese characters. Mixed-language excerpts count both toward that
budget. Briefs written mostly in Chinese or Japanese use a 500-character limit.
Other briefs use a 250-word limit. Use **Restore default prompt** to reset the
prompt or **Stop** to cancel generation.

Choose **Use draft** to stage the codes in the editor and confirm if codes
already exist. Replacement can remove surplus code rows. Other values in
reused rows are retained. Edit as needed and select **Save** to write the
Codebook. Closing with unsaved changes lets you save, discard, or stay in the editor.

<h2 id="help-annotation-table-toolbar">The table toolbar</h2>

Use **Compare To** to choose reference labels, **Metadata** to choose visible
columns, and **Row filter** to narrow the review by label presence or disagreement.
In AI review, **Edit corrections** opens a staged editor. **Use as Example**
uses reviewed labels in the next request. Use the download menu to export rows.

If the annotation column is a categorical column created with **Category order**
in Data Editor, you can select **Quadratic-weighted Kappa** or **Ordinal Alpha**.
These use the declared level order. The default comparison uses nominal scores.
Rows with missing labels are excluded from paired statistics. An AI prediction
with no applicable level has a missing label. Provider failures are reported
separately.

<h2 id="help-annotation-manual">Manual workflow</h2>

Choose **Start** to open an editing session. Change labels and corrections using
the current Codebook. **None** writes SQL NULL. Changes remain staged across
pages: **Save** commits them together, while **Cancel** discards them. **Close**
ends the session; if changes are pending, choose **Save**, **Discard** or **Stay**.
A failed Save keeps the draft open.

The source Table is protected while editing, including against rename, deletion
and schema changes. Reads and unrelated Table operations remain available.
Independent Tables can be edited separately. SQL Console is read-only while an
editing operation is active. If a Codebook changes, choices update; a staged
label removed from the Codebook is flagged and must be corrected before Save.

Use **Compare To** to add another coder/model column. Comparisons start masked
so labels do not influence your own decisions. **Reveal** shows values;
**Mask** hides them again. The header score opens a confusion matrix on hover or
keyboard focus, including the number of included and excluded rows. Choose
Cohen's κ (default), nominal Krippendorff's α or Percent Agreement. Score details name columns with excluded
labels and distinguish those values from empty cells. A label outside the allowed
codes stays visible and can be corrected in the current session.
Open a score to download its confusion matrix as SVG, PNG, or JPEG. The image
includes the method, score, and row counts. Masked comparison labels stay masked
in the image. Preview images and filenames identify the current-page scope.

**Row filter** selects one annotation/comparison column and combines valid-label
presence with **Different valid labels**. Blank or invalid labels never contribute
to differences or agreement. Choosing **Blank or invalid label** disables the
difference condition. **Clear filter** returns all rows. Filters and metrics
apply to the complete Table before pagination and include unsaved patches, marked
**Includes unsaved changes**. Preview has no row filters.

Validity uses exact-case Codebook labels after trimming: `Promise` and `promise`
are different. For an annotation column with **Category order**, a label must
also match a declared level. String columns without a Codebook accept nonblank
labels. Comparison and
metadata roles are disjoint, and document/annotation/correction columns retain
their dedicated roles. Metadata stays beside the labels in a horizontally
scrollable table. The table defaults to ten rows per page; drag its bottom-right
resize handle to adjust its shared height, bounded by the window. Click row text or whitespace to open read-only Row Details. It includes all source fields, current unsaved label/correction drafts and comparison masks. Previous/Next follows the current filtered and sorted pages without saving edits.

<h2 id="help-annotation-ai">AI workflow</h2>

Choose a named connection and search its discovered models, or enter a model
identifier. **Manage connections** opens **Settings → AI** to add or edit OpenAI, OpenRouter,
Anthropic, Google and Custom OpenAI-compatible endpoints. Custom endpoints may be
local and keyless. Remembered keys use the host operating system's credential
store; **Session only** keeps a key in memory until the host closes. Keys never
enter project files. A missing/unavailable credential store does not silently
save plaintext. A copied project may require selecting a connection on its new
host. Built-in connections cannot be edited or deleted. Custom connections can
be deleted individually after confirmation. In authenticated web deployments,
credentials are stored separately for each account in this browser.

On supported Macs, **Apple Foundation Models (on-device)** is available without
creating a connection or entering a key. It uses the system model locally and
requires macOS 26+, compatible hardware, enabled Apple Intelligence and a ready
model. Its availability message explains unmet requirements. It supports guided
structured labels; it does not fall back to a cloud provider.

Enter an instruction, or press Tab in the empty instruction field to accept the
suggested prompt. **Advanced** contains provider-aware
inference controls and execution limits. Empty temperature and **Provider
default** thinking leave those choices to the provider. Available controls use
the selected provider's effort, thinking level or token budget directly. Unknown
models use provider defaults. A historical shared reasoning setting requires an
explicit new choice before running again. Unsupported explicit
settings fail visibly instead of being silently ignored.

Use **Task context** for optional background about the material or research task.
The context is saved with the Annotation tab. Preview and Run send it with the
instruction, and the saved Run retains the context used for that run.

The optional **Examples** input card accepts one Data Block by adding or dropping
it. Choose its text and reviewed-label columns inside the card; removing the card
returns to zero-shot annotation. Choose Random,
First N or Last N; defaults are up to ten examples per code and seed zero.

Examples outside the current Codebook are excluded and counted. With no valid
examples, inference proceeds without examples. **Use as Example** selects the
current source and correction column. When corrections are staged, use **Save
and use as examples** first.

Default execution uses batches of up to 20 distinct eligible texts and two
retries. When the provider supplies a context limit for the selected model,
Annotation can use smaller batches to leave room for instructions and responses.
Custom connections default to two concurrent requests; other remote connections
default to ten. Choose 1–32; each connection remembers its own setting. New API keys
can stay in **This window** or be saved privately with **Save for this user**. Apple uses
one request at a time. Only document text, your instruction, task context, the Codebook and
selected examples are sent to the selected provider. Unrelated metadata is not
sent. Cloud providers may charge for inference.

<h3 id="help-annotation-preview">Preview, Run and Clear results</h3>

See [Run and review](#help-annotation-run-all) and [Clear results](#help-annotation-results) for saved output.

**Preview** predicts a fresh document page without changing source labels or
saving a request/result. Every explicit page or page-size action captures the
current form and makes fresh predictions. Old predictions clear immediately.
Typing, focus, theme changes and presentation controls do not invoke the model.
Already-labelled nonblank documents are included; **Only rows without annotation** affects
Run alone.

Successful predictions remain visible alongside explicit failed-row states.
Authentication or provider-wide failures fail the request. A failed prediction
is never displayed as a valid None label. Comparisons summarize this page against the live Codebook. Editing the Codebook
can change the scores while the previewed predictions stay the same.

**Edit corrections** opens the shared editor for a writable Table after checking
that the displayed source is still current. A changed source needs a fresh
Preview before editing. Clearing predictions or requesting another page retains
unsaved correction patches. Leaving the tab discards predictions and prompts
for any unsaved edits. A new visit never automatically invokes a provider.

<h3 id="help-annotation-run-all">Run and review</h3>

**Run** captures the current request independently of Preview. The default
**Only rows without annotation** selects NULL, empty or whitespace-only destination
labels. **All rows** explicitly reprocesses every nonblank document; existing saved
All choices are retained. Before writing to a populated destination, Wordflow
shows how many rows the selected mode can affect and warns about existing labels
outside the Codebook. Missing-only mode keeps nonblank labels, including invalid
ones. If the destination or Codebook changes after confirmation, Wordflow asks
you to confirm again. NULL/blank documents are skipped without changing labels.
The progress card and Task Centre show the same task, with cancellation.

Run protects the target Table and sends each distinct eligible exact text once.
Each completed request batch immediately writes its successful labels atomically
to eligible source rows, preserving duplicate rows. Stop, a later failure, a crash,
Clear and tab deletion keep labels already committed. A provider timeout fails the
run without retrying that uncertain request; its original diagnostic remains
visible. An individual invalid prediction preserves that row's old label. A
successful None prediction may clear an eligible label. Run again in missing-only
mode to continue from stored labels without Clear. A completed report includes
**Failed-row diagnostics** for individual failed predictions.

**Results** distinguishes historical processed/preserved/skipped/failed counts
from current source labels. **Captured Codebook and examples** shows the actual
inference context. Review uses the live Codebook and source, including full-Table
comparisons and filters. **Edit corrections** explicitly opens a protected
session. Historical diagnostics are never applied to new row positions.

<h2 id="help-annotation-results">Results, Clear results and restoration</h2>

**Clear results** removes temporary predictions, the saved report and its owned
context/diagnostics. It retains source labels, submitted Run parameters and any
open correction draft. Committed Table-label Undo is not implemented; review
staged edits before Save. Existing View Undo remains separate.

Run and Preview remain explicit and available after a completed or stopped run.
Missing-only Run continues from committed labels; Preview always performs fresh
page inference. A completed Run is independent of navigation.

Reopening restores shared setup from the latest successful Manual Start or
accepted AI Run, plus saved AI inference controls. It never starts editing or
inference automatically. Unsupported saved settings appear in a compatibility
warning above the actions; recognized values still populate the panel. Local
edits are preserved while results load.

Before using labels downstream, inspect examples from every code and review
uncertain or costly errors. Agreement and model predictions support review;
they do not establish that a label is correct.

Search **Metadata** and use **Column order** to drag columns or use arrow buttons or
Alt + ↑ / ↓. Column presentation order is saved independently of sorting.
**Download** exports all matching result rows as CSV, XLSX, JSON or Parquet. Finish
manual drafts with **Save** or **Cancel** first. **Download Preview** exports only
the completed current page with its returned predictions and errors; it makes no
additional provider calls. Document text is optional in downloads.

[← Back to tutorial index](./index.md)
