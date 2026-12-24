import test from 'node:test';
import assert from 'node:assert/strict';
import { buildDigest, buildNightDigest, digestSubject, escapeHtml, changeLines, testLine, gateLineOf } from '../lib/digest.mjs';

function facts(overrides = {}) {
    return {
        run: 'run-2026-12-22T07-27-45-293-l9yg',
        pass: 'pass-001',
        startedAt: '2026-12-22T07:28:02.469Z',
        durationSeconds: 38,
        summary: 'Found one duplicated block of 10 lines at src/invoice.js:8 and src/pricing.js:10. The suite is 6 tests, 6 pass, 0 fail, and the SonarQube gate for main is OK.',
        status: 'done',
        steps: { scout: 'done', fixer: 'done', checker: 'done', reporter: 'done' },
        change: {
            available: true,
            created: [{ path: 'src/tiers.js', lines: 13, patch: '--- a/src/tiers.js\n+++ b/src/tiers.js\n@@ -0,0 +1,1 @@\n+export const discountRateFor = 1;' }],
            modified: [{ path: 'src/invoice.js', added: 2, removed: 10, patch: '--- a/src/invoice.js\n+++ b/src/invoice.js\n@@ -8,10 +8,2 @@\n-let rate = 0;\n+import { discountRateFor } from "./tiers.js";' }],
            deleted: []
        },
        tests: { tests: 6, pass: 6, fail: 0, lines: ['# tests 6', '# pass 6', '# fail 0'] },
        checker: { verdict: 'pass', risks: [] },
        gate: { status: 'OK', projectKey: 'Aviral02git_night-shift', branch: 'main', conditions: [], failedConditions: [], analysedAt: '2026-12-22T00:00:30+0000' },
        checks: ['Read the change in src/tiers.js: it should move code, not change behaviour.'],
        trouble: [],
        quota: null,
        links: {},
        ...overrides
    };
}

test('the subject states the change, the tests and the gate', () => {
    assert.equal(digestSubject(facts()), 'Night Shift pass 001: 2 files changed, 6/6 tests, gate OK');
});

test('the digest body carries what changed, the tests, the gate and the links', () => {
    const digest = buildDigest(facts());

    assert.match(digest.text, /^Night Shift - pass 001 of run-2026-12-22T07-27-45-293-l9yg$/m);
    assert.match(digest.text, /- Created src\/tiers\.js \(13 lines\)/);
    assert.match(digest.text, /- Edited src\/invoice\.js \(-10 \+2\)/);
    assert.match(digest.text, /Tests: 6 tests, 6 pass, 0 fail/);
    assert.match(digest.text, /Quality gate: OK on Aviral02git_night-shift, branch main/);
    assert.match(digest.text, /https:\/\/github\.com\/Aviral02git\/night-shift\/blob\/main\/runs\/night-shift\.log/);
    assert.match(digest.text, /https:\/\/sonarcloud\.io\/project\/overview\?id=Aviral02git_night-shift/);
    // The patch is in the message, because the crew does not commit and there is no
    // diff to link to.
    assert.match(digest.text, /\+import \{ discountRateFor \} from "\.\/tiers\.js";/);
    assert.match(digest.text, /the crew does not commit/i);
});

test('a quiet pass says nothing failed rather than leaving the section empty', () => {
    assert.match(buildDigest(facts()).text, /Nothing failed, timed out or was skipped in this pass\./);
});

test('a pass that failed says so, in the digest and in the subject', () => {
    const failed = facts({
        status: 'blocked',
        tests: { tests: 6, pass: 5, fail: 1, lines: ['# tests 6', '# pass 5', '# fail 1'] },
        gate: { status: 'ERROR', projectKey: 'Aviral02git_night-shift', branch: 'main', failedConditions: ['new_coverage: 61.0 (needs 80)'], conditions: [] },
        trouble: ['checker tests failed (orchestrator exit 1)']
    });
    const digest = buildDigest(failed);

    assert.match(digest.text, /Tests: 6 tests, 5 pass, 1 fail/);
    assert.match(digest.text, /Quality gate: ERROR failing: new_coverage: 61\.0 \(needs 80\)/);
    assert.match(digest.text, /- checker tests failed \(orchestrator exit 1\)/);
    assert.match(digest.subject, /5\/6 tests, gate ERROR/);
    assert.doesNotMatch(digest.text, /Nothing failed/);
});

test('a quota wait is named in the failure section', () => {
    const digest = buildDigest(facts({ quota: { source: 'fixer/tirion', retryAfterMs: 1800000 } }));
    assert.match(digest.text, /The provider hit a quota limit during fixer\/tirion and the run waited 30 minutes\./);
});

test('an unrecorded gate is never written as a pass', () => {
    const digest = buildDigest(facts({ gate: { status: 'not recorded', detail: 'no sonar-gate.json in this pass' } }));
    assert.match(digest.text, /Quality gate: not recorded/);
    assert.doesNotMatch(digest.text, /Quality gate: OK/);
    assert.equal(gateLineOf(null), 'The quality gate was not recorded for this pass.');
});

test('the html digest escapes anything the pass recorded', () => {
    const digest = buildDigest(facts({
        checks: ['<script>alert("x")</script> check the tier table'],
        summary: 'Summary with <b>markup</b> and an & ampersand'
    }));
    assert.match(digest.html, /&lt;script&gt;alert\(&quot;x&quot;\)&lt;\/script&gt;/);
    assert.doesNotMatch(digest.html, /<script>/);
    assert.match(digest.html, /Summary with &lt;b&gt;markup&lt;\/b&gt; and an &amp; ampersand/);
    // No external stylesheet or font: the digest has to read the same in a mail
    // client that blocks remote content.
    assert.doesNotMatch(digest.html, /<link|<script|url\(http/);
});

test('the html digest is a complete document with the change and the gate', () => {
    const digest = buildDigest(facts());
    assert.match(digest.html, /^<!doctype html>/);
    assert.match(digest.html, /Created src\/tiers\.js \(13 lines\)/);
    assert.match(digest.html, /Quality gate/);
    assert.match(digest.html, /href="https:\/\/github\.com\/Aviral02git\/night-shift\/blob\/main\/runs\/morning-report\.md"/);
});

test('helpers report an empty change and a missing test run honestly', () => {
    assert.deepEqual(changeLines({ available: false }), ['The changed files were not recorded for this pass.']);
    assert.deepEqual(changeLines({ available: true, created: [], modified: [], deleted: [] }), ['No file changed in this pass.']);
    assert.equal(testLine({ tests: null }), 'No test output was recorded for this pass.');
    assert.equal(escapeHtml('<a&b>'), '&lt;a&amp;b&gt;');
});

test('a night digest counts the passes that failed instead of hiding them', () => {
    const night = buildNightDigest({
        run: 'run-abc',
        rows: [
            { id: 'pass-001', status: 'done', changed: ['Created src/tiers.js (13 lines)'], reason: null },
            { id: 'pass-002', status: 'failed', changed: [], reason: 'checker tests failed (orchestrator exit 1)' }
        ],
        links: {}
    });
    assert.match(night.subject, /1\/2 passes completed/);
    assert.match(night.text, /pass-002 failed: checker tests failed/);
    assert.match(night.html, /pass-002 failed/);
});
