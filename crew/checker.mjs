import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { logLine } from './lib/state.mjs';

export async function run({ target, workdir }) {
    const result = spawnSync('node', ['--test'], { cwd: target, encoding: 'utf8' });
    const output = (result.stdout || '') + (result.stderr || '');
    fs.mkdirSync(workdir, { recursive: true });
    fs.writeFileSync(path.join(workdir, 'tests.txt'), output, 'utf8');
    logLine(workdir, 'checker', 'exit ' + result.status);
    if (result.status !== 0) {
        throw new Error('tests failed');
    }
}
