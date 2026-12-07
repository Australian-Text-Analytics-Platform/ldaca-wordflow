<!-- markdownlint-disable MD033 MD041 -->

[← Back to Help home](./index.md)

<h1 id="help-preprocessing-section">Data Builder</h1>

![Data Builder screenshot](tutorials/assets/preprocessing.png)

The Data Builder makes new Data Blocks from existing ones. Its tools change which rows are present: every sub-tab creates a new child Data Block (made from another), and the source is never altered.

Tools that add or change columns (Combine columns, Count, Copy column, Extract text, Split column, Find & replace, Clean text) live in the [Data Editor](./ui.md#help-ui-data-viewer) below the Project Graph. They update the selected Data Block in place and never change the number or order of rows.

There are currently eight sub-tabs:

| Sub-tab | What it does | Apply behaviour |
|---|---|---|
| Filter | Keep only the rows that match one or more conditions | New Data Block |
| Group | One Data Block per value, date period, or number range of a column | One new Data Block per group |
| Join | Combine two Data Blocks side-by-side on one or more matching columns | New Data Block |
| Segment | One row per sentence, paragraph, line, or pattern-led segment, such as speaker turns | New Data Block |
| Aggregate | One row per group, such as one document per speaker, with a summary of each column | New Data Block |
| Sample | Pick rows at random, or take a range of rows by position | New Data Block |
| Deduplicate | Keep the first of each duplicate, and save the duplicate groups separately | Two new Data Blocks |
| Stack | Put two or more Data Blocks that share the same columns one below the other | New Data Block |

The general workflow for any sub-tab is:

1. Add one or more Data Blocks under **Data Blocks**.
2. Configure the transformation.
3. Review the **Preview** table to check the expected output.
4. Click **Add to Project** (Group shows **Add N to Project** when N groups are ticked, one new Data Block per group; Deduplicate shows **Add 2 to Project**).

<h2 id="help-preprocessing-common-section">Common controls</h2>

These controls appear across multiple sub-tabs and work the same way throughout.

<h3 id="help-preprocessing-common-node-selection">Data Block selection</h3>

Add Data Blocks under **Data Blocks** with **Add Data Block**, or with a Data Block's **+** button in the Data Blocks list or the Project Graph. Each sub-tab requires a specific number of Data Blocks: exactly two for Join, two to six for Stack, and one for the other tools. The heading shows how many are added out of the maximum (for example **1/1**), and **Add Data Block** is greyed out once the maximum is reached. Remove a Data Block with its **×**, or all of them with **Remove all**. Segment, Aggregate, and Deduplicate also use the column chosen beside the Data Block (the **Text column**, or the **Deduplicating column** for Deduplicate).

![The Data Blocks panel with one Data Block and its text column](tutorials/assets/preprocessing/inputs_panel.png)

A topic coverage column (`TOPIC_coverage`, made by Topic Modelling) is not listed in the column choices of Group, Join, Segment, Aggregate, or Deduplicate, because these tools cannot read it yet. Filter, Group, Join, Sample, Stack, and Deduplicate still carry it into their results unchanged, and Filter can also keep rows by a topic threshold on it.

<h3 id="help-preprocessing-common-preview">Preview table</h3>

The preview pane shows the result of the current configuration in a paginated format with an estimated row count. Check the preview before applying to confirm the output looks as expected. No Data Block is created until you click **Add to Project**.

<h3 id="help-preprocessing-common-apply-button">Result destination</h3>

Every Data Builder tool creates new Data Blocks and never changes its sources: one for Filter, Join, Segment, Aggregate, Sample (including Random sample, Shuffle, and Row range), and Stack; one per ticked group for Group; and two for Deduplicate. The source is preserved and the new Data Block records its creation lineage.

To add or change columns on a Data Block itself instead, use the Data Editor. Its edits keep the Data Block's identity, graph edges, and rows unchanged, and each one can be undone from the Data Editor header.

<h2 id="help-preprocessing-filter-section">Filter</h2>

![Filter screenshot](tutorials/assets/preprocessing/filter.png)

The Filter sub-tab keeps only the rows that match defined conditions. Use it to remove noise, focus on a subset, or create a clean working Data Block before analysis.

<h3 id="help-preprocessing-filter-conditions">Filter conditions</h3>

![Filter conditions screenshot](tutorials/assets/preprocessing/filter_conditions.png)

Define one or more column-based filter conditions. The behaviour of each condition depends on the data type of the selected column. All conditions are combined using either AND or OR logic (mixed logic chains are not supported).

- Click **Add condition** to add more conditions.
- Select **AND** or **OR** to control how conditions are combined.
- Check **Negate** on any individual condition to invert it.
- For a number or a date column, **between** keeps the rows from the first
  value to the second, both included; leave one end empty for an open range
  (for example, ages from 26). Choosing **between** fills **From** and **To**
  with the column's smallest and largest values, so you only change the end
  you need. **greater than or equal** and **less than or equal** include
  the value too.
- For an elapsed time column, type times such as `7:58`, `7:58.5` or
  `1:23:20` (a time with two parts is minutes and seconds). **at or after**,
  **at or before** and **between** include the times you type.
- On a column with dates and times, a range that ends on a plain date, such as
  *2020-12-31* with no time, includes the whole of that day. An end with a
  time, such as *2020-12-31 12:00*, stops at that time.
- For a text column with the *contains* operator, tick **regular expression** to match a pattern instead of the exact text (see [Regular expressions](./ui.md#help-ui-regular-expressions)), and **case sensitive** to keep letter case distinct.
- When a selected column contains missing values, a warning reports how many.
  Ordinary filter conditions do not match those rows; choose **is empty** to
  target them explicitly. **is empty** matches missing values, NaN, and text
  that is empty or only spaces; tick **Negate** for "is not empty".
- The preview shows how many rows the current condition set would keep. An empty result is possible if no rows satisfy the conditions or if conditions conflict.
- Category values load in ordered pages. Scroll to load more, use search to
  filter on the server, and use **Select all** to select every value listed so
  far (values not loaded yet are not selected), or **Select none** to clear
  them. Existing selections remain selected across searches.
- In a value list, missing values are listed last as **(empty)** and text that is
  empty or only spaces as **(blank text)**. A category column lists its values in
  its own order.

<h3 id="help-preprocessing-filter-new-node-name">New Data Block name</h3>

![Filter new Data Block name screenshot](tutorials/assets/preprocessing/filter_new_node_name.png)

Give the filtered output a descriptive name so it is easy to find in the Project. The new Data Block is a child of the selected source Data Block.

**Practice exercise**

1. Select a Data Block with a clear category column.
2. Add a condition that keeps only one category.
3. Add the filtered result as a new Data Block and confirm the row count in the preview.

<h2 id="help-preprocessing-slice-section">Sample</h2>

![Sample screenshot](tutorials/assets/preprocessing/sample.png)

The Sample sub-tab makes a smaller Data Block from the selected one. A small subset makes exploring and debugging quicker than working with the full Data Block. It has two tabs:

- **Random sample** (the first tab) picks rows at random from the whole Data Block, so the result still reflects all of it.
- **Row range** takes rows in their current order, by position: for example the first 500 rows, or rows 101 to 200. Nothing is picked at random, so the rows you get depend on how the Data Block is sorted. Earlier versions called this tab Slice.

<h3 id="help-preprocessing-sample-fraction">Random sample: fraction or count</h3>

![Random screenshot](tutorials/assets/preprocessing/sample_random.png)

Enter how many rows to pick, as a share of the rows or as a number of rows.

- **Fraction**: enter a decimal between 0 and 1 (e.g. 0.3 for 30 % of rows).
- **Count**: enter a whole number of rows to extract (e.g. 500). If the count exceeds the Data Block size, all rows are returned in shuffled order.

<h3 id="help-preprocessing-sample-seed">Random seed</h3>

The random seed controls reproducibility. Using the same seed on the same data always produces the same rows.

- Use any non-negative integer (e.g. 0).
- Check **No random seed** to let Wordflow pick the seed: a new random draw each time you create a Data Block this way. The seed Wordflow picked is recorded in the new Data Block's description, so the Data Block keeps the same rows when you reload the Project or build on it, and you can reuse that seed to reproduce the draw.

<h3 id="help-preprocessing-slice-offset">Row range: start row and length</h3>

![Row range screenshot](tutorials/assets/preprocessing/sample_slice.png)

**Start row** sets the first row to take (0 means the first row) and **Length** sets how many rows to take. For example, to take rows 101–200 set Start row = 100 and Length = 100.

<h3 id="help-preprocessing-slice-length">Length</h3>

How many rows to take, counting from the start row. If fewer rows are left, the range stops at the end of the Data Block.

<h3 id="help-preprocessing-slice-new-node-name">New Data Block name</h3>

The pre-populated name includes the sampling parameters, such as `Corpus_sampled_fr_0_2_rs_7` for a random sample or `Corpus_rows_100_to_199` for a row range. Edit it if you need a more descriptive label. Sample is create-only.

**Practice exercise**

1. Select a Data Block with at least 200 rows.
2. Try Random sample with Fraction 0.2 and a fixed seed, then try Row range with Start row 50 and Length 25.
3. Add each result as a new Data Block and compare the row counts.

<h2 id="help-preprocessing-join-section">Join</h2>

![Join screenshot](tutorials/assets/preprocessing/join.png)

The Join sub-tab combines two Data Blocks side-by-side using matching columns. Use it when your text data is in one Data Block and metadata is in another, or when you need to enrich a Data Block before analysis. The result includes all columns from both Data Blocks, making it wider than either source.

<h3 id="help-preprocessing-join-column-picker">Join column picker</h3>

![Two pairs of columns under Match rows where](tutorials/assets/preprocessing/join_column_picker.png)

Under **Match rows where**, choose the column to match in each Data Block. The left picker lists the columns of the first Data Block and the right picker those of the second, and the two columns can have different names. The app starts with the first column name the two Data Blocks share, but you are responsible for choosing the correct columns. Use clean, consistent identifier columns for the best results.

When one column is not enough to tell rows apart, choose **Add another pair of columns**. Rows then match only when every pair matches. For example, when speaker codes such as `S1` start again in every interview, match turns to speakers on both `source_file` and `speaker_code`. A new pair starts with the next column name both Data Blocks share, when there is one. **Remove** takes a pair away. A column can be used in one pair only, and every pair needs a column on both sides before the preview appears.

The two columns of a pair must be of the same type, for example both text or both whole numbers. When they are not, a message under the pair says so; change one column's type in the Data Editor first. Rows with an empty cell in any of the chosen columns never match.

![Note that rows will be paired many times](tutorials/assets/preprocessing/join_multiply_note.png)

A note appears when both Data Blocks have several rows with the same values in the chosen columns. Each of those rows on the left is then paired with every one of them on the right, so the result has more rows than the left Data Block. This is sometimes what you want, but it often means rows should match on one more column. The note does not stop you. It is not shown for **Keep matches** and **Keep non-matches**, which never add rows.

<h3 id="help-preprocessing-join-match-summary">Match summary</h3>

![Match summary above the preview table](tutorials/assets/preprocessing/join_match_summary.png)

Above the preview table, a summary says how many rows of the left Data Block have a match and how many do not, how many rows of the right Data Block match nothing, and how many rows the result will have with the chosen join type. The counts cover every row of both Data Blocks, not only the rows shown in the preview.

Read the summary before adding the result to the Project. Many rows without a match usually mean the wrong columns are chosen, or that the values are written differently in the two Data Blocks, for example with different capital letters or extra spaces. When no rows match at all, the summary is shown as a warning.

<h3 id="help-preprocessing-join-type">Join type</h3>

Join type controls how unmatched rows are handled. The first Data Block you add is the left Data Block, and the second is the right Data Block. The explanation of the chosen type appears beside the selector.

![Join type selector with the explanation of Left](tutorials/assets/preprocessing/join_type.png)

![The six join types](tutorials/assets/preprocessing/join_type_menu.png)

| Type | Keeps |
|---|---|
| Left (default) | Every row of the left Data Block, with matching values from the right; rows without a match get empty cells |
| Inner | Only rows that match in both Data Blocks |
| Right | Every row of the right Data Block, with matching values from the left; rows without a match get empty cells |
| Full | Every row of both Data Blocks, matched where possible; missing values are left empty |
| Keep matches | Left rows that have a match in the right, without adding any right columns (for example, speeches whose speaker is in a list) |
| Keep non-matches | Left rows with no match in the right (for example, dropping documents listed in another Data Block) |

When both Data Blocks have a column with the same name, the right Data Block's copy is named after that Data Block, for example `speaker_members` when the right Data Block is `members`.

<h3 id="help-preprocessing-join-node-name">Join output name</h3>

Give the joined output a clear name. Leave it blank to use the auto-generated suggestion. Join is create-only.

**Practice exercise**

1. Select two Data Blocks that share an identifier column.
2. Pick that column in both column pickers and run an Inner join.
3. Read the match summary above the preview, and compare the result's row count against both source Data Blocks.

<h2 id="help-preprocessing-concat-section">Stack</h2>

![Stack screenshot](tutorials/assets/preprocessing/concat.png)

The Stack sub-tab puts two or more Data Blocks one below the other. Use it when you want to merge Data Blocks with identical column structures into one longer Data Block.

<h3 id="help-preprocessing-concat-schema-status">Column check</h3>

![Column check screenshot](tutorials/assets/preprocessing/concat_schema_status.png)

The **Column check** panel tells you whether all the Data Blocks share the same columns. If they don't, **These columns don't match** lists, for each Data Block, the columns it is missing, the extra columns it has, and any column whose type is different. Category columns match whatever their values and orders; a category column and a text column of the same name do not, so change one of them in the Data Editor first. When category columns have different orders, a note says what the stacked column will use: the combined order when the orders agree, or A to Z when they contradict each other. Fix the column differences (e.g. by renaming or removing columns) before stacking.

<h3 id="help-preprocessing-concat-deduplicate">Deduplicate</h3>

Tick **Deduplicate**, beside **Add to Project**, to keep one copy of rows that are the same in every column of the stacked result. Two rows count as duplicates only when every column matches. Useful when stacking sources that may share overlapping records (e.g. partial dumps of the same dataset). To compare only some columns, or to keep a record of the duplicates, use [Deduplicate](#help-preprocessing-dedupe-section) on the stacked result instead.

<h3 id="help-preprocessing-concat-new-node-name">New Data Block name</h3>

Provide a label for the stacked output. Leave it blank to use the auto-generated suggestion. Stack is create-only.

**Practice exercise**

1. Select two Data Blocks with the same column structure.
2. Check the **Column check** panel to confirm the columns match.
3. Add the stacked result and confirm the row count equals the sum of both sources.

<h2 id="help-preprocessing-segment-section">Segment</h2>

Segment makes a new Data Block with one row per segment of the text column chosen in the inputs panel. Each segment keeps its source row's other columns, and a **segment** column counts the segments within each source row from 1, so you can trace every segment back.

- **Sentences** end at `.`, `!`, `?`, or `…` followed by a space. A sentence keeps its own punctuation. This is a simple rule, so abbreviations such as "Dr. Smith" also end a sentence, and it can differ slightly from Topic Modelling's sentence option.
- **Paragraphs** are separated by a blank line.
- **Lines** split at every line break.
- **A pattern** is a [regular expression](./ui.md#help-ui-regular-expressions) marking where each segment starts; `^` means the start of a line. For a transcript written as `JOHN SMITH: Hello`, the pattern `^[\w\s]+:` starts a segment at each speaker. Choose whether the matched text **goes into its own column** (for example *speaker*, with the trailing colon removed) or **is dropped, like a delimiter**. Text before the first match becomes segment 1.

The count below the choices (for example **5,885 segment rows**) shows how many rows the new Data Block will have.

![Segment choices for the text column, with Sentences selected](tutorials/assets/preprocessing/segment_methods.png)

With **A pattern** selected, type the pattern and choose what happens to the matched text. Here each re-post of the form `RT @user:` starts a segment, and the matched text goes into a new column named `retweet_of`:

![Segment with a pattern whose matched text goes into its own column](tutorials/assets/preprocessing/segment_pattern.png)

Separators are not kept, segments are trimmed, and empty segments are skipped.

<h2 id="help-preprocessing-split-group-section">Group</h2>

Group makes one Data Block per group of a column (not to be confused with Aggregate, which makes one row per group), so analyses that compare Data Blocks need one step instead of several filters.

Choose the column beside **Split by**; the choices below it depend on the column's type. A text, category or true/false column is listed only if it has 50 or fewer different values, because each value becomes a Data Block, and shows that number, such as *party (4 values)*; empty values are not counted. A column with more values is left out of the list. Number, date, date and time and elapsed time columns are always listed, because they are grouped into ranges or periods. Each column starts with the symbol of its type, the one the Data Editor shows in its column headers, such as **123** for a whole number or a calendar for a date; hover it to read the type's name. The **?** beside **Split by** gives this rule in brief. If no column can be grouped, a line under **Split by** says so.

- For **text** and **category** columns, each value is a group. Values are listed with their row counts: text most frequent first, a category in its own order, with **(empty)** last.
- For **dates**, use ranges of a fixed length from a start, or split the full range into a number of equal time ranges. A line under the choices gives the first and last dates in the column.
  - **Ranges starting at** takes a start, a length and a unit: years, months, weeks or days, and also hours or minutes for a date and time column. It begins as one Data Block per year. Use `1 month` or `1 day` for one per month or day, `5 years` from `1990` for five-year ranges, `1 year` from `July` for financial years, or `15 minutes` for social media posts.
  - Years and months start at a year and month. Weeks and days start on a date, and hours and minutes also at a time. Until you set a start, ranges begin with the first date in the column: its year for years and months, its day for days, hours and minutes, and the Monday on or before it for weeks.
  - Dates before the start form one group, such as `Before 1990`.
  - Ranges are named by their first and last year, month, day or minute, such as `1990 to 1994`, `1990-07 to 1991-06`, `2024-01-01 to 2024-01-07` or `2024-01-05 09:00 to 09:14`. A range of length 1 has one name, such as `1996` or `2024-01-05 09:00`.
  - **Split the full range into** equal time ranges divides the time between the first and last dates. Ranges of about a month or more each, and all ranges of a date column with no time of day, are cut in whole days, so they can differ in length by a day. Shorter ranges are cut to the minute.
  - Times are in UTC, as Wordflow stores them.
- For **numbers**, use ranges of a fixed size from a start value, or split the full range into a number of equal ranges.
- The last range of a fixed length or size is named up to the last date or highest value in the data, such as `2025 to 2026` when the dates end in 2026, or `90 to 93`. Ranges with no rows are not listed.
- For **elapsed time**, choose how many minutes each Data Block covers, counted from `0:00`, for example `5:00 to under 10:00`.

![Group by party, with three small groups unticked](tutorials/assets/preprocessing/group_values.png)

![Group by a date and time column, one Data Block per week](tutorials/assets/preprocessing/group_dates.png)

Every group starts ticked; untick any you don't need, or use **Select all** and **Select none**. The button shows how many Data Blocks will be made. Each Data Block is a Filter of the source, named like `speeches · Labor`; change the first part of the names under **New Data Block names**. At most 50 Data Blocks are made at a time. If a column has more groups, narrow the data first, for example with Filter.

<h2 id="help-preprocessing-summarise-section">Aggregate</h2>

Aggregate makes a new Data Block with one row per group, for example one document per speaker. Choose one or more **group by** columns, then a summary for each other column:

- Text: **Join text**, **Count distinct**, **Distinct values**, **First**, **Last**
- Numbers: **Sum**, **Mean**, **Minimum**, **Maximum**, **Count distinct**, **First**, **Last**
- Dates: **Earliest & latest**, **Earliest**, **Latest**, **Count distinct**, **First**, **Last**

The defaults are cautious. The text column chosen in the inputs panel is joined, with a blank line between texts (change this under **Put between joined texts**). Dates keep their earliest and latest values. An elapsed time column can be summed or averaged, for example each speaker's total speaking time from a duration column. Every other column starts as **Leave out**, so ids are never joined or summed by surprise. A **rows** column always counts the rows in each group. Groups appear in the order they first occur. Each column in the list starts with the symbol of its type, the one the Data Editor shows in its column headers; the type decides which summaries its menu offers. Use **Find a column** to find a column in a long list.

![Aggregate grouped by username, with a summary chosen for each column](tutorials/assets/preprocessing/aggregate.png)

<h2 id="help-preprocessing-dedupe-section">Deduplicate</h2>

Deduplicate makes two Data Blocks and never changes the source:

1. `…_deduplicated` keeps the first row of each set of duplicates, in the original order.
2. `…_duplicates` holds every row that has a duplicate, including the kept one, with a **duplicate_group** number and a **kept** column, so you can check what matched.

Choose the **Deduplicating column** in the inputs panel: rows are always compared on it. Tick any **Additional columns to include** so rows must match on those too, or use **Select all** to compare whole rows. When the deduplicating column holds text, tick **Match near-duplicate text** to compare it after ignoring case, spacing, and punctuation. You can also ignore web links and @mentions, so a re-post such as `RT @user: Save the reef!` matches `save the reef`. The preview reports how many rows would be removed.

![Deduplicate on the text column, matching near-duplicate text and ignoring links and @mentions](tutorials/assets/preprocessing/deduplicate.png)

