import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createTarget } from './workload.mjs';
import { logLine } from './lib/state.mjs';
import { readQuota, isQuotaText, recordQuota } from './lib/quota.mjs';
import { omegaBin, tirionBin, toolEnv } from './lib/omega.mjs';
import { finishNight } from './lib/deliver.mjs';

// Unattended night run: keeps handing the crew fresh targets until the deadline,
// one checkpointed pass at a time, and appends every outcome to runs/night-shift.log.
// A pass that fails is logged and stepped over. A pass that hangs is killed by the
// watchdog and stepped over too, so the night never stalls on one stage.

export const PASS_TIMEOUT_MS = Number(process.env.PASS_TIMEOUT_MS || 45 * 60 * 1000);
// How long to hold off after a provider quota error when the provider did not say
// when the allowance comes back. Gemini's daily window is hours, so wait long.
export const QUOTA_WAIT_MS = Number(process.env.QUOTA_WAIT_MS || 30 * 60 * 1000);

// Every night gets its own pass directory namespace. A checkpoint belongs to the
// run that wrote it: a restart of the same run resumes, a new night starts clean.
export function newRunId(at = new Date()) {
    const stamp = at.toISOString().replace(/[:.]/g, '-').replace('Z', '');
    const suffix = Math.random().toString(36).slice(2, 6);
    return `run-${stamp}-${suffix}`;
}

export function sleepSeconds(seconds) {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, seconds * 1000);
}

export function defaultRunPass({ target, workdir, timeoutMs = PASS_TIMEOUT_MS, cwd = process.cwd() }) {
    fs.mkdirSync(workdir, { recursive: true });
    const consolePath = path.join(workdir, 'pass-console.txt');
    const fd = fs.openSync(consolePath, 'w');
    const child = spawn(process.execPath, ['crew/main.js', '--target', target, '--workdir', workdir], {
        cwd,
        detached: true,
        stdio: ['ignore', fd, fd],
        // A pass writes its digest but does not mail it: the night sends one summary
        // at the end, so a six-hour run does not send a hundred messages.
        env: toolEnv({
            OMEGA_BIN: omegaBin(),
            TIRION_BIN: tirionBin(),
            CREW_DIGEST_SEND: process.env.CREW_DIGEST_SEND || '0'
        })
    });
    fs.closeSync(fd);

    return new Promise(resolve => {
        let timedOut = false;
        const timer = setTimeout(() => {
            timedOut = true;
            try {
                // The pass runs in its own process group, so the whole tree dies.
                process.kill(-child.pid, 'SIGKILL');
            } catch {}
        }, timeoutMs);

        child.on('error', err => {
            clearTimeout(timer);
            resolve({ status: null, timedOut, out: `pass failed to start: ${err.message}` });
        });
        child.on('exit', (code, signal) => {
            clearTimeout(timer);
            resolve({ status: code, signal, timedOut });
        });
    });
}

export async function runNight({
    hours = 6,
    queue = 'runs/queue',
    pauseSeconds = 5,
    minIntervalSeconds = 0,
    quotaWaitMs = QUOTA_WAIT_MS,
    runId = process.env.CREW_RUN_ID || newRunId(),
    passTimeoutMs = PASS_TIMEOUT_MS,
    now = () => Date.now(),
    runPass = defaultRunPass,
    sleep = sleepSeconds,
    makeTarget = createTarget,
    finish = finishNight
}) {
    const deadline = now() + hours * 3600 * 1000;
    fs.mkdirSync(queue, { recursive: true });

    logLine('runs', 'night', `run ${runId} start hours=${hours} min_interval=${minIntervalSeconds}s`);
    let pass = 1;
    let ok = 0;
    let failed = 0;
    let timedOut = 0;
    let quotaWaits = 0;
    const minIntervalMs = Math.max(0, minIntervalSeconds) * 1000;
    // When the last pass started, so the minimum interval is measured from there.
    let lastStart = null;

    while (now() < deadline) {
        if (minIntervalMs > 0 && lastStart !== null) {
            const waitMs = lastStart + minIntervalMs - now();
            if (waitMs > 0) {
                const room = deadline - now();
                if (waitMs >= room) {
                    logLine('runs', 'night', `window ends before the next slot, night ended`);
                    break;
                }
                sleep(Math.ceil(waitMs / 1000));
            }
        }
        lastStart = now();
        const target = makeTarget(queue, pass);
        const workdir = path.join('runs', runId, `pass-${String(pass).padStart(3, '0')}`);
        logLine('runs', 'night', `pass ${pass} start target=${target}`);

        const result = await withWatchdog(() => runPass({ target, workdir, timeoutMs: passTimeoutMs }), passTimeoutMs);
        fs.mkdirSync(workdir, { recursive: true });
        if (result && result.out) {
            fs.appendFileSync(path.join(workdir, 'pass-console.txt'), result.out, 'utf8');
        }

        if (result && result.timedOut) {
            timedOut++;
            failed++;
            logLine('runs', 'night', `pass ${pass} timeout after ${Math.round(passTimeoutMs / 1000)}s, killed and skipped`);
        } else if (result && result.status === 0) {
            ok++;
            logLine('runs', 'night', `pass ${pass} done`);
        } else {
            failed++;
            logLine('runs', 'night', `pass ${pass} failed exit=${result ? result.status : 'unknown'}`);
        }

        // A quota error is not the crew's fault and repeating it wastes the window:
        // wait for the allowance the provider named, or a long default, then resume.
        const quota = readQuota(workdir) || quotaFromPassFiles(workdir);
        if (quota) {
            quotaWaits++;
            const waitMs = Math.max(quota.retryAfterMs || quotaWaitMs, 1000);
            const waitSeconds = Math.ceil(waitMs / 1000);
            if (now() + waitMs >= deadline) {
                logLine('runs', 'night', `pass ${pass} quota stop (${quota.source}), allowance returns after the window ends; night ended`);
                pass++;
                break;
            }
            logLine('runs', 'night', `pass ${pass} quota stop (${quota.source}), waiting ${waitSeconds}s before the next pass`);
            sleep(waitSeconds);
            // The wait already served the pacing interval.
            lastStart = null;
        }

        pass++;
        const remaining = deadline - now();
        if (remaining <= 0) break;
        // Always wait a little, so a clock that does not advance cannot spin the loop.
        sleep(Math.min(pauseSeconds, Math.max(1, Math.ceil(remaining / 1000))));
    }

    logLine('runs', 'night', `night run finished passes=${pass - 1} ok=${ok} failed=${failed} timed_out=${timedOut} quota_waits=${quotaWaits} run=${runId}`);

    // One dashboard and one digest for the night. A report that cannot be written is
    // logged and does not fail the run: the pass logs are already on disk.
    let report = null;
    try {
        report = await finish({ runDir: path.join('runs', runId), env: process.env, log: message => logLine('runs', 'night', message) });
    } catch (err) {
        logLine('runs', 'night', `night report failed: ${err.message}`);
    }
    return { passes: pass - 1, ok, failed, timedOut, quotaWaits, runId, report };
}

// Stages record a quota error themselves; this is the backstop for a stage that
// failed before it could, so the night waits instead of firing another dead pass.
function quotaFromPassFiles(workdir) {
    const names = ['fixer-result.json', 'scout-agent.txt', 'checker-agent.txt', 'pass-console.txt'];
    for (const name of names) {
        const file = path.join(workdir, name);
        if (!fs.existsSync(file)) continue;
        const text = fs.readFileSync(file, 'utf8');
        if (isQuotaText(text)) return recordQuota(workdir, { text, source: `pass/${name}` });
    }
    return null;
}

// A pass gets the watchdog as well as its own internal timeouts: whichever fires
// first ends the pass and the loop moves on.
async function withWatchdog(startPass, passTimeoutMs) {
    let timer;
    const watchdog = new Promise(resolve => {
        timer = setTimeout(() => resolve({ status: null, timedOut: true, out: `\nwatchdog: pass exceeded ${passTimeoutMs} ms\n` }), passTimeoutMs);
    });
    try {
        return await Promise.race([startPass(), watchdog]);
    } finally {
        clearTimeout(timer);
    }
}

const invokedDirectly = process.argv[1] && process.argv[1].endsWith('run-night.mjs');
// A value typed on the command line becomes a directory name here, so it is checked
// before it is used: a run id is a plain name and a queue path has no parent hop.
export const RUN_ID = /^run-[A-Za-z0-9._-]{1,80}$/;

export function safeRelativeDir(value) {
    const text = String(value === undefined || value === null ? '' : value);
    const parts = text.split(/[\\/]+/);
    if (!text || text.startsWith('/') || parts.includes('..')) return null;
    return text;
}

if (invokedDirectly) {
    const args = process.argv.slice(2);
    const opts = { hours: 6, queue: 'runs/queue', pauseSeconds: 5 };
    const reject = message => {
        process.stderr.write(`${message}\n`);
        process.exit(1);
    };
    for (let i = 0; i < args.length; i++) {
        if (args[i] === '--hours' && args[i + 1]) opts.hours = Number(args[++i]);
        else if (args[i] === '--queue' && args[i + 1]) {
            const queue = safeRelativeDir(args[++i]);
            if (!queue) reject('--queue must be a relative path inside this directory');
            opts.queue = queue;
        } else if (args[i] === '--pause-seconds' && args[i + 1]) opts.pauseSeconds = Number(args[++i]);
        else if (args[i] === '--min-interval' && args[i + 1]) opts.minIntervalSeconds = Number(args[++i]);
        else if (args[i] === '--run-id' && args[i + 1]) {
            const runId = args[++i];
            if (!RUN_ID.test(runId)) reject('--run-id must look like run-<name>');
            opts.runId = runId;
        }
    }
    runNight(opts).catch(err => {
        console.error(err);
        process.exit(1);
    });
}
