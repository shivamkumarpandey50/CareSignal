import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createTransport, type Transporter } from 'nodemailer';
import type { Env } from '../../config/env.schema';

export interface MailMessage {
  to: string[];
  subject: string;
  text: string;
}

/**
 * Sends email with Nodemailer.
 * MAIL_TRANSPORT=console: Nodemailer builds the full message but only returns it as JSON;
 * we print it to the log. Nothing leaves the machine, which is what we want for a demo.
 * MAIL_TRANSPORT=smtp: the same code sends real email through SMTP_URL.
 *
 * Rule for every email: no patient name, MRN or phone. Email is not a secure channel,
 * so it only says THAT something needs attention and links to the app (login required).
 */
@Injectable()
export class MailService {
  private readonly logger = new Logger(MailService.name);
  private readonly transporter: Transporter;
  private readonly isConsole: boolean;

  constructor(config: ConfigService<Env, true>) {
    this.isConsole = config.get('MAIL_TRANSPORT', { infer: true }) === 'console';
    const from = config.get('MAIL_FROM', { infer: true });
    this.transporter = this.isConsole
      ? createTransport({ jsonTransport: true }, { from })
      : createTransport(config.get('SMTP_URL', { infer: true }) as string, { from });
  }

  async send(message: MailMessage): Promise<void> {
    if (message.to.length === 0) {
      this.logger.warn(`Email "${message.subject}" not sent: no recipients`);
      return;
    }
    const info = await this.transporter.sendMail(message);
    if (this.isConsole) {
      this.logger.log(`[console email] to=${message.to.join(', ')} subject="${message.subject}"\n${message.text}`);
    } else {
      this.logger.log(`Email "${message.subject}" sent (${String(info.messageId)})`);
    }
  }
}
