import type { SequentialColumnType } from './sequentialChartModel';
import { toast } from 'sonner';
import { submitTabAnalysis } from '@/api';
import type { Analysis, SequentialAnalysisRequest } from '@/api';
import type { RunAnalysis } from '../../common/hooks/useAnalysisFeature';
import type { ArrowField } from '@/lib/arrow/arrowTable';
import type { ChartTypeOption } from './sequentialChartModel';
import { toastError } from '@/lib/toastError';
import { elapsedFrequency, elapsedUnit } from '../trendsAxisColumns';

type SequentialFrequency = NonNullable<SequentialAnalysisRequest['frequency']>;
type SequentialCustomIntervalUnit = NonNullable<SequentialAnalysisRequest['custom_interval_unit']>;

interface SequentialAnalysisState {
  currentWorkspaceId: string | null;
  tabId: string;
  activeNodeId: string | null;
  nodeColumnSelections: { nodeId: string; column: string }[];
  timeColumn: string;
  groupByColumns: string[];
  frequency: SequentialFrequency;
  derivedColumnType: SequentialColumnType;
  numericOriginValue: number | null;
  numericIntervalValue: number | null;
  numericOriginInput: string;
  customIntervalValue: number | null;
  customIntervalUnit: SequentialCustomIntervalUnit | null;
  /** Normalise against this Data Block; its text column's words count when set. */
  referenceNodeId: string | null;
  referenceTextColumn: string | null;
  referenceTokenizerModel: string | null;
}

interface SequentialAnalysisActions {
  runAnalysis: RunAnalysis;
  setChartType: (value: ChartTypeOption) => void;
  setNodeColumnSelections: (selections: { nodeId: string; column: string }[]) => void;
  setTimeColumn: (value: string) => void;
  lockCurrentSchema: (schema?: Record<string, ArrowField>) => void;
  clearResults: () => Promise<boolean>;
  /** Gives the analysed Data Block its colour before the run (issue 568). */
  prepareBeforeRun?: () => Promise<void>;
}

interface Params {
  state: SequentialAnalysisState;
  actions: SequentialAnalysisActions;
}

/**
 * Builds the submit, clear, and chart-type persistence logic for sequential analysis.
 *
 * Used by: `SequentialAnalysisFeature`.
 * Flow: validate and submit the analysis request, clear the active result, and
 * persist chart-type preferences. Pure result shaping belongs to
 * `buildSequentialChartModel`.
 */
export function useSequentialAnalysisTaskFlow({
  state: {
    currentWorkspaceId,
    tabId,
    activeNodeId,
    nodeColumnSelections,
    timeColumn,
    groupByColumns,
    frequency,
    derivedColumnType,
    numericOriginValue,
    numericIntervalValue,
    numericOriginInput,
    customIntervalValue,
    customIntervalUnit,
    referenceNodeId,
    referenceTextColumn,
    referenceTokenizerModel,
  },
  actions: {
    runAnalysis,
    setChartType,
    setNodeColumnSelections,
    setTimeColumn,
    lockCurrentSchema,
    clearResults,
    prepareBeforeRun,
  },
}: Params) {
  // Validates current parameters, submits the analysis request, and locks the selected node.
  /**
   * Returned to `SequentialAnalysisFeature` by `useSequentialAnalysisTaskFlow`.
   * Flow: validate the selected node/time interval, submit the generated
   * request, record task ownership, enrich result parameters, and lock schema.
   */
  const handleAnalyze = async () => {
    const nodeIdForAnalysis = activeNodeId;
    if (!nodeIdForAnalysis || !currentWorkspaceId) {
      toast.error('Please select a Data Block first');
      return;
    }

    /* eslint-disable @typescript-eslint/prefer-nullish-coalescing -- empty column/time strings must fall through to the next fallback source */
    const picked =
      nodeColumnSelections.find((s) => s.nodeId === nodeIdForAnalysis)?.column || timeColumn || '';
    /* eslint-enable @typescript-eslint/prefer-nullish-coalescing */
    if (!picked) {
      toast.error('Please select a time column');
      return;
    }

    setNodeColumnSelections([{ nodeId: nodeIdForAnalysis, column: picked }]);
    setTimeColumn(picked);

    const validGroupByColumns = groupByColumns.filter((col) => col.trim() !== '');

    if (derivedColumnType === 'numeric') {
      if (numericIntervalValue === null || numericIntervalValue <= 0) {
        toast.error('Please enter a Step greater than 0.');
        return;
      }
      if (numericOriginInput.trim().length > 0 && numericOriginValue === null) {
        toast.error('Numeric origin must be a valid number.');
        return;
      }
    }

    // Elapsed time uses seconds, minutes or hours (issue 324).
    const runFrequency = elapsedFrequency(derivedColumnType, frequency);
    const runUnit =
      customIntervalUnit === null ? null : elapsedUnit(derivedColumnType, customIntervalUnit);
    const isCustomDatetime =
      (derivedColumnType === 'datetime' || derivedColumnType === 'elapsed') &&
      runFrequency === 'custom';
    if (isCustomDatetime) {
      if (
        customIntervalValue === null ||
        !Number.isInteger(customIntervalValue) ||
        customIntervalValue <= 0
      ) {
        toast.error('Please enter a positive whole number for the custom interval.');
        return;
      }
      if (runUnit === null) {
        toast.error('Please select a unit for the custom interval.');
        return;
      }
    }

    if (referenceNodeId === nodeIdForAnalysis) {
      toast.error(
        'Choose a different Data Block as the reference, usually the one this was made from.',
      );
      return;
    }
    if (referenceNodeId && referenceTextColumn && !referenceTokenizerModel) {
      toast.error("Choose a tokeniser to count the reference's words, or choose Rows only.");
      return;
    }

    const request: SequentialAnalysisRequest = {
      node_id: nodeIdForAnalysis,
      time_column: picked,
      group_by_columns: validGroupByColumns.length > 0 ? validGroupByColumns : undefined,
      frequency: runFrequency,
      sort_by_time: true,
      column_type: derivedColumnType,
      numeric_origin: derivedColumnType === 'numeric' ? numericOriginValue : undefined,
      numeric_interval: derivedColumnType === 'numeric' ? numericIntervalValue : undefined,
      custom_interval_value: isCustomDatetime ? customIntervalValue : undefined,
      custom_interval_unit: isCustomDatetime ? (runUnit ?? undefined) : undefined,
      reference_node_id: referenceNodeId ?? undefined,
      reference_text_column: referenceNodeId ? (referenceTextColumn ?? undefined) : undefined,
      reference_tokenizer_model:
        referenceNodeId && referenceTextColumn ? (referenceTokenizerModel ?? undefined) : undefined,
    };

    await runAnalysis<Analysis>({
      action: 'run_all',
      prepare: prepareBeforeRun,
      submit: async () => {
        const { data } = await submitTabAnalysis({
          body: {
            execution_scope: 'run_all',
            request: { kind: 'sequential', ...request },
          },
          path: { workspace_id: currentWorkspaceId, tab_id: tabId },
          throwOnError: true,
        });
        return data;
      },
      onSuccess: () => {
        lockCurrentSchema();
      },
      onError: (error) => {
        console.error('Sequential analysis error:', error);
        toastError(error, 'Try again.', {
          title: "Couldn't run Trends Analysis.",
        });
      },
    });
  };

  // Clears the active sequential-analysis result through the shared lifecycle.
  /**
   * Returned to `SequentialAnalysisFeature` by `useSequentialAnalysisTaskFlow`.
   */
  const handleClearResults = () => clearResults();

  // Persists chart-type changes in device-local presentation state.
  /**
   * Returned to `SequentialAnalysisFeature` by `useSequentialAnalysisTaskFlow`.
   */
  const handleChartTypeChange = (value: ChartTypeOption) => {
    setChartType(value);
  };

  return {
    handleAnalyze,
    handleClearResults,
    handleChartTypeChange,
  };
}
