<!-- markdownlint-disable MD033 MD041 -->

[← Back to Help home](./index.md)
<h1 id="help-annotation-section">Annotation</h1>

Use Annotation to apply one of the codes in a Codebook to each source row,
either directly or with predictions from a configured AI provider.

<h2 id="help-annotation-setup">Set up the source and Codebook</h2>

1. Under **Annotation Data Block**, add one Data Block and choose the text
   column.
2. Under **Annotation column**, select an existing text or category column,
   or choose **Start new annotation** and name a new, empty column. The new
   column is a category column (see
   [Annotation column type](#help-annotation-column-type)). This is an
   immediate Data Block Edit.

   ![Create annotation column dialog](tutorials/assets/annotation/create_annotation_column.png)

3. Under **Codebook**, add a Data Block and map its code and description
   columns. Use **Create new** when you need an empty Codebook, then click
   **Edit** beside **Codes** to add, rename, or remove codes and their
   descriptions before labelling. Drag a code by its grip to change the order;
   the code lists and the Codes card follow it. The
   [AI Code Designer](#help-annotation-code-designer) can draft a first set of
   codes for you.

   The window has two parts, each scrolling on its own: the brief for the AI
   Code Designer at the top, and the codebook (Task context and the codes)
   below. Drag the bar between them to give the codes more room; double-click
   it to reset. The codes always keep some room, and the window remembers the
   height on this computer.

   ![Edit codebook dialog: the Ordered scale switch at the top right, the Brief for the AI Code Designer with Maximum classes and the AI Code Designer button, and Task context above the codes](tutorials/assets/annotation/edit_codebook.png)

   Each code should appear once, with its own description. If a code is
   repeated, or two codes share a description, the Codes card and the Edit
   dialog say so and suggest a fix: remove repeated rows, choose one of a
   code's descriptions or merge them, or give each code its own description.
   AI Preview and Run wait until each code has one description.

   AI annotation gives every text one of the codes and never leaves it empty,
   since an empty label means "not coded yet". Keep a code such as **Other**
   for texts that fit none of the rest; without one, the model picks the
   closest code.

   **Task context** (optional, at the top of the Edit dialog) says what the
   texts are and what the codes are for, for example "Posts from a workers'
   forum, 2019 to 2023; the codes record attitudes to working from home". It
   is saved with the Codebook, so it goes wherever the Codebook is used, and
   AI annotation sends it after the **Prompt**, before the codes. In the
   Codebook Data Block it is one row named `__task_context__`; that row is
   never a code.

   A Codebook is either [categories](#help-annotation-categories), the
   default, or an [ordered scale](#help-annotation-scale): turn on **Ordered
   scale** when the codes are levels from low to high, such as a rating. The
   two code differently and measure agreement differently.

   The Edit dialog keeps unsaved changes, whether typed or drafted by the AI
   Code Designer, until you choose **Save** or discard them. Closing the
   dialog, pressing Esc or switching to another tab or tool keeps them, and
   the Codes card says so; **Cancel** asks before discarding. They last while
   Wordflow stays open: reloading the page loses them.

4. Use the **Manual / AI** switch to choose a mode. The source and Codebook are
   shared between both modes.

![Annotation setup: source Data Block, annotation column, Codebook, and the Manual / AI switch](tutorials/assets/annotation/setup.png)

<h3 id="help-annotation-code-designer">AI Code Designer</h3>

The AI Code Designer drafts a first Codebook for you to review and tune. It
reads a sample of your texts and a short **Brief**, and suggests codes with
definitions, plus a code named **Other** for texts that fit none of them. When
**Ordered scale** is on, it drafts levels from the lowest to the highest
instead, plus a **Not applicable** code outside the scale. Each level is
defined by what one text shows, across the whole range your Brief implies,
not only the range the sample happens to contain. It
also shows how to describe a coding task to an AI model in plain language. It
works in both Manual and AI mode, and it only drafts: the thinking and the
checking stay with you.

1. In the Edit dialog, write the **Brief** above Task context: what you want
   to find out, as a research question, hypothesis or aim, in up to 250 words.
   Task context, if you have one, is sent too as background. The Brief is kept
   with this tab on this computer and is never sent with annotation. Write it
   in any language: the codes, the catch-all code too, are drafted in the
   Brief's language. A Brief mostly in Chinese or Japanese, which put no spaces
   between words, is counted in characters, up to 500.
2. Set **Maximum classes** (2 to 10, default 3). Other comes on top, so the
   default gives at most four codes. The model may suggest fewer. For an
   ordered scale this is **Maximum levels**, with Not applicable on top.
3. Choose **AI Code Designer**. If the Codebook already has codes, a warning
   comes first: the draft replaces them, and starting a fresh Codebook with
   **Create new** keeps them. Choose **Continue** to go on.
4. The designer window says what is sent where. Check the **Provider** and
   **Model**: they start on this tab's AI choice, but you can pick a stronger
   reasoning model for this one request without changing the model used for
   annotation. **Sample size** (default 100, 20 to 300) is how many texts are
   sent, picked at random from the distinct, non-empty texts in the text
   column, each cut to its first 150 words (about 300 characters in Chinese or
   Japanese); the same **Sample seed** picks the same texts. **Thinking
   effort** (default High; None turns thinking off)
   applies when the model supports thinking. Turn on **Advanced** at the top
   right to read or change the system prompt; **Restore default** brings back
   Wordflow's. Categories and ordered scales each keep their own prompt.

   ![AI Code Designer window: what is sent where, the Provider and Model, Sample size, Sample seed and Thinking effort, and Design codebook](tutorials/assets/annotation/code_designer.png)

5. Choose **Design codebook**. The window stays open and shows what it is
   doing and for how long. Thinking models can take several minutes, and
   local models longer; **Stop** cancels the request. A request that runs
   longer than five minutes stops with a message.
6. The draft fills the Edit dialog, marked **AI draft, not saved**. Read
   every code and definition, change what you like, and choose **Save**.
   Saving is one Data Block Edit, so Undo in the Data Editor brings back the
   previous Codebook. The designer never changes Task context.

The model is asked to describe kinds of content in general words, never to
quote your texts or name people, places or organisations that appear only in
them. It may not always comply, so check every definition for real text or
names from your data before saving or sharing the Codebook. Your sample texts
are sent to the AI provider you choose, as they are for Preview and Run.

Once you change the codes by hand and save, the Brief turns grey and the
designer waits: the Brief no longer describes your codes. You can still select
and copy it, and editing it makes it the Brief for the next draft. Saving a
draft exactly as the designer wrote it doesn't do this.

<h3 id="help-annotation-categories">Categories</h3>

By default the codes are categories: separate kinds of text, such as
*promise*, *cuts* and *other*, with no order between them. Their order in the
Codebook only sets the order of the code lists.

- Each text gets exactly one code. Write descriptions that don't overlap, and
  where two codes are easy to confuse, say which one wins.
- Keep a catch-all code such as **Other** for texts that fit none of the rest.
  AI annotation gives every text a code and never leaves it empty, since an
  empty label means "not coded yet"; without a catch-all, the model picks the
  closest code.
- AI annotation classifies each text into one of the codes. Example labels
  that are not in the Codebook are sent too and can be used as codes.
- The [AI Code Designer](#help-annotation-code-designer) drafts up to
  **Maximum classes** codes, then **Other**.
- **Reliability: only an exact match agrees.** Every disagreement counts the
  same, whichever two codes differ: Cohen's Kappa and Krippendorff's Alpha are
  the standard (nominal) forms, shown as κ and α. In the confusion matrix,
  agreement runs down the diagonal in green and disagreements are not shaded.
  See [Reliability statistics](#help-annotation-reliability).

<h3 id="help-annotation-scale">Ordered scales</h3>

Some coding places each text on a scale, such as how urgent, how positive or
how certain it is, rather than sorting it into categories. Turn on **Ordered
scale**, at the top right of the Edit dialog, and the codes become levels: the
first is the lowest and the last the highest. It is a setting of the whole
Codebook: Save writes it into the Codebook, and AI annotation, the AI Code
Designer and Compare to all follow it. Drag a level by its grip to put the
levels in order.

A code for texts the scale doesn't fit, such as **Not applicable**, is not a
level: it is not above the highest level or below the lowest. Mark it with the
**Outside the scale** button (a crossed circle) beside it: the button turns
orange and the code moves under the heading "Outside the scale: the codes
below are not levels". Every code under that heading is outside the scale;
every code above it is a level. Dragging a code among the codes outside the
scale takes it off the scale, and dragging it among the levels makes it a
level. Keep one such code, as categories keep Other: an empty label means "not
coded yet", so a text the scale doesn't fit needs a code of its own.

In the Codebook Data Block the setting is one row named `__scale__`: the codes
above it are the levels, in order, and the codes below it are outside the
scale. Deleting that row makes all the codes categories again.

With an ordered scale:

- AI annotation rates each text against the level definitions on its own, not
  against the other texts sent with it, and gives a text the scale doesn't fit
  a code outside the scale. Examples whose label is not in the Codebook are not
  sent.
- The [AI Code Designer](#help-annotation-code-designer) drafts up to
  **Maximum levels** levels, from the lowest to the highest, then **Not
  applicable**, each defined by what one text shows.
- **Reliability: a near miss counts as partial agreement.** Rating a text
  Medium rather than High is a smaller disagreement than Low rather than High.
  Kappa is weighted (κw): a disagreement costs the square of its distance in
  levels. Alpha is ordinal (αo): its distance also counts how many coded texts
  lie between the two levels. A code outside the scale is as far from every
  level as the two ends of the scale are from each other. Percent Agreement
  still counts exact matches only. In the confusion matrix the levels come in
  scale order, agreement runs down the diagonal in green, and each
  disagreement is shaded orange by how far apart the two codes are. See
  [Reliability statistics](#help-annotation-reliability).
- Write each level so it can be judged from one text alone. Wording such as
  "more than usual" or "above average" asks the model to compare texts it
  cannot see, and the same text can then get different levels in different
  batches. Three to five levels are usually easier to apply consistently than
  many fine steps.

A new annotation column is a category column in the Codebook's order, so the
levels sort and plot in scale order (see
[Annotation column type](#help-annotation-column-type)). In a text annotation
column the levels sort alphabetically; to sort or plot them in scale order,
click the column's type in the Data Editor, change it to **Category**, and put
the levels in order. Names that start with a number, such as "1 Low" and
"2 Medium", already sort in scale order.

<h3 id="help-annotation-column-type">Annotation column type</h3>

The annotation column, a correction column and an Example Data Block's
annotation column can each be a text column or a category column. **Start new
annotation** and a new correction column create a category column; a text
column you already have stays text.

A category column keeps its values in a set order, which sorting and charts
follow:

- The first code written to a new column, by you or by an AI Run, gives the
  column every code in the Codebook, in the Codebook's order.
- After that the column keeps its order. A code added to the Codebook later
  joins the column the first time it is used, after the code above it in the
  Codebook. Reordering the Codebook, or removing a code from it, does not
  change the column.
- A value that is not a code in the Codebook goes last.

To set a different order, or to turn the column into text, click its type in
the Data Editor.

<h2 id="help-annotation-manual">Manual workflow</h2>

Choose **Start** to open the annotation table. Select a Codebook value for each
row from its **Select code** list; each change is written directly to the annotation column as a Data Block
Edit. The open table follows the setup: choose another Codebook, create one,
edit its codes, or pick another annotation column, and the table, its muted
values and every score update at once, keeping the page, filters, **Compare
to** columns and revealed columns. While you are halfway through a choice (a
Codebook still loading, or no annotation column picked yet) the table keeps
what it showed. If you change the Codebook while a label is still saving, a
short note says the table will update when the save finishes. **Close** hides
the table without discarding saved labels; switching modes hides it too.

![Manual annotation table with the code list open for one row](tutorials/assets/annotation/manual_table.png)

Use **Compare to** to add another coder or model. Each comparison starts masked
as `•••` so you can code without seeing how individual rows were coded. Its
header always shows the reliability score (hover or focus it for the method
and the confusion matrix) and the row-filter menu; reveal the column from the
eye button to show its values and difference colours. Removing the filtered
column clears the filter; hiding it does not. Choose the statistic at the top
of the **Compare to** list; see
[Reliability statistics](#help-annotation-reliability).

![Compare to list with the reliability statistic and the columns to compare](tutorials/assets/annotation/compare_to_menu.png)

The funnel button in the annotation column header and in each comparison header
opens a filter menu with two independent conditions: **Differs** and a value
radio (**All rows**, **Has value**, **Empty**). On a comparison column, Differs
keeps rows whose label differs from the annotation column; on the annotation
column it keeps rows that differ from at least one selected comparison column.
Conditions combine, so Differs with Has value narrows further, while Empty greys
out Differs because an empty cell never differs. Only one column carries a filter
at a time; setting a filter on another column replaces it. Filtered rows and
counts are calculated before server pagination. Preview has no row filter
because its rows are chosen by the AI request.

![Row filter menu of the annotation column](tutorials/assets/annotation/row_filter_menu.png)

A cell counts as **empty** when it is blank or holds a value that is not a
code in the Codebook (for example `P` instead of `promise`, or a date pasted by
accident). Such values are still displayed, in muted italics, but they never
count as differences, never contribute to reliability, and match **Empty**
rather than **Has value**. Matching is exact after trimming spaces; `Promise`
is not `promise`. Without a Codebook only the blank rule applies. Hover a muted
value, in the table, its code list or the row viewer, to see why.

When values are left out, the score's tooltip says so for each column: how
many values in a column are not codes, or, when none of a column's values are
codes, that the column is left out of the score (for the annotation column,
of every score). A line above the table asks whether the right Codebook is
selected when most values in the annotation column are not codes, and a
**Compare to** header says **No codes from this codebook** when none of its
values are codes.

The table fills the space below the parameters, so dragging the bar between
the parameters and the results shows more or fewer rows. To set the table's own
height, drag its bottom-right corner; double-click the corner to let it fill the
space again. The height is shared by Manual, Preview, and Review, and the table
scrolls inside its frame when a page does not fit.

Drag a column header's grip to move the column; a correction column and its
arrow stay beside the annotation column. The tab remembers the order.

**Compare to** and **Show metadata** are exclusive roles: a selected column is
disabled in the other menu, and **Select all** skips disabled columns. The
active correction column already has its own place in the table, beside the
annotation column, so it is greyed out in **Compare to** and is not listed in
**Show metadata**. To compare with that column, stop using it as the correction
column first. Add a correction column when
you want reviewed decisions kept separately, and use metadata columns to retain
useful source context in the table.

<span id="help-annotation-row-viewer"></span>
Long metadata values wrap within their column. To read a whole row, select the
**View row** button (the expand icon, **View the whole row**) at the start of
the row in the Manual, Preview, and Review tables. It opens Row Details with
the full text and every visible column in table order: the annotation (or the
predicted label beside the existing annotation), any correction, Compare to
columns, and metadata. Comparison values stay
hidden until you reveal that column, and the viewer is read-only; use
**Previous** and **Next** to move between rows.

<h3 id="help-annotation-table-toolbar">The table toolbar</h3>

The Manual, Preview and Review tables share one toolbar above the table. Hover
over or focus a control to see what it does; the question mark at the end of
the toolbar opens this section.

- **Compare to** adds other coders' or models' columns, each masked until you
  reveal it, and chooses the reliability statistic. The list opens on the
  first ticked column; the statistic and **Select all** stay in place while
  the columns scroll. When the list is too long to show at once, a
  **Filter columns** box appears above **Select all**: type part of a name to
  narrow the list, and **Select all matching** then ticks or unticks only
  what is listed. See
  [Reliability statistics](#help-annotation-reliability).
- **Correction** chooses a column for your corrections, kept apart from the
  annotation column; **Create new…** makes one. Your corrections are written
  there as Data Block Edits. The list opens on the chosen column. To stop using
  it, click the **x** beside its name, choose it again in the list, or choose
  **None**; the column and its values are kept.
- **Use as example** makes this Data Block, with the correction column as its
  codes, the Example Data Block for AI annotation, and turns on **Advanced**.
  The Example Data Block then scrolls into view in the parameters and pulses
  until you click it. See [AI workflow](#help-annotation-ai).
- **Show metadata** shows more of the Data Block's columns beside the codes,
  for context. A column can be compared or shown as metadata, not both. Like
  Compare to, the list opens on the first ticked column and has a
  **Filter columns** box when it is too long to show at once. The text column
  keeps a readable width however many columns you show; when they no longer
  fit, the table scrolls sideways.
- The **download** button saves the annotated Data Block as CSV or Excel. See
  [Results, Clear, and Undo](#help-annotation-results). Preview has no
  download, as nothing is written until Run.

<h3 id="help-annotation-reliability">Reliability statistics</h3>

The score in each comparison header says how well the two columns agree,
counting only rows where both hold a Codebook code. Reliability statistics
summarise agreement but do not explain why labels differ: read the
disagreeing rows too.

- **Percent Agreement** (%): the share of rows where both columns hold the same
  code. It is easy to read, but two coders who guess still agree some of the
  time.
- **Cohen's Kappa** (κ, the default): agreement corrected for the agreement
  chance alone would give. 1 is perfect agreement, 0 is no better than chance,
  and below 0 is worse than chance.
- **Krippendorff's Alpha** (α): another chance-corrected measure, widely used
  in content analysis. It reads like Kappa. As a rough guide, Krippendorff
  suggests relying on data with an Alpha of 0.8 or more, and drawing only
  tentative conclusions from 0.667 to 0.8.

The same three statistics are worked out differently for
[categories](#help-annotation-categories) and for an
[ordered scale](#help-annotation-scale):

| | Categories | Ordered scale |
|---|---|---|
| What agrees | Only the same code | The same level fully; a near miss partly |
| Cohen's Kappa | κ: every disagreement costs the same | κw: a disagreement costs the square of its distance in levels |
| Krippendorff's Alpha | α (nominal): every disagreement costs the same | αo (ordinal): the distance also counts how many coded texts lie between the levels |
| Not applicable or Other | An ordinary code | Outside the scale: as far from every level as the two ends are |
| Percent Agreement | Exact matches | Exact matches |
| Confusion matrix | Codes A to Z, agreement in green | Levels in scale order, agreement in green, disagreements in orange by distance |
| Alpha across all coders | α | αo |

With an ordered scale, Kappa and Alpha take the distance into account:

- **Weighted Kappa** (shown as κw) gives partial credit for a near miss. A
  disagreement costs the square of its distance in levels (quadratic weights):
  on a five-level scale, one level apart costs a sixteenth of the two ends.
- **Ordinal Alpha** (shown as αo) uses Krippendorff's ordinal distance, which
  also counts how many coded texts lie between the two levels.
- A code outside the scale, such as Not applicable, is not near any level:
  against a level it costs as much as the two ends of the scale.
- Percent Agreement still counts exact matches only.

**Alpha across all coders.** With **Krippendorff's Alpha** chosen and two or
more columns in **Compare to**, the annotation column shows one more score:
Alpha across every coder at once, such as **α 0.907 · 3 coders** (αo on an
ordered scale). Each comparison column keeps its own score against the
annotation column. A text counts when at least two of the coders gave it a
Codebook code, so coders who each coded only part of the texts still count. In
Preview the score covers the page on screen. Cohen's Kappa and Percent
Agreement compare two columns only, so with them chosen the annotation column
shows no score.

Its tooltip shows the coincidence matrix, Krippendorff's way of showing where
several coders agree: code against code, each cell counting the pairs of codes
two different coders gave the same text. The pairs from a text with three codes
count half each, so a text adds as much as it has codes. Agreement runs down
the diagonal in green, and on a scale disagreements are shaded orange as in the
confusion matrix.

The first line of the score's tooltip names the method, such as "Weighted
Cohen's Kappa on an ordered scale" or "Cohen's Kappa on categories", so the two
can't be mistaken for each other. Turning the scale on or off changes the
statistics of earlier Previews and Runs too, as long as the Codebook still has
the same codes. The AI labels themselves don't change: a Run made before the
scale was turned on was asked to classify, not to rate, so run it again to
have the texts rated on the scale.

In the confusion matrix, rows are the column you compare against and columns
are the comparison. Agreement runs down the diagonal in green. On a scale, the
levels come in scale order, then the codes outside the scale, and each
disagreement is shaded orange by how far apart the two codes are: the farther
apart, the darker.

![Confusion matrix of an ordered scale: agreement in green down the diagonal, and disagreements shaded orange by distance on the scale](tutorials/assets/annotation/scale_confusion_matrix.png)

**Download the matrix.** To save a score for a report, point at it, move the
pointer into the tooltip and choose the **Download** icon at its top right, then SVG,
PNG or JPEG. The image holds what the tooltip shows: the score, its method and
coders, any note about columns or values left out, the confusion or
coincidence matrix, and its key. Outside Preview it also names the Data Block. A score from
Preview covers only the page on screen, so its image title ends "(Preview)"
and its file name ends `_preview`, for example
`annotation_vs_model_confusion_matrix_preview.png`. Choose **Run** first to
report the score for every text.

**Which to report.** Kappa and Alpha share one idea: the disagreement you see,
set against the disagreement chance alone would give. They read chance
differently. Kappa lets each coder keep their own habits, such as one coder
using a code more often than the other; Alpha pools both coders' codes, so a
difference in habits counts as disagreement. Alpha also corrects slightly for
small samples. On the same two columns the two scores are usually close but not
equal.

- Pick one statistic and use it throughout a study.
- **Alpha** is the standard in content analysis, and it is the one that works
  for more than two coders and for texts only some coders coded, which is why
  the score across all coders uses it.
- **Kappa** is more common in machine-learning and annotation research, and it
  is what many readers expect for two coders.
- If Kappa and Alpha differ a lot for the same columns, look at the confusion
  matrix: one coder is probably using a code much more often than the other.

For the details of each method, see
[Cohen's kappa](https://en.wikipedia.org/wiki/Cohen%27s_kappa), including
[weighted kappa](https://en.wikipedia.org/wiki/Cohen%27s_kappa#Weighted_kappa),
and [Krippendorff's alpha](https://en.wikipedia.org/wiki/Krippendorff%27s_alpha),
including its coincidence matrix and ordinal distance.

<h2 id="help-annotation-ai">AI workflow</h2>

![AI mode: optional Example Data Block, example sampling, and the provider and model row](tutorials/assets/annotation/ai_settings.png)

Choose a **Provider** (a connection you set up) and a **Model**; both are always shown, since they decide where your text is sent. Not every model
has been checked with Wordflow: see [Models we have checked](#help-annotation-checked-models). Provider
credentials stay in Settings and are attached only when the request is sent.
On a Wordflow server, your connections and keys are saved in your web browser,
not on the server, and only for the account you're signed in with: they stay
after you sign out or close the browser, another account signed in on the same
browser can't see or use them, and in a different browser or a private
(incognito) window you need to enter them again. On a shared computer, delete
them when you finish.
Create or edit connections under **Settings → Servers**, in **Generative AI**
(the **AI** tab before 0.7.16). API keys are optional when
saving, but a built-in provider marked **Needs API key** cannot list models,
Preview, or Run until you add one. Custom endpoints may be keyless. Editing
a key updates future requests; a Run already queued or running keeps the key
captured when it was submitted.
A server may also provide its own providers, listed first and marked
**Provided by this Wordflow server**: they need no key and can't be edited, and one
may limit **Requests at once**, so your next Run with it waits until your
current one finishes.
When the provider describes its models (OpenRouter, Google, or a LiteLLM
gateway with model descriptions set), the **Model** list shows a one-line
description under each model to help you choose; the model name is still what
is used.
Models the provider marks as another kind, such as embedding or OCR models on
a LiteLLM gateway, aren't listed: they can't annotate.
With more than one provider, a new tab starts with the provider last chosen or
run in the same Project, on this computer. If the Project hasn't used one yet,
it starts with the provider you last used in any Project, or else the first in
the list.
A new tab starts with the model last chosen or run with that provider in the
same Project, on this computer. If the Project hasn't used the provider yet,
it starts with the provider's **Default model** from Settings, if you set one,
or the server's default for its own providers. Choosing a model in a Project
never changes the default in Settings.
**AI explanation**, at the end of the **Manual / AI** row, asks the model to say
briefly why it chose a label (see
[AI explanation](#help-annotation-ai-explanation)).

The rest of the AI settings are advanced: turn on [**Advanced**](./ui.md#help-ui-tool-mode) at the top right of the Annotation parameters to see them, listed under **Advanced settings**. With **Advanced** off, Preview and Run use no Example Data Block, the default prompt, and the default for every setting below; what you had set is kept for when you turn it on again. Choosing **Use as example** beside a correction column turns **Advanced** on.

An **Example Data Block** is optional; if used, choose both its text column and
an existing annotation column (text or category) containing reviewed labels. Set **Max examples
per code**, then choose **Random**, **First N**, or **Last N**. Random sampling
also accepts a nonnegative seed and defaults to 0. The same Data Block snapshot,
maximum, method, and seed produce the same per-code subset throughout one
Analysis; groups with fewer examples contribute every usable row.

**Advanced settings** also include the instruction prompt, the settings for the
selected provider, and the Run settings. Each provider's settings offer
**Thinking** (the model reasons before it answers; see
[Thinking](#help-annotation-thinking) for when to turn it on) and, where the
model uses it, **Temperature** (lower gives more consistent answers). Anthropic
has no temperature setting.
Below them, the Run settings apply to every provider: **Which rows to
annotate** (**Only rows without an annotation**, the default, or **Annotate all
rows again**), **Rows per request** (at most how many rows go to the model in
each request; long texts go in smaller requests, see
[Long texts](#help-annotation-long-texts)), **Requests at once** (how many
requests Run sends at the same time:
2 for a Custom provider, 10 for the others, kept for each provider), and
**Retries if a request fails**. A server on your own computer usually works on
one or two requests at a time; set **Requests at once** to its own limit, so
requests don't wait in its queue until they time out. Defaults are a good
starting point. Change one setting deliberately, because provider capability,
cost, latency, and repeatability vary by model.

<h3 id="help-annotation-long-texts">Long texts</h3>

Every model can read only so much text in one request, called its context
window and counted in tokens. When the provider tells Wordflow a model's
context window, Preview and Run fill each request with as many rows as fit,
up to **Rows per request**, so long texts are sent a few at a time and short
ones many at a time. A Preview page of long texts may therefore take several
requests. OpenRouter, and Custom providers and servers that report it, tell
Wordflow the window; OpenAI, Anthropic and Google do not.

When the window is not known, each request holds **Rows per request** rows. If
the model refuses a request as too long, Wordflow sends it again in smaller
parts, and uses the window the provider states in its refusal for the rest of
the Run. Lower **Rows per request** if you see this often.

A single text that is too long for the model on its own cannot be annotated:
in a Run its row counts as failed, and the notice names the model and its
context window; in a Preview the page fails with the same message. Wordflow
never shortens a text to make it fit. Choose a model that takes longer texts,
use fewer examples, or split the texts first with **Segment** in the
[Data Builder](./preprocessing.md#help-preprocessing-segment-section).

<h3 id="help-annotation-thinking">Thinking</h3>

**Thinking** is off by default. With it off, the model answers with the labels
straight away, so Preview and Run are much faster and cost less.

Turn it on when the codes are complicated: subtle distinctions, codes that
depend on irony or stance, or descriptions with several conditions. The model
then reasons before it answers, which can make the labels more precise. The
trade-off is cost and speed: the reasoning can take thousands of extra output
tokens per request, which you pay for, and each request takes longer.
**Thinking effort** (low, medium or high) sets how much room the model has to
think; more room can help hard cases and costs more.

To decide, Preview the same rows with **Thinking** off and on, and compare both
with rows you have labelled yourself. Keep it on only if the labels clearly
improve.

Not every model can think. For a Custom provider, **Thinking** off also turns
off the thinking of models that think by default, such as Qwen on oMLX or vLLM;
turn it on if you want them to think.

<h3 id="help-annotation-ai-explanation">AI explanation</h3>

With **AI** chosen, **AI explanation** sits at the end of the **Manual / AI**
row. It asks the model to say, in about 20 words, why it chose a label. It
applies to every provider, with **Thinking** on or off, and the tab keeps your
choice for its next Preview or Run.

- **None** (the default): no explanations.
- **Unclear cases**: an explanation only with a label that another careful
  coder could reasonably have chosen differently: the text fits two or more
  codes, fits none of them well, is too short or vague to judge, depends on
  irony, an implied meaning or a condition, or is of a kind the code
  descriptions don't mention. A row with a clear label gets none.
- **All**: an explanation with every label. Where the choice is obvious it can
  be as short as "Self-explanatory".

Read the explanations to improve the Codebook. Several that name the same two
codes mean their descriptions overlap, or that the codes could be merged or
split. Explanations saying that no code fits point to a missing code.

**Where you see them.** A row with an explanation has a small info icon at the
end of its text, in the Manual, Preview and Review tables: point at it, or
move to it with the Tab key, to read the explanation. The button beside the
text column's name shows every explanation under its text, and hides them
again. The row viewer shows a row's explanation too.

**Where they are kept.** **Preview** writes nothing to the Data Block. **Run**
writes the explanations to a text column named after the annotation column
with `___explanation` at the end (`stance___explanation` for `stance`), placed
beside it. It is an ordinary column: you can read it in the Data Editor and it
is in every download. The tables treat any text column of that name as the
explanations of that annotation column, so you can also write your own.

An explanation always belongs to the label beside it:

- Each Run writes the explanation cell of every row it annotates: the new
  explanation, or empty. Rows it doesn't touch keep their label and their
  explanation.
- A Run with **AI explanation** at **None** empties the explanations of the
  rows it annotates again, because they explained the earlier labels. An
  orange message says how many were removed. If you no longer need the column,
  delete it in the Data Editor.
- Changing a label by hand in the Manual table empties that row's explanation.
  Changing the label in the Data Editor does not.
- A correction column leaves the label and its explanation as they are.

The model writes the explanation before it chooses the label, so the label
follows the explanation. This is a small extra step of reasoning: with
explanations asked for, a few labels can differ from a Run without them, with
**Thinking** on or off. They also add output tokens, so a Run costs a little
more, and **All** more than **Unclear cases**.

How many explanations **Unclear cases** gives depends on the texts, the
Codebook and the model. On made-up test texts, a mid-sized local model wrote
one for almost every unclear text and for none of the clear ones; a small one
wrote either none at all or one on every row. If a model you trust for labels
writes none on texts you find unclear, try a larger model, or choose **All**.

Treat an explanation like a colleague's margin note, not as the reason. It is
the model's own account and can be wrong, a wrong label can come with a
confident explanation or with none, and different models explain different
rows, so the number of explanations doesn't measure how reliable a model is.
An explanation can also steer how you read a text, so read the text before
it. To judge the labels, compare them with rows you have labelled yourself
(see [Reliability statistics](#help-annotation-reliability)). If explanations
were asked for, or led you to change the Codebook, say so when you report the
labels.

<h3 id="help-annotation-checked-models">Models we have checked</h3>

Wordflow asks the model to answer in a fixed form: one numbered entry for each
text, holding a code from your Codebook. Most models do this, but not every
model has been checked, and a few need a setting changed. If a Preview fails
with an answer Wordflow couldn't read, a Run ends with many failed rows, or a
Run seems stuck, the model may be the cause: try a model from the first row of
the table, or change the setting its row names.

In December 2026 the same small sets of made-up survey answers were sent to
each model below, 20 to 24 texts in a request and then 100. This checks that a
model follows the answer form. It does not check how well a model codes your
texts: for that, Preview and compare with rows you have labelled yourself (see
[Reliability statistics](#help-annotation-reliability)).

| What happened | Models |
| --- | --- |
| Every request answered in the right form | GPT 6 Luna, GPT 5.4 nano, GPT 4.1 nano, GPT 4o mini, Claude Haiku 5.5, Gemini 3.5 Flash Lite, Gemini 2.5 Flash Lite, Gemma 4 26B, Gemma 3 4B, Llama 3.1 8B, Mistral Small (2603), Ministral 8B, Qwen4 35B, Qwen 3.5 9B, Phi 4, Command R7B, Nova Micro |
| Right form, with an unreadable answer now and then, which Wordflow asks for again | Gemma 3 12B, Ministral 3B, GLM 5.3 Flash |
| No answer with **Thinking** off; answered with **Thinking** on | Granite 4.2 8B, Nemotron 3 Nano, DeepSeek 4.1 Flash; GPT 5 nano and GPT OSS 20B at 100 texts in a request |
| Not recommended | Llama 3.2 3B, Liquid LFM 3 1.7B, the Mac's built-in model (`fm serve`) |

Notes on the table:

- **Models that always think.** Some models reason before they answer even
  with **Thinking** off, and the reasoning uses up the room kept for the
  answer, so nothing comes back. Turn **Thinking** on for them (see
  [Thinking](#help-annotation-thinking)); it keeps more room. With Thinking on
  they were checked at up to 24 texts in a request.
- **Very small models.** Llama 3.2 3B numbered its answers correctly, but at
  100 texts in a request it gave some short answers the code of the longer
  answers around them. Nothing in the answer shows this. With a model of a
  few billion parameters or fewer, keep **Rows per request** at 20 or lower
  and check a Preview against your own labels.
- **Liquid LFM 3 1.7B** gave almost no answers, with **Thinking** on or off.
- **The Mac's built-in model** refused some harmless texts and, asked to
  explain unclear cases only, explained almost every row. Wordflow makes no
  allowance for it.
- **Not on the list** doesn't mean a model won't work. Larger models from the
  same providers are expected to follow the form at least as well, and were
  not all sent the test.

<h3 id="help-annotation-preview">Preview</h3>

The AI workflow ends with one row of buttons: **Preview**, **Run** (see
[Run and review](#help-annotation-run-all)) and **Clear results** (see
[Results, Clear, and Undo](#help-annotation-results)).

Choose **Preview** to see predicted labels for a sample of rows without writing
to the annotation column. Page through the predictions,
compare them with existing labels, add corrections if useful, then revise the
Codebook, examples, model, or settings when the errors show a pattern.
Preview and Review keep the codes the AI was given, since its labels were
chosen from them. If you change the Codebook afterwards, a note above the table
says so; Preview or Run again to use the new codes.
Pages you have seen are kept with the tab and saved with the Project, so going
back to a page, reloading or reopening the tab doesn't ask the provider again;
a new Preview or **Clear results** removes them. Preview waits as long as the provider
allows; choose **Stop** when you no longer want to wait. After a Preview, the button turns on again when you change a
setting. See [How Preview, Run and Clear work](./ui.md#help-ui-preview-run-clear).

<h3 id="help-annotation-run-all">Run and review</h3>

Choose **Run** only after Preview is satisfactory. Run uses the same data and
settings as that Preview and writes labels to the selected annotation column. The
Review table reflects the current Data Block and supports the same hidden-first
comparisons, row filters, reliability, metadata, resizable frame, and correction
controls. A reviewed
correction column can also be selected as the Example annotation column for a
later run.

Before Run writes anything, Wordflow checks the annotation column against the
selected Codebook, and a line under the setup says what it found as soon as
the column is chosen:

- **Empty column**: Run starts at once.
- **Codes from the Codebook**: the line says how many rows already hold codes,
  and Run asks you to confirm that it will fill only the empty rows or replace
  every code, as set in **Which rows to annotate** (Advanced settings). If every
  row already holds a code and only empty rows are to be annotated, Run says
  there is nothing to fill.
- **Values that are not codes**: usually the wrong column or the wrong
  Codebook. The line asks you to check both, and Run asks you to confirm that
  it will overwrite the whole column; filling only the empty rows is not
  offered, because it would keep the values that are not codes.

Run sends each distinct text once: rows with the same text, such as repeated
replies or retweets, share one answer, so the provider is asked (and paid) only
once for them. While Run works, **Tasks** shows how many texts are classified so
far, about how long is left, any failed batches, and that the run is waiting for
the AI provider between answers. A slow provider can take minutes per batch; the
run is still alive while Tasks keeps updating.

The labels that have come back are kept as the run goes, in a temporary Data
Block named after yours with *annotation in progress* (the text column and the
annotation column, one row per distinct text). When the run finishes, its labels
go into the annotation column and the temporary Data Block is removed. If the run
stops before that (you click **Stop**, close the tab, Wordflow or the computer
restarts), the temporary Data Block stays, so the labels already paid for are not
lost. The Annotation tab then offers **Write them into the column**, which fills
the rows with those texts and keeps every other value, and **Remove**. After
writing them, it says which rows the next Run sends. With the default, **Only
rows without an annotation**, Run sends only the rest; if the tab is set to
**Annotate all rows again**, it offers **Annotate only the empty rows**. The tab
keeps that choice for later Runs; change it under **Advanced settings** (turn on **Advanced** first). You can
also join the temporary Data Block to your Data Block on the text column
yourself.

A request that times out or finds the provider busy is tried again (see
**Retries if a request fails**). If it still fails, its rows count as failed and
the run goes on. If three requests in a row fail that way, or the provider never
answers, the run stops; the labels that came back are kept as above. Other
provider-wide failures, such as a wrong API key, are shown in Annotation and
Tasks and write no labels.
When only individual rows cannot fit the model's context window (see
[Long texts](#help-annotation-long-texts)) or produce a valid
response, successful rows are published and a warning reports failed rows and
batches. Failed rows keep their existing values in **Annotate all rows again** and
remain blank in **Only rows without an annotation**; a successful explicit empty prediction may still
clear a value.

<h2 id="help-annotation-results">Results, Clear, and Undo</h2>

The download icon above the Annotations table, and above the Review table
after a Run, saves the annotated Data Block (all its columns, with your
codes) as CSV or Excel, without going through the Export view.

**Clear results** removes the tab's Preview and Run results; it does not undo labels
already written to the Data Block. Use **Undo** in the Data Editor to reverse
the latest manual edit, AI write, or column creation. Undo history lasts only
until the Project is closed.

Settings are locked while Preview or Run is working. After a failure or a stop,
you can edit the settings and choose Preview or Run again straight away; the new
Preview or Run replaces the tab's earlier results, so **Clear results** is not needed
first. Tables on screen keep the settings of the Preview, Run or Start that
made them while you edit the next setup. See [How Preview, Run and Clear work](./ui.md#help-ui-preview-run-clear).

Before using labels downstream, sample every code, inspect uncertain or costly
errors, and record who or what produced the labels. Treat AI predictions and
agreement scores as evidence for review rather than proof of correctness.

[← Back to Help home](./index.md)
