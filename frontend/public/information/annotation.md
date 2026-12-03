<!-- markdownlint-disable MD033 -->

<h1 id="info-annotation-overview">About Annotation</h1>

Annotation assigns a controlled label to each text row. Use it to build reviewed
training data, apply a Codebook consistently, compare coders or models, and keep
the labels beside the source text in the same Data Block.

Wordflow supports two workflows:

- **Manual** annotation opens an editable table and saves each label as a Data
  Block Edit.
- **AI** annotation uses a configured provider and model. Preview predicts
  labels without writing them; Run writes labels to the selected annotation
  column.

Both workflows use one Annotation Data Block, its text and annotation columns,
and one Codebook Data Block containing allowed codes and descriptions. An
optional Example Data Block can supply reviewed examples to AI runs.

AI output is a proposal, not ground truth. Review differences and corrections,
check ambiguous or underrepresented codes, and interpret reliability measures
in the context of the task. Provider calls may incur cost and send the selected
text, Codebook, prompt, and examples to the configured service.

Provider connections are managed under **Settings → Servers**, in **Generative
AI** (the **AI** tab before 0.7.16). Their provider type
and Custom base URL stay fixed, while the display name and saved API key can be
edited. Keys are optional: a keyless built-in remains visible but cannot list
models or run Annotation until a key is added; a Custom endpoint may be
keyless. Removing a connection does not remove completed Run output, but
Preview pages and future requests still need it. Each provider may have a **Default
model**, which new Annotation tabs start with. It can stay empty: the first
model used with the provider in a Project then becomes that Project's, and a
new tab in the Project starts with the model last chosen or run there. A
Project's model never changes the default in Settings. With more than one
provider, a new tab starts with the provider last chosen or run in the
Project, on this computer; in a Project that hasn't used one yet, with the
provider you last used in any Project, or else the first in the list.

Provider failures are shown as safe actionable categories without revealing
provider responses or credentials. A provider-wide Run failure publishes no
label changes. If only irreducible rows fail, Annotation publishes the other
rows and shows the durable failed row and batch counts beside the result.

Manual edits, AI Run writes, and created correction columns participate in
the Data Block's session Undo history. Preview results and Analyses can instead
be removed with **Clear**.
