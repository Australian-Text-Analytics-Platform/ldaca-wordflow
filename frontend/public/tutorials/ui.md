<!-- markdownlint-disable MD033 MD041 -->

[← Back to Help](./index.md)

<h1 id="help-ui-overview">Interface</h1>

Wordflow uses three columns: navigation and Tasks on the left, tools in the centre,
and the Editor with a Data View on the right.

![Wordflow main view](tutorials/assets/ldaca_main.png)

The centered search bar in the titlebar shows the current project, tool and
analysis tab. Click it to open a search overlay covering the bar. Use **All**, **Analysis tabs**,
**Tools** or **Data Blocks** to narrow the results; switching categories keeps
what you typed. Search by tab name, analysis type, tool name or visible Data Block
name. Tools hidden from the sidebar remain searchable; hidden source Tables do
not appear. Choosing a Data Block opens its preview.

Use the left and right arrows beside the bar to revisit tools and analysis tabs,
including plot modes. New navigation replaces the forward path. Opening a Data
Block preview does not add a visit. History lasts for this document session;
renamed tabs retain their place and deleted tabs are skipped.

Use Up/Down and Enter to choose a search result. Escape or a click outside closes
the overlay and returns focus to the search bar. Unsaved table edits retain their
usual save/discard/cancel confirmation before navigation.

<h2 id="help-ui-tool-choice">Tools</h2>

Choose Loader, Builder, Frequency, Concordance, Topics,
Quotation, Annotation or Plots. Export is also available from Data Block menus.
Full names remain in tool headers. The pencil beside Tools selects which tools appear. Tools initially fits its
visible list; dragging or keyboard-resizing its divider sets a manual height.
Collapse section headings to make room. Pane ratios last until reload.

Analysis tabs have short numbered names such as FR-1, CC-1, QT-1, TM-1, AN-1,
TR-1, CP-1, SC-1, HM-1 and SK-1. Click a tab to activate it; double-click its name
to rename. Use arrow keys and Home/End while focused on the strip. Edge buttons
reveal off-screen tabs. Activating a tab reveals it; resizing preserves your
manual scroll. Rename preserves the confirmed name until success. After failure,
edit and Retry, or press Escape to discard the draft.

<h2 id="help-ui-data-selection">Data Blocks</h2>

The sidebar lists visible Data Blocks. Click a row to select it and open its
preview; click again to deselect while leaving the preview open. Graph and sidebar
selection agree. Clear selection leaves previews open. Use **Add to tool** or
double-click a graph card to add Builder inputs.

Selected input cards show the source, document column and, where relevant,
tokeniser and source colour. Choices wrap in narrow panes. Shortened names have
immediate hover/focus tooltips; fully visible names do not. Removing an input card
does not delete its Data Block.

<h2 id="help-ui-task-centre">Tasks</h2>

Tasks lists active runs first, then failed or cancelled runs. Successful tasks
leave the sidebar automatically. Click the archive icon in the Tasks header to
open **Task history**, which includes all task types and statuses retained for
this project session, including successful tasks. Expand a task to see its status,
progress, timestamps and available actions. The history retains up to 100 finished
tasks; **Dismiss** removes a finished task from it.
One Run has one task. Current tab names and **Open tab** connect tasks to their
analysis. Closing or deleting an analysis tab cancels its run and removes that
tab's task history. Import/export history remains independent.

**Cancel** requests interruption. **Cancelling** remains visible until cleanup;
an operation already committed stays successful. You can switch tools or server
projects while accepted tasks continue. Progress updates reconnect after a
connection interruption. Preview, paging and ordinary draft edits add no tasks.

<h2 id="help-ui-project-graph-view">Editor and Project Graph</h2>

The **Data Graph** header's find icon opens an alphabetical, searchable Data Block
picker for table previews.
The upper right area shows the graph or an in-place column tool. The lower Data
View occupies its own lower pane, separated from the graph by a slim draggable divider. Opening or closing
it smoothly resizes the graph while keeping the same location centered at the same
zoom. Divider and window resizing also preserve that center; node positions stay
unchanged. Reduced-motion settings make the preview transition immediate. Resize dividers by dragging or focusing them and
using arrow keys. Double-click the main vertical divider, or press Enter/Space,
to restore its default split. The graph's existing maximum width remains 800 px.

Graph arrows point from source to result. Solid arrows show direct SQL View
dependencies; dashed arrows record logical links. **Show Dependencies** includes
hidden and unregistered objects across user schemas. Dependency discovery reads
SQL metadata; expanded cards separately load and cache their row counts.
The sidebar and Builder inputs continue to use visible Data Blocks.

- Click a card to toggle selection. Its eye button opens or closes its preview.
- Double-click a card or use **Add to tool** to choose inputs for the active tool.
  If there are multiple input areas, click the desired **Add data block here** mask.
  Press Escape or click elsewhere to cancel.
  Plain drag previews a transfer to an input panel. Hold **Command** on macOS or
  **Ctrl** elsewhere while dragging to move the graph card. Double-click does not
  zoom the graph.
- Data Block drags highlight only active inputs that can add that block in the
  current project. File drags highlight file-import areas instead. Dropping a
  Data Block back onto the graph leaves the active tool unchanged.
  Valid destinations show a translucent **Add data block here** mask as soon as dragging starts;
  the destination under the pointer has a stronger border. Masks clear when the
  drag ends or is cancelled.
- Hover or keyboard-focus a card to use Rename, Clone, Export and Delete. Views
  also offer Materialise, Edit SQL definition and one query-layer Undo. Tables
  offer Edit Table with its own Save/Cancel session.
- Expanded cards show type and **Rows & Columns: N × M**. A row count loads once
  per object and is cached for this project window. Hover, selection, pan/zoom,
  window focus and graph-mode switches reuse cached counts. Data changes refresh
  affected counts; `…` means loading and **Unavailable** means counting failed.
  Compact cards do not start counts. Unavailable objects retain their diagnostic.
- Keep normal pan/zoom gestures, or enable **Box selection** and drag a rectangle.
  Middle/right drag remains available for panning in selection mode. The control
  panel also has Zoom in, Zoom out, Fit view and Clear selection. Fit stops at
  a readable minimum zoom of 0.35; manual zoom keeps its existing limits.
- Delete opens the complete SQL-dependent closure for review. Untick entries to
  keep them; keeping a dependent also keeps selected sources it requires. Confirm
  one atomic deletion. A changed dependency or engine constraint leaves the
  entire batch intact and shows its error beside the confirmation.

Logical parent/child actions let you choose another card without changing SQL.
Escape cancels picking. Click a solid dependency edge to replace its source; drag
the edge's source connection onto another card, or use the keyboard picking
instructions. DuckDB validates the new definition before committing. Existing
logical links are retained.

<h2 id="help-ui-data-viewer">Data View</h2>

One Data Block is displayed at a time, independently of selection. Its eye remains
highlighted. Choose another eye or use the alphabetical Editor picker to switch.
Close preview with **×**. Importing,
cloning and creating Data Blocks do not replace your current preview.

If a value on the current page is too wide, the Data Editor caps the
column at 320 px. Use **Expand column** in its header for more room.

Page, sort, column widths and presentation choices are remembered for each Data
Block in this window. Reset sort clears sorting and returns to page one. The
header and controls remain available while pages load or fail.

The Editor's **Download Data Block** button exports all committed rows as CSV,
XLSX, JSON or Parquet. An unapplied edit preview does not change this download.

Double-click a Data Block or column name to rename, or use its menu. Newly entered
names trim outer whitespace; existing exact names and internal whitespace remain.
Case-insensitive collisions are rejected. Names are not automatically truncated.

Column menus open Find/Replace, Extract, Combine, Duplicate, Clean, Split, Count
or Delete in the upper Editor area. Preview reports affected rows and reveals
changed columns. Apply closes on success and preserves the form on failure.
Multiple-column deletion is atomic: Tables show a permanent-change warning;
Views support one Undo. [Column tools](./preprocessing.md) explain each operation.

Type labels remain plain while Row Details and exports retain exact stored types
and values. Text-to-datetime conversion offers three source examples, bounded
format detection and explicit DuckDB formats. Conversion validates the complete
source and fails atomically with examples if any value is invalid.

Click a row to open **Row Details** with complete document and metadata contents,
including nested JSON and source fields beginning with `__`. Previous/Next follows
the displayed ordering across pages. Missing cells remain compact; selection
controls distinguish missing, empty text and blank text. Mouse wheel scrolls the
pane; Shift provides horizontal movement where supported.

<h2 id="help-ui-tool-interface">Tool interface</h2>

Data Builder tools are Filter, Group, Join, Aggregate, Sample, Deduplicate, Stack,
Build and SQL, in that order. Forms compile ordinary DuckDB SQL through the shared
Preview/Apply path. Tables store applied results; live Views read current sources.
Unseeded Sample and Shuffle Views can change on each evaluation.

Analysis forms retain their settings and saved results per tab. See
[How Preview, Run and Clear work](./index.md#help-analysis-lifecycle) for the common
lifecycle and each tool's Help for its distinct behaviour.

<h2 id="help-ui-project-files">Project files</h2>

On desktop, File → New opens another Untitled window. Open focuses an existing
window for that file or opens a separate one. Save names an Untitled project;
Save As continues in the chosen copy. Changes commit immediately. Untitled
windows offer Save/Don't Save/Cancel on close; named projects need no unsaved-content
prompt. Running work asks whether to interrupt. Finish a Table-edit session with
Save or Cancel before closing its project.

On the server, New immediately creates `Untitled-X.wfpj` in the permanent library.
There is no server Save step. Rename is available for an idle open project without
active tasks or a Table-edit session. Duplicate creates a permanent copy while
leaving the requesting window on the original. Switching projects keeps sessions
and background tasks alive.

<h2 id="help-ui-appearance">Appearance</h2>

Settings → General → Appearance offers Light 2026 and Dark 2026. The choice applies
immediately and is saved to this device. Charts retain source identity colours;
figure exports have a white ground. Opaque headers keep text readable while
scrolling. Long names and CJK text wrap within their available panes.

Settings is available from the workspace cog and the web welcome dialog. Its
five sections are **General**, **AI**, **Portal**, **Storage** and **Guidance**.
Closing Settings returns to the same workspace or welcome dialog without losing
drafts. Preferences belong to this desktop installation, single-user web host,
or signed-in web account, as described in the dialog.

**AI** manages connections and their credentials. Annotation's **Manage
connections** shortcut opens the same manager; choosing a provider and model
still happens in Annotation. Built-in connections cannot be edited or deleted.
Custom connections support renaming, credential replacement/removal and confirmed
individual deletion.

**Portal** explains LDaCA access. Enter a token inline in Data Loader’s LDaCA
source for restricted collections. It stays in this window’s memory until the
window closes. Public collections work without a token.

**Storage** shows the application's resolved folders and web project/data
libraries. Web locations are on the server or worker, not your local computer.
Desktop can open existing folders; web can copy their paths. This page does not
change storage locations. **Inspect cache sizes** reads reusable token and
embedding cache sizes on demand. Each **Clear** requires its own confirmation and
is unavailable while that cache is in use. Models, assets, projects and saved
analysis outputs are retained. After clearing embeddings, a Topic adjustment may
ask you to Rerun if it needs segment vectors that are no longer cached.

**Guidance** enables contextual hints and resets their history after confirmation.
Hints explain the active tool's setup, main action, results and next steps.
An outline highlights the area the hint explains. **Got it** or using the target
control remembers the hint and removes its outline. Another hint waits until a
later user action;
**Not now**, its close icon, clicking outside or Escape pauses hints until the
next visit to that tool. **Disable hints** turns
them off. Hints leave keyboard focus alone and pause during dialogs, editing or
running work. Resetting history keeps your current enable choice.

<h2 id="help-ui-help-feedback">Help and Feedback</h2>

Help opens bundled guides with a pinned title, partner logos and zoom controls.
The desktop **Help → Wordflow Help** menu opens the Help home. On macOS, the
native Help search also finds bundled Wordflow sections. Help stays available
while an analysis is running.
A **?** opens its section once below the header. Information and References use
the same viewer. References shows the application version, acknowledgement
citation, concept DOI and contributors.

Feedback opens an independent native window on macOS/Windows and a dialog on the
server. It is also in the native Help menu. You can report problems without closing
your project. Website links open in the desktop system browser.

## Finder Quick Look

On macOS, select a closed `.wfpj` file and press Space. Quick Look shows catalogue
metadata, visible Data Blocks and saved SQL-cell counts without executing Views.
An open project shows an in-use message. Open Wordflow to inspect rows.

<h3 id="help-ui-session-errors">Session errors</h3>

Settings → General → Diagnostics → Session errors holds the latest 200 displayed errors in
window memory. Details preserves original engine/provider diagnostics and available
request context. Copy one entry or the history for troubleshooting. Clear empties
it; reload or closing the window discards it. No request body, headers or history
is written into your project.

<h2 id="advanced-parameters">Advanced parameters</h2>

Parameter panels keep everyday choices visible. When a panel has specialist
settings, expand **Advanced** to edit them. New forms start collapsed with their
defaults; configured advanced values in a restored analysis open automatically.
Your manual toggle is retained while that form remains mounted.

In Trends, Concordance, AI Annotation and Topic Modelling, turning Advanced
off applies the backend defaults on the next Preview or Run. Turn it back on
to recover the settings you entered. The current result stays on screen. In
other panels, Advanced is a disclosure and collapsing it keeps the active
settings. Hidden controls cannot receive keyboard focus or Data Block drops.
Advanced validation errors reveal the section; primary actions, output names,
recovery controls and blocking warnings stay outside it. Simple panels omit an
empty Advanced section. Result presentation controls remain separate.
