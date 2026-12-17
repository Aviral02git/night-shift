import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createTarget } from './workload.mjs';
import { logLine, safeEnv } from './lib/state.mjs';
import { omegaBin, tirionBin, toolEnv } from './lib/omega.mjs';

// Unattended night run: keeps handing the crew fresh targets until the deadline,
// one checkpointed pass at a time, and appends every outcome to runs/night-shift.log.
// A failed pass is logged and the run moves to the next target instead of dying.

export function sleepSeconds(seconds) {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, seconds * 1000);
}

export function defaultRunPass({ target, workdir }) {
    // The pass runs with a fixed PATH, so hand the resolved tool locations down
    // instead of letting the child look them up.
    const result = spawnSync(process.execPath, ['crew/main.js', '--target', target, '--workdir', workdir], {
        encoding: 'utf8',
        timeout: 15 * 60 * 1000,
        env: toolEnv({ OMEGA_BIN: omegaBin(), TIRION_BIN: tirionBin() })
    });
    return { status: result.status, out: (result.stdout || '') + (result.stderr || '') };
}

export async function runNight({
    hours = 6,
    queue = 'runs/queue',
    pauseSeconds = 5,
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

    while (now() < deadline) {
        const target = makeTarget(queue, pass);
        const workdir = path.join('runs', `pass-${String(pass).padStart(3, '0')}`);
        logLine('runs', 'night', `pass ${pass} start target=${target}`);

        const result = runPass({ target, workdir });
        fs.mkdirSync(workdir, { recursive: true });
        fs.writeFileSync(path.join(workdir, 'pass-console.txt'), result.out || '', 'utf8');

        if (result.status === 0) {
            ok++;
            logLine('runs', 'night', `pass ${pass} done`);
        } else {
            failed++;
            logLine('runs', 'night', `pass ${pass} failed exit=${result.status}`);
        }

        pass++;
        const remaining = deadline - now();
        if (remaining <= 0) break;
        // Always wait a little, so a clock that does not advance cannot spin the loop.
        sleep(Math.min(pauseSeconds, Math.max(1, Math.ceil(remaining / 1000))));
    }

    logLine('runs', 'night', `night run finished passes=${pass - 1} ok=${ok} failed=${failed}`);
    return { passes: pass - 1, ok, failed };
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
