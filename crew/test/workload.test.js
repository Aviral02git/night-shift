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

test('createTarget leaves an existing target alone', () => {
    const queue = fs.mkdtempSync(path.join(os.tmpdir(), 'crew-queue-'));
    const target = createTarget(queue, 1);
    fs.writeFileSync(path.join(target, 'src', 'pricing.js'), '// edited by the crew\n', 'utf8');
    createTarget(queue, 1);
    assert.equal(fs.readFileSync(path.join(target, 'src', 'pricing.js'), 'utf8'), '// edited by the crew\n');
});
