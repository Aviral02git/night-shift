import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runNight } from '../run-night.mjs';

test('runNight keeps passing work until the deadline and logs each pass', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'crew-night-'));
    const cwd = process.cwd();
    process.chdir(dir);
    try {
        let clock = 0;
        const now = () => clock;
        const sleep = (seconds) => { clock += seconds * 1000; };
        const runPass = ({ target, workdir }) => {
            fs.mkdirSync(workdir, { recursive: true });
            return { status: workdir.endsWith('pass-002') ? 1 : 0, out: `pass for ${target}` };
        };

        const result = await runNight({ hours: 0.001, pauseSeconds: 1, now, sleep, runPass, queue: 'q', makeTarget: (q, i) => `${q}/fixture-${i}` });

        assert.ok(result.passes >= 2);
        assert.equal(result.ok + result.failed, result.passes);
        assert.equal(result.failed, 1);
        const log = fs.readFileSync(path.join('runs', 'night-shift.log'), 'utf8');
        assert.match(log, /pass 1 start target=q\/fixture-1/);
        assert.match(log, /pass 2 failed exit=1/);
        assert.match(log, /night run finished passes=/);
        assert.ok(fs.existsSync(path.join('runs', 'pass-001', 'pass-console.txt')));
    } finally {
        process.chdir(cwd);
    }
});
