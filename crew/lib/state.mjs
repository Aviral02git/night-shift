import fs from 'node:fs';
import path from 'node:path';

// Child processes get a fixed, unwriteable PATH instead of whatever the caller had
// in its environment, so nothing we spawn can be hijacked by a PATH entry.
export const SAFE_PATH = '/usr/local/bin:/usr/bin:/bin';
export function safeEnv(extra = {}) {
    return { ...process.env, PATH: SAFE_PATH, ...extra };
}


export function loadState(workdir) {
    try {
        const statePath = path.join(workdir, 'state.json');
        if (!fs.existsSync(statePath)) {
            return { completed: [] };
        }
        const content = fs.readFileSync(statePath, 'utf8');
        const parsed = JSON.parse(content);
        if (parsed && Array.isArray(parsed.completed)) {
            return parsed;
        }
        return { completed: [] };
    } catch {
        return { completed: [] };
    }
}

export function saveState(workdir, state) {
    fs.mkdirSync(workdir, { recursive: true });
    const statePath = path.join(workdir, 'state.json');
    fs.writeFileSync(statePath, JSON.stringify(state, null, 2), 'utf8');
}

export function logLine(workdir, role, message) {
    fs.mkdirSync(workdir, { recursive: true });
    const logPath = path.join(workdir, 'night-shift.log');
    const timestamp = new Date().toISOString();
    const line = `${timestamp} ${role} ${message}\n`;
    fs.appendFileSync(logPath, line, 'utf8');
}
