import fs from 'node:fs';
import path from 'node:path';
import { findDuplicateBlocks } from './find-duplication.mjs';

// Small CLI so a crew role can call the scanner from its own shell tool.
function walk(dir, files) {
    if (!fs.existsSync(dir)) return files;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full, files);
        else if (entry.isFile() && entry.name.endsWith('.js')) files.push(full);
    }
    return files;
}

const target = process.argv[2] || '.';
const minLines = Number(process.argv[3] || 6);
const files = walk(target, []);
const blocks = findDuplicateBlocks(files, { minLines });
process.stdout.write(JSON.stringify({
    scanned: files.map(f => path.relative(process.cwd(), f)),
    minLines,
    blockCount: blocks.length,
    blocks
}, null, 2) + '\n');
