import fs from 'node:fs';
import path from 'node:path';
import { findDuplicateBlocks } from './find-duplication.mjs';

// Walks a source tree and reports the maximal duplicated blocks it finds. The CLI
// wrapper at the bottom is what a crew role calls from its own shell tool.
export function walkJsFiles(dir, files = []) {
    if (!fs.existsSync(dir)) return files;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walkJsFiles(full, files);
        else if (entry.isFile() && entry.name.endsWith('.js')) files.push(full);
    }
    return files;
}

export function scanTree(target, minLines = 6) {
    const files = walkJsFiles(target, []);
    const blocks = findDuplicateBlocks(files, { minLines });
    return {
        scanned: files.map(f => path.relative(process.cwd(), f)),
        minLines,
        blockCount: blocks.length,
        blocks
    };
}

const invokedDirectly = process.argv[1] && process.argv[1].endsWith('scan.mjs');
if (invokedDirectly) {
    const target = process.argv[2] || '.';
    const minLines = Number(process.argv[3] || 6);
    process.stdout.write(JSON.stringify(scanTree(target, minLines), null, 2) + '\n');
}
