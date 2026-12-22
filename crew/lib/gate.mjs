import fs from 'node:fs';
import path from 'node:path';

// The crew does not run the scanner. It reads the Quality Gate verdict that
// SonarQube Cloud computed for the analysed branch, either live through the API
// (when a token is available) or from the result file a pass recorded.

export const SONAR_HOST = process.env.SONAR_HOST_URL || 'https://sonarcloud.io';

export function summarise(projectStatus) {
    const status = String(projectStatus.status || 'unknown').toUpperCase();
    const conditions = (projectStatus.conditions || []).map(c => ({
        metricKey: c.metricKey,
        status: c.status ? String(c.status).toUpperCase() : 'UNKNOWN',
        actualValue: c.actualValue,
        comparator: c.comparator,
        errorThreshold: c.errorThreshold
    }));
    const failed = (projectStatus.conditions || [])
        .filter(c => c.status && String(c.status).toUpperCase() === 'ERROR')
        .map(c => `${c.metricKey}: ${c.actualValue} (needs ${c.comparator || ''} ${c.errorThreshold || ''})`.trim());
    // Keep every condition, not only the failures: the morning report names what
    // the gate actually checked, so a reader can see it was more than a status word.
    return { status, conditions, failedConditions: failed, analysedAt: projectStatus.analysedAt || null };
}

export async function fetchGate({ projectKey, branch = 'main', token, host = SONAR_HOST, fetchImpl = globalThis.fetch }) {
    if (!projectKey) throw new Error('fetchGate needs a projectKey');
    const url = `${host}/api/qualitygates/project_status?projectKey=${encodeURIComponent(projectKey)}&branch=${encodeURIComponent(branch)}`;
    // A public project answers without a token, so a crew running from a fresh
    // clone still reads the real verdict. The token is used when the run has one.
    const response = await fetchImpl(url, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
    if (!response.ok) {
        throw new Error(`SonarQube answered ${response.status} for the gate request`);
    }
    const body = await response.json();
    return { ...summarise(body.projectStatus || {}), source: 'sonarqube-api' };
}

export function readGate(workdir) {
    const gatePath = process.env.SONAR_GATE_FILE || path.join(workdir, 'sonar-gate.json');
    if (!fs.existsSync(gatePath)) {
        return { status: 'not recorded', detail: 'no sonar-gate.json in this pass' };
    }
    try {
        const parsed = JSON.parse(fs.readFileSync(gatePath, 'utf8'));
        return { ...summarise(parsed.projectStatus || parsed), source: 'recorded file' };
    } catch (err) {
        return { status: 'unreadable', detail: err.message };
    }
}

// Live verdict when the run has a token, recorded verdict otherwise. A failed
// fetch is reported as such, never silently downgraded to a pass.
export async function resolveGate({ workdir, projectKey, branch = 'main', token, fetchImpl } = {}) {
    if (projectKey) {
        try {
            return await fetchGate({ projectKey, branch, token, fetchImpl });
        } catch (err) {
            const recorded = readGate(workdir);
            // Keep the failure itself on the result: a gate that could not be read
            // must never look like a gate that passed.
            return { ...recorded, error: err.message, source: `recorded file (live fetch failed: ${err.message})` };
        }
    }
    return readGate(workdir);
}

export function gateLine(gate) {
    const where = gate.source ? ` [${gate.source}]` : '';
    if (gate.status === 'not recorded' || gate.status === 'unreadable') {
        return `SonarQube quality gate: ${gate.status} (${gate.detail || 'no result in this pass'})`;
    }
    const failed = gate.failedConditions && gate.failedConditions.length
        ? ` failing: ${gate.failedConditions.join('; ')}`
        : '';
    return `SonarQube quality gate: ${gate.status}${failed}${where}`;
}
