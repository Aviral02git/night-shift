import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { scanTree, walkJsFiles } from '../lib/scan.mjs';
import { createTarget } from '../workload.mjs';

test('scanTree reports the duplicated block in a target tree', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'crew-scan-'));
    const target = createTarget(root, 1);
    const result = scanTree(path.join(target, 'src'));

    assert.ok(result.scanned.length >= 3);
    assert.ok(result.blockCount >= 1);
    assert.equal(result.minLines, 6);
    assert.ok(result.blocks[0].occurrences.length >= 2);
});

test('walkJsFiles ignores missing directories and non-js files', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'crew-walk-'));
    fs.writeFileSync(path.join(root, 'a.js'), 'export const a = 1;\n', 'utf8');
    fs.writeFileSync(path.join(root, 'notes.md'), 'text\n', 'utf8');
    fs.mkdirSync(path.join(root, 'nested'));
    fs.writeFileSync(path.join(root, 'nested', 'b.js'), 'export const b = 2;\n', 'utf8');

    const files = walkJsFiles(root);
    assert.equal(files.length, 2);
    assert.deepEqual(walkJsFiles(path.join(root, 'missing')), []);
});
