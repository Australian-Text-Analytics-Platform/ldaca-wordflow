import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

test('production packaging fails clearly without printing credentials', () => {
  const env={...process.env};delete env.PADDLEOCR_ACCESS_TOKEN;
  const script=fileURLToPath(new URL('./require-ocr-token.mjs',import.meta.url));
  const missing=spawnSync(process.execPath,[script],{env,encoding:'utf8'});
  assert.equal(missing.status,1);assert.match(missing.stderr,/PADDLEOCR_ACCESS_TOKEN is required/);
  const marker='synthetic-packaging-token-marker';
  const supplied=spawnSync(process.execPath,[script],{env:{...env,PADDLEOCR_ACCESS_TOKEN:marker},encoding:'utf8'});
  assert.equal(supplied.status,0);assert.ok(!`${supplied.stdout}${supplied.stderr}`.includes(marker));
});
