import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

// Run a child with a hard timeout, capturing its output in files rather than pipes.
// A tool that starts a background daemon inheriting the parent's pipes can keep a
// pipe open forever, and a pipe-reading wait then blocks past the timeout. Files
// cannot be held open that way, so the call returns when the child exits or the
// timeout fires, whichever comes first.
export function runCapture({ bin, args = [], cwd, env, timeoutMs = 120000, killSignal = 'SIGKILL', spawn = spawnSync }) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'crew-proc-'));
    const outPath = path.join(dir, 'stdout.txt');
    const errPath = path.join(dir, 'stderr.txt');
    const outFd = fs.openSync(outPath, 'w');
    const errFd = fs.openSync(errPath, 'w');

    let result;
    try {
        result = spawn(bin, args, {
            cwd,
            env,
            stdio: ['ignore', outFd, errFd],
            timeout: timeoutMs,
            killSignal
        });
    } finally {
        fs.closeSync(outFd);
        fs.closeSync(errFd);
    }

    const read = (p) => {
        try {
            return fs.readFileSync(p, 'utf8');
        } catch {
            return '';
        }
    };
    const stdout = read(outPath);
    const stderr = read(errPath);
    fs.rmSync(dir, { recursive: true, force: true });

    const timedOut = Boolean(result && (result.signal === killSignal || result.error?.code === 'ETIMEDOUT'));
    return {
        status: result ? result.status : null,
        signal: result ? result.signal : null,
        stdout,
        stderr,
        timedOut,
        error: result && result.error ? result.error.message : null
    };
}
