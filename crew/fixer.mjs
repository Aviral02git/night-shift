import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { logLine } from './lib/state.mjs';

export async function run({ target, workdir }) {
    const findingsPath = path.join(workdir, 'findings.json');
    let findingsText = '';
    if (fs.existsSync(findingsPath)) {
        findingsText = fs.readFileSync(findingsPath, 'utf8');
    }
    const prompt = `Extract the duplicated discount-tier block from findings into ${target}/src/tiers.js exporting discountRateFor(customerTier) and import it in both pricing.js and invoice.js without changing behaviour. Findings:\n${findingsText}`;
    
    const tirionBin = process.env.TIRION_BIN || 'tirion';
    const result = spawnSync(tirionBin, [
        '--prompt', prompt,
        '--format', 'result-json',
        '--access', 'workspace',
        '--timeout', '85'
    ], { encoding: 'utf8' });

    const outputObj = {
        status: result.status,
        stdout: result.stdout,
        stderr: result.stderr
    };
    fs.mkdirSync(workdir, { recursive: true });
    fs.writeFileSync(path.join(workdir, 'fixer-result.json'), JSON.stringify(outputObj, null, 2), 'utf8');
    logLine(workdir, 'fixer', String(result.status));

    if (result.error || result.status !== 0) {
        throw new Error('tirion failed: ' + ((result.error && result.error.message) || result.status));
    }
}
