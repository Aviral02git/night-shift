import fs from 'node:fs';
import path from 'node:path';

// The crew does not run the scanner and never holds a SonarQube token. It reads
// the result the scanner or CI already produced: the Quality Gate verdict for the
// analysed branch, in the shape of SonarQube's api/qualitygates/project_status.
export function readGate(workdir) {
    const gatePath = process.env.SONAR_GATE_FILE || path.join(workdir, 'sonar-gate.json');
    if (!fs.existsSync(gatePath)) {
        return { status: 'not recorded', detail: 'no sonar-gate.json in this pass' };
    }
    try {
        const parsed = JSON.parse(fs.readFileSync(gatePath, 'utf8'));
        const projectStatus = parsed.projectStatus || parsed;
        const status = String(projectStatus.status || 'unknown').toUpperCase();
        const failed = (projectStatus.conditions || [])
            .filter(c => c.status && String(c.status).toUpperCase() === 'ERROR')
            .map(c => `${c.metricKey}: ${c.actualValue} (needs ${c.comparator || ''} ${c.errorThreshold || ''})`.trim());
        return {
            status,
            failedConditions: failed,
            analysedAt: projectStatus.analysedAt || null
        };
    } catch (err) {
        return { status: 'unreadable', detail: err.message };
    }
}

export function gateLine(gate) {
    if (gate.status === 'not recorded' || gate.status === 'unreadable') {
        return `SonarQube quality gate: ${gate.status} (${gate.detail || 'no result in this pass'})`;
    }
    const failed = gate.failedConditions && gate.failedConditions.length
        ? ` failing: ${gate.failedConditions.join('; ')}`
        : '';
    return `SonarQube quality gate: ${gate.status}${failed}`;
}
