import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runNight, defaultRunPass } from '../run-night.mjs';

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

test('defaultRunPass reports a pass that exits cleanly', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'crew-pass-'));
    fs.mkdirSync(path.join(dir, 'crew'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'crew', 'main.js'), 'process.stdout.write("stub pass");', 'utf8');
    const result = await defaultRunPass({ target: 'fixture', workdir: path.join(dir, 'runs', 'pass-001'), timeoutMs: 20000, cwd: dir });
    assert.equal(result.timedOut, false);
    assert.equal(result.status, 0);
    assert.match(fs.readFileSync(path.join(dir, 'runs', 'pass-001', 'pass-console.txt'), 'utf8'), /stub pass/);
});

test('defaultRunPass kills a pass that hangs and reports the timeout', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'crew-pass-'));
    fs.mkdirSync(path.join(dir, 'crew'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'crew', 'main.js'), 'setTimeout(function () {}, 60000);', 'utf8');
    const result = await defaultRunPass({ target: 'fixture', workdir: path.join(dir, 'runs', 'pass-001'), timeoutMs: 400, cwd: dir });
    assert.equal(result.timedOut, true);
    assert.ok(result.signal === 'SIGKILL' || result.status !== 0);
});

test('tirionProviderEnv passes a configured provider through and nothing else', async () => {
    const { tirionProviderEnv } = await import('../lib/omega.mjs');
    const saved = { ...process.env };
    try {
        delete process.env.CREW_PROVIDER_PROFILE;
        delete process.env.CREW_BASE_MODEL;
        assert.deepEqual(tirionProviderEnv(), {});
        process.env.CREW_PROVIDER_PROFILE = 'groq';
        process.env.CREW_BASE_MODEL = 'openai/gpt-oss-120b';
        assert.deepEqual(tirionProviderEnv(), {
            TIRION_BUILD_PROVIDER_PROFILE: 'groq',
            TIRION_BUILD_BASE_MODEL: 'openai/gpt-oss-120b'
        });
    } finally {
        for (const key of ['CREW_PROVIDER_PROFILE', 'CREW_BASE_MODEL']) {
            if (saved[key] === undefined) delete process.env[key]; else process.env[key] = saved[key];
        }
    }
});

test('min-interval spaces pass starts and is off by default', async () => {
    await inTemp(async () => {
        let clock = 0;
        const starts = [];
        const now = () => clock;
        const sleep = (seconds) => { clock += seconds * 1000; };
        const runPass = ({ workdir }) => {
            starts.push(clock);
            fs.mkdirSync(workdir, { recursive: true });
            return Promise.resolve({ status: 0, out: 'ok' });
        };
        await runNight({ hours: 0.02, pauseSeconds: 1, minIntervalSeconds: 60, now, sleep, runPass, queue: 'q', makeTarget: (q, i) => `${q}/fixture-${i}` });
        assert.ok(starts.length >= 2, 'more than one pass in the window');
        for (let i = 1; i < starts.length; i++) {
            assert.ok(starts[i] - starts[i - 1] >= 60000, `pass ${i + 1} started ${starts[i] - starts[i - 1]}ms after the last`);
        }
    });
});

test('a quota stop waits for the allowance instead of firing the next pass', async () => {
    await inTemp(async () => {
        let clock = 0;
        const now = () => clock;
        const waits = [];
        const sleep = (seconds) => { waits.push(seconds); clock += seconds * 1000; };
        const runPass = ({ workdir }) => {
            fs.mkdirSync(workdir, { recursive: true });
            if (workdir.endsWith('pass-001')) {
                fs.writeFileSync(path.join(workdir, 'quota.json'), JSON.stringify({ source: 'fixer/tirion', retryAfterMs: 600000 }), 'utf8');
                return Promise.resolve({ status: 1, out: 'quota' });
            }
            return Promise.resolve({ status: 0, out: 'ok' });
        };
        const result = await runNight({ hours: 1, pauseSeconds: 1, now, sleep, runPass, queue: 'q', makeTarget: (q, i) => `${q}/fixture-${i}` });
        assert.equal(result.quotaWaits, 1);
        assert.ok(waits.includes(600), `waited ${waits.join(',')}`);
        const log = fs.readFileSync(path.join('runs', 'night-shift.log'), 'utf8');
        assert.match(log, /pass 1 quota stop \(fixer\/tirion\), waiting 600s/);
        assert.match(log, /quota_waits=1/);
        assert.ok(result.ok >= 1, 'the night carried on after the wait');
    });
});

test('a quota stop whose allowance returns after the window ends the night cleanly', async () => {
    await inTemp(async () => {
        let clock = 0;
        const now = () => clock;
        const sleep = (seconds) => { clock += seconds * 1000; };
        const runPass = ({ workdir }) => {
            fs.mkdirSync(workdir, { recursive: true });
            fs.writeFileSync(path.join(workdir, 'quota.json'), JSON.stringify({ source: 'scout/omega', retryAfterMs: 16 * 3600 * 1000 }), 'utf8');
            return Promise.resolve({ status: 1, out: 'quota' });
        };
        const result = await runNight({ hours: 1, pauseSeconds: 1, now, sleep, runPass, queue: 'q', makeTarget: (q, i) => `${q}/fixture-${i}` });
        assert.equal(result.passes, 1);
        const log = fs.readFileSync(path.join('runs', 'night-shift.log'), 'utf8');
        assert.match(log, /allowance returns after the window ends; night ended/);
    });
});

test('a quota error found in a pass file still backs the night off', async () => {
    await inTemp(async () => {
        let clock = 0;
        const now = () => clock;
        const sleep = (seconds) => { clock += seconds * 1000; };
        const runPass = ({ workdir }) => {
            fs.mkdirSync(workdir, { recursive: true });
            // The stage died before it could record anything, but its output says why.
            fs.writeFileSync(path.join(workdir, 'fixer-result.json'), JSON.stringify({ stdout: 'RESOURCE_EXHAUSTED: quota for this project is used up' }), 'utf8');
            return Promise.resolve({ status: 1, out: 'failed' });
        };
        const result = await runNight({ hours: 1, pauseSeconds: 1, now, sleep, runPass, queue: 'q', makeTarget: (q, i) => `${q}/fixture-${i}` });
        assert.ok(result.quotaWaits >= 1, `waited ${result.quotaWaits} times`);
        const log = fs.readFileSync(path.join('runs', 'night-shift.log'), 'utf8');
        assert.match(log, /quota stop \(pass\/fixer-result\.json\)/);
    });
});

test('a new night does not inherit an earlier night’s pass checkpoints', async () => {
    await inTemp(async () => {
        let clock = 0;
        const now = () => clock;
        const sleep = (seconds) => { clock += seconds * 1000; };
        const seen = [];
        // A pass writes its checkpoint the way crew/main.js does.
        const runPass = ({ workdir }) => {
            fs.mkdirSync(workdir, { recursive: true });
            fs.writeFileSync(path.join(workdir, 'state.json'),
                JSON.stringify({ completed: ['scout', 'fixer', 'checker', 'reporter'] }), 'utf8');
            seen.push(workdir);
            return Promise.resolve({ status: 0, out: 'ok' });
        };

        // An earlier night, in the old flat layout, with a finished checkpoint.
        fs.mkdirSync(path.join('runs', 'pass-001'), { recursive: true });
        fs.writeFileSync(path.join('runs', 'pass-001', 'state.json'),
            JSON.stringify({ completed: ['scout', 'fixer', 'checker', 'reporter'] }), 'utf8');

        await runNight({ hours: 0.001, pauseSeconds: 1, now, sleep, runPass, queue: 'q', runId: 'run-a', makeTarget: (q, i) => `${q}/fixture-${i}` });

        assert.equal(seen[0], path.join('runs', 'run-a', 'pass-001'));
        assert.ok(!seen[0].startsWith(path.join('runs', 'pass-')), 'the new night did not write into the old flat pass directory');
    });
});

test('a restart with the same run id resumes the same pass directories', async () => {
    await inTemp(async () => {
        let clock = 0;
        const now = () => clock;
        const sleep = (seconds) => { clock += seconds * 1000; };
        const seen = [];
        const runPass = ({ workdir }) => {
            fs.mkdirSync(workdir, { recursive: true });
            seen.push(workdir);
            return Promise.resolve({ status: 0, out: 'ok' });
        };
        await runNight({ hours: 0.001, pauseSeconds: 1, now, sleep, runPass, queue: 'q', runId: 'run-b', makeTarget: (q, i) => `${q}/fixture-${i}` });
        const first = seen[0];
        clock = 0;
        seen.length = 0;
        await runNight({ hours: 0.001, pauseSeconds: 1, now, sleep, runPass, queue: 'q', runId: 'run-b', makeTarget: (q, i) => `${q}/fixture-${i}` });
        assert.equal(seen[0], first, 'the restart reused the run’s pass directory, so its checkpoint is found');
        const log = fs.readFileSync(path.join('runs', 'night-shift.log'), 'utf8');
        assert.match(log, /run run-b start/);
    });
});

test('two nights get different run ids by default', async () => {
    await inTemp(async () => {
        let clock = 0;
        const now = () => clock;
        const sleep = (seconds) => { clock += seconds * 1000; };
        const seen = [];
        const runPass = ({ workdir }) => {
            fs.mkdirSync(workdir, { recursive: true });
            seen.push(workdir);
            return Promise.resolve({ status: 0, out: 'ok' });
        };
        const a = await runNight({ hours: 0.001, pauseSeconds: 1, now, sleep, runPass, queue: 'q', makeTarget: (q, i) => `${q}/fixture-${i}` });
        clock = 0;
        await runNight({ hours: 0.001, pauseSeconds: 1, now, sleep, runPass, queue: 'q', makeTarget: (q, i) => `${q}/fixture-${i}` });
        assert.ok(a.runId.startsWith('run-'));
        assert.notEqual(seen[0], seen[1], 'each night has its own pass directory');
    });
});
