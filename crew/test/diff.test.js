import test from 'node:test';
import assert from 'node:assert/strict';
import { diffOps, unifiedDiff, passPatch } from '../lib/diff.mjs';

const BEFORE = ['const a = 1;', 'if (tier === "gold") {', '  rate = 0.15;', '}', 'const b = 2;', 'const c = 3;'].join('\n');
const AFTER = ['const a = 1;', "import { rateFor } from './tiers.js';", 'const b = 2;', 'const c = 3;'].join('\n');

test('an unchanged file has no diff', () => {
    assert.equal(unifiedDiff(BEFORE, BEFORE), '');
});

test('a diff names both sides of the file and the changed lines', () => {
    const patch = unifiedDiff(BEFORE, AFTER, { path: 'src/pricing.js' });
    assert.match(patch, /^--- a\/src\/pricing\.js$/m);
    assert.match(patch, /^\+\+\+ b\/src\/pricing\.js$/m);
    assert.match(patch, /^@@ -\d+,\d+ \+\d+,\d+ @@$/m);
    assert.match(patch, /^-if \(tier === "gold"\) \{$/m);
    assert.match(patch, /^\+import \{ rateFor \} from '\.\/tiers\.js';$/m);
    // Context lines keep their leading space, so `patch` can read the result.
    assert.match(patch, /^ const a = 1;$/m);
});

test('a created file is shown as all added lines', () => {
    const patch = unifiedDiff('', 'export const x = 1;\n', { path: 'src/tiers.js' });
    assert.match(patch, /^\+export const x = 1;$/m);
    assert.doesNotMatch(patch, /^-/m.source === '^-' ? /^-export/m : /^-export/m);
});

test('diffOps keeps the order of a removal before an addition', () => {
    const ops = diffOps('a\nb\n', 'a\nc\n');
    assert.deepEqual(ops.map(op => op.type), [' ', '-', '+']);
});

test('a file too large for the table is reported as removed then added', () => {
    const big = Array.from({ length: 2001 }, (_, index) => `line ${index}`).join('\n');
    const other = Array.from({ length: 2001 }, (_, index) => `other ${index}`).join('\n');
    const ops = diffOps(big, other);
    assert.equal(ops.length, 4002);
    assert.ok(ops.slice(0, 2001).every(op => op.type === '-'));
    assert.ok(ops.slice(2001).every(op => op.type === '+'));
});

test('a patch longer than the ceiling says it was cut', () => {
    const big = Array.from({ length: 300 }, (_, index) => `line ${index}`).join('\n');
    const cut = passPatch({ created: [{ path: 'src/big.js', lines: 300, patch: unifiedDiff('', big, { path: 'src/big.js' }) }] }, { maxLines: 20 });
    assert.equal(cut.truncated, true);
    assert.match(cut.text, /patch cut after 20 lines/);
    assert.ok(cut.totalLines > 20);
});

test('a short patch is passed through whole', () => {
    const whole = passPatch({ modified: [{ path: 'src/a.js', added: 1, removed: 1, patch: unifiedDiff('a\n', 'b\n', { path: 'src/a.js' }) }] });
    assert.equal(whole.truncated, false);
    assert.match(whole.text, /^--- a\/src\/a\.js$/m);
});
