import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runOmegaAgent, runTirionWorker, resolveBinary, toolEnv } from '../lib/omega.mjs';

function fakeSpawn(reply) {
    const calls = [];
    // runCapture hands the child file descriptors, so the fake writes its output there.
    const spawn = (bin, args, options) => {
        calls.push({ bin, args, options });
        if (reply.stdout) fs.writeSync(options.stdio[1], reply.stdout);
        if (reply.stderr) fs.writeSync(options.stdio[2], reply.stderr);
        return { status: reply.status, signal: reply.signal || null, error: reply.error || null };
    };
    return { spawn, calls };
}

test('runOmegaAgent runs an ephemeral omega agent with the configured model', () => {
    const { spawn, calls } = fakeSpawn({ status: 0, stdout: 'done\n', stderr: '' });
    const result = runOmegaAgent({ prompt: 'triage this', workspace: '/tmp/ws', spawn });

    assert.equal(result.ok, true);
    assert.equal(result.stdout, 'done');
    assert.ok(calls[0].args.includes('agents'));
    assert.ok(calls[0].args.includes('--ephemeral'));
    assert.ok(calls[0].args.includes('triage this'));
    assert.ok(calls[0].args.includes('/tmp/ws'));
    assert.equal(calls[0].options.timeout, 240000);
});

test('runOmegaAgent reports a failed run without throwing', () => {
    const { spawn } = fakeSpawn({ status: 2, stdout: '', stderr: 'model refused' });
    const result = runOmegaAgent({ prompt: 'x', workspace: '/tmp/ws', spawn });

    assert.equal(result.ok, false);
    assert.equal(result.status, 2);
    assert.match(result.stderr, /model refused/);
});

test('runTirionWorker parses a successful subagent session', () => {
    const payload = JSON.stringify({
        status: 'succeeded',
        result: { metadata: { subagentSessionId: 'subagent_session_abc' } }
    });
    const { spawn, calls } = fakeSpawn({ status: 0, stdout: payload, stderr: '' });
    const result = runTirionWorker({ task: 'extract tiers', cwd: '/tmp/ws', spawn });

    assert.equal(result.ok, true);
    assert.equal(result.sessionId, 'subagent_session_abc');
    assert.ok(calls[0].args.includes('subagent'));
    assert.ok(calls[0].args.includes('tirion'));
    assert.ok(calls[0].args.includes('--pass-env'));
});

test('runTirionWorker reports failure when the worker status is not succeeded', () => {
    const payload = JSON.stringify({ status: 'failed', result: { metadata: {} } });
    const { spawn } = fakeSpawn({ status: 0, stdout: payload, stderr: '' });
    const result = runTirionWorker({ task: 'x', cwd: '/tmp/ws', spawn });

    assert.equal(result.ok, false);
    assert.equal(result.workerStatus, 'failed');
});

test('resolveBinary falls back to the inherited PATH before the fixed locations', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'crew-path-'));
    const fake = path.join(dir, 'omega');
    fs.writeFileSync(fake, '#!/bin/sh\n', 'utf8');
    fs.chmodSync(fake, 0o755);
    const before = process.env.PATH;
    process.env.PATH = dir;
    try {
        assert.equal(resolveBinary('omega', 'OMEGA_TEST_MISSING'), fake);
    } finally {
        process.env.PATH = before;
    }
});

test('resolveBinary finds a binary inside an fnm multishell bin directory', () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'crew-fnm-'));
    const shellBin = path.join(home, '.local', 'state', 'fnm_multishells', '1234_1700000000000', 'bin');
    fs.mkdirSync(shellBin, { recursive: true });
    const fake = path.join(shellBin, 'omega');
    fs.writeFileSync(fake, '#!/bin/sh\n', 'utf8');
    fs.chmodSync(fake, 0o755);
    const beforeHome = process.env.HOME;
    const beforePath = process.env.PATH;
    process.env.HOME = home;
    process.env.PATH = '/nonexistent-dir';
    try {
        assert.equal(resolveBinary('omega', 'OMEGA_TEST_MISSING'), fake);
    } finally {
        process.env.HOME = beforeHome;
        process.env.PATH = beforePath;
    }
});

test('resolveBinary prefers the env override, then known install locations', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'crew-bin-'));
    const fake = path.join(dir, 'tirion');
    fs.writeFileSync(fake, '#!/bin/sh\n', 'utf8');
    fs.chmodSync(fake, 0o755);

    assert.equal(resolveBinary('tirion', 'TIRION_TEST_MISSING', [dir]), fake);
    assert.equal(resolveBinary('definitely-not-installed', 'TIRION_TEST_MISSING', [dir]), 'definitely-not-installed');

    process.env.TIRION_TEST_ENV = fake;
    assert.equal(resolveBinary('tirion', 'TIRION_TEST_ENV'), fake);
    delete process.env.TIRION_TEST_ENV;
});

test('toolEnv puts the tool and node directories ahead of the fixed PATH', () => {
    const env = toolEnv({ EXTRA: '1' });
    const dirs = env.PATH.split(':');
    assert.ok(dirs.includes(path.dirname(process.execPath)));
    assert.equal(env.EXTRA, '1');
    assert.ok(dirs.includes('/usr/bin') || dirs.includes('/bin'));
    assert.equal(new Set(dirs).size, dirs.length, 'PATH entries are de-duplicated');
});

test('the tirion worker is spawned with a PATH that can find tirion', () => {
    const binDir = fs.mkdtempSync(path.join(os.tmpdir(), 'crew-tirion-'));
    const tirion = path.join(binDir, 'tirion');
    fs.writeFileSync(tirion, '#!/bin/sh\n', 'utf8');
    fs.chmodSync(tirion, 0o755);
    const before = process.env.TIRION_BIN;
    process.env.TIRION_BIN = tirion;
    try {
        const { spawn, calls } = fakeSpawn({ status: 0, stdout: JSON.stringify({ status: 'succeeded', result: { metadata: {} } }), stderr: '' });
        runTirionWorker({ task: 'x', cwd: '/tmp/ws', spawn });
        assert.equal(calls[0].args[calls[0].args.indexOf('--command') + 1], tirion);
        assert.ok(calls[0].options.env.PATH.split(':').includes(binDir), 'tirion directory is on the child PATH');
    } finally {
        if (before === undefined) delete process.env.TIRION_BIN; else process.env.TIRION_BIN = before;
    }
});
