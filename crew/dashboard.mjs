import fs from 'node:fs';
import path from 'node:path';
import { finishNight } from './lib/deliver.mjs';

// Rebuild the night's dashboard and digest from a run directory, for a run that
// ended without them or after someone moved the files. Reads the pass files and
// writes the two pages; sends nothing unless the environment has mail or webhook
// settings, and can be told to send nothing at all with CREW_DIGEST_SEND=0.
//
// The argument is matched against the run directories that actually exist under
// runs/, and the directory used afterwards is the one found on disk rather than the
// text that was typed. Nothing outside runs/ can be read or written this way.

export const RUN_NAME = /^run-[A-Za-z0-9._-]+$/;

// The run directories this repository has, newest name first. Only a real directory
// under runs/ with a run name is offered, so a path with ".." in it can never match.
export function runDirectories(runsRoot = 'runs') {
    const root = path.resolve(runsRoot);
    let entries;
    try {
        entries = fs.readdirSync(root, { withFileTypes: true });
    } catch {
        return [];
    }
    return entries
        .filter(entry => entry.isDirectory() && RUN_NAME.test(entry.name))
        .map(entry => path.join(root, entry.name))
        .sort();
}

// The directory to report on: the one the argument names, or null when it names
// nothing that exists.
export function resolveRunDirectory(argument, runsRoot = 'runs') {
    if (!argument) return null;
    const wanted = path.resolve(argument);
    return runDirectories(runsRoot).find(dir => dir === wanted) || null;
}

// A log line is printed without control characters, so a run name cannot rewrite the
// terminal or the log it lands in.
export function printLine(message) {
    const text = String(message === undefined || message === null ? '' : message).replace(/[\u0000-\u001f\u007f]+/g, ' ');
    process.stdout.write(`${text}\n`);
}

const invokedDirectly = process.argv[1] && process.argv[1].endsWith('dashboard.mjs');
if (invokedDirectly) {
    const runDir = resolveRunDirectory(process.argv[2]);
    if (!runDir) {
        const known = runDirectories().map(dir => path.basename(dir));
        process.stderr.write(`Usage: node crew/dashboard.mjs <run directory under runs/>\n`);
        process.stderr.write(known.length
            ? `Run directories found: ${known.join(', ')}\n`
            : 'No run directories found under runs/.\n');
        process.exit(1);
    }
    finishNight({ runDir, env: process.env, log: printLine }).catch(err => {
        process.stderr.write(`${err.message}\n`);
        process.exit(1);
    });
}
