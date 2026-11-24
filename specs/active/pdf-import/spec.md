# PDF import and reliable partial imports

Implementation requested directly by the user on 22 October 2026. No tracker mutation is part of this change.

## Accepted contract

PDF selection, folders, ZIPs and browser libraries use PaddleOCR-VL-1.6 with the native embedded build token. One PDF produces one Data Block containing every returned layout block and explicit Arrow-annotated geometry. Originals are SHA-256-deduplicated private project BLOBs. Managed provenance fields own source bytes; their last removal deletes the original. Row Details offers a highlighted original through bundled PDF.js.

PDF rows expose `document`, `block_id`, `block_label`, nullable `block_order`,
nullable `group_id` and one-based physical `page` as regular columns. `location`
holds the embedded-file ID and page geometry, without repeating `page`. Semantic
location/page annotations share stable page references, preserving their
association across renames and transformations. Existing source STRUCTs remain
readable. File path, base name and extension columns are omitted. Provider
response order, empty content, table markup and nullable provider metadata are
preserved.

Row Details keeps **Show original PDF** in its upper-right header and displays
the original to the right of the extracted content. The user confirmed retaining
bundled PDF.js so OCR-region highlights remain available.

Session consent explicitly states that PDFs are sent to PaddleOCR servers in China. No retained OCR cache, resumable ledger, local provider-size/page caps, automatic splitting, personal-token setup or new hosted gateway is introduced. The user reports an account allowance of 5,000 documents/day; provider responses remain authoritative.

Imports commit independently by PDF, ordinary table, worksheet, sample dataset or SQL source. Existing combined outputs remain atomic. Completed outputs survive subsequent failure or cancellation. Task-owned reports retain failures and not-started inputs through webview reload.

Source storage upgrades format 1/2 to 3 only in a successful PDF transaction. Save As and portable project exports retain required originals. Credentials never enter projects, reports, browser assets or logs.

## Acceptance

See [implementation tasks](tasks.md). Live service checks and production release acceptance require the token that the user will supply later. No live OCR requests are authorized by the mock verification stage.
