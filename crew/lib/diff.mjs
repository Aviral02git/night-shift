// A unified diff between the target as the pass found it and the target as it left
// it. The crew never commits, so the digest and the dashboard are the only place a
// reader sees the patch itself; the line counts in the report come from the same
// comparison, so the two cannot disagree.

export function splitLines(text) {
    const lines = String(text === undefined || text === null ? '' : text).split('\n');
    if (lines.length && lines[lines.length - 1] === '') lines.pop();
    return lines;
}

// Longest common subsequence over lines, walked back into a list of ops. A file big
// enough to make the table expensive is reported as removed-then-added instead of
// stalling a pass; both files here are small, but the guard keeps that true if a
// target ever grows.
export function diffOps(before, after) {
    const a = splitLines(before);
    const b = splitLines(after);
    const removed = a.map(line => ({ type: '-', line }));
    const added = b.map(line => ({ type: '+', line }));
    if (a.length * b.length > 4_000_000) return [...removed, ...added];

    const width = b.length + 1;
    const table = new Uint32Array((a.length + 1) * width);
    for (let i = a.length - 1; i >= 0; i--) {
        for (let j = b.length - 1; j >= 0; j--) {
            table[i * width + j] = a[i] === b[j]
                ? table[(i + 1) * width + j + 1] + 1
                : Math.max(table[(i + 1) * width + j], table[i * width + j + 1]);
        }
    }

    const ops = [];
    let i = 0;
    let j = 0;
    while (i < a.length && j < b.length) {
        if (a[i] === b[j]) {
            ops.push({ type: ' ', line: a[i] });
            i++;
            j++;
        } else if (table[(i + 1) * width + j] >= table[i * width + j + 1]) {
            ops.push({ type: '-', line: a[i] });
            i++;
        } else {
            ops.push({ type: '+', line: b[j] });
            j++;
        }
    }
    while (i < a.length) ops.push({ type: '-', line: a[i++] });
    while (j < b.length) ops.push({ type: '+', line: b[j++] });
    return ops;
}

// Hunks with a few lines of context, in the format git and `patch` read.
export function unifiedDiff(before, after, { path = 'file', context = 3 } = {}) {
    const ops = diffOps(before, after);
    if (!ops.some(op => op.type !== ' ')) return '';

    const changed = ops.map((op, index) => (op.type === ' ' ? -1 : index)).filter(index => index >= 0);
    const hunks = [];
    let start = Math.max(0, changed[0] - context);
    let end = Math.min(ops.length - 1, changed[0] + context);
    for (const index of changed.slice(1)) {
        if (index - context <= end + 1) {
            end = Math.min(ops.length - 1, index + context);
        } else {
            hunks.push([start, end]);
            start = Math.max(0, index - context);
            end = Math.min(ops.length - 1, index + context);
        }
    }
    hunks.push([start, end]);

    // Line numbers for each hunk start, counted on each side of the diff.
    const beforeStart = new Array(ops.length + 1).fill(0);
    const afterStart = new Array(ops.length + 1).fill(0);
    for (let k = 0; k < ops.length; k++) {
        beforeStart[k + 1] = beforeStart[k] + (ops[k].type === '+' ? 0 : 1);
        afterStart[k + 1] = afterStart[k] + (ops[k].type === '-' ? 0 : 1);
    }

    const lines = [`--- a/${path}`, `+++ b/${path}`];
    for (const [from, to] of hunks) {
        const slice = ops.slice(from, to + 1);
        const beforeCount = slice.filter(op => op.type !== '+').length;
        const afterCount = slice.filter(op => op.type !== '-').length;
        lines.push(`@@ -${beforeStart[from] + 1},${beforeCount} +${afterStart[from] + 1},${afterCount} @@`);
        for (const op of slice) lines.push(`${op.type}${op.line}`);
    }
    return lines.join('\n');
}

// The patch for one pass, with a hard ceiling so a runaway target cannot turn the
// digest into a megabyte of text. A cut patch says it was cut.
export function passPatch(change, { maxLines = 200 } = {}) {
    const parts = [];
    for (const file of change.created || []) {
        if (file.patch) parts.push(file.patch);
    }
    for (const file of change.modified || []) {
        if (file.patch) parts.push(file.patch);
    }
    for (const file of change.deleted || []) {
        parts.push(`--- a/${file.path}\n+++ /dev/null\n@@ deleted @@`);
    }
    const lines = parts.join('\n').split('\n').filter((line, index, all) => !(line === '' && index === all.length - 1));
    if (lines.length <= maxLines) return { text: lines.join('\n'), truncated: false, totalLines: lines.length };
    return {
        text: `${lines.slice(0, maxLines).join('\n')}\n... patch cut after ${maxLines} lines (${lines.length} in all)`,
        truncated: true,
        totalLines: lines.length
    };
}
