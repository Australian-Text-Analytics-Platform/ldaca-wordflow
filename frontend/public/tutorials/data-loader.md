<!-- markdownlint-disable MD033 MD041 -->

[← Back to Help home](./index.md)

<h1 id="help-data-loader-section">Data Loader</h1>

The Data Loader is the entry point of the application and must be configured before any analysis can be performed. It comprises three main panels: the active Project panel, the Project manager, and the files and uploads section.

![Data Loader screenshot](tutorials/assets/data_loader.png)

<h2 id="help-data-loader-active-workspace">Active Project overview</h2>

![Active Project screenshot](tutorials/assets/data_loader/active_workspace.png)

The active Project panel displays the currently open Project along with its associated Data Blocks. From here you can rename the Project or update its description; to close it, use **Close** in the Project manager. When no Project is open, this panel shows the option to create a new, empty Project. Your work is saved automatically.

- Verify the correct Project is open before starting any analysis.
- Create or rename a Project as needed.

<h2 id="help-data-loader-create-workspace-name">Project name input</h2>

![Create Project screenshot](tutorials/assets/data_loader/create_workspace.png)

This field is visible only when no Project is currently active. Use it to specify a name for a new empty Project. Choose a descriptive name that reflects the project or dataset (e.g. the project title or dataset identifier). An optional description can also be provided at this stage.

Project names are not unique identifiers: the application allows multiple Projects to share the same name, each stored in a separate directory. Using identical names for different Projects is strongly discouraged, as it can cause confusion when managing or revisiting Projects.

<h2 id="help-data-loader-create-workspace-button">Create Project button</h2>

Clicking this button creates a new Project with the specified name and optional description.

- The newly created Project becomes the active Project immediately.
- **An active Project is required before files can be loaded and analysed.**
- If files are waiting to be added (a note above the name says which), their
  Add window opens as soon as the Project is created.

<h2 id="help-data-loader-rename-workspace-input">Rename Project input</h2>

Use this field to rename the currently active Project. Renaming is useful when the project scope evolves or when you want a more organised Project list. The Project description can also be updated from this field.

<h2 id="help-data-loader-unload-button">Close Project</h2>

Click **Close** beside the open Project in the Project manager (the open Project is always listed first). Closing does not delete anything.

- Use this to switch between Projects, or open another Project directly with its **Open** button.
- A closed Project stays in the Project manager; click **Open** to continue working on it.

<h2 id="help-data-loader-workspace-manager">Project manager overview</h2>

![Project manager screenshot](tutorials/assets/data_loader/workspace_manager.png)

The Project manager lists all saved Projects, enabling you to switch between Projects and maintain an organised inventory.

- Click **Open** to make a Project the active Project. The open Project is listed first and highlighted, with a **Close** button.
- Click the star beside a Project's name to mark it as a favourite. Favourites are listed after the open Project, then the others by most recent change.
- Review the last-modified timestamp and Data Block count to confirm you are opening the intended Project.
- Click **Import Project** to add a Project from a ZIP archive, such as one downloaded from another Wordflow.
- Click **Download** to export the entire Project as a ZIP archive. The archive contains Project metadata and Data Blocks together with compatible Tabs, completed or otherwise terminal Analyses, their durable Results and declared Artifacts, and the immutable query inputs needed to reopen them. Queued and running Analyses are omitted and their exported Tabs are empty. If the Project contains Analysis history written by a newer incompatible version, Wordflow preserves it in the saved Project but omits it and its dependent history from the portable ZIP; a warning reports the omitted Tab and Analysis counts during download or import. Data Blocks and retained query inputs are stored in [Parquet](https://parquet.apache.org/) format (a compressed, column-oriented binary format that preserves data types exactly and is far more compact than CSV). Because Parquet is a well-supported open standard, the downloaded files can also be opened directly in tools such as Python (pandas/polars), R, or DuckDB. The ZIP is saved to your browser's default downloads folder (or your system Downloads folder in the desktop app). You can import the ZIP (**Import Project**) into another instance of the application to resume your work there, for example when sharing a Project with a collaborator or moving between a local installation and a hosted server.
- Click **Delete** to permanently remove a Project that is no longer needed.
- Click the **…** beside a Project's name to read its description.

![A Project's description, opened from the … beside its name](tutorials/assets/data_loader/project_description.png)

<h2 id="help-data-loader-files-section">Files and uploads section</h2>

![Files section screenshot](tutorials/assets/data_loader/files_section.png)

This panel is used to bring data into the application. It supports file and folder uploads, sample data imports, LDaCA imports, and adding files to the active Project as Data Blocks. You can also create subfolder structures, reorganise files via drag-and-drop, and remove files that are no longer needed.

<h2 id="help-data-loader-upload-button">Upload files and folders</h2>

Use **Upload files** to select one or more loose files. Use **Upload folder** to
select one folder and preserve its root and nested structure. You can also drop
loose files, folders, or a mixture of both onto the file list. If folder drop is
not supported in the current browser, use **Upload folder** instead.

Before uploading, Wordflow checks the complete selection for invalid paths,
duplicate destinations, and conflicts with existing User Files. If any path
conflicts, nothing is uploaded and the dialog lists every path to resolve.
Existing folders can be reused, but existing files are never overwritten.

Wordflow does not limit the size of a file. On a shared Wordflow server, your
uploads count toward your storage space, and an upload larger than the space
you have left is refused when it starts. Before uploading more than 50 MB on a
shared server, Wordflow reminds you that the server is for trying Wordflow out:
it is shared with other people and slow with a full corpus of that size. For
large corpora, install the [desktop app](https://sih.tools/wordflow) and work
on your own computer; or choose **Upload anyway** and expect some tools to run
slowly.

Before an upload of more than 1,000 files, in the desktop app too, Wordflow
advises a ZIP. Each file is sent and stored separately, so thousands of files
take a long time (about 26,000 small text files took more than an hour), and
the file list is slow to show them afterwards. Compress the folder into a ZIP
file and upload that: it uploads as one file, and **Add** makes the same Data
Block from it, with one row per text file. The ZIP shows as one file in the
list, so its documents cannot be previewed or added one by one. **Upload
anyway** sends the files as they are.

Each upload appears in the **Tasks** panel as **L - Upload**, with how much has
been sent, the speed, and the time left; for several files it also shows which
file is being sent. It keeps going while you work in other views. **Stop** (in
Tasks) or **Cancel** (in the Data Loader) ends it at once; a file that was only
partly sent is not kept, while files and folders already completed are. If an
upload makes no progress for a minute, it stops and says so: some networks,
such as campus networks, hold large uploads. Reloading or closing the page
ends an upload, so Wordflow asks first. A folder that is receiving an upload
cannot be deleted or moved until the upload finishes or you stop it. Dot-prefixed files and folders and `Thumbs.db`
files are skipped and reported in the completion message. Source folders that
contain no uploadable files are not created.

Supported loadable formats:

- Delimited tables: `.csv`, `.tsv`
- JSON: `.json`, `.jsonl`, `.ndjson`
- Columnar tables: `.parquet`, `.avro`, `.arrow`, `.ipc`, `.feather`
- Spreadsheets: `.xlsx`, `.xls`, `.xlsm`, `.xlsb`, `.ods` (a Data Block from a spreadsheet is named after the file and sheet, such as
  _hansard_Speeches_)
- UTF-8 text: `.txt`, `.text`, `.md`, `.rst`, `.log`
- UTF-8 document archives: `.zip`
- Folders of text documents (use the **+** button on a folder row)

The application stores other uploaded files, but the Data Loader hides them
because they cannot become Data Blocks. Folders remain visible even when they
contain no supported files.

Supported file types can be previewed before being added to the Project as a
Data Block.

A JSON file need not be a table, so its preview has a **Rows from** menu:
choose which list of records becomes the rows. For example, an OCR tool's file
may hold its text blocks under _pages › parsing_res_list_ and the detected
boxes under _pages › layout_det_res › boxes_. Wordflow lists every place that
holds records, with how many rows each gives, and picks the one with the most
text first. Each record becomes a row and its fields become columns:

- A field whose values are all whole numbers, decimals, true/false or text
  keeps that type; a field that mixes them becomes text.
- Lists and objects inside a record are kept as JSON text, such as
  `[1, 2, 3, 4]`; empty values (`null`) stay empty.
- Plain values of the levels above the records are copied onto every row,
  named after their place (_pages.width_), and _pages.number_ says which page
  a row came from. If a record already has a field with that name, the copied
  value's column ends in _(parent)_, so both are kept.

A JSON Lines file (`.jsonl`, `.ndjson`) is read as a list with one record per
line. Unusual characters inside the text, such as the Unicode line separator
some multilingual sources contain, do not end a record.

<span id="help-data-loader-add-folder"></span>
A ZIP archive or a whole folder becomes a document table with one row per text
document. The table records each document's path (relative to the ZIP or
folder), filename stem, extension, and complete text. The rules are the same
for both:

- Only `.txt`, `.text`, `.md`, `.rst` and `.log` files become rows, including
  those in subfolders. Other files, such as PDF, Word, spreadsheets, CSV
  metadata tables, and files with no extension, are skipped.
- Text files must be UTF-8; other encodings are skipped.
- Hidden and system files (`.DS_Store`, `__MACOSX`, `._*`, `.git`) are ignored,
  and links inside a folder are not followed.
- After adding, a message lists the skipped files by extension, for example
  *50 files skipped while loading: pdf - 30, xlsx - 10, docx - 5, csv - 4,
  exe - 1*.
- A folder's text files together must fit within the single-file size limit.

When you add a folder (its **+** button) or a ZIP archive (**Add**), choose
how to load it:

- **Texts as one Data Block** (default) follows the document rules above.

  ![Add Folder dialog in Texts mode, with a preview of the document table](tutorials/assets/data_loader/folder_add_dialog.png)

- **Tables as separate Data Blocks** lists every table file in the folder and
  its subfolders, or inside the ZIP (CSV, TSV, JSON/JSONL, Parquet, Avro,
  Arrow/IPC, and spreadsheets). A spreadsheet with several sheets is listed
  once per sheet, such as _survey.xlsx › Responses_ and _survey.xlsx › Codes_.
  Tick the tables you want, or use **Select all** or **Select none**, and click
  a name to preview it; the preview's heading says which table it shows. Each
  ticked table becomes its own Data Block named after the file (and the sheet,
  for a spreadsheet). No table is ticked at first, and the button shows how
  many Data Blocks will be added. A table that can't be added, such as an
  empty sheet, is left out: after adding the others, a window lists each one
  and why, and stays open until you click **OK**.

  ![Add Folder dialog in Tables mode, with one of two table files ticked](tutorials/assets/data_loader/folder_add_tables.png)

- **JSON records as one Data Block** appears when there are JSON or JSON
  Lines files. Every ticked JSON file is read the same way, from the place
  chosen under **Rows from**, and together they become one Data Block whose
  first column, _file_path_, names the file each row came from. If the
  records have a _file_path_ field of their own, it is kept as
  _file_path (record)_. The place under **Rows from** starts as the one that
  suits the first ticked file, and stays as you set it once you choose one.
  All JSON files are ticked at first. A folder or ZIP holding JSON files and
  no text files
  opens in this mode. A file that isn't valid JSON, isn't saved as UTF-8, or
  has no records at the chosen place is left out, and the others are added.
  Clicking such a file shows, instead of its preview, that it would add no
  rows: untick it, or choose a place under **Rows from** that it has, and
  every ticked file is read there. A window then lists each file left out
  and why, such as _p2.json — Not valid JSON (line 3)_; click **OK** to
  close it. In Tables mode each JSON file becomes its own Data Block, so each
  is read on its own: from the place that suits it, or the one you choose
  under **Rows from** while previewing that file.

A Parquet file can mark a category column as ordered, for example one saved by pandas. Wordflow can't read that order, so the column's values are listed A to Z and a message names the column. Click the column's type in the Data Editor and choose **Category** to set the order.


A ZIP inside a folder, or inside another ZIP, is never opened: the window
names it, and it is listed as skipped in Texts mode. Add the ZIP on its own to
load its contents.

To use a metadata table that sits beside the texts, add the texts in Texts
mode and the CSV in Tables mode (from the same folder or ZIP), then join them
on `base_name`.

<h2 id="help-data-loader-import-sample-button">Import sample data</h2>

Use this option to import curated sample datasets from the Wordflow sample-data repository. These are intended for first-time users to explore the app's capabilities.

Tick one or more datasets and click **Import selected**. Each dataset shows its size and the tools it suits, a quote icon for its citation, and **✓ Imported** once it is in your files. Imported datasets appear under the **sample_data** folder.

All sample data is publicly available and may be freely tested or removed. If sample data is used in a research output, please cite <img alt="citemark" src="references/assets/mark_ref.png" style="display: inline; height: 1em; vertical-align: middle;"> the dataset appropriately.

![Import sample content dialog](tutorials/assets/data_loader/sample_data_dialog.png)

<h2 id="help-data-loader-import-ldaca-button">Import LDaCA collections</h2>

Use this option to import a collection directly from the Language Data Commons
of Australia ([LDaCA Data Portal](https://data.ldaca.edu.au)).

1. Click **Import LDaCA collections**. The dialog lists every top-level
   collection on the portal, with its number of items and its licence. Each
   title links to its portal page.
2. Type in **Filter collections** to narrow the list by name or description.
3. Click **Import** on a collection to bring in its texts.

![Import LDaCA collections dialog](tutorials/assets/data_loader/ldaca_dialog.png)

Some collections are access-controlled. A collection your LDaCA access token
cannot read is marked **Restricted**, with the licence you need to apply for.
For these you can:

- **Import metadata only**: one row per item (for example each interview), with
  its descriptive metadata and speaker details such as gender, birth date,
  and location, but no text. This uses the metadata the portal publishes for
  every item. A collection that publishes no item metadata (marked
  **Collection description only**) offers **Import collection metadata**
  instead, which gives one row describing the collection.
- **Update access token**: opens **Settings**, at **Portal**, where you enter or
  change your token (you can get one by signing in to the LDaCA Data Portal).
  When you save it, the list checks access again, so collections you have been
  granted access to become available to import. Close Settings to return to the
  list.

![A restricted collection, with Import metadata only and Update access token](tutorials/assets/data_loader/ldaca_restricted.png)

With access, the import brings in the text. Many collections keep their text
in their items (for example one transcript per speaker), and each item says
which file holds its text. Wordflow reads that file for every item:

- a plain-text file becomes one row, with the text in the **text** column;
- a table of text, such as a transcript saved as CSV, adds one row per line of
  the table (for example one row per utterance), keeping all its columns as
  text. Choose which column holds the words in each tool.

Every row also carries its item's details in columns starting with **item_**
(for example **item_id** and **item_name**), and **item_file** names the file it
came from. An item with no text keeps one row with its details. Audio and
annotation formats such as ELAN are not read.

Imports run in the background and may take from 30 seconds to a few minutes,
depending on collection size and network speed. The imported collection
appears in the files list under the **LDaCA** folder as a Parquet file (with
"(metadata)" in its name for a metadata-only import). If files do not appear,
click the refresh button in the top-right corner of the panel.

<h2 id="help-data-loader-add-button">Add file to Project</h2>

![Files operations](tutorials/assets/data_loader/file_operations.png)

Once a file is uploaded or imported, its row offers the following actions:

- **Preview** the file contents before adding it to the Project. **Maximise
  preview**, beside the close button, gives the window the whole screen so the
  table shows more rows and columns; **Restore size** brings it back. The Add
  windows have the same button, and Wordflow remembers the size on this device.
- **Add** opens the add panel, where you can check the preview and click
  **Add to Project** to load the file as a Data Block in the active Project.
  A spreadsheet with several sheets opens a list of its sheets instead: tick
  the sheets to add, click a sheet to preview it, and each ticked sheet
  becomes its own Data Block.

  ![Add File dialog with a preview of the first rows](tutorials/assets/data_loader/add_file_dialog.png)

- **Download** the original file to your local machine.
- **Delete** (the trash icon) removes the file from the application.

A folder row has its own **+** button to add the folder's files as Data Blocks
(see [Upload files and folders](#help-data-loader-upload-button)).

**Dragging onto the Project Graph.** You can also drag a file or folder row
onto the Project Graph to add it. Dragging a row does the same as its **Add**
or **+** button. Dragging a ticked row adds the whole selection, the same as
**Add** in the selection bar (see [Organising files](#help-data-loader-file-organisation)).
While you drag, the graph is highlighted with **Drop to add to the Project**.
Where you drop it on the graph does not matter, since the graph places new Data
Blocks itself, and the same Add window opens as for the button. Dropping a row
inside the file list still moves it. Files on your computer need to be uploaded
to the file list first.

**With no Project open**, **Add**, the selection's **Add** and dropping onto
the Project Graph all still work: the files wait. A note above **Create
Project** says what will be added. As soon as you create a Project there, or
open one from the Project list, the Add window opens for those files.
**Cancel** in the note discards them, and nothing is created or added. Adding
something else, or going to another tool, also discards them.

<h2 id="help-data-loader-file-organisation">Organising files</h2>

The files panel supports folder management and drag-and-drop reorganisation so you can keep uploads tidy across Projects.

**Creating folders**

Click the folder icon with a <kbd>+</kbd> (**Add folder inside**) next to any existing folder to create a subfolder inside it, or use the equivalent button at the root level to create a top-level folder. A dialog will prompt you for a name. Folders can be nested to any depth.

**Deleting files and folders**

Click the trash icon next to a file or folder to request its permanent removal. A confirmation dialog identifies the selected item before deletion. Deleting a folder also deletes everything inside it.

**Moving files and folders by drag-and-drop**

Drag any file or folder row and drop it onto a target folder (or onto any file inside a target folder) to move it there; drop it on empty space in the panel to move it to the top level. A folder moves with everything inside it. Valid drop targets are highlighted as you drag. Nothing is moved into the folder it already belongs to, a folder cannot be moved into itself or one of its subfolders, and a move is refused when the target already contains an item with the same name.

**Selecting several items**

Tick the checkbox beside a file or folder (it appears when you hover, and on every row once something is selected) to select it. Shift-click selects everything between two rows, and Ctrl-click (Cmd-click on a Mac) adds or removes one row. **Select all at root** at the top of the panel selects every top-level item, and each open folder shows **Select all in** *folder* while you are selecting.

With items selected, the bar at the top shows how many are selected and offers:

![Two files selected, with the selection bar above the file list](tutorials/assets/data_loader/selection_bar.png)


- **Move to…**: move the whole selection into a folder or the top level. You can also drag any selected row to move them all.
- **Add**: add the selection to the open Project. You can also drag any selected row onto the Project Graph. As when adding a folder, choose **Texts as one Data Block** to make every selected text file, and the text files in any selected folder, one row of one Data Block, or **Tables as separate Data Blocks** to add the selected table files one Data Block each (each sheet of a spreadsheet with several sheets is its own table). Rows record each file's path from the folder that holds the whole selection. To leave a few files out of a folder, tick **Select all in** the folder, untick those files, then choose **Add**.
- **Download**: download the selection as one ZIP. Folders keep their structure, and paths start from the folder that contains the selection, so selecting `speeches` and `one.csv` gives `speeches/…` and `one.csv`.
- **Delete**: delete the selection after a confirmation that counts the files and folders affected. Folders are deleted with everything inside them, and deletion cannot be undone.
- **Clear**: deselect everything (or press Esc).

Press Delete or Backspace to open the delete confirmation for the current selection. To clear out many files uploaded at the top level, choose **Select all at root**, then **Delete**.

<h2 id="help-data-loader-citation-notice">Citation and licensing notices</h2>

Some folders (particularly those created by the LDaCA importer) display a small quote icon (<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="display:inline;vertical-align:text-bottom"><path d="M16 3a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2 1 1 0 0 1 1 1v1a2 2 0 0 1-2 2 1 1 0 0 0-1 1v2a1 1 0 0 0 1 1 6 6 0 0 0 6-6V5a2 2 0 0 0-2-2z"/><path d="M5 3a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2 1 1 0 0 1 1 1v1a2 2 0 0 1-2 2 1 1 0 0 0-1 1v2a1 1 0 0 0 1 1 6 6 0 0 0 6-6V5a2 2 0 0 0-2-2z"/></svg>) next to the folder name. This icon indicates that the folder contains a `README.md` file with citation, licensing, or copyright information provided by the dataset's author.

**Click the icon (View README) to open the folder's README.** The contents are rendered as formatted text and may include:

- A required citation or acknowledgement for the dataset.
- Licence terms (e.g. Creative Commons, restricted use).
- Copyright or access conditions.

**If this icon appears on a folder you intend to use in research or publication, review the notice carefully and follow the stated requirements before sharing or publishing your results.**

<h2 id="help-data-loader-troubleshooting">Troubleshooting</h2>

| Symptom | Likely cause | What to try |
|---|---|---|
| File fails to load | Unsupported format or encoding | Check that the file is UTF-8 encoded and uses a supported format |
| CSV preview shows all data in one column | Wrong delimiter | Re-export with a comma delimiter, or contact the developer team |
| LDaCA import does not appear | Import still in progress | Wait a moment and click the refresh button |
| Project not visible in the manager | The data folder changed | Check the data folder under **Settings → Project → Data folder** |
| Duplicate Project names | Project names do not have to be unique | Open each, review its contents, and rename them to distinct names |
| Some files were not added from a folder or ZIP | They are not UTF-8 text files, or they are tables | Read the skipped-files message; add tables in **Tables as separate Data Blocks** mode |

<h2 id="help-data-loader-defaults">Quick-reference defaults</h2>

| Setting | Default | Notes |
|---|---|---|
| Data folder | The usual folder for your operating system | Opened automatically on first start; change it under **Settings → Project → Data folder** |
| Folder or ZIP mode | Texts as one Data Block | Switch to **Tables as separate Data Blocks** to add each table file |

## Practice exercise

1. Create a Project named **Practice Corpus**.
2. Upload a CSV file and preview its contents.
3. Add the file to the Project as a Data Block.
4. Rename the Project to **Practice Corpus v1**.
5. Close the Project and open it again from the Project manager.

[← Back to Help home](./index.md)
