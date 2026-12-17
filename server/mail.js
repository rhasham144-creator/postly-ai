import { config } from './config.js';

/**
 * Sends transactional email through Resend when configured.
 * Returns { delivered: boolean, reason?: string }.
 */
export async function sendEmail({ to, subject, html, text }) {
  if (!config.resend.apiKey) {
    return { delivered: false, reason: 'not_configured' };
  }
  try {
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${config.resend.apiKey}`,
      },
      body: JSON.stringify({ from: config.resend.from, to: [to], subject, html, text }),
    });
    if (!response.ok) {
      return { delivered: false, reason: `provider_error_${response.status}` };
    }
    const data = await response.json().catch(() => null);
    return { delivered: true, id: data?.id || null };
  } catch {
    return { delivered: false, reason: 'network_error' };
  }
}

export function verifyEmailTemplate({ name, link }) {
  const subject = 'Verify your POSTLY AI email address';
  const html = `
  <div style="font-family:Inter,Arial,sans-serif;background:#07070a;color:#f5f5f7;padding:32px;border-radius:16px">
    <h2 style="margin:0 0 12px;font-size:20px">Confirm your email</h2>
    <p style="color:#a1a1aa;line-height:1.6">Hi ${escapeHtml(name || 'there')},</p>
    <p style="color:#a1a1aa;line-height:1.6">Verify your email address to secure your POSTLY AI workspace.</p>
    <p style="margin:24px 0"><a href="${escapeHtml(link)}" style="background:#4f7cff;color:#fff;text-decoration:none;padding:12px 20px;border-radius:10px;font-weight:600">Verify email</a></p>
    <p style="color:#71717a;font-size:12px;line-height:1.6">This link expires in 24 hours. If you did not create this account you can ignore this email.</p>
  </div>`;
  const text = `Verify your POSTLY AI email: ${link} (expires in 24 hours)`;
  return { subject, html, text };
}

export function resetPasswordTemplate({ name, link }) {
  const subject = 'Reset your POSTLY AI password';
  const html = `
  <div style="font-family:Inter,Arial,sans-serif;background:#07070a;color:#f5f5f7;padding:32px;border-radius:16px">
    <h2 style="margin:0 0 12px;font-size:20px">Reset your password</h2>
    <p style="color:#a1a1aa;line-height:1.6">Hi ${escapeHtml(name || 'there')},</p>
    <p style="color:#a1a1aa;line-height:1.6">We received a request to reset your POSTLY AI password.</p>
    <p style="margin:24px 0"><a href="${escapeHtml(link)}" style="background:#4f7cff;color:#fff;text-decoration:none;padding:12px 20px;border-radius:10px;font-weight:600">Choose a new password</a></p>
    <p style="color:#71717a;font-size:12px;line-height:1.6">This link expires in 1 hour. If you did not request this you can safely ignore this email.</p>
  </div>`;
  const text = `Reset your POSTLY AI password: ${link} (expires in 1 hour)`;
  return { subject, html, text };
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
