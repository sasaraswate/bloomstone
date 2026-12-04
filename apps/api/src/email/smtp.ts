import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import nodemailer from 'nodemailer';
import type { OutgoingEmail } from '../auth/mailer.js';

export type SmtpSecurity = 'tls' | 'starttls' | 'none';

export interface SmtpConfig {
  host: string;
  port: number;
  security: SmtpSecurity;
  username?: string | null;
  password?: string | null;
  from: string | { name: string; address: string }; // "Name <address>", address, or parts
  replyTo?: string | null;
}

/** Ports used by mail submission; others are refused for workspace settings in production. */
export const SMTP_PORTS = [25, 465, 587, 2525] as const;

/** Presets offered in the UI; host/port/security can still be edited. */
export const SMTP_PRESETS = {
  gmail: { label: 'Gmail', host: 'smtp.gmail.com', port: 465, security: 'tls' },
  google_workspace: {
    label: 'Google Workspace',
    host: 'smtp.gmail.com',
    port: 465,
    security: 'tls',
  },
  outlook: {
    label: 'Microsoft 365 / Outlook',
    host: 'smtp.office365.com',
    port: 587,
    security: 'starttls',
  },
  zoho: { label: 'Zoho Mail (India)', host: 'smtp.zoho.in', port: 465, security: 'tls' },
  custom: { label: 'Other SMTP server', host: '', port: 587, security: 'starttls' },
} as const satisfies Record<
  string,
  { label: string; host: string; port: number; security: SmtpSecurity }
>;
export type SmtpProvider = keyof typeof SMTP_PRESETS;

const PRIVATE_V4 = [
  /^0\./,
  /^10\./,
  /^127\./,
  /^169\.254\./,
  /^172\.(1[6-9]|2\d|3[01])\./,
  /^192\.168\./,
  /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./, // carrier-grade NAT
  /^(22[4-9]|2[3-5]\d)\./, // multicast / reserved
];

export function isPrivateAddress(ip: string): boolean {
  if (isIP(ip) === 4) return PRIVATE_V4.some((re) => re.test(ip));
  const v6 = ip.toLowerCase();
  if (v6.startsWith('::ffff:')) return isPrivateAddress(v6.slice(7));
  return (
    v6 === '::' ||
    v6 === '::1' ||
    v6.startsWith('fc') ||
    v6.startsWith('fd') ||
    v6.startsWith('fe80') ||
    v6.startsWith('ff')
  );
}

export class SmtpError extends Error {
  constructor(
    readonly reason: 'auth' | 'connection' | 'tls' | 'rejected' | 'blocked_host' | 'other',
    message: string,
  ) {
    super(message);
    this.name = 'SmtpError';
  }
}

/**
 * Resolve the host once and connect to that address (TLS still checks the certificate
 * against the host name). With `publicOnly`, private, loopback and link-local addresses are
 * refused, so workspace settings cannot be used to reach the server's internal network.
 */
async function resolveTarget(host: string, publicOnly: boolean): Promise<string> {
  if (!publicOnly) return host;
  let addresses: { address: string }[];
  try {
    addresses = isIP(host) ? [{ address: host }] : await lookup(host, { all: true });
  } catch {
    throw new SmtpError('connection', `Could not find the mail server "${host}".`);
  }
  if (addresses.length === 0 || addresses.some((a) => isPrivateAddress(a.address))) {
    throw new SmtpError('blocked_host', 'This mail server address is not allowed.');
  }
  return addresses[0]!.address;
}

/** Turn library errors into a short, safe message (never includes the password). */
export function describeSmtpError(e: unknown): SmtpError {
  if (e instanceof SmtpError) return e;
  const err = e as { code?: string; responseCode?: number; message?: string };
  const code = err.code ?? '';
  if (code === 'EAUTH' || err.responseCode === 535 || err.responseCode === 534) {
    return new SmtpError(
      'auth',
      'The mail server rejected the username or password. For Gmail, use an App Password (Google Account → Security → 2-Step Verification → App passwords).',
    );
  }
  if (['ECONNECTION', 'ETIMEDOUT', 'ESOCKET', 'EDNS', 'ECONNREFUSED', 'ENOTFOUND'].includes(code)) {
    return new SmtpError(
      'connection',
      'Could not connect to the mail server. Check the host, port and security setting.',
    );
  }
  if (code === 'ETLS' || /certificate|TLS|SSL/i.test(err.message ?? '')) {
    return new SmtpError('tls', 'A secure (TLS) connection to the mail server failed.');
  }
  if (code === 'EENVELOPE' || code === 'EMESSAGE' || (err.responseCode ?? 0) >= 500) {
    return new SmtpError(
      'rejected',
      `The mail server refused the message${err.responseCode ? ` (code ${err.responseCode})` : ''}. Check the sender address is allowed for this account.`,
    );
  }
  return new SmtpError('other', 'Sending the email failed.');
}

export interface SendOptions {
  /** Refuse private/internal addresses (workspace-supplied settings in production). */
  publicOnly?: boolean;
  timeoutMs?: number;
}

/** Send one message over SMTP. Throws SmtpError with a user-safe message on failure. */
export async function sendSmtp(cfg: SmtpConfig, message: OutgoingEmail, opts: SendOptions = {}) {
  const timeout = opts.timeoutMs ?? 15_000;
  try {
    const address = await resolveTarget(cfg.host, opts.publicOnly ?? false);
    const transport = nodemailer.createTransport({
      host: address,
      port: cfg.port,
      secure: cfg.security === 'tls',
      requireTLS: cfg.security === 'starttls',
      ignoreTLS: cfg.security === 'none',
      auth: cfg.username ? { user: cfg.username, pass: cfg.password ?? '' } : undefined,
      tls: { servername: cfg.host, minVersion: 'TLSv1.2' },
      connectionTimeout: timeout,
      greetingTimeout: timeout,
      socketTimeout: timeout,
      disableFileAccess: true,
      disableUrlAccess: true,
    });
    try {
      await transport.sendMail({
        from: cfg.from,
        to: message.to,
        replyTo: cfg.replyTo ?? undefined,
        subject: message.subject,
        text: message.text,
      });
    } finally {
      transport.close();
    }
  } catch (e) {
    throw describeSmtpError(e);
  }
}
