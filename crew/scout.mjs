import fs from 'node:fs';
import path from 'node:path';
import { findDuplicateBlocks } from './lib/find-duplication.mjs';
import { logLine } from './lib/state.mjs';

export async function run({ target, workdir }) {
    const srcDir = path.join(target, 'src');
    const files = [];
    function walk(dir) {
        if (!fs.existsSync(dir)) return;
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
            const fullPath = path.join(dir, entry.name);
            if (entry.isDirectory()) {
                walk(fullPath);
            } else if (entry.isFile() && entry.name.endsWith('.js')) {
                files.push(fullPath);
            }
        }
    }
    walk(srcDir);
    const blocks = findDuplicateBlocks(files, { minLines: 6 });
    const payload = {
        generatedAt: new Date().toISOString(),
        blockCount: blocks.length,
        blocks
    };
    fs.mkdirSync(workdir, { recursive: true });
    fs.writeFileSync(path.join(workdir, 'findings.json'), JSON.stringify(payload, null, 2), 'utf8');
    logLine(workdir, 'scout', `${blocks.length} duplicate blocks`);
}
