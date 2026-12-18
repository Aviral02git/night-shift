import fs from 'node:fs';
import path from 'node:path';

// A provider quota error is not a code failure: the pass did not get a chance to
// work. The crew records it so the night run can wait for the allowance instead of
// firing passes that cannot succeed.
const MARKERS = [
    /RESOURCE_EXHAUSTED/i,
    /insufficient_quota/i,
    /rate_limit_exceeded/i,
    /exceeded your current quota/i,
    /quota exceeded/i,
    /tokens per minute/i,
    /requests per day/i
];

const UNIT_MS = { ms: 1, s: 1000, m: 60 * 1000, h: 60 * 60 * 1000 };

export function isQuotaText(text) {
    if (!text) return false;
    return MARKERS.some(marker => marker.test(text));
}

// Reads the wait the provider itself asked for: "retryDelay":"16h3m57s",
// "Please retry in 55.9s", "try again in 5m", or a rate-limit reset header value.
export function parseRetryDelayMs(text) {
    if (!text) return null;
    const match = /(?:retry|reset|try again)[^0-9]{0,40}((?:\d+(?:\.\d+)?\s*(?:ms|h|m|s)\s*){1,4})/i.exec(text);
    if (!match) return null;
    let total = 0;
    let found = false;
    for (const part of match[1].matchAll(/(\d+(?:\.\d+)?)\s*(ms|h|m|s)/gi)) {
        total += Number(part[1]) * UNIT_MS[part[2].toLowerCase()];
        found = true;
    }
    return found ? Math.round(total) : null;
}

export function recordQuota(workdir, { text, source, at = Date.now() } = {}) {
    const retryAfterMs = parseRetryDelayMs(text);
    const record = {
        detectedAt: new Date(at).toISOString(),
        source: source || 'unknown',
        retryAfterMs,
        excerpt: String(text || '').replace(/\s+/g, ' ').slice(0, 300)
    };
    fs.mkdirSync(workdir, { recursive: true });
    fs.writeFileSync(path.join(workdir, 'quota.json'), JSON.stringify(record, null, 2), 'utf8');
    return record;
}

export function readQuota(workdir) {
    const file = path.join(workdir, 'quota.json');
    if (!fs.existsSync(file)) return null;
    try {
        return JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch {
        return { detectedAt: null, source: 'unknown', retryAfterMs: null };
    }
}
