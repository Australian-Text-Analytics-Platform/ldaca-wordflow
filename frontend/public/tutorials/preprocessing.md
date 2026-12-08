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

Group has an **Advanced** switch at the top right. With it off, Group is in its Basic mode: you choose one column and, for dates and numbers, how long each range is. Turn **Advanced** on to set where the ranges start, to add a second column, and to combine several values into one group. Group remembers the mode on this computer. Basic uses only the settings it shows: with **Advanced** off, a start you set, a second column and combined values are not used, and they come back when you turn **Advanced** on again.

Choose the column beside **Split by**; the choices below it depend on the column's type. A text, category or true/false column is listed only if it has 50 or fewer different values, because each value becomes a Data Block, and shows that number, such as *party (4 values)*; empty values are not counted. A column with more values is left out of the list. Number, date, date and time and elapsed time columns are always listed, because they are grouped into ranges or periods. Each column starts with the symbol of its type, the one the Data Editor shows in its column headers, such as **123** for a whole number or a calendar for a date; hover it to read the type's name. The **?** beside **Split by** gives this rule in brief. If no column can be grouped, a line under **Split by** says so.

- For **text**, **category** and **true/false** columns, each value is a group. Values are listed with their row counts: text most frequent first, a category in its own order, with **(empty)** last.
- For **dates**, use ranges of a fixed length, or split the full range into a number of equal time ranges. A line under the choices gives the first and last dates in the column.
  - **One Data Block per** takes a length and a unit: years, months, weeks or days, and also hours or minutes for a date and time column. Use `1 month` or `1 day` for one per month or day, `5 years` for five-year ranges, or `15 minutes` for social media posts.
  - Group suggests a length to begin with and shows it in the boxes: the shortest of 1, 5, 15 or 30 minutes, 1 or 6 hours, 1 day, 1 week, 1 or 3 months, and 1, 2, 5, 10, 20, 50 or 100 years that gives 12 groups or fewer. A hundred years of speeches begin at `10 years`, and three weeks of posts at `1 week`. Once you change the length or the unit, both stay as you set them for that column. Another column gets its own suggestion.
  - Ranges start on a round date, which the line under the choices gives: ranges of years in a year that divides by the length (decades in 1900, 1910 and so on), ranges of 1, 2, 3, 4, 6 or 12 months so that they divide the year (quarters in January, April, July and October), weeks on a Monday, days at midnight, hours counted from midnight, and minutes from the start of the hour. Other lengths of months start with the first month in the column.
  - With **Advanced** on, the row reads **Ranges starting at** and you set the start yourself: a year and month for years and months, a date for weeks and days, and also a time for hours and minutes. Use `5 years` from `1988`, `1 year` from `July` for financial years, or `1 week` from a Thursday. Dates before the start form one group, such as `Before 1988`.
  - Ranges are named by their first and last year, month, day or minute, such as `1990 to 1994`, `1990-07 to 1991-06`, `2024-01-01 to 2024-01-07` or `2024-01-05 09:00 to 09:14`. A range of length 1 has one name, such as `1996` or `2024-01-05 09:00`.
  - The first and last ranges are named by the dates the data has, and say so when the data covers only part of them: `1901 to 1909 (9 years)` for a decade of speeches that begin in 1901, or `2026-11-05 to 2026-11-08 (4 days)` for a week of posts that begin on a Thursday. Such a Data Block is still a Filter on the whole range, so it holds the same rows.
  - **Split the full range into** equal time ranges divides the time between the first and last dates. Ranges of about a month or more each, and all ranges of a date column with no time of day, are cut in whole days, so they can differ in length by a day. Shorter ranges are cut to the minute.
  - Times are in UTC, as Wordflow stores them.
- For **numbers**, use **Ranges of size**, or split the full range into a number of equal ranges. A line under the choices gives the lowest and highest values in the column.
  - Group suggests a size to begin with: the smallest of 1, 2, 5, 10, 20, 50 and so on that gives 12 ranges or fewer. A column of decimals can get a smaller size, such as 0.5 or 0.1; a column of whole numbers never gets one below 1. Once you change the size, it stays as you set it for that column.
  - Ranges start at a round number: the multiple of the size at or below the lowest value, so ages from 18 in ranges of size 10 start at 10. With **Advanced** on, the row reads **Ranges starting at** and you set the start value yourself.
  - The first range is named from the lowest value in the data and the last range up to the highest, such as `18 to under 20` and `90 to 94`.
  - **Split the full range into** equal ranges divides the numbers between the lowest and highest values. A column of whole numbers is cut at whole numbers, so its ranges can differ in size by one.
- For **elapsed time**, choose how many minutes each Data Block covers, counted from `0:00`, for example `5:00 to under 10:00`. Group suggests 1, 5, 10, 15, 30 or 60 minutes to begin with: the shortest that gives 12 groups or fewer.
- Ranges with no rows are not listed. When you ask for a number of equal ranges and some have no rows, a line under the list says how many, such as `1 of the 5 ranges of date has no rows, so it is not listed.`

![Group by party, with three small groups unticked](tutorials/assets/preprocessing/group_values.png)

![Group by a date and time column, one Data Block per week](tutorials/assets/preprocessing/group_dates.png)

![The same column with Advanced on, where the start of the ranges can be set](tutorials/assets/preprocessing/group_dates_advanced.png)

Every group starts ticked; untick any you don't need, or use **Select all** and **Select none**. The button shows how many Data Blocks will be made. Each Data Block is a Filter of the source, named like `speeches · Labor`; change the first part of the names under **New Data Block names**.

At most 50 Data Blocks are made at a time. If there are more groups, Group lists none and says how many there are and what to do: use longer ranges, split the full range into equal ranges, or use Filter first to keep only the part of the data you need.

**Combining groups.** To make one group of several, drag one line of the list onto another, or open the menu on a line (the small arrow beside the group's name) and choose a group under **Combine with…**. This works with **Advanced** on or off, and for every kind of column.

- **Values** of a text, category or true/false column combine with any other value. The group is named by its values joined with ` + `, such as `Liberal + Nationals`. Its line shows that name, the number of values and a small chip for each of them, and a value dropped on that line joins the group. A long name is cut short on the line; point at it to read all of it. The group's Data Block is a Filter that keeps the rows with any of those values. To take one value out, select the **×** beside it, or choose it under **Take out…** in the group's menu; the other values stay combined.
- **Ranges** of dates, numbers or elapsed time combine only with the range next to them in the list, and make one longer range. It is named from the start of the first range to the end of the last, such as `1990 to 2004`, and its line shows how many ranges it is made of. Its Data Block is a Filter on the whole of that range, so a range with no rows that lies between two listed ranges is part of it. Under **Take out…** you can take out the range at either end. A longer range is kept for the ranges it was made of: when you change the length, size, start or number of ranges, the new ranges are listed uncombined, and the longer range comes back if you return to the earlier setting.
- **Split back into its values** or **Split back into its ranges**, in the group's menu, undoes the whole group.
- **(empty)** cannot be combined.

**Naming a group.** To give any group a name of your own, combined or not, double-click its name in the list, or choose **Rename** in its menu. The box opens with the present name selected, so typing replaces it; press Enter to keep the new name or Esc to leave the old one. The group's Data Block gets the typed name and holds the same rows. A typed name is shown in bold, so you can see which names are your own. Names and chips use the width the line has, and are cut short only when it runs out; point at one to read all of it. Under a typed name, a chip after the name and the menu's arrow says what the group is: the value, the range, or the range a longer range covers. Combined values show their values already. **Revert to original name**, in the menu, takes the typed name away, and so does emptying the box. **(empty)** can be named too, for example `No party`. A name typed for a range is kept for the ranges it was typed under, as a longer range is.

Because a double click on a name changes it, a click on the name does not tick or untick the group: use the tick box.

![Four small parties combined into one group named Minor parties, and Liberal National named LNP with its value beside it](tutorials/assets/preprocessing/group_combined_values.png)

![Two weeks next to each other combined into one longer range](tutorials/assets/preprocessing/group_combined_ranges.png)

**A second column.** With **Advanced** on, choose **Add another column**, on the right of the **Split by** column, and pick the column beside **and by**. The two columns are shown side by side, each with its own choices under it, as the two Data Blocks of an analysis tool are. Where the tool is too narrow for both, the second column is shown under the first. It can be a column of any type and has its own choices, so you can group by party and by decade, or by state and by a true/false column. Group makes one Data Block for each combination of a group from each column that has rows. Each is named with both groups, such as `Labor, 1990 to 1999`, and is a Filter on both columns. The combinations are listed in the order of the first column's groups and, within each, the second column's. While a length or size is still Group's suggestion, it allows for the other column: the more groups the other column has, the fewer ranges are suggested, so that the two together stay within 50 Data Blocks where they can. If there are more than 50 combinations, the message also says how many groups each column gives, such as `61 groups (6 values of party × 11 ranges of date)`. The **×** beside the second column removes it.

With a second column, the list holds combinations of the two columns' groups, so its lines cannot be dragged. The values of a text, category or true/false column are then shown as chips under that column, and you combine and name them there in the same way: drag one chip onto another, double-click a chip's name, or use the menu on a chip. Ranges are not combined or named beside a second column. A longer range you made is listed as its own ranges again, a named range under its own name, and both come back when you remove the second column.

A combination can have a name of its own too. Double-click its name in the list, or choose **Rename** in its menu, and type the name: `LNP, M` can become `LNP men`. Its Data Block gets that name and holds the same rows, and a chip after the name says which combination it is. The name is kept while the two columns and their ranges stay as they are. It goes when you choose another column or remove the second one, and when a combined value it was made of is split back.

![Group by party and by gender, with the values of each column as chips under it and one Data Block per combination](tutorials/assets/preprocessing/group_second_column.png)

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

