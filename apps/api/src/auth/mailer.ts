import type { PinoLogger } from 'nestjs-pino';

export interface OutgoingEmail {
  to: string;
  subject: string;
  text: string;
}

export interface Mailer {
  /** True when messages really leave the system (used to tell users what happened). */
  readonly delivers: boolean;
  send(message: OutgoingEmail): Promise<void>;
}

export const MAILER = Symbol('MAILER');

/**
 * Development/test only: writes the email (including its secret link) to the log.
 * Refused in production by env validation.
 */
export class LogMailer implements Mailer {
  readonly delivers = false;
  readonly outbox: OutgoingEmail[] = [];

  constructor(private readonly logger?: PinoLogger) {}

  async send(message: OutgoingEmail): Promise<void> {
    this.outbox.push(message);
    if (this.outbox.length > 100) this.outbox.shift();
    this.logger?.info(
      { devEmail: message },
      `DEV EMAIL (not sent) to ${message.to}: ${message.subject}`,
    );
  }
}

/** No email provider configured: nothing is sent. Never logs links. */
export class NoopMailer implements Mailer {
  readonly delivers = false;

  constructor(private readonly logger?: PinoLogger) {}

  async send(message: OutgoingEmail): Promise<void> {
    this.logger?.warn({ subject: message.subject }, 'email not sent: no email provider configured');
  }
}
