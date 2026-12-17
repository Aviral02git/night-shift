import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

// Every crew role runs through Omega. Scout, Checker and Reporter are Omega agent
// sessions with a model and a workspace; the Fixer hands the code edit to Tirion
// through an Omega supervised subagent run.
// Child processes run with a fixed PATH, so a bare "omega" or "tirion" would not be
// found. Resolve each binary to an absolute path from known locations instead.
export function resolveBinary(name, envVar, extraDirs = []) {
    const fromEnv = envVar ? process.env[envVar] : null;
    if (fromEnv && fs.existsSync(fromEnv)) return fromEnv;
    const home = process.env.HOME || os.homedir();
    const dirs = [...extraDirs, path.join(home, '.local', 'bin'), '/usr/local/bin', '/opt/homebrew/bin', '/usr/bin'];
    for (const dir of dirs) {
        const candidate = path.join(dir, name);
        if (fs.existsSync(candidate)) return candidate;
    }
    return name;
}

export const OMEGA_BIN = process.env.OMEGA_BIN || resolveBinary('omega', 'OMEGA_BIN');
export const TIRION_BIN = resolveBinary('tirion', 'TIRION_BIN');
export const AGENT_MODEL = process.env.CREW_MODEL || 'google:gemini-3.5-flash-lite';

function tail(text, limit = 4000) {
    if (!text) return '';
    return text.length > limit ? text.slice(-limit) : text;
}

export function runOmegaAgent({ prompt, workspace, timeoutMs = 240000, spawn = spawnSync }) {
    // Ephemeral: each role call is a fresh Omega agent run. Persisted sessions
    // accumulate context and start answering from memory instead of the evidence.
    const args = [
        'agents', 'run', prompt,
        '--model', AGENT_MODEL,
        '--workspace', workspace,
        '--ephemeral'
    ];
    const result = spawn(OMEGA_BIN, args, { encoding: 'utf8', timeout: timeoutMs });
    return {
        ok: result.status === 0,
        status: result.status,
        stdout: (result.stdout || '').trim(),
        stderr: tail(result.stderr),
        error: result.error ? result.error.message : null
    };
}

export function runTirionWorker({ task, cwd, timeoutMs = 300000, spawn = spawnSync }) {
    const args = [
        'subagent', 'run',
        '--command', TIRION_BIN,
        '--task', task,
        '--cwd', cwd,
        '--json',
        '--timeout-ms', String(timeoutMs),
        '--pass-env', 'TIRION_HOME',
        '--pass-env', 'TIRION_GOOGLE_KEY',
        '--pass-env', 'GOOGLE_API_KEY'
    ];
    const result = spawn(OMEGA_BIN, args, {
        encoding: 'utf8',
        timeout: timeoutMs + 60000,
        env: process.env
    });
    let parsed = null;
    try {
        parsed = JSON.parse(result.stdout);
    } catch {}
    return {
        ok: result.status === 0 && parsed !== null && parsed.status === 'succeeded',
        status: result.status,
        sessionId: parsed && parsed.result && parsed.result.metadata
            ? (parsed.result.metadata.subagentSessionId || null)
            : null,
        workerStatus: parsed ? parsed.status : null,
        stdout: tail(result.stdout),
        stderr: tail(result.stderr),
        error: result.error ? result.error.message : null
    };
}
