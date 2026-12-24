import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { sendMail, smtpConfigFromEnv } from '../lib/smtp.mjs';

// A scripted SMTP host, so the failure paths are exercised against a real socket
// rather than a mock: a host that will not take EHLO, one that refuses STARTTLS, one
// that only offers AUTH LOGIN, one that rejects the sender, and one that hangs up
// after the body.
function scriptedHost(options = {}) {
    const {
        ehlo = { code: 250, lines: ['250-fake.local', '250 AUTH PLAIN'] },
        helo = { code: 250, lines: ['250 fake.local'] },
        starttls = { code: 220, lines: ['220 go ahead'] },
        authLogin = false,
        mail = { code: 250, lines: ['250 ok'] },
        afterData = 'reply',
        answer = true
    } = options;
    const state = { commands: [], data: '' };

    const server = net.createServer(socket => {
        if (answer) socket.write('220 fake.local ESMTP\r\n');
        let buffer = '';
        let inData = false;
        let authStep = 0;
        socket.on('data', chunk => {
            buffer += chunk.toString('utf8');
            if (inData) {
                const end = buffer.indexOf('\r\n.\r\n');
                if (end === -1) return;
                state.data += buffer.slice(0, end);
                buffer = buffer.slice(end + 5);
                inData = false;
                if (afterData === 'reply') socket.write('250 queued\r\n');
                if (afterData === 'close') socket.end();
                return;
            }
            let index;
            while ((index = buffer.indexOf('\r\n')) !== -1) {
                const line = buffer.slice(0, index);
                buffer = buffer.slice(index + 2);
                state.commands.push(line);
                const verb = line.split(' ')[0].toUpperCase();
                if (verb === 'EHLO') {
                    if (ehlo.code === 250) socket.write(`${ehlo.lines.join('\r\n')}\r\n`);
                    else socket.write(`${ehlo.code} no ehlo\r\n`);
                } else if (verb === 'HELO') {
                    if (helo.code === 250) socket.write(`${helo.lines.join('\r\n')}\r\n`);
                    else socket.write(`${helo.code} no helo\r\n`);
                } else if (verb === 'STARTTLS') {
                    if (starttls.code === 220) socket.write(`${starttls.lines.join('\r\n')}\r\n`);
                    else socket.write(`${starttls.code} cannot do TLS now\r\n`);
                } else if (verb === 'AUTH') {
                    if (authLogin) {
                        authStep = 1;
                        socket.write('334 VXNlcm5hbWU6\r\n');
                    } else {
                        socket.write('235 accepted\r\n');
                    }
                } else if (authStep === 1) {
                    authStep = 2;
                    socket.write('334 UGFzc3dvcmQ6\r\n');
                } else if (authStep === 2) {
                    authStep = 0;
                    socket.write('235 accepted\r\n');
                } else if (verb === 'MAIL') {
                    socket.write(`${mail.code} ${mail.lines[0].slice(4)}\r\n`);
                } else if (verb === 'RCPT') {
                    socket.write('250 ok\r\n');
                } else if (verb === 'DATA') {
                    inData = true;
                    socket.write('354 go ahead\r\n');
                } else if (verb === 'QUIT') {
                    socket.write('221 bye\r\n');
                    socket.end();
                }
            }
        });
    });

    return new Promise(resolve => {
        server.listen(0, '127.0.0.1', () => resolve({ server, state, port: server.address().port }));
    });
}

const CONFIG = port => ({ host: '127.0.0.1', port, secure: false, user: '', pass: '', from: 'crew@example.com', to: ['dev@example.com'], configured: true });
const MESSAGE = { message: 'From: crew@example.com\r\nSubject: Night Shift\r\n\r\nbody\r\n' };

async function withHost(options, fn) {
    const { server, state, port } = await scriptedHost(options);
    try {
        return await fn({ state, port });
    } finally {
        server.close();
    }
}

test('a host that will not take EHLO still gets the message through HELO', async () => {
    await withHost({ ehlo: { code: 500, lines: ['500 no ehlo here'] } }, async ({ state, port }) => {
        const result = await sendMail(CONFIG(port), MESSAGE);
        assert.equal(result.sent, true, result.error);
        assert.ok(state.commands.some(line => line.startsWith('HELO')));
    });
});

test('a host that refuses both greetings fails the send with its own answer', async () => {
    await withHost({ ehlo: { code: 500, lines: ['500 no'] }, helo: { code: 502, lines: ['502 no'] } }, async ({ port }) => {
        const result = await sendMail(CONFIG(port), MESSAGE);
        assert.equal(result.sent, false);
        assert.match(result.error, /greeting rejected/);
        assert.match(result.error, /502/);
    });
});

test('AUTH LOGIN is used when that is all the host offers', async () => {
    await withHost({
        ehlo: { code: 250, lines: ['250-fake.local', '250 AUTH LOGIN'] },
        authLogin: true
    }, async ({ state, port }) => {
        const result = await sendMail(CONFIG(port), { ...MESSAGE, from: 'crew@example.com' }, {});
        const config = { ...CONFIG(port), user: 'crew@example.com', pass: 'secret' };
        const second = await sendMail(config, MESSAGE);
        assert.equal(second.sent, true, second.error);
        assert.ok(state.commands.includes('AUTH LOGIN'));
        // The username and password steps are sent, and the transcript keeps neither.
        assert.equal(state.commands.filter(line => line.startsWith('AUTH LOGIN')).length, 1);
        assert.doesNotMatch(second.transcript.join('\n'), /secret/);
        assert.equal(result.sent, true, result.error);
    });
});

test('a refused STARTTLS fails instead of sending in the clear', async () => {
    await withHost({
        ehlo: { code: 250, lines: ['250-fake.local', '250 STARTTLS'] },
        starttls: { code: 454, lines: ['454 TLS not available'] }
    }, async ({ port, state }) => {
        const result = await sendMail(CONFIG(port), MESSAGE);
        assert.equal(result.sent, false);
        assert.match(result.error, /STARTTLS refused/);
        assert.ok(!state.commands.some(line => line.startsWith('MAIL FROM')), 'no message was offered');
    });
});

test('a rejected sender is reported with the host answer', async () => {
    await withHost({ mail: { code: 550, lines: ['550 sender rejected'] } }, async ({ port }) => {
        const result = await sendMail(CONFIG(port), MESSAGE);
        assert.equal(result.sent, false);
        assert.match(result.error, /MAIL FROM failed/);
        assert.match(result.error, /550/);
    });
});

test('a host that hangs up after the body is a failure, not a quiet success', async () => {
    await withHost({ afterData: 'close' }, async ({ port }) => {
        const result = await sendMail(CONFIG(port), MESSAGE);
        assert.equal(result.sent, false);
        assert.match(result.error, /closed|message body/i);
    });
});

test('a host that never answers times out instead of hanging the pass', async () => {
    await withHost({ answer: false }, async ({ port }) => {
        const result = await sendMail(CONFIG(port), MESSAGE, { timeoutMs: 400 });
        assert.equal(result.sent, false);
        assert.match(result.error, /did not answer/);
    });
});

test('a settings url that is not a url is named as the problem', () => {
    const config = smtpConfigFromEnv({ CREW_SMTP_URL: 'smtp://bad host:port', CREW_DIGEST_TO: 'dev@example.com' });
    assert.equal(config.configured, false);
    assert.ok(config.missing.includes('a valid CREW_SMTP_URL'));
});
