# Verification

- [x] Shared Files interface and import workflow, including manager Import actions.
- [x] Browser transfers, directory paths, conflict prompts and selective retries.
- [x] Rust upload/folder conflict contract and generated declarations.
- [x] Full frontend check: 858 tests, 18 Node checks, formatting, lint, tooling
  types, Knip, build, documentation and version checks passed.
- [x] Full backend/server suite: 365 passed, 20 existing explicit ignores;
  formatting, strict Clippy and generated API checks passed.
- [x] Server tests include explicit conflict/default suffix HTTP behavior.
- [x] Browser acceptance: two real-server scenarios passed, including direct
  selection, explicit conflict renaming, manager upload-only behavior and imports,
  project rename/switch/reopen, and light/dark layouts at 1600px and 800px.
- [x] Native acceptance: uninstrumented, ad-hoc-signed macOS release under Test
  identity. Native chooser imported the synthetic CSV directly; Recent files
  created its second independent Data Block. Task history retained successful
  imports. The PDF consent dialog appeared and Cancel left the three existing
  Data Blocks unchanged. The Test process exited and Test-owned storage was cleaned.
- [x] Final directory-collision HTTP regression and strict Clippy passed.
- [x] Documentation sync, 365-file internal-link check and final diff review.

Browser acceptance found and corrected a root-hosting regression: the empty
same-origin server base must be distinguished from an unavailable server adapter.
Root and prefixed hosting have regression coverage. Final acceptance used rebuilt
host and native bundles after the shared Rust build directory was removed during
QA. No real OCR submission, production storage change or remote publication was
performed.
