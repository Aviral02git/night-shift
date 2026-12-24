import net from 'node:net';
import tls from 'node:tls';
import crypto from 'node:crypto';
import os from 'node:os';

// A small SMTP client, so mailing the digest needs no dependency and no service
// account: the crew talks to whatever mail host the operator already has, using
// settings from the environment. Nothing is hardcoded and nothing is sent when the
// settings are absent.

const DEFAULT_TIMEOUT_MS = 20000;

function decode(value) {
    try {
        return decodeURIComponent(value || '');
    } catch {
        return value || '';
    }
}

function firstSet(...values) {
    for (const value of values) {
        if (value !== undefined && value !== null && String(value).trim() !== '') return String(value).trim();
    }
    return '';
}

// Two shapes are accepted: one CREW_SMTP_URL, or the individual SMTP_* settings that
// most providers hand out. The recipient list is comma separated.
export function smtpConfigFromEnv(env = process.env) {
    const url = firstSet(env.CREW_SMTP_URL, env.SMTP_URL);
    const config = { host: '', port: 587, secure: false, user: '', pass: '' };
    if (url) {
        let parsed = null;
        try {
            parsed = new URL(url);
        } catch {
            parsed = null;
        }
        if (!parsed) {
            return { ...config, to: [], from: '', configured: false, missing: ['a valid CREW_SMTP_URL'], badUrl: true };
        }
        config.secure = parsed.protocol === 'smtps:';
        config.host = parsed.hostname;
        config.port = Number(parsed.port || (config.secure ? 465 : 587));
        config.user = decode(parsed.username);
        config.pass = decode(parsed.password);
    } else {
        config.host = firstSet(env.SMTP_HOST);
        config.port = Number(firstSet(env.SMTP_PORT) || 587);
        config.secure = /^(1|true|yes|on)$/i.test(firstSet(env.SMTP_SECURE));
        config.user = firstSet(env.SMTP_USER);
        config.pass = env.SMTP_PASS === undefined ? '' : String(env.SMTP_PASS);
    }

    const to = firstSet(env.CREW_DIGEST_TO, env.SMTP_TO)
        .split(',')
        .map(address => address.trim())
        .filter(Boolean);
    const from = firstSet(env.CREW_DIGEST_FROM, env.SMTP_FROM, config.user);

    const missing = [];
    if (!config.host) missing.push('CREW_SMTP_URL or SMTP_HOST');
    if (!from) missing.push('CREW_DIGEST_FROM (or SMTP_USER)');
    if (to.length === 0) missing.push('CREW_DIGEST_TO');
    return { ...config, to, from, configured: missing.length === 0, missing };
}

function encodeHeaderValue(value) {
    const text = String(value === undefined || value === null ? '' : value);
    // A plain ASCII header is left alone; anything else is RFC 2047 encoded so a
    // non-ASCII subject survives an old mail host.
    if (/^[\x20-\x7e]*$/.test(text)) return text;
    return `=?UTF-8?B?${Buffer.from(text, 'utf8').toString('base64')}?=`;
}

function base64Body(text) {
    const encoded = Buffer.from(String(text === undefined || text === null ? '' : text), 'utf8').toString('base64');
    return encoded.replace(/(.{76})/g, '$1\r\n');
}

// multipart/alternative so a plain-text reader and an HTML reader each get the
// version they can show. The text part comes first, as the older clients expect.
export function buildMessage({ from, to, subject, text, html, date = new Date(), messageId, host = os.hostname() }) {
    const recipients = Array.isArray(to) ? to : String(to || '').split(',').map(value => value.trim()).filter(Boolean);
    const boundary = `crew-${crypto.randomBytes(12).toString('hex')}`;
    const domain = String(from || 'crew@localhost').split('@')[1] || 'localhost';
    const id = messageId || `<${crypto.randomBytes(12).toString('hex')}@${domain}>`;
    const headers = [
        `From: ${from}`,
        `To: ${recipients.join(', ')}`,
        `Subject: ${encodeHeaderValue(subject)}`,
        `Date: ${date.toUTCString()}`,
        `Message-ID: ${id}`,
        `X-Night-Shift-Host: ${host}`,
        'MIME-Version: 1.0',
        `Content-Type: multipart/alternative; boundary="${boundary}"`
    ];
    const parts = [
        `--${boundary}`,
        'Content-Type: text/plain; charset=utf-8',
        'Content-Transfer-Encoding: base64',
        '',
        base64Body(text)
    ];
    if (html) {
        parts.push(
            `--${boundary}`,
            'Content-Type: text/html; charset=utf-8',
            'Content-Transfer-Encoding: base64',
            '',
            base64Body(html)
        );
    }
    parts.push(`--${boundary}--`, '');
    return { message: `${headers.join('\r\n')}\r\n\r\n${parts.join('\r\n')}`, messageId: id };
}

// SMTP wants CRLF line endings and a lone dot escaped at the start of a line.
export function dotStuff(text) {
    return String(text === undefined || text === null ? '' : text)
        .replace(/\r?\n/g, '\r\n')
        .replace(/^\./gm, '..');
}

function createSession(socket, { timeoutMs }) {
    let buffer = '';
    let pending = null;
    let failure = null;

    const flush = () => {
        if (!pending) return;
        // A reply ends on a line whose fourth character is a space: "250 OK" or
        // "250-SIZE" followed by more lines.
        const lines = buffer.split('\r\n');
        const complete = [];
        for (let index = 0; index < lines.length; index++) {
            const line = lines[index];
            if (!/^\d{3}(?: |$)/.test(line)) continue;
            complete.push(line);
            if (line[3] === ' ') {
                const code = Number(line.slice(0, 3));
                buffer = lines.slice(index + 1).join('\r\n');
                const { resolve } = pending;
                pending = null;
                resolve({ code, lines: complete });
                return;
            }
        }
        buffer = lines.join('\r\n');
    };

    const onData = chunk => {
        buffer += chunk.toString('utf8');
        flush();
    };
    socket.on('data', onData);
    socket.on('error', err => {
        failure = err;
        if (pending) {
            const reject = pending.reject;
            pending = null;
            reject(err);
        }
    });
    socket.on('close', () => {
        if (pending) {
            const reject = pending.reject;
            pending = null;
            reject(failure || new Error('smtp connection closed before the server answered'));
        }
    });
    socket.setTimeout(timeoutMs, () => {
        const err = new Error(`smtp server did not answer within ${timeoutMs} ms`);
        socket.destroy(err);
    });

    return {
        // Detach before handing the socket to TLS: a reader left in flowing mode on
        // the raw socket would swallow the handshake bytes.
        detach() {
            socket.removeListener('data', onData);
            socket.pause();
        },
        read() {
            return new Promise((resolve, reject) => {
                pending = { resolve, reject };
                flush();
            });
        },
        write(text) {
            socket.write(text);
        },
        socket
    };
}

async function expect(session, accepted, step) {
    const reply = await session.read();
    if (!accepted.includes(reply.code)) {
        const error = new Error(`${step} failed: the server answered ${reply.code} ${reply.lines.join(' ')}`);
        error.code = reply.code;
        error.reply = reply;
        throw error;
    }
    return reply;
}

export function capabilitiesFromReply(reply) {
    const caps = new Set();
    for (const line of (reply && reply.lines) || []) {
        const text = line.slice(4).trim().toUpperCase();
        if (!text) continue;
        const parts = text.split(/\s+/);
        caps.add(parts[0]);
        // "250 AUTH PLAIN LOGIN" lists the login mechanisms after the keyword; a host
        // that offers only LOGIN has to be read as LOGIN, not as "some auth".
        if (parts[0] === 'AUTH') for (const mechanism of parts.slice(1)) caps.add(mechanism);
    }
    return caps;
}

function authLines(user, pass, caps) {
    const plain = Buffer.from(`\u0000${user}\u0000${pass}`, 'utf8').toString('base64');
    const login = {
        user: Buffer.from(user, 'utf8').toString('base64'),
        pass: Buffer.from(pass, 'utf8').toString('base64')
    };
    if (caps.has('PLAIN') || !caps.has('LOGIN')) return [{ command: `AUTH PLAIN ${plain}`, expected: [235] }];
    return [
        { command: 'AUTH LOGIN', expected: [334] },
        { command: login.user, expected: [334] },
        { command: login.pass, expected: [235] }
    ];
}

// Connects, upgrades with STARTTLS when the server offers it, authenticates when
// credentials are present, and delivers one message. The returned transcript is the
// server's own codes, so a failed send says what the host said rather than "failed".
export async function sendMail(config, message, { timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
    const transcript = [];
    const note = (direction, text) => transcript.push(`${direction} ${text}`);
    let socket = config.secure
        ? tls.connect({ host: config.host, port: config.port, servername: config.host })
        : net.connect({ host: config.host, port: config.port });

    const ready = new Promise((resolve, reject) => {
        socket.once(config.secure ? 'secureConnect' : 'connect', resolve);
        socket.once('error', reject);
    });

    try {
        await ready;
        let session = createSession(socket, { timeoutMs });
        const greeting = await session.read();
        note('<', greeting.lines.join(' '));
        if (greeting.code !== 220) throw new Error(`smtp server refused the connection: ${greeting.lines.join(' ')}`);

        const ehlo = async () => {
            session.write(`EHLO ${os.hostname()}\r\n`);
            const reply = await session.read();
            note('<', reply.lines.join(' '));
            if (reply.code !== 250) {
                session.write('HELO localhost\r\n');
                const helo = await session.read();
                note('<', helo.lines.join(' '));
                if (helo.code !== 250) throw new Error(`smtp greeting rejected: ${helo.lines.join(' ')}`);
            }
            return capabilitiesFromReply(reply);
        };

        let caps = await ehlo();
        if (!config.secure && caps.has('STARTTLS')) {
            session.write('STARTTLS\r\n');
            const reply = await session.read();
            note('<', reply.lines.join(' '));
            if (reply.code !== 220) throw new Error(`STARTTLS refused: ${reply.lines.join(' ')}`);
            session.detach();
            socket = tls.connect({ socket, servername: config.host });
            await new Promise((resolve, reject) => {
                socket.once('secureConnect', resolve);
                socket.once('error', reject);
            });
            session = createSession(socket, { timeoutMs });
            caps = await ehlo();
        }

        if (config.user) {
            for (const step of authLines(config.user, config.pass, caps)) {
                session.write(`${step.command}\r\n`);
                const reply = await session.read();
                note('<', reply.code === 334 ? '334 (credentials asked for)' : reply.lines.join(' '));
                if (!step.expected.includes(reply.code)) {
                    throw new Error(`smtp login rejected: ${reply.lines.join(' ')}`);
                }
            }
        }

        session.write(`MAIL FROM:<${config.from}>\r\n`);
        note('<', (await expect(session, [250], 'MAIL FROM')).lines.join(' '));

        for (const recipient of config.to) {
            session.write(`RCPT TO:<${recipient}>\r\n`);
            const reply = await session.read();
            note('<', reply.lines.join(' '));
            if (![250, 251].includes(reply.code)) throw new Error(`recipient ${recipient} rejected: ${reply.lines.join(' ')}`);
        }

        session.write('DATA\r\n');
        note('<', (await expect(session, [354], 'DATA')).lines.join(' '));
        session.write(`${dotStuff(message.message)}\r\n.\r\n`);
        note('>', 'message body');
        note('<', (await expect(session, [250], 'message body')).lines.join(' '));

        session.write('QUIT\r\n');
        try {
            await session.read();
        } catch {
            // The server closing right after accepting the message is normal.
        }
        socket.end();
        return { sent: true, transcript };
    } catch (err) {
        try {
            socket.destroy();
        } catch {}
        return { sent: false, error: err.message, transcript };
    }
}
