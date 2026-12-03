import type { AnnotationProviderConfigurationResource } from "@/api";
import { isServerAiConfiguration } from "@/features/server-ai-providers/serverAiProviders";

export type AnnotationProviderType =
  AnnotationProviderConfigurationResource["provider"];

export interface AnnotationProviderDefinition {
  id: AnnotationProviderType;
  label: string;
  requiresApiKey: boolean;
}

export const ANNOTATION_PROVIDER_DEFINITIONS = [
  { id: "openrouter", label: "OpenRouter", requiresApiKey: true },
  { id: "openai", label: "OpenAI", requiresApiKey: true },
  { id: "anthropic", label: "Anthropic", requiresApiKey: true },
  { id: "google", label: "Google", requiresApiKey: true },
  { id: "custom", label: "Custom", requiresApiKey: false },
] as const satisfies readonly AnnotationProviderDefinition[];

export function getProviderDefinition(
  type: AnnotationProviderType,
): AnnotationProviderDefinition {
  const definition = ANNOTATION_PROVIDER_DEFINITIONS.find(
    (provider) => provider.id === type,
  );
  if (!definition) throw new Error(`Unsupported Annotation provider: ${type}`);
  return definition;
}

export function providerConfigurationSecondaryText(
  configuration: AnnotationProviderConfigurationResource,
): string {
  // A server provider's address is a placeholder; never show it.
  if (isServerAiConfiguration(configuration))
    return "Provided by this Wordflow server";
  if (configuration.provider !== "custom") {
    return getProviderDefinition(configuration.provider).label;
  }
  if (!configuration.base_url) {
    throw new Error("Custom Annotation provider is missing its base URL");
  }
  return configuration.base_url;
}

export function canListModels(
  configuration: AnnotationProviderConfigurationResource | null,
): boolean {
  if (!configuration) return false;
  return configuration.provider === "custom" || configuration.has_api_key;
}

export function canAnnotate(
  configuration: AnnotationProviderConfigurationResource | null,
  model: string,
): boolean {
  return canListModels(configuration) && model.trim().length > 0;
}

/** Resolve a saved selection without silently switching a tab to another account.
 *
 * A missing persisted UUID means its configuration was deleted, so callers clear
 * that tab. Only a genuinely fresh tab may choose a connection: the first of
 * `lastUsedIds` (the Project's, then the person's) that is still usable, or
 * else the first usable one in the list.
 */
export function resolveAnnotationProviderConfiguration(
  configurations: AnnotationProviderConfigurationResource[],
  selectedId: string | null,
  selectedType: AnnotationProviderType | null,
  lastUsedIds: readonly (string | null | undefined)[] = [],
): AnnotationProviderConfigurationResource | null {
  const selected = configurations.find(
    (configuration) => configuration.id === selectedId,
  );
  if (selected) return selected;
  if (selectedId || selectedType) return null;
  const usable = configurations.filter((configuration) =>
    canListModels(configuration),
  );
  for (const id of lastUsedIds) {
    const lastUsed = usable.find((configuration) => configuration.id === id);
    if (lastUsed) return lastUsed;
  }
  return usable[0] ?? null;
}
