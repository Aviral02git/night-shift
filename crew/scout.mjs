import fs from 'node:fs';
import path from 'node:path';
import { findDuplicateBlocks } from './lib/find-duplication.mjs';
import { runOmegaAgent } from './lib/omega.mjs';
import { logLine } from './lib/state.mjs';
import { isQuotaText, recordQuota } from './lib/quota.mjs';

function walk(dir, files) {
    if (!fs.existsSync(dir)) return files;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full, files);
        else if (entry.isFile() && entry.name.endsWith('.js')) files.push(full);
    }
    return files;
}

function extractJson(text) {
    const start = text.indexOf('{');
    const end = text.lastIndexOf('}');
    if (start === -1 || end <= start) return null;
    try {
        return JSON.parse(text.slice(start, end + 1));
    } catch {
        return null;
    }
}

// The scan itself is a deterministic tool run by the orchestrator: it is the
// source of truth for what is duplicated. The Scout agent's job is triage, which
// block to fix first and why. It never reports facts the tool did not produce.
export async function run({ target, workdir, agent = runOmegaAgent }) {
    const files = walk(path.join(target, 'src'), []);
    const blocks = findDuplicateBlocks(files, { minLines: 6 });

    const compact = blocks.map((b, i) => ({
        index: i,
        lineCount: b.lineCount,
        at: (b.occurrences || []).map(o => `${o.path}:${o.startLine}`),
        preview: b.text.split('\n').slice(0, 3).join('\n')
    }));

    let triage = { pick: 0, why: 'largest block by line count', risks: [], source: 'deterministic-default' };

    if (blocks.length > 0) {
        const prompt = [
            'You are the Scout on a code maintainability crew.',
            'Do not run shell commands and do not edit any file.',
            'A deterministic scanner produced these duplicate blocks:',
            JSON.stringify(compact),
            'Choose the single block the crew should extract first.',
            'Reply with JSON only, no prose: {"pick": <index>, "why": "<20 words or less>", "risks": ["<short risk>"]}'
        ].join('\n');

        const reply = await agent({ prompt, workspace: process.cwd() });
        const parsed = extractJson(reply.stdout);
        if (parsed && Number.isInteger(parsed.pick) && parsed.pick >= 0 && parsed.pick < blocks.length) {
            triage = {
                pick: parsed.pick,
                why: String(parsed.why || '').slice(0, 200),
                risks: Array.isArray(parsed.risks) ? parsed.risks.map(String).slice(0, 5) : [],
                source: 'omega-agent'
            };
        } else {
            triage.source = 'deterministic-default (agent answer unusable)';
            triage.agentReply = (reply.stdout || '').slice(0, 400);
        }
        fs.mkdirSync(workdir, { recursive: true });
        fs.writeFileSync(path.join(workdir, 'scout-agent.txt'), (reply.stdout || '') + '\n', 'utf8');
        const agentText = [reply.stdout, reply.stderr, reply.error].filter(Boolean).join('\n');
        if (isQuotaText(agentText)) {
            recordQuota(workdir, { text: agentText, source: 'scout/omega' });
            logLine(workdir, 'scout', 'provider quota exhausted on the triage call');
        }
    }

    const payload = {
        generatedAt: new Date().toISOString(),
        blockCount: blocks.length,
        blocks,
        triage
    };

    fs.mkdirSync(workdir, { recursive: true });
    fs.writeFileSync(path.join(workdir, 'findings.json'), JSON.stringify(payload, null, 2), 'utf8');
    logLine(workdir, 'scout', `${blocks.length} duplicate blocks, triage=${triage.source}, pick=${triage.pick}`);
    return payload;
}
