import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SecretBox } from '../../src/common/secret-box.js';
import { describeSmtpError, isPrivateAddress, sendSmtp, SmtpError } from '../../src/email/smtp.js';
import { startFakeSmtp } from './fake-smtp.js';

describe('SecretBox', () => {
  const box = new SecretBox('a-test-key-that-is-long-enough-0123456789');
  it('round-trips and never stores the plain text', () => {
    const enc = box.encrypt('abcd efgh ijkl mnop', 'tenant-1');
    expect(enc).toMatch(/^v1\./);
    expect(enc).not.toContain('abcd');
    expect(box.decrypt(enc, 'tenant-1')).toBe('abcd efgh ijkl mnop');
    expect(box.encrypt('x', 't')).not.toBe(box.encrypt('x', 't')); // random nonce
  });
  it('rejects another context, another key, or tampering', () => {
    const enc = box.encrypt('secret', 'tenant-1');
    expect(() => box.decrypt(enc, 'tenant-2')).toThrow();
    expect(() =>
      new SecretBox('another-key-that-is-long-enough-012345').decrypt(enc, 'tenant-1'),
    ).toThrow();
    const parts = enc.split('.');
    parts[3] = Buffer.from('tampered').toString('base64url');
    expect(() => box.decrypt(parts.join('.'), 'tenant-1')).toThrow();
    expect(() => new SecretBox('short')).toThrow();
  });
});

describe('SMTP helpers', () => {
  it('recognises private and internal addresses', () => {
    for (const ip of [
      '127.0.0.1',
      '10.1.2.3',
      '172.16.0.1',
      '192.168.1.1',
      '169.254.169.254',
      '100.64.0.1',
      '::1',
      'fd00::1',
      'fe80::1',
      '::ffff:127.0.0.1',
      '0.0.0.0',
    ]) {
      expect(isPrivateAddress(ip), ip).toBe(true);
    }
    for (const ip of ['142.250.4.108', '8.8.8.8', '2607:f8b0:4004:c1b::6c', '172.32.0.1']) {
      expect(isPrivateAddress(ip), ip).toBe(false);
    }
  });

  it('maps library errors to safe messages without secrets', () => {
    expect(
      describeSmtpError({ code: 'EAUTH', message: 'Invalid login: pass=hunter2' }),
    ).toMatchObject({ reason: 'auth' });
    expect(describeSmtpError({ code: 'EAUTH', message: 'pass=hunter2' }).message).not.toContain(
      'hunter2',
    );
    expect(describeSmtpError({ code: 'ETIMEDOUT' }).reason).toBe('connection');
    expect(describeSmtpError({ code: 'EENVELOPE', responseCode: 553 }).reason).toBe('rejected');
    expect(describeSmtpError(new Error('boom')).reason).toBe('other');
  });
});

describe('sendSmtp against a local server', () => {
  let plain: Awaited<ReturnType<typeof startFakeSmtp>>;
  let tls: Awaited<ReturnType<typeof startFakeSmtp>>;
  beforeAll(async () => {
    plain = await startFakeSmtp({ user: 'owner@example.test', pass: 'app-password' });
    tls = await startFakeSmtp({ secure: true });
  });
  afterAll(async () => {
    await plain.close();
    await tls.close();
  });
  const msg = { to: 'guest@example.test', subject: 'Hello', text: 'Body' };
  const cfg = (port: number) => ({
    host: '127.0.0.1',
    port,
    security: 'none' as const,
    username: 'owner@example.test',
    password: 'app-password',
    from: { name: 'Konkan "Stays"', address: 'owner@example.test' },
    replyTo: 'desk@example.test',
  });

  it('delivers with authentication, sender name and reply-to', async () => {
    await sendSmtp(cfg(plain.port), msg);
    const got = plain.received.at(-1)!;
    expect(got).toMatchObject({ from: 'owner@example.test', to: ['guest@example.test'] });
    expect(got.raw).toMatch(/Subject: Hello/);
    expect(got.raw).toMatch(/Reply-To: desk@example.test/);
    expect(got.raw).toMatch(/From: "Konkan \\"Stays\\"" <owner@example.test>/);
  });

  it('reports a wrong password as an auth error', async () => {
    await expect(sendSmtp({ ...cfg(plain.port), password: 'wrong' }, msg)).rejects.toMatchObject({
      reason: 'auth',
    });
  });

  it('verifies TLS certificates (a self-signed server is refused)', async () => {
    const err = await sendSmtp({ ...cfg(tls.port), security: 'tls', username: null }, msg).catch(
      (e) => e,
    );
    expect(err).toBeInstanceOf(SmtpError);
    expect(['tls', 'connection']).toContain(err.reason);
    expect(tls.received).toHaveLength(0);
  });

  it('refuses internal addresses when publicOnly is set', async () => {
    await expect(sendSmtp(cfg(plain.port), msg, { publicOnly: true })).rejects.toMatchObject({
      reason: 'blocked_host',
    });
    await expect(
      sendSmtp({ ...cfg(plain.port), host: 'localhost' }, msg, { publicOnly: true }),
    ).rejects.toMatchObject({ reason: 'blocked_host' });
  });

  it('reports an unreachable server as a connection error', async () => {
    await expect(
      sendSmtp({ ...cfg(1), username: null }, msg, { timeoutMs: 2000 }),
    ).rejects.toMatchObject({
      reason: 'connection',
    });
  });
});
