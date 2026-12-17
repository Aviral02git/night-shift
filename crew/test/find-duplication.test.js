import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { findDuplicateBlocks } from '../lib/find-duplication.mjs';

test('finds duplicate 6-line block across two temp files', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'duplication-test-'));
  const file1 = path.join(tmpDir, 'file1.js');
  const file2 = path.join(tmpDir, 'file2.js');

  const sharedBlock = [
    'function foo() {',
    '  console.log("hello");',
    '  const a = 1;',
    '  const b = 2;',
    '  return a + b;',
    '}'
  ].join('\n');

  fs.writeFileSync(file1, `// file 1 preamble\n\n${sharedBlock}\n\n// file 1 postamble\n`);
  fs.writeFileSync(file2, `// file 2 preamble\n\n${sharedBlock}\n\n// file 2 postamble\n`);

  const results = findDuplicateBlocks([file1, file2], { minLines: 6 });

  assert.equal(results.length, 1);
  assert.equal(results[0].lineCount, 6);
  assert.equal(results[0].text, sharedBlock);
  assert.equal(results[0].occurrences.length, 2);

  const paths = results[0].occurrences.map(o => o.path).sort();
  assert.deepEqual(paths, [file1, file2].sort());

  // Clean up
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('returns empty result when no shared block exists', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'duplication-test-'));
  const file1 = path.join(tmpDir, 'file1.js');
  const file2 = path.join(tmpDir, 'file2.js');

  const block1 = [
    'line one here',
    'line two here',
    'line three here',
    'line four here',
    'line five here',
    'line six here'
  ].join('\n');

  const block2 = [
    'completely different',
    'lines in file two',
    'with no overlap',
    'what so ever here',
    'extra line number five',
    'extra line number six'
  ].join('\n');

  fs.writeFileSync(file1, block1);
  fs.writeFileSync(file2, block2);

  const results = findDuplicateBlocks([file1, file2], { minLines: 6 });

  assert.equal(results.length, 0);

  // Clean up
  fs.rmSync(tmpDir, { recursive: true, force: true });
});
