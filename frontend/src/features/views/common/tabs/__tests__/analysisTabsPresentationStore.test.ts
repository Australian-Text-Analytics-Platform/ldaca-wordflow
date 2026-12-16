import { beforeEach, describe, expect, it } from 'vitest';

import {
  ANALYSIS_TABS_PRESENTATION_STORAGE_KEY,
  analysisTabSettingsKey,
  analysisTabsPresentationKey,
  lastAiProviderKey,
  migrateAnalysisTabsPresentationV3,
  projectAiModelsKey,
  projectSettingsKey,
  useAnalysisTabsPresentationStore,
} from '../analysisTabsPresentationStore';
import { ANNOTATION_TAB_SETTINGS_KEY } from '@/features/views/annotation/annotationTabSettings';

describe('analysisTabsPresentationStore', () => {
  beforeEach(() => {
    useAnalysisTabsPresentationStore.setState({
      activeTabIds: {},
      tabSettings: {},
      projectAiModels: {},
      projectAiProviders: {},
      lastAiProviders: {},
      projectSettings: {},
    });
    localStorage.removeItem(ANALYSIS_TABS_PRESENTATION_STORAGE_KEY);
    localStorage.removeItem('ldaca-analysis-tab-presentation-v3');
  });

  it('keeps active tabs independent by user, Project, and analysis kind', () => {
    const { rememberActiveTab } = useAnalysisTabsPresentationStore.getState();

    rememberActiveTab('user-1', 'workspace-1', 'concordance', 'concordance-tab');
    rememberActiveTab('user-1', 'workspace-1', 'token_frequency', 'frequency-tab');
    rememberActiveTab('user-2', 'workspace-1', 'concordance', 'other-user-tab');

    expect(useAnalysisTabsPresentationStore.getState().activeTabIds).toEqual({
      [analysisTabsPresentationKey('user-1', 'workspace-1', 'concordance')]: 'concordance-tab',
      [analysisTabsPresentationKey('user-1', 'workspace-1', 'token_frequency')]: 'frequency-tab',
      [analysisTabsPresentationKey('user-2', 'workspace-1', 'concordance')]: 'other-user-tab',
    });
  });

  it('removes a remembered tab when no valid fallback remains', () => {
    const { rememberActiveTab } = useAnalysisTabsPresentationStore.getState();
    const key = analysisTabsPresentationKey('user-1', 'workspace-1', 'concordance');

    rememberActiveTab('user-1', 'workspace-1', 'concordance', 'tab-1');
    rememberActiveTab('user-1', 'workspace-1', 'concordance', null);

    expect(useAnalysisTabsPresentationStore.getState().activeTabIds[key]).toBeUndefined();
  });

  it('persists the active tab in client-local storage', () => {
    const key = analysisTabsPresentationKey('user-1', 'workspace-1', 'token_frequency');

    useAnalysisTabsPresentationStore
      .getState()
      .rememberActiveTab('user-1', 'workspace-1', 'token_frequency', 'tab-2');

    expect(
      JSON.parse(localStorage.getItem(ANALYSIS_TABS_PRESENTATION_STORAGE_KEY) ?? '{}'),
    ).toMatchObject({
      state: { activeTabIds: { [key]: 'tab-2' } },
    });
  });

  it('migrates v3 Annotation keys into one v4 record', () => {
    const settingsKey = analysisTabSettingsKey('user-1', 'workspace-1', 'tab-1');
    localStorage.setItem(
      'ldaca-analysis-tab-presentation-v3',
      JSON.stringify({
        state: {
          activeTabIds: {},
          tabSettings: {
            [settingsKey]: {
              annotationMode: 'ai',
              annotationTargets: JSON.stringify({ 'node-1': 'annotation' }),
              contextLength: '12',
            },
          },
        },
        version: 3,
      }),
    );

    migrateAnalysisTabsPresentationV3(localStorage);

    const persisted = JSON.parse(
      localStorage.getItem(ANALYSIS_TABS_PRESENTATION_STORAGE_KEY) ?? '{}',
    );
    const migrated = persisted.state.tabSettings[settingsKey];
    expect(persisted.version).toBe(4);
    expect(migrated.contextLength).toBe('12');
    expect(JSON.parse(migrated[ANNOTATION_TAB_SETTINGS_KEY])).toMatchObject({
      annotationMode: 'ai',
      annotationTargets: { 'node-1': 'annotation' },
    });
    expect(migrated.annotationMode).toBeUndefined();
    expect(localStorage.getItem('ldaca-analysis-tab-presentation-v3')).toBeNull();
  });

  it('stores presentation settings per user, Project, and Tab', () => {
    const { rememberTabSetting } = useAnalysisTabsPresentationStore.getState();
    rememberTabSetting('user-1', 'workspace-1', 'tab-1', 'contextLength', '12');
    rememberTabSetting('user-2', 'workspace-1', 'tab-1', 'contextLength', '24');

    expect(useAnalysisTabsPresentationStore.getState().tabSettings).toEqual({
      [analysisTabSettingsKey('user-1', 'workspace-1', 'tab-1')]: {
        contextLength: '12',
      },
      [analysisTabSettingsKey('user-2', 'workspace-1', 'tab-1')]: {
        contextLength: '24',
      },
    });
  });

  it("remembers each provider's last model per user and Project, and forgets deleted Projects", () => {
    const { rememberProjectAiModel, pruneWorkspaces } = useAnalysisTabsPresentationStore.getState();
    rememberProjectAiModel('user-1', 'workspace-1', 'research', 'qwen3-32b');
    rememberProjectAiModel('user-1', 'workspace-1', 'research', ' gpt-oss-120b ');
    rememberProjectAiModel('user-1', 'workspace-1', 'openai', '  ');
    rememberProjectAiModel('user-1', 'workspace-2', 'research', 'llama-4');
    rememberProjectAiModel('user-1', null, 'research', 'ignored');

    expect(useAnalysisTabsPresentationStore.getState().projectAiModels).toEqual({
      [projectAiModelsKey('user-1', 'workspace-1')]: {
        research: 'gpt-oss-120b',
      },
      [projectAiModelsKey('user-1', 'workspace-2')]: { research: 'llama-4' },
    });

    pruneWorkspaces('user-1', ['workspace-2']);
    expect(useAnalysisTabsPresentationStore.getState().projectAiModels).toEqual({
      [projectAiModelsKey('user-1', 'workspace-2')]: { research: 'llama-4' },
    });
  });

  it('remembers the provider last used per Project and per user, and forgets deleted Projects', () => {
    const { rememberAiProvider, pruneWorkspaces } = useAnalysisTabsPresentationStore.getState();
    rememberAiProvider('user-1', 'workspace-1', 'research');
    rememberAiProvider('user-1', 'workspace-2', 'openai');
    rememberAiProvider('user-1', 'workspace-1', 'anthropic');
    rememberAiProvider('user-2', 'workspace-1', 'research');
    rememberAiProvider('user-1', 'workspace-1', '');

    expect(useAnalysisTabsPresentationStore.getState().projectAiProviders).toEqual({
      [projectAiModelsKey('user-1', 'workspace-1')]: 'anthropic',
      [projectAiModelsKey('user-1', 'workspace-2')]: 'openai',
      [projectAiModelsKey('user-2', 'workspace-1')]: 'research',
    });
    expect(useAnalysisTabsPresentationStore.getState().lastAiProviders).toEqual({
      [lastAiProviderKey('user-1')]: 'anthropic',
      [lastAiProviderKey('user-2')]: 'research',
    });

    pruneWorkspaces('user-1', ['workspace-2']);
    expect(useAnalysisTabsPresentationStore.getState().projectAiProviders).toEqual({
      [projectAiModelsKey('user-1', 'workspace-2')]: 'openai',
      [projectAiModelsKey('user-2', 'workspace-1')]: 'research',
    });
    // The person's own last provider outlives the Project it was used in.
    expect(useAnalysisTabsPresentationStore.getState().lastAiProviders).toEqual({
      [lastAiProviderKey('user-1')]: 'anthropic',
      [lastAiProviderKey('user-2')]: 'research',
    });
  });

  it('keeps Project settings per user and Project, on this device, and forgets deleted Projects', () => {
    const { rememberProjectSetting, pruneWorkspaces } = useAnalysisTabsPresentationStore.getState();
    rememberProjectSetting('user-1', 'workspace-1', 'sequential.minimumGroupCount', '1');
    rememberProjectSetting('user-1', 'workspace-2', 'sequential.minimumGroupCount', '25');
    rememberProjectSetting('user-2', 'workspace-1', 'sequential.minimumGroupCount', '3');
    rememberProjectSetting('user-1', null, 'sequential.minimumGroupCount', '7');

    expect(useAnalysisTabsPresentationStore.getState().projectSettings).toEqual({
      [projectSettingsKey('user-1', 'workspace-1')]: { 'sequential.minimumGroupCount': '1' },
      [projectSettingsKey('user-1', 'workspace-2')]: { 'sequential.minimumGroupCount': '25' },
      [projectSettingsKey('user-2', 'workspace-1')]: { 'sequential.minimumGroupCount': '3' },
    });
    expect(
      JSON.parse(localStorage.getItem(ANALYSIS_TABS_PRESENTATION_STORAGE_KEY) ?? '{}'),
    ).toMatchObject({
      state: {
        projectSettings: {
          [projectSettingsKey('user-1', 'workspace-1')]: { 'sequential.minimumGroupCount': '1' },
        },
      },
    });

    pruneWorkspaces('user-1', ['workspace-2']);
    expect(useAnalysisTabsPresentationStore.getState().projectSettings).toEqual({
      [projectSettingsKey('user-1', 'workspace-2')]: { 'sequential.minimumGroupCount': '25' },
      [projectSettingsKey('user-2', 'workspace-1')]: { 'sequential.minimumGroupCount': '3' },
    });
  });
});
