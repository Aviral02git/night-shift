import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createTarget } from './workload.mjs';
import { logLine } from './lib/state.mjs';
import { omegaBin, tirionBin, toolEnv } from './lib/omega.mjs';

// Unattended night run: keeps handing the crew fresh targets until the deadline,
// one checkpointed pass at a time, and appends every outcome to runs/night-shift.log.
// A pass that fails is logged and stepped over. A pass that hangs is killed by the
// watchdog and stepped over too, so the night never stalls on one stage.

export const PASS_TIMEOUT_MS = Number(process.env.PASS_TIMEOUT_MS || 45 * 60 * 1000);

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
        env: toolEnv({ OMEGA_BIN: omegaBin(), TIRION_BIN: tirionBin() })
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
    passTimeoutMs = PASS_TIMEOUT_MS,
    now = () => Date.now(),
    runPass = defaultRunPass,
    sleep = sleepSeconds,
    makeTarget = createTarget
}) {
    const deadline = now() + hours * 3600 * 1000;
    fs.mkdirSync(queue, { recursive: true });

    let pass = 1;
    let ok = 0;
    let failed = 0;
    let timedOut = 0;

    while (now() < deadline) {
        const target = makeTarget(queue, pass);
        const workdir = path.join('runs', `pass-${String(pass).padStart(3, '0')}`);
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

        pass++;
        const remaining = deadline - now();
        if (remaining <= 0) break;
        // Always wait a little, so a clock that does not advance cannot spin the loop.
        sleep(Math.min(pauseSeconds, Math.max(1, Math.ceil(remaining / 1000))));
    }

    logLine('runs', 'night', `night run finished passes=${pass - 1} ok=${ok} failed=${failed} timed_out=${timedOut}`);
    return { passes: pass - 1, ok, failed, timedOut };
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
if (invokedDirectly) {
    const args = process.argv.slice(2);
    const opts = { hours: 6, queue: 'runs/queue', pauseSeconds: 5 };
    for (let i = 0; i < args.length; i++) {
        if (args[i] === '--hours' && args[i + 1]) opts.hours = Number(args[++i]);
        else if (args[i] === '--queue' && args[i + 1]) opts.queue = args[++i];
        else if (args[i] === '--pause-seconds' && args[i + 1]) opts.pauseSeconds = Number(args[++i]);
    }
    runNight(opts).catch(err => {
        console.error(err);
        process.exit(1);
    });
}
