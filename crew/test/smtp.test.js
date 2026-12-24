import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { smtpConfigFromEnv, buildMessage, dotStuff, sendMail, capabilitiesFromReply } from '../lib/smtp.mjs';

// A small SMTP server for the tests. It speaks just enough of the protocol to check
// what the client sends, including the multi-line greeting a real host sends.
function fakeServer({ rejectRecipient = false, offerAuth = true } = {}) {
    const state = { commands: [], data: '', greeted: false };
    const server = net.createServer(socket => {
        socket.write('220 fake.local ESMTP ready\r\n');
        let buffer = '';
        let inData = false;
        socket.on('data', chunk => {
            buffer += chunk.toString('utf8');
            if (inData) {
                const end = buffer.indexOf('\r\n.\r\n');
                if (end === -1) return;
                state.data += buffer.slice(0, end);
                buffer = buffer.slice(end + 5);
                inData = false;
                socket.write('250 2.0.0 queued as 12345\r\n');
            }
            let index;
            while ((index = buffer.indexOf('\r\n')) !== -1) {
                const line = buffer.slice(0, index);
                buffer = buffer.slice(index + 2);
                state.commands.push(line);
                const verb = line.split(' ')[0].toUpperCase();
                if (verb === 'EHLO') {
                    socket.write(`250-fake.local\r\n250-SIZE 10240000\r\n250${offerAuth ? ' AUTH PLAIN LOGIN' : ''}\r\n`);
                } else if (verb === 'AUTH') {
                    socket.write('235 2.7.0 accepted\r\n');
                } else if (verb === 'MAIL') {
                    socket.write('250 2.1.0 ok\r\n');
                } else if (verb === 'RCPT') {
                    socket.write(rejectRecipient ? '550 5.1.1 no such user\r\n' : '250 2.1.5 ok\r\n');
                } else if (verb === 'DATA') {
                    inData = true;
                    socket.write('354 send the message\r\n');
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

function configFor(port, extra = {}) {
    return { host: '127.0.0.1', port, secure: false, user: '', pass: '', from: 'crew@example.com', to: ['dev@example.com'], configured: true, ...extra };
}

const MESSAGE = { message: 'From: crew@example.com\r\nSubject: Night Shift\r\n\r\nbody line\r\n.leading dot\r\n' };

test('settings come from one url or from the individual SMTP variables', () => {
    const fromUrl = smtpConfigFromEnv({
        CREW_SMTP_URL: 'smtp://user:p%40ss@smtp.example.com:2525',
        CREW_DIGEST_TO: 'a@example.com, b@example.com',
        CREW_DIGEST_FROM: 'crew@example.com'
    });
    assert.equal(fromUrl.host, 'smtp.example.com');
    assert.equal(fromUrl.port, 2525);
    assert.equal(fromUrl.user, 'user');
    assert.equal(fromUrl.pass, 'p@ss');
    assert.deepEqual(fromUrl.to, ['a@example.com', 'b@example.com']);
    assert.equal(fromUrl.configured, true);

    const fromParts = smtpConfigFromEnv({
        SMTP_HOST: 'mail.example.com',
        SMTP_PORT: '465',
        SMTP_SECURE: 'true',
        SMTP_USER: 'crew@example.com',
        SMTP_PASS: 'secret',
        CREW_DIGEST_TO: 'dev@example.com'
    });
    assert.equal(fromParts.secure, true);
    assert.equal(fromParts.port, 465);
    assert.equal(fromParts.from, 'crew@example.com');
    assert.equal(fromParts.configured, true);
});

test('no settings means nothing is configured, and the missing pieces are named', () => {
    const config = smtpConfigFromEnv({});
    assert.equal(config.configured, false);
    assert.ok(config.missing.includes('CREW_SMTP_URL or SMTP_HOST'));
    assert.ok(config.missing.includes('CREW_DIGEST_TO'));
});

test('a message carries both a text and an html part, base64 encoded', () => {
    const built = buildMessage({
        from: 'crew@example.com',
        to: ['dev@example.com'],
        subject: 'Night Shift pass 001',
        text: 'plain body',
        html: '<p>html body</p>',
        date: new Date('2026-12-24T08:00:00Z')
    });
    assert.match(built.message, /^From: crew@example\.com$/m);
    assert.match(built.message, /^To: dev@example\.com$/m);
    assert.match(built.message, /^Subject: Night Shift pass 001$/m);
    assert.match(built.message, /Content-Type: multipart\/alternative; boundary="/);
    assert.match(built.message, /Content-Type: text\/plain; charset=utf-8/);
    assert.match(built.message, /Content-Type: text\/html; charset=utf-8/);
    assert.equal(Buffer.from(built.message.match(/cGxhaW4gYm9keQ==/) ? 'cGxhaW4gYm9keQ==' : '', 'base64').toString(), 'plain body');
    assert.match(built.messageId, /^<[0-9a-f]+@example\.com>$/);
});

test('a non-ASCII subject is encoded rather than dropped', () => {
    const built = buildMessage({ from: 'crew@example.com', to: ['dev@example.com'], subject: 'रात की रिपोर्ट', text: 'body' });
    assert.match(built.message, /^Subject: =\?UTF-8\?B\?/m);
});

test('a line that starts with a dot is escaped for SMTP', () => {
    assert.equal(dotStuff('.leading dot\nsecond line'), '..leading dot\r\nsecond line');
});

test('capabilities are read off a multi-line greeting', () => {
    const caps = capabilitiesFromReply({ code: 250, lines: ['250-fake.local', '250-SIZE 10240000', '250 AUTH PLAIN LOGIN'] });
    assert.ok(caps.has('SIZE'));
    assert.ok(caps.has('AUTH'));
});

test('a message is delivered over a real socket exchange', async () => {
    const { server, state, port } = await fakeServer();
    try {
        const result = await sendMail(configFor(port), MESSAGE);
        assert.equal(result.sent, true, result.error);
        assert.ok(state.commands.some(line => line.startsWith('EHLO')));
        assert.ok(state.commands.includes('MAIL FROM:<crew@example.com>'));
        assert.ok(state.commands.includes('RCPT TO:<dev@example.com>'));
        assert.ok(state.commands.includes('DATA'));
        assert.match(state.data, /Subject: Night Shift/);
        assert.match(state.data, /^\.\.leading dot$/m, 'the dot was escaped on the wire');
        assert.match(result.transcript.join('\n'), /250 2\.0\.0 queued as 12345/);
    } finally {
        server.close();
    }
});

test('credentials are offered as AUTH PLAIN when the server lists it', async () => {
    const { server, state, port } = await fakeServer();
    try {
        const result = await sendMail(configFor(port, { user: 'crew@example.com', pass: 'secret' }), MESSAGE);
        assert.equal(result.sent, true, result.error);
        const auth = state.commands.find(line => line.startsWith('AUTH PLAIN '));
        assert.ok(auth, 'an AUTH PLAIN command was sent');
        const decoded = Buffer.from(auth.split(' ')[2], 'base64').toString('utf8');
        assert.equal(decoded, '\u0000crew@example.com\u0000secret');
        // The password itself never appears in the transcript the crew records.
        assert.doesNotMatch(result.transcript.join('\n'), /secret/);
    } finally {
        server.close();
    }
});

test('a rejected recipient is reported with the server’s own answer', async () => {
    const { server, port } = await fakeServer({ rejectRecipient: true });
    try {
        const result = await sendMail(configFor(port), MESSAGE);
        assert.equal(result.sent, false);
        assert.match(result.error, /dev@example\.com rejected/);
        assert.match(result.error, /550/);
    } finally {
        server.close();
    }
});

test('an unreachable host comes back as a failure, not an exception', async () => {
    const result = await sendMail(configFor(9), MESSAGE, { timeoutMs: 2000 });
    assert.equal(result.sent, false);
    assert.ok(result.error);
});
