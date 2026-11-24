// Validate presence without including the value in diagnostics or build metadata.
if (!process.env.PADDLEOCR_ACCESS_TOKEN?.trim()) {
  process.stderr.write('PADDLEOCR_ACCESS_TOKEN is required for production packages.\n');
  process.exitCode = 1;
}
