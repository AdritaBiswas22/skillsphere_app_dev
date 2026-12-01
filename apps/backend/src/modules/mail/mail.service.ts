import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createTransport } from 'nodemailer';
import type { Env } from '../../config/env.validation.js';

/** A message ready to send. Templates produce both a plain-text and an HTML version. */
export interface MailMessage {
  to: string;
  subject: string;
  text: string;
  html: string;
}

/** "maya.fernandes@student.northbridge.example" -> "m***@student.northbridge.example" */
export function maskEmail(email: string): string {
  const at = email.lastIndexOf('@');
  if (at < 1) return '***';
  return `${email[0]}***${email.slice(at)}`;
}

/**
 * Sends emails.
 *  - MAIL_TRANSPORT=smtp: through SMTP_HOST. In development that is Mailpit on
 *    127.0.0.1 (config validation refuses any other host outside production).
 *  - MAIL_TRANSPORT=memory: nothing is sent; messages are kept in `outbox` so
 *    automated tests can read them.
 *
 * Logs contain only the subject and a masked address - never the body,
 * because bodies contain verification and reset tokens.
 */
@Injectable()
export class MailService {
  private readonly logger = new Logger(MailService.name);
  private readonly mode: Env['MAIL_TRANSPORT'];
  private readonly from: string;
  private readonly transporter?: ReturnType<typeof createTransport>;

  /** Messages "sent" while MAIL_TRANSPORT=memory (newest last). */
  readonly outbox: MailMessage[] = [];

  constructor(config: ConfigService<Env, true>) {
    this.mode = config.get('MAIL_TRANSPORT', { infer: true });
    this.from = config.get('MAIL_FROM', { infer: true });
    if (this.mode === 'smtp') {
      const user = config.get('SMTP_USER', { infer: true });
      const pass = config.get('SMTP_PASSWORD', { infer: true });
      this.transporter = createTransport({
        host: config.get('SMTP_HOST', { infer: true }),
        port: config.get('SMTP_PORT', { infer: true }),
        secure: config.get('SMTP_SECURE', { infer: true }),
        auth: user && pass ? { user, pass } : undefined,
      });
    }
  }

  /**
   * Sends a message. Returns false (and logs the reason) instead of throwing,
   * so a mail outage never turns into an error that reveals account details.
   */
  async send(message: MailMessage): Promise<boolean> {
    const label = `"${message.subject}" to ${maskEmail(message.to)}`;
    if (this.mode === 'memory') {
      this.outbox.push(message);
      return true;
    }
    try {
      await this.transporter?.sendMail({ from: this.from, ...message });
      this.logger.log(`Sent ${label}`);
      return true;
    } catch (error) {
      this.logger.error(`Could not send ${label}: ${(error as Error).message}`);
      return false;
    }
  }
}
