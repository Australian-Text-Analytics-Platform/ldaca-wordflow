# Verification record

- [x] Mixed valid/invalid local, workbook, sample and SQL sources preserve completed outputs.
- [x] Failed combined LDaCA outputs and incomplete PDFs publish no partial output.
- [x] Source storage, deduplication, format upgrade, Save As, export and last-owner cleanup pass on the pinned engine.
- [x] Provider rejection, ambiguous submission, quota, cancellation, malformed output and transient polling/download failures have mock HTTP coverage.
- [x] Consent, semantic capability detection, Arrow StructRow values, row navigation and the PDF viewer pass focused frontend tests.
- [x] Browser and native visual highlights pass acceptance on normal, rotated, cropped, mixed-size and scanned synthetic pages.
- [x] Required Rust/frontend/OpenAPI/Markdown checks pass.
- [x] PDF imports have explicit Task Centre labels, extraction stages, cancellation and retained history outcomes.
- [x] Active import reports do not present provisional not-started outputs as failures; finished and cancelled reports retain their outcomes.
- [x] PDF rows expose block IDs, labels, reading order, group ID and physical page as regular columns, with file/region provenance in `location` and no file path/name/extension columns.
- [x] Row Details places its PDF control in the fixed header and the original to the right of independently scrollable content, retaining PDF.js highlights.
- [x] Local direnv credential and repository GitHub Actions secret configured and presence-verified without printing their value.
- [ ] Real token and service/account facts verified later, with a small live smoke test.

## Verification on 22 October 2026

The locked backend suite passed 275 unit tests, 2 binding tests and 59 project
integration tests. The standalone server passed 11 unit tests and 13 lifecycle
tests. Existing explicit model, platform, benchmark and subprocess-helper ignores
remain. The focused provider suite passed 7 tests after the final diagnostic
refinement. Formatting and strict all-target/all-feature Clippy passed for both packages.
The final ZIP regression verifies that a corrupt member preserves later valid
outputs and prevents publication of an incomplete combined text output.

Frontend verification passed 834 tests and 18 Node checks, production build,
strict lint, source/dependency checks, tooling types, format check, documentation
drift and generated API checks. Internal Markdown links passed. Changed CI/release
workflows passed checksum-verified actionlint 1.7.12; the missing-token packaging
gate also passed its synthetic-token test. A synthetic token marker was absent
from browser assets, the native runtime log and the synthetic project.

Chrome Data Loader acceptance passed four scenarios. The PDF scenario uses the
actual bundled PDF.js renderer and authenticated source endpoint, verifies known
image pixels against provider coordinates on five page types, checks synchronized
row text/page navigation, zoom and fit, and deletes the external original first.
Provider submission/parsing/publication remain covered by Rust HTTP mocks rather
than this renderer fixture.

Native QA used an optimized, uninstrumented, ad-hoc-signed macOS release bundle
under `au.edu.ldaca.wordflow.test`, with a synthetic project saved outside the
checkout. Native WebKit displayed aligned highlights on all five page types,
updated extracted text alongside row navigation, and handled zoom, fit and page
navigation. Selecting a PDF through the OS chooser showed the China consent
notice; declining left only the inspection task and created no import output.
The test app was closed after QA. Production identity and storage were untouched.
The Task Centre follow-up verified PDF filename and batch labels, OCR progress
stages, cancellation and history retention in runtime/frontend tests. The rebuilt
native Test release showed the PDF task and its missing-token failure in both
the sidebar and history, with no live credential input or cloud submission.
Its process was confirmed stopped before Test-owned storage cleanup.

The 50 MiB probe runs inside the pinned application engine and covers rollback,
deduplication, Save As, selected/complete export, external-file deletion and reopen.
Ownership tests cover clones, renamed fields, materialization, stacked source
unions, private/hidden owners, final cleanup and both concurrent owner/collector
transaction orders. A private UUID stamp is needed because unchanged-value
updates do not provide DuckDB conflict protection.

## Task report and row schema follow-up

Retained import reports now render only after their task finishes; completed
HTTP responses remain immediately available. Queued, running and cancelling
imports use existing progress and cancellation controls. Finished partial,
failed and cancelled reports remain inspectable in Tasks, history and Data Loader.
The regression reproduced the premature summary before the fix. All 30 focused
frontend tests and the full 840-test frontend suite passed, together with the
18 Node checks, formatting, lint, tooling types, dependency checks and build.

The PDF schema regression reproduced the previous nine-column output. New
imports publish only `document` and annotated `source`, preserving multilingual
text, empty blocks, table markup, preferred document selection and provider order.
Eight focused PDF tests and all 361 backend/server tests passed; 20 existing
explicit ignores remain. The browser geometry fixture now uses the two-column
shape while retaining the renamed provenance field.
This earlier two-column shape is superseded by the analysis-column follow-up below.

Strict backend/server Clippy, Rust formatting and generated API checks passed.
Nine Chrome scenarios passed across Task Centre, Data Loader and PDF viewing,
including the pending-to-failed task transition and aligned original regions on
all five page types with the two-column fixture. The test runtime was prebuilt
after an initial Cargo build-lock startup timeout. This follow-up used browser
QA and mock provider results, with no live OCR upload.

## Row Details layout follow-up

The PDF action now lives in the fixed dialog header. The extracted text and
original have independent scroll areas, with the original on the right and row
navigation below both panes. Narrow dialogs stack the panes. PDF.js and OCR
highlights remain, as confirmed by the user.

Six focused component tests and the full 841-test frontend suite passed, along
with 18 Node checks, formatting, strict lint, tooling types, dependency/source
checks, production build, documentation drift and version checks. Chrome
acceptance verifies the header and pane positions, the stacked layout at a
480-pixel viewport, and aligned highlights on all five synthetic page types.

Native computer-use QA used a fresh optimized, uninstrumented, ad-hoc-signed
macOS Test release (`au.edu.ldaca.wordflow.test`). It confirmed the initial
header action, right-side original, synchronized row/page navigation and aligned
highlights on normal, rotated and cropped pages. The app was quit and Test-owned
storage cleaned afterward. No live OCR upload was performed.

## Consent wording follow-up

The consent dialog omits the session-explanation sentence and uses the standard
red button style for **Understand and continue**. Session consent behavior is
unchanged. All 10 local-import tests and the full 841-test frontend check passed,
including lint, build and documentation checks. The isolated, uninstrumented
macOS Test release displayed the updated dialog for a synthetic PDF; cancellation
submitted no OCR job. The Test process was quit before its storage was cleaned.

## PDF analysis-column follow-up

New PDF imports expose `document`, `block_id`, `block_label`, nullable
`block_order`, nullable `group_id` and physical `page` as regular columns.
`location` replaces `source` and holds file/page references and geometry, with no
nested page number. Page IDs and annotated page-number maps preserve the
association across renames, nested analysis rows, mapped stacks, materialization
and portable exports. A changed or mismatched page from the same PDF cannot
highlight another region. Existing source STRUCTs remain readable; previously
discarded provider metadata is not reconstructed or silently invented.

All 10 focused PDF Rust tests and 10 focused frontend provenance/viewer tests
passed. The complete backend/server suites passed 364 tests, with the existing
20 explicit ignores. The frontend passed 845 tests, 18 Node checks and three
version checks, plus formatting, strict lint, tooling types, dependency/source
checks, build and documentation checks. Strict Rust Clippy, formatting, generated
API checks, documentation links and patch whitespace checks passed.

Chrome acceptance passed with the actual bundled renderer on all five page
types, using renamed `sheet` and `original` fields to verify semantic resolution.
The final uninstrumented macOS Test release built and opened the seven-column
synthetic project. Native viewer interaction could not be completed through the
available macOS automation: the window remained in a background desktop group
and coordinate input was rejected. This is not a native highlight acceptance
claim. The Test app was quit and its storage cleaned. No live OCR upload occurred.

## Remaining setup gate

The native build token is configured in the ignored, owner-only local direnv
file and the repository's `PADDLEOCR_ACCESS_TOKEN` GitHub Actions secret.
The native packaging presence check passed through `direnv exec`. The remote
default-branch workflows do not yet contain the local token-wiring changes;
those changes must reach the build ref before GitHub builds can consume it.

Reconfirm this account's stated shared 5,000-document daily
allowance and service location, and confirm model availability with a small
non-sensitive PDF. Then accept signed production packages on their actual targets.
No live OCR request or production release was performed in this change.
