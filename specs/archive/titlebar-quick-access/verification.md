# Verification — 2026-10-26

## Functional and package checks

- Frontend: 200 test files and 895 tests passed, plus the 18 build/tooling script tests.
- Lint, production frontend build, dependency/source-graph checks, documentation
  drift checks and internal Markdown links passed. `git diff --check` passed.
- Pure history and hook tests cover initial/default-tab coalescing, tab/plot
  traversal, rename lookup, deletion skipping, validation failures, cancelled and
  pending guards, forward-branch replacement, session reset and abandoned
  asynchronous navigation. The real editor guard's awaitable path is also tested.
- A regression test first reproduced a stuck replay when a tool-only visit gained
  its initial tab; the final implementation settles and amends that history visit.
- Overlay tests cover duplicate tab names across types, category/query retention,
  tools, visible Data Blocks, loading failures/retry, no-project state, keyboard
  selection and focus restoration. Existing selects remain covered by the full suite.

## Browser and native acceptance

- Chrome: two primary acceptance scenarios passed for grouped search, tab/tool
  and Data Block actions, back/forward, branch replacement, outside dismissal,
  focus, and centered layout in both light/dark themes at 1280 and 700 px.
- An additional Chrome scenario passed for a long breadcrumb's centering and
  ellipsis at both widths, with enabled history controls.
- A bounded visual review inspected the desktop/narrow light/dark captures and
  the settled native overlay. No follow-on visual redesign was needed.
- Built the macOS native Test bundle in `target/e2e-debug`, separate from the
  running app binary under `target/debug`. The profile is **debug, instrumented**;
  this is functional Test verification, not distribution/notarization acceptance.
- Native WebKit: the focused Test scenario passed real IPC/backend tab creation,
  opening/search/selection, back/forward, centered titlebar geometry, Escape and
  rendering after the opening animation. Test-owned browser storage was removed
  by the runner. No production app was installed or replaced.
- Final native binary SHA-256:
  `c9b74eea4575d34baa931bafe7928c896afcc0e09e67ed8d623d22e8532604b3`.
- Windows native execution was unavailable on this macOS host.

## Canonical behavior

See [frontend ownership](../../../docs/architecture/frontend/overview.md) and
[bundled Interface help](../../../frontend/public/tutorials/ui.md). No backend
endpoint, wire DTO or project-file migration was introduced.
