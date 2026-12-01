import type { MailMessage } from '../mail/mail.service.js';

/** Escapes text placed inside HTML, so a name like "<script>" is shown, not run. */
export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function layout(title: string, bodyHtml: string): string {
  return `<!doctype html>
<html><body style="font-family:Arial,Helvetica,sans-serif;color:#1f2937;max-width:560px;margin:auto;padding:24px">
<h2 style="color:#4f46e5">SkillSphere</h2>
<h3>${escapeHtml(title)}</h3>
${bodyHtml}
<hr style="border:none;border-top:1px solid #e5e7eb;margin-top:32px">
<p style="font-size:12px;color:#6b7280">You received this email because of activity on a SkillSphere account using this address.</p>
</body></html>`;
}

function actionBlock(link: string, token: string): string {
  return `<p><a href="${escapeHtml(link)}" style="background:#4f46e5;color:#fff;padding:10px 18px;border-radius:6px;text-decoration:none">Open in SkillSphere</a></p>
<p style="font-size:13px">Or enter this code in the app:</p>
<p style="font-family:Consolas,monospace;font-size:14px;background:#f3f4f6;padding:8px;word-break:break-all">${escapeHtml(token)}</p>`;
}

export interface VerificationEmailInput {
  to: string;
  name: string;
  link: string;
  token: string;
  expiresInHours: number;
}

export function verificationEmail(input: VerificationEmailInput): MailMessage {
  const subject = 'Verify your SkillSphere email';
  return {
    to: input.to,
    subject,
    text: [
      `Hi ${input.name},`,
      '',
      'Welcome to SkillSphere! Confirm that this university email address is yours:',
      input.link,
      '',
      `Or enter this code in the app: ${input.token}`,
      '',
      `The link works once and expires in ${input.expiresInHours} hours.`,
      "If you didn't create a SkillSphere account, you can ignore this email.",
    ].join('\n'),
    html: layout(
      subject,
      `<p>Hi ${escapeHtml(input.name)},</p>
<p>Welcome to SkillSphere! Confirm that this university email address is yours:</p>
${actionBlock(input.link, input.token)}
<p>The link works once and expires in ${input.expiresInHours} hours.</p>
<p>If you didn't create a SkillSphere account, you can ignore this email.</p>`,
    ),
  };
}

export interface AccountExistsEmailInput {
  to: string;
  name: string;
}

/** Sent when someone tries to register with an email that already has an account. */
export function accountExistsEmail(
  input: AccountExistsEmailInput,
): MailMessage {
  const subject = 'You already have a SkillSphere account';
  return {
    to: input.to,
    subject,
    text: [
      `Hi ${input.name},`,
      '',
      'Someone (hopefully you) tried to create a SkillSphere account with this email address, but you already have one.',
      'You can log in as usual. If you forgot your password, use "Forgot password" in the app.',
      '',
      "If this wasn't you, no action is needed - your account has not been changed.",
    ].join('\n'),
    html: layout(
      subject,
      `<p>Hi ${escapeHtml(input.name)},</p>
<p>Someone (hopefully you) tried to create a SkillSphere account with this email address, but you already have one.</p>
<p>You can log in as usual. If you forgot your password, use <strong>Forgot password</strong> in the app.</p>
<p>If this wasn't you, no action is needed - your account has not been changed.</p>`,
    ),
  };
}

export interface PasswordResetEmailInput {
  to: string;
  name: string;
  link: string;
  token: string;
  expiresInMinutes: number;
}

export function passwordResetEmail(
  input: PasswordResetEmailInput,
): MailMessage {
  const subject = 'Reset your SkillSphere password';
  return {
    to: input.to,
    subject,
    text: [
      `Hi ${input.name},`,
      '',
      'We received a request to reset your SkillSphere password. Choose a new one here:',
      input.link,
      '',
      `Or enter this code in the app: ${input.token}`,
      '',
      `The link works once and expires in ${input.expiresInMinutes} minutes.`,
      "If you didn't ask for this, ignore this email - your password stays the same.",
    ].join('\n'),
    html: layout(
      subject,
      `<p>Hi ${escapeHtml(input.name)},</p>
<p>We received a request to reset your SkillSphere password. Choose a new one here:</p>
${actionBlock(input.link, input.token)}
<p>The link works once and expires in ${input.expiresInMinutes} minutes.</p>
<p>If you didn't ask for this, ignore this email - your password stays the same.</p>`,
    ),
  };
}

export interface PasswordChangedEmailInput {
  to: string;
  name: string;
}

export function passwordChangedEmail(
  input: PasswordChangedEmailInput,
): MailMessage {
  const subject = 'Your SkillSphere password was changed';
  return {
    to: input.to,
    subject,
    text: [
      `Hi ${input.name},`,
      '',
      'Your SkillSphere password was just changed and you were logged out on all devices.',
      'If this wasn\'t you, reset your password immediately using "Forgot password".',
    ].join('\n'),
    html: layout(
      subject,
      `<p>Hi ${escapeHtml(input.name)},</p>
<p>Your SkillSphere password was just changed and you were logged out on all devices.</p>
<p>If this wasn't you, reset your password immediately using <strong>Forgot password</strong>.</p>`,
    ),
  };
}
