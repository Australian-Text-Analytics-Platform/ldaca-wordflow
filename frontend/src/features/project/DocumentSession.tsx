import { useNavigationHistory } from './useNavigationHistory';
import { useProjectPreview } from './previewState';
import { plotModes } from '@/features/tools/plots/plotState';
import type { NavigationLocation } from './navigationHistory';
import { AnalysisQuickAccess } from './AnalysisQuickAccess';
import { openAnalysisTab } from './openAnalysisTab';
import { useEditingNavigation } from '@/features/table-editing/useEditingNavigation';
import { DesktopNavigationHeaderView } from '@/components/layout/DesktopNavigationHeaderView';
import { Button } from '@/components/ui/button';
import { projectStatus } from '@/features/project/api';
import { useServer } from '@/features/server/context';
import { ServerControls } from '@/features/server/ServerControls';
import { useAnnotationState } from '@/features/tools/annotation/annotationState';
import { listTabs } from '@/features/tools/common/analysisApi';
import { useConcordanceState } from '@/features/tools/concordance/concordanceState';
import { plotLabels, plotScope, usePlotMode, usePlotState } from '@/features/tools/plots/plotState';
import { useQuotationState } from '@/features/tools/quotation/quotationState';
import { useFrequencyState } from '@/features/tools/token-frequency/frequencyState';
import { TOOL_DEFINITIONS } from '@/features/tools/toolRegistry';
import { useTopicState } from '@/features/tools/topic-modeling/topicState';
import { isMacOSDesktop } from '@/lib/isMacOSDesktop';
import { isTauri } from '@/lib/isTauri';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { useEffect, useState } from 'react';
import NativeSettings from './NativeSettings';
import { reportProjectError } from './projectErrors';
import ProjectView, { type ProjectTool } from './ProjectView';
import { useNativeHelp } from '@/features/desktop-help/useNativeHelp';

/** The native host initializes and owns the document, including Save and Close. */
export default function DocumentSession({ base }: { base: string }) {
  useNativeHelp();
  const navigate = useEditingNavigation();
  const cache = useQueryClient();
  const server = useServer();
  const [activeTool, setActiveTool] = useState<ProjectTool>('data-loader');
  const annotationTabId = useAnnotationState((s) => s.active[base]);
  const frequencyTabId = useFrequencyState((state) => state.active[base]);
  const concordanceTabId = useConcordanceState((state) => state.active[base]);
  const topicTabId = useTopicState((s) => s.active[base]);
  const quotationTabId = useQuotationState((s) => s.active[base]);
  const plotMode = usePlotMode((s) => s.modes[base] ?? 'trends');
  const plotTabId = usePlotState((s) => s.active[plotScope(base, plotMode)]);
  const kind =
    activeTool === 'annotation'
      ? 'annotation'
      : activeTool === 'topic-modeling'
        ? 'topic-modeling'
        : activeTool === 'plots'
          ? plotMode
          : activeTool === 'quotation'
            ? 'quotation'
            : activeTool === 'concordance'
              ? 'concordance'
              : 'frequency';
  const activeTabId =
    activeTool === 'annotation'
      ? annotationTabId
      : activeTool === 'topic-modeling'
        ? topicTabId
        : activeTool === 'plots'
          ? plotTabId
          : activeTool === 'quotation'
            ? quotationTabId
            : activeTool === 'concordance'
              ? concordanceTabId
              : frequencyTabId;
  const tabs = useQuery({
    queryKey: ['native', base, 'tabs', kind],
    queryFn: ({ signal }) => listTabs(base, signal, kind),
    // Observe saved names; the Frequency feature owns loading its tabs.
    enabled: false,
  });
  const activeTab = tabs.data?.find((tab) => tab.id === activeTabId) ?? tabs.data?.[0];
  const analysisTool = [
    'token-frequency',
    'concordance',
    'annotation',
    'topic-modeling',
    'quotation',
    'plots',
  ].includes(activeTool);
  const current: NavigationLocation = {
    tool: activeTool,
    ...(analysisTool ? { kind, tabId: activeTabId ?? activeTab?.id } : {}),
  };
  const history = useNavigationHistory(base, current, tabs.data, (target, tab) => {
    if (tab) setActiveTool(openAnalysisTab(base, tab));
    else {
      const mode = plotModes.find((mode) => mode === target.kind);
      if (target.tool === 'plots' && mode) usePlotMode.getState().setMode(base, mode);
      setActiveTool(target.tool);
    }
  });
  const section = TOOL_DEFINITIONS.find((tool) => tool.id === activeTool);
  const project = useQuery({
    queryKey: ['native', base, 'project'],
    queryFn: ({ signal }) => projectStatus(base, signal),
  });
  useEffect(() => {
    if (!isTauri()) return;
    let disposed = false;
    const stops: (() => void)[] = [];
    const retain = (stop: () => void) => {
      if (disposed) stop();
      else stops.push(stop);
    };
    void getCurrentWindow()
      .listen('project-changed', () => {
        void cache.invalidateQueries({ queryKey: ['native', base, 'project'] });
      })
      .then(retain)
      .catch(reportProjectError);
    void getCurrentWindow()
      .listen<{ message: string }>('project-error', ({ payload }) => {
        reportProjectError(payload);
      })
      .then(retain)
      .catch(reportProjectError);
    return () => {
      disposed = true;
      stops.forEach((stop) => {
        stop();
      });
    };
  }, [base, cache]);
  const projectName = project.data?.path
    ? project.data.title
    : (server?.status.project?.title ?? project.data?.title ?? 'Untitled');
  const location =
    project.data && section
      ? [
          section.label,
          ...(activeTool === 'plots' ? [plotLabels[plotMode]] : []),
          ...((activeTool === 'token-frequency' ||
            activeTool === 'concordance' ||
            activeTool === 'quotation' ||
            activeTool === 'annotation' ||
            activeTool === 'topic-modeling' ||
            activeTool === 'plots') &&
          activeTab
            ? [activeTab.name]
            : []),
        ]
      : [];
  return (
    <div className="relative flex h-full flex-col text-foreground">
      <DesktopNavigationHeaderView
        history={history}
        projectName={projectName}
        location={location}
        quickAccess={
          <AnalysisQuickAccess
            base={base}
            available={Boolean(project.data)}
            label={[projectName, ...location].join(' ▸ ')}
            onSelect={(target) =>
              navigate(() => {
                if (target.type === 'tab') setActiveTool(openAnalysisTab(base, target.tab));
                else if (target.type === 'tool') setActiveTool(target.tool);
                else useProjectPreview.getState().open(target.name);
              })
            }
          />
        }
        hasNativeTrafficLights={isMacOSDesktop()}
        tools={
          <>
            <ServerControls />
            <NativeSettings />
          </>
        }
      />
      {project.error && (
        <div className="p-6">
          <Button
            onClick={() => {
              void project.refetch();
            }}
          >
            Retry
          </Button>
        </div>
      )}
      {project.isPending && (
        <p className="p-6" role="status">
          Opening project…
        </p>
      )}
      {project.data && (
        <ProjectView base={base} activeTool={activeTool} setActiveTool={setActiveTool} />
      )}
    </div>
  );
}
