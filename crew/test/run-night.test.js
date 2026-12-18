import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runNight } from '../run-night.mjs';

function inTemp(fn) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'crew-night-'));
    const cwd = process.cwd();
    process.chdir(dir);
    return Promise.resolve(fn(dir)).finally(() => process.chdir(cwd));
}

test('runNight keeps passing work until the deadline and logs each pass', async () => {
    await inTemp(async () => {
        let clock = 0;
        const now = () => clock;
        const sleep = (seconds) => { clock += seconds * 1000; };
        const runPass = ({ target, workdir }) => {
            fs.mkdirSync(workdir, { recursive: true });
            return Promise.resolve({ status: workdir.endsWith('pass-002') ? 1 : 0, out: `pass for ${target}` });
        };

        const result = await runNight({ hours: 0.001, pauseSeconds: 1, now, sleep, runPass, queue: 'q', makeTarget: (q, i) => `${q}/fixture-${i}` });

        assert.ok(result.passes >= 2);
        assert.equal(result.ok + result.failed, result.passes);
        assert.equal(result.failed, 1);
        const log = fs.readFileSync(path.join('runs', 'night-shift.log'), 'utf8');
        assert.match(log, /pass 1 start target=q\/fixture-1/);
        assert.match(log, /pass 2 failed exit=1/);
        assert.match(log, /night run finished passes=/);
    });
});

test('a pass that never returns is killed by the watchdog and the night continues', async () => {
    await inTemp(async () => {
        let clock = 0;
        const now = () => clock;
        const sleep = (seconds) => { clock += seconds * 1000; };
        const calls = [];
        // Pass 1 hangs forever, pass 2 completes. The loop must survive pass 1.
        const runPass = ({ target, workdir }) => {
            calls.push(workdir);
            fs.mkdirSync(workdir, { recursive: true });
            if (workdir.endsWith('pass-001')) {
                return new Promise(() => {});
            }
            return Promise.resolve({ status: 0, out: 'finished' });
        };

        const result = await runNight({
            hours: 0.001,
            pauseSeconds: 1,
            passTimeoutMs: 50,
            now,
            sleep,
            runPass,
            queue: 'q',
            makeTarget: (q, i) => `${q}/fixture-${i}`
        });

        assert.equal(result.timedOut, 1);
        assert.ok(result.ok >= 1, 'later passes still run');
        assert.equal(result.ok + result.failed, result.passes);
        const log = fs.readFileSync(path.join('runs', 'night-shift.log'), 'utf8');
        assert.match(log, /pass 1 timeout after 0s, killed and skipped/);
        assert.match(log, /pass 2 done/);
        assert.match(log, /timed_out=1/);
    });
});
