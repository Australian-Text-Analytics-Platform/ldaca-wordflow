<!-- markdownlint-disable MD033 -->

<h2 id="info-data-loader-overview">About the Data Loader</h2>

The Data Loader is where you start. Use its Files, Samples and LDaCA tabs to add data to the open project. You can also import sample datasets to try out the tools, or connect to the LDaCA repository to bring in existing collections.


## Import files

On desktop and web, choose files or drop them onto Data Loader or the exposed
graph. Ordinary files import immediately; collections and workbooks let you
review selected files and sheets first. Each file or worksheet completes
independently. Partial failures remain inspectable in Data Loader and Tasks.
PDFs require session confirmation before uploading to PaddleOCR servers in China.
PDF imports appear in Tasks with their filename or PDF count. Expand the task to
follow extraction progress or cancel it; completed imports remain in Task history.
Their originals stay embedded in the project, with highlighted pages available
through **Show original PDF** in Row Details.
The **Samples** tab shows datasets in nested folders. Folder checkboxes select all
descendant files and show a minus sign for partial selection. A quote button opens
a folder's README in a dialog. **Import selected** downloads the datasets and
stores Tables inside the project for offline use. Samples accept the same formats
as Files, including Excel, text, PDFs and ZIP collections; content selection and
PDF confirmation follow the same workflow. Downloads and READMEs use one fixed
repository revision. Independent successes survive failed transfers or imports.
Local files and **LDaCA** imports store their data inside the project.
Switching sources preserves unfinished choices. Import progress and cancellation
remain in Tasks, and new Data Blocks do not automatically open a preview.

The web version uploads selected files automatically before import. Its Files tab
uses the same chooser/drop area and recent-files layout as desktop. Use the
existing **Project & Data** button for the full server library. Uploading inside
that manager stores files without importing them. Filename conflicts in Data
Loader ask for a different name; failed transfers do not discard completed
independent imports or publish incomplete combined text.

### Imported data

Local files preserve their data in a hidden raw Table and show an editable View
in the graph. LDaCA imports preserve transcript tables and source metadata in
hidden sources, with a joined View. Use **Show Dependencies** to inspect them. Column transformations change the View and can
use SQL-layer Undo. **Materialise** in the Data Block menu stores its current
results as a Table. Further column changes modify that Table directly and have
no Undo. The original imported data remains stored separately. New sample Data Blocks are Tables and already contain their data. Existing sample
Views stay online until materialised.
