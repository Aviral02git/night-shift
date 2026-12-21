import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createTarget, queueTarget } from '../workload.mjs';

test('createTarget copies the base fixture into a padded target folder', () => {
    const queue = fs.mkdtempSync(path.join(os.tmpdir(), 'crew-queue-'));
    const target = createTarget(queue, 7);
    assert.equal(target, queueTarget(queue, 7));
    assert.match(path.basename(target), /^fixture-007$/);
    assert.ok(fs.existsSync(path.join(target, 'package.json')));
    assert.ok(fs.existsSync(path.join(target, 'src', 'pricing.js')));
    assert.ok(fs.existsSync(path.join(target, 'test', 'pricing.test.js')));
});


test('createTarget re-seeds a queue directory left by an earlier night', async () => {
    const fs = await import('node:fs');
    const os = await import('node:os');
    const path = await import('node:path');
    const { createTarget } = await import('../workload.mjs');
    const queue = fs.mkdtempSync(path.join(os.tmpdir(), 'crew-queue-'));

    const first = createTarget(queue, 1);
    const fixedFile = path.join(first, 'src', 'tiers.js');
    fs.writeFileSync(fixedFile, '// the previous night already fixed this copy\n', 'utf8');

    const second = createTarget(queue, 1);
    assert.equal(second, first);
    assert.ok(!fs.existsSync(fixedFile), 'the fixed copy from the earlier night was cleared');
    assert.ok(fs.existsSync(path.join(second, 'src', 'pricing.js')), 'fresh fixture copied in');
});
