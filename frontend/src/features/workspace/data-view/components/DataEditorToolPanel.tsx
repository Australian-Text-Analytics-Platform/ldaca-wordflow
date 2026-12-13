import { useEffect, useState } from 'react';
import { Loader2, Network, X } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import HelpIcon from '@/components/help/HelpIcon';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { SearchableSelect } from '@/components/ui/searchable-select';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { acceptPlaceholderOnTab } from '@/features/views/common/placeholderTabFill';
import { useWorkspaceActions } from '@/features/workspace/common/hooks/useWorkspaceActions';
import {
  buildCleanText,
  buildCombine,
  buildCount,
  buildDuplicate,
  duplicateColumnName,
  buildExtract,
  buildFindReplace,
  buildMapValues,
  buildSplit,
  defaultMappedName,
  CLEAN_TEXT_OPERATIONS,
  defaultNewColumnName,
  COUNT_MEASURES,
  defaultCountName,
  parseCombineTemplate,
  type CountMeasure,
  type SplitDirection,
  templateColumnToken,
  type CleanTextOperation,
  type DataEditorDraft,
  type EmptyValues,
  type OutputTarget,
} from '../dataEditorRequests';
import { columnOptions, type ColumnFields } from '@/features/workspace/common/columnTypeOptions';
import { CombineTemplateField } from './CombineTemplateField';
import { DelimiterChips } from './DelimiterChips';
import { MapValuesFields } from './MapValuesFields';
import { useColumnValueCounts } from '../hooks/useColumnValueCounts';
import { DATA_EDITOR_TOOL_LABELS, useDataEditorToolStore } from '../dataEditorToolStore';
import { useLayoutFocusStore } from '@/stores/layoutFocusStore';
import { focusDataEditorTool } from '../focusDataEditorTool';
import { toastError } from '@/lib/toastError';

function ColumnSelect({
  label,
  value,
  columns,
  columnFields,
  onChange,
}: {
  label: string;
  value: string;
  columns: string[];
  /** The columns' types, for the type symbol before each name. */
  columnFields: ColumnFields;
  onChange: (value: string) => void;
}) {
  return (
    <div className="space-y-1">
      <span className="text-body font-medium">{label}</span>
      <SearchableSelect
        options={columnOptions(columns, columnFields)}
        value={value}
        onChange={onChange}
        placeholder="Choose a column"
        ariaLabel={label}
        searchPlaceholder="Find a column… (* and ? wildcards)"
      />
    </div>
  );
}

function TextField({
  id,
  label,
  value,
  placeholder,
  acceptPlaceholder = false,
  onChange,
}: {
  id: string;
  label: string;
  value: string;
  placeholder?: string;
  /** The placeholder is a suggested value that Tab accepts (issue 156). */
  acceptPlaceholder?: boolean;
  onChange: (value: string) => void;
}) {
  return (
    <div className="space-y-1">
      <Label htmlFor={id}>{label}</Label>
      <Input
        id={id}
        value={value}
        placeholder={placeholder}
        onChange={(event) => {
          onChange(event.target.value);
        }}
        onKeyDown={
          acceptPlaceholder
            ? (event) => {
                acceptPlaceholderOnTab({ event, value, setValue: onChange });
              }
            : undefined
        }
      />
    </div>
  );
}

/** Plain text by default: a stray "." should not match every character (issue 145). */
function RegexOption({
  id,
  checked,
  onChange,
}: {
  id: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <div className="flex items-center gap-2">
      <label htmlFor={id} className="flex items-center gap-2 text-body">
        <Checkbox
          id={id}
          checked={checked}
          onCheckedChange={(value) => {
            onChange(value === true);
          }}
        />
        Use regular expression
      </label>
      <HelpIcon
        targetKey="ui.regular-expressions"
        label="About regular expressions"
        tooltip="Match a pattern instead of the exact text. Examples and a cheat sheet in Help."
      />
    </div>
  );
}

function OutputChoice({
  target,
  outputName,
  placeholder,
  onTarget,
  onName,
}: {
  target: OutputTarget;
  outputName: string;
  /** The default name, used when the box is left empty (issue 164). */
  placeholder: string;
  onTarget: (target: OutputTarget) => void;
  onName: (name: string) => void;
}) {
  return (
    <fieldset className="space-y-1">
      <legend className="text-body font-medium">Save result to</legend>
      <label className="flex items-center gap-2 text-body">
        <input
          type="radio"
          name="data-editor-output"
          checked={target === 'same'}
          onChange={() => {
            onTarget('same');
          }}
        />
        The same column
      </label>
      {/* The name box shares the option's line so it never falls out of view. */}
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <label className="flex items-center gap-2 text-body">
          <input
            type="radio"
            name="data-editor-output"
            checked={target === 'new'}
            onChange={() => {
              onTarget('new');
            }}
          />
          A new column, right of it
        </label>
        {target === 'new' ? (
          <Input
            aria-label="New column name"
            value={outputName}
            placeholder={placeholder}
            className="h-8 min-w-40 flex-1"
            onChange={(event) => {
              onName(event.target.value);
            }}
            onKeyDown={(event) => {
              acceptPlaceholderOnTab({ event, value: outputName, setValue: onName });
            }}
          />
        ) : null}
      </div>
    </fieldset>
  );
}

/**
 * The open Data Editor tool (issue 143). It replaces the Project Graph while
 * open; the table below previews the edit, and Apply commits it as one
 * Data Block Edit.
 */
export function DataEditorToolPanel() {
  const tool = useDataEditorToolStore((state) => state.tool);
  // The Project Graph is hidden while the Data Editor is maximised.
  const dataEditorMaximised = useLayoutFocusStore((state) => state.maximised === 'data-editor');
  const nodeId = useDataEditorToolStore((state) => state.nodeId);
  const nodeName = useDataEditorToolStore((state) => state.nodeName);
  const columns = useDataEditorToolStore((state) => state.columns);
  const columnTypes = useDataEditorToolStore((state) => state.columnTypes);
  const storedColumnFields = useDataEditorToolStore((state) => state.columnFields);
  const columnFields = new Map(Object.entries(storedColumnFields));
  const initialColumn = useDataEditorToolStore((state) => state.initialColumn);
  const initialOperation = useDataEditorToolStore((state) => state.initialOperation);
  const request = useDataEditorToolStore((state) => state.request);
  const changedRows = useDataEditorToolStore((state) => state.changedRows);
  const previewSample = useDataEditorToolStore((state) => state.previewSample);
  const previewError = useDataEditorToolStore((state) => state.previewError);
  const setDraft = useDataEditorToolStore((state) => state.setDraft);
  const close = useDataEditorToolStore((state) => state.close);
  const resetForm = useDataEditorToolStore((state) => state.resetForm);
  const setGraphVisible = useDataEditorToolStore((state) => state.setGraphVisible);
  const { applyEdit, undoNode } = useWorkspaceActions();

  const [column, setColumn] = useState(initialColumn ?? '');
  const [pattern, setPattern] = useState('');
  const [replacement, setReplacement] = useState('');
  const [target, setTarget] = useState<OutputTarget>('same');
  const [outputName, setOutputName] = useState('');
  const [firstOnly, setFirstOnly] = useState(false);
  const [connector, setConnector] = useState(' ');
  const [template, setTemplate] = useState(initialColumn ? templateColumnToken(initialColumn) : '');
  const [emptyValues, setEmptyValues] = useState<EmptyValues>('blank');
  // A missing value can only come from a column; a text-only template gives
  // every row the same fixed value (issue 273).
  const templateUsesColumn = parseCombineTemplate(template, columns).parts.some(
    (part) => part.kind === 'column',
  );
  const [operation, setOperation] = useState<CleanTextOperation>(
    CLEAN_TEXT_OPERATIONS.find((option) => option.value === initialOperation)?.value ?? 'trim',
  );
  const [regex, setRegex] = useState(false);
  const [splitDelimiters, setSplitDelimiters] = useState<string[]>([',']);
  const [splitNewLine, setSplitNewLine] = useState(false);
  const [direction, setDirection] = useState<SplitDirection>('left');
  const [measure, setMeasure] = useState<CountMeasure>('words');
  const [parts, setParts] = useState('2');
  // Map values (issue 368): typed new values per listed value, for empty cells,
  // and whether values beyond the list keep their value.
  const [mapInputs, setMapInputs] = useState<Record<string, string>>({});
  const [mapEmptyTo, setMapEmptyTo] = useState('');
  const [keepUnlisted, setKeepUnlisted] = useState(false);
  const [touched, setTouched] = useState(false);
  const valueCounts = useColumnValueCounts(nodeId, column, tool === 'map_values');
  // Start in the tool's first field (issue 154 follow-up).
  useEffect(() => {
    focusDataEditorTool();
  }, []);
  const [applying, setApplying] = useState(false);

  const touch =
    <T,>(setter: (value: T) => void) =>
    (value: T) => {
      setter(value);
      setTouched(true);
    };

  let draft: DataEditorDraft | null = null;
  if (tool === 'find_replace') {
    draft = buildFindReplace(
      {
        column,
        pattern,
        replacement,
        target,
        outputName: outputName.trim() || defaultNewColumnName('find_replace', column),
        firstOnly,
        regex,
      },
      columns,
    );
  } else if (tool === 'extract') {
    draft = buildExtract(
      {
        column,
        pattern,
        outputName: outputName.trim() || defaultNewColumnName('extract', column),
        firstOnly,
        connector,
        regex,
      },
      columns,
    );
  } else if (tool === 'combine') {
    draft = buildCombine({ template, outputName, emptyValues }, columns);
  } else if (tool === 'duplicate') {
    draft = buildDuplicate({ column, outputName }, columns);
  } else if (tool === 'clean_text') {
    draft = buildCleanText(
      {
        column,
        operation,
        target,
        outputName: outputName.trim() || defaultNewColumnName('clean_text', column),
      },
      columns,
    );
  } else if (tool === 'split') {
    const delimiters = [...splitDelimiters, ...(splitNewLine ? ['\n'] : [])];
    draft = buildSplit({ column, delimiters, direction, parts: Number(parts) }, columns);
  } else if (tool === 'count') {
    draft = buildCount({ column, measure, pattern, regex, outputName }, columns);
  } else if (tool === 'map_values') {
    draft = buildMapValues(
      {
        column,
        outputName,
        values: valueCounts.counts?.labels ?? null,
        inputs: mapInputs,
        emptyTo: mapEmptyTo,
        keepUnlisted,
      },
      columns,
    );
  }
  const draftKey = draft ? JSON.stringify(draft) : '';

  useEffect(() => {
    // The tool starts clean when only the pre-filled column is set.
    setDraft(
      draft?.request ?? null,
      draft?.highlightColumns ?? [],
      touched,
      draft?.scrollAnchor ?? null,
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps -- draftKey captures the draft value
  }, [draftKey, touched, setDraft]);

  if (!tool || !nodeId) return null;

  const apply = async () => {
    if (!request) return;
    setApplying(true);
    try {
      await applyEdit(nodeId, request);
      if (becomesTextFrom) {
        // The column is now text; Undo restores its type and values (issue 318).
        toast.success(`${DATA_EDITOR_TOOL_LABELS[tool]} applied to ${nodeName}.`, {
          description: `"${column}" is now a text column. Undo restores it as a ${becomesTextFrom} column with its earlier values.`,
          action: {
            label: 'Undo',
            onClick: () => {
              void undoNode(nodeId);
            },
          },
        });
      } else {
        toast.success(`${DATA_EDITOR_TOOL_LABELS[tool]} applied to ${nodeName}.`);
      }
      // Stay open on the same column for the next edit (issue 217); the fresh
      // form stops the applied edit from being previewed a second time. Clean
      // text keeps the operation just applied (issue 230): cleaning twice
      // changes nothing.
      resetForm(column, tool === 'clean_text' ? operation : undefined);
    } catch (error) {
      toastError(error, 'The edit could not be applied.');
      setApplying(false);
    }
  };

  // Copy column needs no settings, so its preview shows at once; say plainly
  // that the copy is not on the Data Block until Apply (issue 566).
  const copyName = tool === 'duplicate' ? draft?.highlightColumns[0] : undefined;
  const status = !request
    ? 'Complete the settings to preview the result below.'
    : (previewError ??
      (changedRows === null
        ? 'Previewing…'
        : copyName
          ? `Preview of "${copyName}". Choose Apply to add it to the Data Block.`
          : `${changedRows.toLocaleString()} row${changedRows === 1 ? '' : 's'} changed`));
  // Writing text back into a category, number or date column makes it a text
  // column; say so before and after Apply (issue 318).
  const sourceType = columnTypes[column];
  const becomesTextFrom =
    (tool === 'find_replace' || tool === 'clean_text') &&
    target === 'same' &&
    sourceType !== undefined &&
    sourceType !== 'text'
      ? sourceType
      : null;
  // Apply waits for a successful preview (issue 285).
  const canApply = Boolean(request) && !applying && !previewError && changedRows !== null;

  return (
    <section
      aria-label={`${DATA_EDITOR_TOOL_LABELS[tool]} on ${nodeName}`}
      className="flex h-full min-h-0 flex-col bg-panel"
    >
      <header className="flex items-center gap-2 border-b border-surface-border px-3 py-2">
        <h3 className="min-w-0 flex-1 truncate text-body font-semibold text-foreground">
          {DATA_EDITOR_TOOL_LABELS[tool]}
          <span className="font-normal text-description"> · {nodeName}</span>
        </h3>
        {dataEditorMaximised ? null : (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="h-7 px-2"
            onClick={() => {
              setGraphVisible(true);
            }}
          >
            <Network className="mr-1 h-3.5 w-3.5" />
            Show Project Graph
          </Button>
        )}
        <Button
          type="button"
          size="icon"
          variant="ghost"
          className="h-7 w-7"
          aria-label="Close tool"
          onClick={close}
        >
          <X className="h-4 w-4" />
        </Button>
      </header>

      <div data-editor-tool-form className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
        {tool === 'combine' ? (
          <>
            <CombineTemplateField
              value={template}
              columns={columns}
              columnFields={columnFields}
              onChange={touch(setTemplate)}
            />
            <TextField
              id="combine-name"
              label="New column name"
              value={outputName}
              onChange={touch(setOutputName)}
            />
            <fieldset className="space-y-1 disabled:opacity-50" disabled={!templateUsesColumn}>
              <legend className="text-body font-medium">When a value is missing</legend>
              <label className="flex items-center gap-2 text-body">
                <input
                  type="radio"
                  name="combine-empty-values"
                  checked={emptyValues === 'blank'}
                  onChange={() => {
                    touch(setEmptyValues)('blank');
                  }}
                />
                Treat it as blank text
              </label>
              <label className="flex items-center gap-2 text-body">
                <input
                  type="radio"
                  name="combine-empty-values"
                  checked={emptyValues === 'empty_result'}
                  onChange={() => {
                    touch(setEmptyValues)('empty_result');
                  }}
                />
                Leave the combined value empty
              </label>
            </fieldset>
            {request && previewSample !== undefined ? (
              <p className="text-label-secondary text-description">
                First row on this page:{' '}
                {previewSample === null ? (
                  <span className="italic">empty</span>
                ) : (
                  <span className="break-words font-mono text-foreground">
                    &ldquo;{previewSample}&rdquo;
                  </span>
                )}
              </p>
            ) : null}
          </>
        ) : (
          <div className="flex flex-wrap items-end gap-3">
            <div className="min-w-48 flex-1">
              <ColumnSelect
                columnFields={columnFields}
                label="Column"
                value={column}
                columns={columns}
                onChange={(value) => {
                  touch(setColumn)(value);
                  // Another column has other values to map.
                  setMapInputs({});
                  setMapEmptyTo('');
                  setKeepUnlisted(false);
                }}
              />
            </div>
            {tool === 'split' ? (
              <div className="flex flex-col gap-1">
                <Label htmlFor="split-parts">Number of columns</Label>
                <Input
                  id="split-parts"
                  type="number"
                  min={2}
                  max={50}
                  value={parts}
                  className="w-24 text-right tabular-nums"
                  onChange={(event) => {
                    touch(setParts)(event.target.value);
                  }}
                />
              </div>
            ) : null}
          </div>
        )}

        {tool === 'find_replace' ? (
          <>
            <TextField
              id="find-pattern"
              label="Find"
              value={pattern}
              placeholder={regex ? 'e.g. \\s+' : 'e.g. .txt'}
              onChange={touch(setPattern)}
            />
            <RegexOption id="find-regex" checked={regex} onChange={touch(setRegex)} />
            <TextField
              id="find-replacement"
              label="Replace with"
              value={replacement}
              onChange={touch(setReplacement)}
            />
            <label className="flex items-center gap-2 text-body">
              <Checkbox
                checked={firstOnly}
                onCheckedChange={(checked) => {
                  touch(setFirstOnly)(checked === true);
                }}
              />
              Only the first match in each row
            </label>
            <OutputChoice
              target={target}
              outputName={outputName}
              placeholder={defaultNewColumnName('find_replace', column)}
              onTarget={touch(setTarget)}
              onName={touch(setOutputName)}
            />
          </>
        ) : null}

        {tool === 'extract' ? (
          <>
            <TextField
              id="extract-pattern"
              label="Extract matches of"
              value={pattern}
              placeholder={regex ? 'e.g. #\\w+' : 'e.g. #auspol'}
              onChange={touch(setPattern)}
            />
            <RegexOption id="extract-regex" checked={regex} onChange={touch(setRegex)} />
            <label className="flex items-center gap-2 text-body">
              <Checkbox
                checked={firstOnly}
                onCheckedChange={(checked) => {
                  touch(setFirstOnly)(checked === true);
                }}
              />
              Only the first match in each row
            </label>
            <TextField
              id="extract-connector"
              label="Join several matches with"
              value={connector}
              onChange={touch(setConnector)}
            />
            <TextField
              id="extract-name"
              label="New column name"
              value={outputName}
              placeholder={defaultNewColumnName('extract', column)}
              acceptPlaceholder
              onChange={touch(setOutputName)}
            />
          </>
        ) : null}

        {tool === 'duplicate' ? (
          <>
            {/* Named here, so the copy needs no rename after Apply. */}
            <TextField
              id="duplicate-name"
              label="New column name"
              value={outputName}
              placeholder={column ? duplicateColumnName(column, columns) : 'text copy'}
              acceptPlaceholder
              onChange={touch(setOutputName)}
            />
            <p className="text-body text-description">
              The copy is placed right of the original. Leave the name as shown to call it like a
              copied file, or type another.
            </p>
          </>
        ) : null}

        {tool === 'clean_text' ? (
          <>
            <div className="space-y-1">
              <Label htmlFor="clean-operation">Cleaning</Label>
              <Select
                value={operation}
                onValueChange={(value) => {
                  touch(setOperation)(value as CleanTextOperation);
                }}
              >
                <SelectTrigger id="clean-operation" aria-label="Cleaning">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {CLEAN_TEXT_OPERATIONS.map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <OutputChoice
              target={target}
              outputName={outputName}
              placeholder={defaultNewColumnName('clean_text', column)}
              onTarget={touch(setTarget)}
              onName={touch(setOutputName)}
            />
          </>
        ) : null}

        {tool === 'count' ? (
          <>
            <fieldset className="space-y-1">
              <legend className="text-body font-medium">Count</legend>
              {COUNT_MEASURES.map((option) => (
                <label key={option.value} className="flex items-center gap-2 text-body">
                  <input
                    type="radio"
                    name="count-measure"
                    checked={measure === option.value}
                    onChange={() => {
                      touch(setMeasure)(option.value);
                    }}
                  />
                  {option.label}
                </label>
              ))}
            </fieldset>
            {measure === 'words' ? (
              <p className="text-label-secondary text-description">
                Words are runs of text between spaces or line breaks, as word processors count them.
              </p>
            ) : null}
            {measure === 'matches' ? (
              <>
                <TextField
                  id="count-pattern"
                  label="Text to count"
                  value={pattern}
                  placeholder={regex ? 'e.g. \\bthe\\b' : 'e.g. !'}
                  onChange={touch(setPattern)}
                />
                <RegexOption id="count-regex" checked={regex} onChange={touch(setRegex)} />
              </>
            ) : null}
            <TextField
              id="count-name"
              label="New column name"
              value={outputName}
              placeholder={defaultCountName(column, measure)}
              acceptPlaceholder
              onChange={touch(setOutputName)}
            />
          </>
        ) : null}

        {tool === 'map_values' ? (
          <>
            <TextField
              id="map-values-name"
              label="New column name"
              value={outputName}
              placeholder={defaultMappedName(column)}
              acceptPlaceholder
              onChange={touch(setOutputName)}
            />
            <MapValuesFields
              key={column}
              counts={valueCounts.counts}
              loading={valueCounts.loading}
              error={valueCounts.error}
              inputs={mapInputs}
              onInput={(value, text) => {
                touch(setMapInputs)({ ...mapInputs, [value]: text });
              }}
              emptyTo={mapEmptyTo}
              onEmptyTo={touch(setMapEmptyTo)}
              keepUnlisted={keepUnlisted}
              onKeepUnlisted={touch(setKeepUnlisted)}
              onFillRest={() => {
                touch(setMapInputs)(
                  Object.fromEntries(
                    (valueCounts.counts?.labels ?? []).map((value) => [
                      value,
                      (mapInputs[value] ?? '').trim() ? (mapInputs[value] ?? '') : value,
                    ]),
                  ),
                );
                setKeepUnlisted(true);
              }}
            />
          </>
        ) : null}

        {tool === 'split' ? (
          <>
            <DelimiterChips delimiters={splitDelimiters} onChange={touch(setSplitDelimiters)} />
            <label className="flex items-center gap-2 text-body">
              <Checkbox
                checked={splitNewLine}
                onCheckedChange={(checked) => {
                  touch(setSplitNewLine)(checked === true);
                }}
              />
              Also split at each new line
            </label>
            <fieldset className="flex flex-wrap items-center gap-x-4 gap-y-1">
              <legend className="sr-only">Split from</legend>
              <span className="text-body font-medium">Split from</span>
              <label className="flex items-center gap-2 text-body">
                <input
                  type="radio"
                  name="split-direction"
                  checked={direction === 'left'}
                  onChange={() => {
                    touch(setDirection)('left');
                  }}
                />
                The left (the last column keeps the rest)
              </label>
              <label className="flex items-center gap-2 text-body">
                <input
                  type="radio"
                  name="split-direction"
                  checked={direction === 'right'}
                  onChange={() => {
                    touch(setDirection)('right');
                  }}
                />
                The right (the first column keeps the rest)
              </label>
            </fieldset>
            <p className="text-label-secondary text-description">
              New columns {column ? `${column}_1, ${column}_2, …` : ''} are placed right of the
              column. Text left over after the split keeps its original delimiters.
            </p>
          </>
        ) : null}
      </div>

      {becomesTextFrom ? (
        <p
          role="note"
          className="border-t border-surface-border px-3 py-2 text-label-secondary text-description"
        >
          &ldquo;{column}&rdquo; is a {becomesTextFrom} column. Saving the result to the same column
          makes it a text column. Undo restores the {becomesTextFrom} column and its values.
        </p>
      ) : null}
      <footer className="flex flex-wrap items-center gap-2 border-t border-surface-border px-3 py-2">
        <p role="status" className="min-w-0 flex-1 text-label-secondary text-description">
          {status}
        </p>
        {/* Cancel discards unapplied settings and keeps the tool open; Close
            sits here so the pointer need not travel to the header (issue 217). */}
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => {
            resetForm(column);
          }}
          disabled={applying || !touched}
        >
          Cancel
        </Button>
        <Button type="button" variant="outline" size="sm" onClick={close} disabled={applying}>
          Close
        </Button>
        <Button
          type="button"
          size="sm"
          disabled={!canApply}
          onClick={() => {
            void apply();
          }}
        >
          {applying ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
          Apply
        </Button>
      </footer>
    </section>
  );
}
