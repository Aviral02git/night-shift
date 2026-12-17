import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createTarget } from './workload.mjs';
import { logLine, safeEnv } from './lib/state.mjs';

// Unattended night run: keeps handing the crew fresh targets until the deadline,
// one checkpointed pass at a time, and appends every outcome to runs/night-shift.log.
// A failed pass is logged and the run moves to the next target instead of dying.

function parseArgs() {
    const args = process.argv.slice(2);
    const opts = { hours: 6, queue: 'runs/queue', pauseSeconds: 5 };
    for (let i = 0; i < args.length; i++) {
        if (args[i] === '--hours' && args[i + 1]) opts.hours = Number(args[++i]);
        else if (args[i] === '--queue' && args[i + 1]) opts.queue = args[++i];
        else if (args[i] === '--pause-seconds' && args[i + 1]) opts.pauseSeconds = Number(args[++i]);
    }
    return opts;
}

const opts = parseArgs();
const deadline = Date.now() + opts.hours * 3600 * 1000;
fs.mkdirSync(opts.queue, { recursive: true });

let pass = 1;
let ok = 0;
let failed = 0;

function sleepSeconds(seconds) {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, seconds * 1000);
}

while (Date.now() < deadline) {
    const target = createTarget(opts.queue, pass);
    const workdir = path.join('runs', `pass-${String(pass).padStart(3, '0')}`);
    logLine('runs', 'night', `pass ${pass} start target=${target}`);

    const result = spawnSync(process.execPath, ['crew/main.js', '--target', target, '--workdir', workdir], {
        encoding: 'utf8',
        timeout: 15 * 60 * 1000,
        env: safeEnv()
    });

    const out = (result.stdout || '') + (result.stderr || '');
    fs.mkdirSync(workdir, { recursive: true });
    fs.writeFileSync(path.join(workdir, 'pass-console.txt'), out, 'utf8');

    if (result.status === 0) {
        ok++;
        logLine('runs', 'night', `pass ${pass} done`);
    } else {
        failed++;
        logLine('runs', 'night', `pass ${pass} failed exit=${result.status}`);
    }

    pass++;
    if (Date.now() + opts.pauseSeconds * 1000 < deadline) {
        sleepSeconds(opts.pauseSeconds);
    }
}

logLine('runs', 'night', `night run finished passes=${pass - 1} ok=${ok} failed=${failed}`);
