import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { build } from '../../scripts/build.mjs';
import { ROOT } from '../helpers.mjs';

test('index.html is the current build of src/', () => {
  assert.equal(readFileSync(join(ROOT, 'index.html'), 'utf8'), build().html, 'run `node scripts/build.mjs`');
});
test('every inline script in index.html parses', () => {
  const html = readFileSync(join(ROOT, 'index.html'), 'utf8');
  const blocks = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]);
  assert.ok(blocks.length >= 3);
  for (const b of blocks) new Function(b);   // throws on a syntax error; nothing is executed
});
