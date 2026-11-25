<!-- markdownlint-disable MD033 MD041 -->

[← Back to tutorial index](./index.md)

<h1 id="help-data-loader-section">Data Loader</h1>

Add data to the current project through **Files**, **Samples** or **LDaCA**.
Each source stays inside the main pane, with the graph and Tasks available beside
it. Switching sources or visiting Preprocessing preserves your unfinished choices.
Reloading discards these drafts.

New and Open in the native File menu create independent project windows; the
filename is the project name. See [project files](./ui.md#help-ui-project-files)
for saving and closing.

<h2 id="help-data-loader-files-section">Files</h2>

<h3 id="help-data-loader-upload-button">Choose or drop files</h3>

Files opens by default. Drop files or folders onto Data Loader or the exposed
graph, or click **Drop data files or folders here, or click to select**. On macOS, the system picker lets you select files and folders together.
On other desktops and browsers with directory support, choose **Select files…** or
**Select folders…** from the compact menu to open the system picker. Supported
table formats are CSV/TSV, JSON/JSONL/NDJSON, Parquet, Avro, Arrow/IPC/Feather and
XLSX/XLS/XLSM/XLSB/ODS. PDFs are also supported. Text extensions are TXT, TEXT, MD, RST and LOG. ZIPs and
folders can contain texts, PDFs and tables. The Rust browser preview accepts
absolute paths on its host.

**Recent files** shows filenames, parent folders, file-type icons and current file
sizes. Click one to import it again, or drag it onto Data Loader or the graph.
Desktop entries refer to original paths; web entries refer to uploaded server files.
The referenced file must still exist; an unreadable or missing file shows **Size
unavailable**. Recent files update after a successful import.

<h3 id="help-data-loader-add-button">Import into the project</h3>

Each table file creates a Data Block named after the file. If that name already exists,
a numeric suffix is added. Rename the Data Block or remove unwanted columns
after import using its menu and Data Viewer. Ordinary files and text-only folders
import immediately. Mixed folders/ZIPs and multi-sheet workbooks show content
choices, with all files and sheets initially selected. Workbook outputs use
`file_sheet` names; sheet choices appear only when a workbook has multiple sheets.

Texts combine into one Data Block, with one whole file per row and columns
`file_path`, `base_name`, `extension` and `document`. Rows follow relative-path
order. Hidden paths, `__MACOSX` and links are ignored. Nested ZIPs and unsupported
files are skipped and reported. Invalid UTF-8 text is also skipped and reported.
Overlapping selections import each file once. Each file or worksheet commits
independently. A failed output leaves other completed Data Blocks available.
Texts combined into one Data Block and LDaCA collections remain single outputs.

Follow progress or cancel in **Tasks**. You can import more files or switch sources
while an import runs. Data Loader and Tasks show partial completion with an
inspectable list of failed, skipped and not-started items. Use **Retry failed outputs** where available, or select failed inputs
again; retrying the complete selection also repeats successful outputs.

### PDF documents

Before the first PDF import in a tab or window session, confirm that PDFs will
be uploaded to PaddleOCR servers in China for text and layout extraction.
**Cancel** prevents submission. Each PDF produces one Data Block with one row
per layout block, including images, empty content and table markup. The shared
service allowance may prevent further PDF submissions for the day; other formats
can still import. Cancelling locally may leave an accepted remote job running.

PDF Data Blocks expose block ID, type (`block_label`), reading order
(`block_order`), group ID and physical page as ordinary columns for analysis.
The `location` column keeps the embedded-file link and region coordinates used
by the original viewer. Reading order and group ID stay empty when PaddleOCR
does not supply them. Rows follow the provider's returned sequence.
Page numbers start at one; provider block IDs can repeat on different pages.

Original PDFs are embedded in the project. Click a row, then **Show original PDF**
in Row Details to see its physical page and extracted region beside the text.
Use page navigation, zoom, **Fit to width**, and the existing previous/next-row
controls. Incompatible OCR geometry is shown without a highlight. Save As and
project exports retain referenced originals; ordinary CSV/Excel exports contain rows.
Removing the last stored provenance owner removes its embedded original. Hidden
raw Tables can remain owners after a visible View is deleted.

In the browser, choosing or dropping files uploads them and imports them through
the same flow. Existing server files appear in **Recent files** after import.
Use the existing **Project & Data** button in the corner for the full library,
folders, Move, Delete and ZIP download. Uploading inside that manager stores files
without importing them; use its Import actions when ready.

Data Loader asks for a different name when an uploaded file or folder already
exists. **Cancel** skips that selection while other independent files continue.
In the browser, choosing more than 1,000 files in Data Loader or uploading them
to the Data files library prompts for confirmation. Compress the files into one
ZIP to transfer them together, or choose **Upload anyway** to transfer them
individually. **Cancel** leaves the selection unuploaded.

A failed upload publishes no partial Data Block. If it belongs to combined text,
none of that combined output is published. Retry the failed transfer to complete
that output without repeating completed independent imports.
Upload cards show byte progress, then **Finishing…** until acknowledgement. They
remain available when leaving Data Loader. A late cancellation may leave the
uploaded file on the server: use **Refresh destination** to check, or **Dismiss**
to remove its explanatory card. Upload errors are browser-owned; accepted imports
and their reports remain in **Tasks** while their runtime stays open.

Local data is stored inside the project. Imports preserve an internal raw Table
and show a View over it. You can move or remove the original file afterward.
To edit stored cells, choose **Materialise**, then **More → Edit Table**.
New Data Blocks appear in the graph and sidebar without changing selection or
opening the Data Viewer. Use **Preview data** or select a sidebar row to inspect them.

<h2 id="help-data-loader-import-sample-button">Samples</h2>

Open **Samples** and expand folders to browse datasets. A folder checkbox selects
or clears all files beneath it; a dash indicates a partial selection. Use the
quote button beside a folder to read its README without changing your selection.
Choose **Import selected** to download the selected datasets.

Samples support the same formats as Files, including CSV, Parquet, Excel, text,
PDFs and ZIP collections. Workbooks and collections let you choose contents first;
PDFs use the same session confirmation before cloud extraction. Completed outputs
survive independent failures. Follow downloads and imports in **Tasks**, and use
**Retry failed outputs** to repeat only unpublished outputs.

Every new sample Data Block is a stored Table inside the project, available
offline after import. Downloads and documentation use the same fixed repository
revision. Existing sample Views keep their original online behavior.

<h2 id="help-data-loader-import-ldaca-button">LDaCA</h2>

Open **LDaCA** to browse five collections at a time. Use the numbered pages or
**Previous** and **Next** below the collection cards to change pages. If a page fails, retry it or return
to an earlier page. Search checks both keywords and collection IDs automatically
and combines matching results. The file-type filter narrows those results.
Expand **Access token** to enter an **LDaCA access token**, then choose
**Search** again to update results. Clear the search and choose **Search** to
refresh the current catalogue page or return to browsing.
**This window** keeps the token until you close or reload the window. Choose
**Save for this user** and **Save token** to use it again in later sessions.
Wordflow stores the saved value in your private user configuration, outside
projects. You can remove the saved token from the same controls.

Select a collection card to open its confirmation dialog, then choose **Import
collection** to start. The dialog calculates the total file size from portal
metadata without downloading files. Missing sizes appear as an incomplete estimate
or unavailable; the actual import may use fewer files, and database storage can
differ. Choose **Cancel** or press Escape to return without importing.
Cards highlight on hover and can also be activated with Enter or Space. Collections import accessible text with its source
metadata. Restricted cards require an access token before import. Collections
without accessible text cannot be imported. **Details**
exposes the complete description and identifier. The external-link icon opens
the source portal separately, where you can review its licence and access terms.
A string column named `text`, `Speech`, `utterance` or `transcript` is selected
automatically as the document column when available. If several of these headers
exist, a combined document column is added while retaining the source columns.
Member crates import together atomically. Each item's **mainText** is preferred,
then **indexableText**, then plain-text fallback. Transcript CSVs import one row
per utterance. Original transcript columns and source metadata are stored in
hidden Tables; the visible View joins them with readable metadata names and
available speaker details. Use **Show Dependencies** to inspect the sources.
Multiple speakers do not duplicate utterances. Radio Talkback preserves omitted
trailing event cells as NULL. Malformed CSVs fail the entire
import; no partial Data Blocks remain. Invalid text encoding is replaced,
with affected files reported and their rows retained. Search results remain
available afterward; failures retain their diagnostic and **Retry**.

All imports appear in **Tasks**, which owns progress and cancellation. During
LDaCA downloads, the task shows completed/total files and downloaded/total bytes
without expanding the task. If file sizes are missing, it shows downloaded bytes
and “total size unknown”. For collections with separate members, these counts
refer to the current member. The download progress bar tracks completed files;
conversion and database import continue after downloads finish. You can
switch sources or leave Data Loader while accepted work continues. Cancelling
before commit leaves no partially imported Data Blocks.

<h2 id="help-data-loader-troubleshooting">Troubleshooting</h2>

- If a file cannot load, verify its format and review the expandable error.
- If sample collections cannot load, use **Retry**. Failed LDaCA searches can be
  submitted again after checking the query or token.
- If an online View cannot be queried, check its source and connection. Its
  graph card remains available even if row inspection fails.
- If importing is blocked by a table editor, finish that editor with Save or Cancel.

## Practice

1. Choose a CSV and wait for its Data Block to appear in the graph.
2. Open its preview and inspect another page.
3. Save the Untitled project as a `.wfpj` file.
4. Reopen the project in Wordflow without the original CSV.

[← Back to tutorial index](./index.md)
