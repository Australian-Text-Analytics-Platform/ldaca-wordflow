/**
 * Centralized access to Vite build-time environment variables.
 * All env reads should route through this module so defaults and
 * validation live in one place.
 */

/** Current app version, injected by Vite's define at build time. */
export const APP_VERSION: string = import.meta.env.VITE_APP_VERSION ?? '';

/** Build date string, injected at build time. */
export const APP_BUILD_DATE: string = import.meta.env.VITE_APP_BUILD_DATE ?? '';

/** Git short SHA, injected at build time. */
export const APP_BUILD: string = import.meta.env.VITE_APP_BUILD ?? '';

/** Wordflow's source repository. */
const SOURCE_REPOSITORY_URL =
  'https://github.com/Australian-Text-Analytics-Platform/ldaca-wordflow';

/**
 * The commit this build was made from, on GitHub, so testers and developers
 * know exactly what they are running. Empty when the build has no commit hash.
 */
export const APP_COMMIT_URL: string = /^[0-9a-f]{7,40}$/.test(APP_BUILD)
  ? `${SOURCE_REPOSITORY_URL}/commit/${APP_BUILD}`
  : '';

/** Deployment identifier used by the feedback panel. */
export const DEPLOYMENT_ID: string = import.meta.env.VITE_DEPLOYMENT_ID ?? '';

/** Sentry DSN for error monitoring; when empty, Sentry stays off. */
export const SENTRY_DSN: string = import.meta.env.VITE_SENTRY_DSN ?? '';

/**
 * Google sign-in client id for split development, used only when the server
 * enables Google sign-in without sending its own id. No built-in id.
 */
export const GOOGLE_CLIENT_ID: string = import.meta.env.VITE_GOOGLE_CLIENT_ID ?? '';

/**
 * The Built-in / Remote engine choice is hidden unless a build sets
 * VITE_SHOW_QUOTATION_ENGINE=true: Remote needs a quotation service listed in
 * the server's QUOTATION_REMOTE_ENGINES, which no public Wordflow build
 * configures, so the choice only confused people. The backend still accepts
 * operator-configured engines. Revisit with issue 270.
 */
export const SHOW_QUOTATION_ENGINE_CHOICE: boolean =
  import.meta.env.VITE_SHOW_QUOTATION_ENGINE === 'true';

/** Explicit backend port override (defaults to 8001). */
export const BACKEND_PORT: string = import.meta.env.VITE_BACKEND_PORT ?? '';

/** Explicit backend API base URL override for split development only. */
export const BACKEND_API_BASE: string = import.meta.env.VITE_BACKEND_API_BASE ?? '';

/** Derives the mutable minor-version tag used by the online documentation. */
export const docsMinorTagFor = (version: string): string => {
  const match = /^(\d+)\.(\d+)(?:\.|$)/.exec(version.trim());
  const major = match?.[1];
  const minor = match?.[2];
  return major && minor ? `v${major}.${minor}` : '';
};

/** Resolves one deployment origin to the app's matching minor-tag directory. */
export const docsBaseUrlFor = (origin: string, version: string): string => {
  const normalizedOrigin = origin.trim().replace(/\/+$/, '');
  const tag = docsMinorTagFor(version);
  return normalizedOrigin && tag ? `${normalizedOrigin}/${tag}` : '';
};

/** Reads the versioned docs base lazily so tests and runtime config share one contract. */
export const getDocsBaseUrl = (): string =>
  docsBaseUrlFor(import.meta.env.VITE_DOCS_ORIGIN ?? '', APP_VERSION);
