import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { SAFE_PATH } from './state.mjs';
import { runCapture } from './proc.mjs';

// Every crew role runs through Omega. Scout, Checker and Reporter are Omega agent
// sessions with a model and a workspace; the Fixer hands the code edit to Tirion
// through an Omega supervised subagent run.
// Child processes run with a fixed PATH, so a bare "omega" or "tirion" would not be
// found there. The tool binary is resolved from the environment the crew was started
// in, in this order: an explicit override, the inherited PATH, the usual install
// locations, then the per-shell directories version managers such as fnm create.
export function resolveBinary(name, envVar, extraDirs = []) {
    const fromEnv = envVar ? process.env[envVar] : null;
    if (fromEnv && fs.existsSync(fromEnv)) return fromEnv;

    const inherited = (process.env.PATH || '').split(path.delimiter).filter(Boolean);
    for (const dir of inherited) {
        const candidate = path.join(dir, name);
        if (fs.existsSync(candidate)) return candidate;
    }

    const home = process.env.HOME || os.homedir();
    const fixed = [...extraDirs, path.join(home, '.local', 'bin'), '/usr/local/bin', '/opt/homebrew/bin', '/usr/bin'];
    for (const dir of fixed) {
        const candidate = path.join(dir, name);
        if (fs.existsSync(candidate)) return candidate;
    }

    // fnm keeps one bin directory per shell under ~/.local/state/fnm_multishells.
    const multishells = path.join(home, '.local', 'state', 'fnm_multishells');
    if (fs.existsSync(multishells)) {
        for (const entry of fs.readdirSync(multishells)) {
            const candidate = path.join(multishells, entry, 'bin', name);
            if (fs.existsSync(candidate)) return candidate;
        }
    }

    return name;
}

// The tool binaries and node itself live in directories that the sanitised child
// PATH does not contain. Every child we spawn gets those directories prepended,
// because the child resolves its own helpers (omega runs tirion) from PATH.
export function toolPathPrefix() {
    const dirs = [path.dirname(process.execPath), path.dirname(omegaBin()), path.dirname(tirionBin())];
    return [...new Set(dirs.filter(dir => dir && dir !== '.'))];
}

export function toolEnv(extra = {}) {
    const base = process.env.PATH || SAFE_PATH;
    const combined = [...toolPathPrefix(), ...base.split(path.delimiter)].filter(Boolean);
    return { ...process.env, PATH: [...new Set(combined)].join(path.delimiter), ...extra };
}

export const AGENT_MODEL = process.env.CREW_MODEL || 'google:gemini-3.5-flash-lite';

// The build provider is configuration, not code: the crew reads it from the
// environment so a different provider needs no edit and no key in the repo.
export function tirionProviderEnv() {
    const env = {};
    if (process.env.CREW_PROVIDER_PROFILE) env.TIRION_BUILD_PROVIDER_PROFILE = process.env.CREW_PROVIDER_PROFILE;
    if (process.env.CREW_BASE_MODEL) env.TIRION_BUILD_BASE_MODEL = process.env.CREW_BASE_MODEL;
    return env;
}

export const omegaBin = () => process.env.OMEGA_BIN || resolveBinary('omega', 'OMEGA_BIN');
export const tirionBin = () => process.env.TIRION_BIN || resolveBinary('tirion', 'TIRION_BIN');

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
    const result = runCapture({ bin: omegaBin(), args, env: toolEnv(), timeoutMs, spawn });
    return {
        ok: result.status === 0 && !result.timedOut,
        status: result.status,
        timedOut: result.timedOut,
        stdout: (result.stdout || '').trim(),
        stderr: tail(result.stderr),
        error: result.timedOut ? `agent run exceeded ${timeoutMs} ms` : result.error
    };
}

export function runTirionWorker({ task, cwd, timeoutMs = 300000, spawn = spawnSync }) {
    const args = [
        'subagent', 'run',
        '--command', tirionBin(),
        '--task', task,
        '--cwd', cwd,
        '--json',
        '--timeout-ms', String(timeoutMs),
        '--pass-env', 'TIRION_HOME',
        '--pass-env', 'TIRION_GOOGLE_KEY',
        '--pass-env', 'GOOGLE_API_KEY',
        '--pass-env', 'TIRION_GROQ_KEY',
        '--pass-env', 'GROQ_API_KEY'
    ];
    const providerEnv = tirionProviderEnv();
    for (const name of Object.keys(providerEnv)) args.push('--pass-env', name);
    const result = runCapture({ bin: omegaBin(), args, env: toolEnv(providerEnv), timeoutMs: timeoutMs + 60000, spawn });
    let parsed = null;
    try {
        parsed = JSON.parse(result.stdout);
    } catch {}
    return {
        ok: result.status === 0 && !result.timedOut && parsed !== null && parsed.status === 'succeeded',
        timedOut: result.timedOut,
        status: result.status,
        sessionId: parsed && parsed.result && parsed.result.metadata
            ? (parsed.result.metadata.subagentSessionId || null)
            : null,
        workerStatus: parsed ? parsed.status : null,
        // The provider's own error sits at the end of a long subagent report, so keep
        // enough of it that a quota message is never cut off before we read it.
        stdout: tail(result.stdout, 24000),
        stderr: tail(result.stderr, 8000),
        error: result.timedOut ? `tirion worker exceeded ${timeoutMs} ms` : result.error
    };
}
