import fs from 'node:fs';
import path from 'node:path';

// Each pass needs a target with the same class of duplication, so the night run
// never sits idle. A target is a fresh copy of the controlled fixture kept in
// workload/base-fixture; nothing here touches the repo's own fixture.
export const BASE_FIXTURE = path.join('workload', 'base-fixture');

export function createTarget(queueDir, index) {
    const target = path.join(queueDir, `fixture-${String(index).padStart(3, '0')}`);
    // A pass fixes the copy it is given, so a queue directory left by an earlier
    // night is already clean. Re-seed it every time: a target with nothing to fix
    // would finish in milliseconds and log a pass that did no work.
    fs.rmSync(target, { recursive: true, force: true });
    fs.mkdirSync(target, { recursive: true });
    copyDir(BASE_FIXTURE, target);
    return target;
}

function copyDir(from, to) {
    for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
        const src = path.join(from, entry.name);
        const dest = path.join(to, entry.name);
        if (entry.isDirectory()) {
            fs.mkdirSync(dest, { recursive: true });
            copyDir(src, dest);
        } else if (entry.isFile()) {
            fs.copyFileSync(src, dest);
        }
    }
}

// Number of passes the queue can serve. Each pass gets its own target directory.
export function queueTarget(queueDir, index) {
    return path.join(queueDir, `fixture-${String(index).padStart(3, '0')}`);
}
