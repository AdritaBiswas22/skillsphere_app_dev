import { maskEmail } from '../mail/mail.service.js';
import {
  escapeHtml,
  passwordResetEmail,
  verificationEmail,
} from './auth-emails.js';

describe('auth emails', () => {
  it('escapes HTML in user-provided names', () => {
    const mail = verificationEmail({
      to: 'a@test.example',
      name: '<script>alert(1)</script>',
      link: 'https://app.skillsphere.example/verify-email?token=abc',
      token: 'abc',
      expiresInHours: 24,
    });

    expect(mail.html).not.toContain('<script>');
    expect(mail.html).toContain('&lt;script&gt;');
    expect(escapeHtml(`"'&`)).toBe('&quot;&#39;&amp;');
  });

  it('includes the link, the code and the expiry in both text and HTML', () => {
    const mail = passwordResetEmail({
      to: 'a@test.example',
      name: 'Ana',
      link: 'https://app.skillsphere.example/reset-password?token=tok123',
      token: 'tok123',
      expiresInMinutes: 30,
    });

    for (const body of [mail.text, mail.html]) {
      expect(body).toContain('reset-password?token=tok123');
      expect(body).toContain('30 minutes');
    }
  });

  it('masks email addresses for logs', () => {
    expect(maskEmail('maya.fernandes@student.northbridge.example')).toBe(
      'm***@student.northbridge.example',
    );
    expect(maskEmail('not-an-email')).toBe('***');
  });
});
