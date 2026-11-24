# Verification

- Frontend: 932 tests across 202 files, plus 18 tooling tests, passed.
- Frontend lint, build, source/dependency checks and documentation drift passed.
- The isolated Chrome Advanced scenario passed: default collapse, preserved
  submitted interval step, saved-analysis expansion, Sample seed and Export.
- The same scenario passed in the isolated macOS native Test app. This was an
  instrumented debug Test build, not production packaging acceptance.
- Light normal-pane and dark narrow-pane screenshots were inspected in both
  hosts. Common controls, primary actions and Advanced stayed within their panes.
- Shared tests cover delayed restoration, manual toggles, preserved drafts and
  submissions, hidden/inert controls and automatic validation expansion/focus.
  Annotation tests verify configured Examples expansion and that collapsed
  Examples still submit but cannot register as an input destination.

No backend endpoints, schema migrations or request defaults changed.
