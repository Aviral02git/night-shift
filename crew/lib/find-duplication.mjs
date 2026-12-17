import fs from 'node:fs';

export function findDuplicateBlocks(filePaths, { minLines = 6 } = {}) {
  const fileLines = new Map();
  for (const p of filePaths) {
    try {
      fileLines.set(p, fs.readFileSync(p, 'utf8').replace(/\r\n/g, '\n').split('\n'));
    } catch {}
  }
  const blocks = new Map();
  for (const [path, lines] of fileLines) {
    const fileBlocks = new Set();
    for (let i = 0; i <= lines.length - minLines; i++) {
      let valid = true;
      const sub = [];
      for (let j = 0; j < minLines; j++) {
        const l = lines[i + j];
        if (l.trim() === '') {
          valid = false;
          break;
        }
        sub.push(l);
      }
      if (!valid) continue;
      let len = minLines;
      while (i + len < lines.length && lines[i + len].trim() !== '') {
        sub.push(lines[i + len]);
        len++;
      }
      const text = sub.join('\n');
      fileBlocks.add(text);
      if (!blocks.has(text)) blocks.set(text, new Map());
      if (!blocks.get(text).has(path)) blocks.get(text).set(path, i + 1);
    }
  }
  const result = [];
  for (const [text, pathsMap] of blocks) {
    if (pathsMap.size >= 2) {
      const occurrences = [];
      for (const [path, startLine] of pathsMap) {
        occurrences.push({ path, startLine });
      }
      result.push({
        lineCount: text.split('\n').length,
        text,
        occurrences
      });
    }
  }
  return result.sort((a, b) => b.lineCount - a.lineCount || a.text.localeCompare(b.text));
}
