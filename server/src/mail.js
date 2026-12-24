import nodemailer from 'nodemailer';

const enabled = !!process.env.SMTP_HOST;
const transport = enabled
  ? nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port: Number(process.env.SMTP_PORT || 587),
      secure: process.env.SMTP_SECURE === 'true',
      auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS } : undefined,
    })
  : null;

export const mailEnabled = enabled;

export async function sendMail(to, subject, text, { replyTo } = {}) {
  if (!enabled) return false;
  await transport.sendMail({ from: process.env.SMTP_FROM || process.env.SMTP_USER, to, subject, text, replyTo: replyTo || undefined });
  return true;
}
