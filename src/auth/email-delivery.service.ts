import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { getTrustedOrigins } from './utils/trusted-origins';

@Injectable()
export class EmailDeliveryService {
  constructor(private readonly config: ConfigService) {}

  async sendOrganizationClaimInvitationEmail(email: string, firstName: string, organizationName: string, token: string): Promise<void> {
    const provider = (this.config.get<string>('EMAIL_PROVIDER') ?? 'brevo').toLowerCase();
    const appOrigin = this.config.getOrThrow<string>('APP_ORIGIN');
    const signInUrl = new URL('/login', appOrigin);
    const textContent = `Hello ${firstName},\n\nYour organisation application for ${organizationName} has been approved. To claim the organisation, sign in to AssetPass with this representative email address and enter the one-time claim code below on your account page.\n\nClaim code: ${token}\n\nThis code expires in 7 days and can be used once. It proves control of this representative email; it does not replace your AssetPass account credentials.\n\nSign in: ${signInUrl.toString()}\n\nIf you did not submit this application, contact AssetPass support.\n\nAssetPass`;
    const htmlContent = `<div style="font-family:Arial,sans-serif;line-height:1.6;color:#123047"><h2>Your organisation application has been approved</h2><p>Hello ${escapeHtml(firstName)},</p><p>Your application for <strong>${escapeHtml(organizationName)}</strong> has been approved. Sign in to AssetPass using this representative email address, then enter the one-time claim code on your account page.</p><p style="padding:14px;background:#f1f6f8;border-radius:8px;font-family:monospace;word-break:break-all"><strong>${escapeHtml(token)}</strong></p><p>This code expires in 7 days and can be used once. It proves control of this representative email; it does not replace your AssetPass account credentials.</p><p><a href="${signInUrl.toString()}">Sign in to AssetPass</a></p><p>If you did not submit this application, contact AssetPass support.</p><p>AssetPass</p></div>`;
    if (provider === 'brevo') {
      const apiKey = this.config.get<string>('BREVO_API_KEY');
      const senderEmail = this.config.get<string>('BREVO_SENDER_EMAIL');
      const senderName = this.config.get<string>('BREVO_SENDER_NAME') ?? 'AssetPass';
      if (!apiKey || !senderEmail) throw new ServiceUnavailableException('Email delivery is not configured. Please try again later.');
      const response = await fetch('https://api.brevo.com/v3/smtp/email', {
        method: 'POST',
        headers: { 'api-key': apiKey, 'Content-Type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({ sender: { name: senderName, email: senderEmail }, to: [{ email }], subject: 'Your AssetPass organisation application is approved', textContent, htmlContent }),
      });
      if (!response.ok) throw new ServiceUnavailableException('We could not send the organisation claim invitation. Please retry the review notification.');
      return;
    }
    if (provider === 'resend') {
      const apiKey = this.config.get<string>('RESEND_API_KEY');
      const from = this.config.get<string>('EMAIL_FROM');
      if (!apiKey || !from) throw new ServiceUnavailableException('Email delivery is not configured. Please try again later.');
      const response = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ from, to: [email], subject: 'Your AssetPass organisation application is approved', text: textContent, html: htmlContent }),
      });
      if (!response.ok) throw new ServiceUnavailableException('We could not send the organisation claim invitation. Please retry the review notification.');
      return;
    }
    throw new ServiceUnavailableException('The configured email provider is not supported.');
  }

  async sendOrganizationOnboardingVerificationEmail(email: string, firstName: string, token: string, clientOrigin?: string | null): Promise<void> {
    const provider = (this.config.get<string>('EMAIL_PROVIDER') ?? 'brevo').toLowerCase();
    const appOrigin = this.config.getOrThrow<string>('APP_ORIGIN');
    const trustedOrigins = getTrustedOrigins(this.config);
    const selectedOrigin = clientOrigin && trustedOrigins.includes(clientOrigin) ? clientOrigin : appOrigin;
    const verificationUrl = new URL('/organization-onboarding/verify', selectedOrigin);
    verificationUrl.searchParams.set('token', token);
    const textContent = `Hello ${firstName},\n\nVerify this email address to submit your organisation application for AssetPass platform review:\n${verificationUrl.toString()}\n\nThis single-use link expires in 24 hours. This confirms control of the representative mailbox only; it does not verify the organisation's legal existence or the representative's authority. If you did not submit an organisation application, you can ignore this email.\n\nAssetPass`;
    const htmlContent = `<div style="font-family:Arial,sans-serif;line-height:1.6;color:#123047"><h2>Verify your organisation application</h2><p>Hello ${escapeHtml(firstName)},</p><p>Confirm this representative email address to submit the organisation application for AssetPass platform review.</p><p><a href="${verificationUrl.toString()}" style="display:inline-block;padding:12px 20px;background:#123047;color:#fff;text-decoration:none;border-radius:6px">Verify representative email</a></p><p>This single-use link expires in 24 hours. This confirms control of the representative mailbox only; it does not verify the organisation's legal existence or the representative's authority. If you did not submit an organisation application, you can ignore this email.</p><p>AssetPass</p></div>`;
    if (provider === 'brevo') {
      const apiKey = this.config.get<string>('BREVO_API_KEY');
      const senderEmail = this.config.get<string>('BREVO_SENDER_EMAIL');
      const senderName = this.config.get<string>('BREVO_SENDER_NAME') ?? 'AssetPass';
      if (!apiKey || !senderEmail) throw new ServiceUnavailableException('Email delivery is not configured. Please try again later.');
      const response = await fetch('https://api.brevo.com/v3/smtp/email', {
        method: 'POST',
        headers: { 'api-key': apiKey, 'Content-Type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({ sender: { name: senderName, email: senderEmail }, to: [{ email }], subject: 'Verify your AssetPass organisation application', textContent, htmlContent }),
      });
      if (!response.ok) throw new ServiceUnavailableException('We could not send the organisation verification email. Please try again later.');
      return;
    }
    if (provider === 'resend') {
      const apiKey = this.config.get<string>('RESEND_API_KEY');
      const from = this.config.get<string>('EMAIL_FROM');
      if (!apiKey || !from) throw new ServiceUnavailableException('Email delivery is not configured. Please try again later.');
      const response = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ from, to: [email], subject: 'Verify your AssetPass organisation application', text: textContent, html: htmlContent }),
      });
      if (!response.ok) throw new ServiceUnavailableException('We could not send the organisation verification email. Please try again later.');
      return;
    }
    throw new ServiceUnavailableException('The configured email provider is not supported.');
  }

  async sendVerificationEmail(email: string, fullName: string, token: string, clientOrigin?: string | null): Promise<void> {
    const provider = (this.config.get<string>('EMAIL_PROVIDER') ?? 'brevo').toLowerCase();
    const appOrigin = this.config.getOrThrow<string>('APP_ORIGIN');
    const trustedOrigins = getTrustedOrigins(this.config);
    const selectedOrigin = clientOrigin && trustedOrigins.includes(clientOrigin) ? clientOrigin : appOrigin;
    const verificationUrl = new URL('/verify-email', selectedOrigin);
    verificationUrl.searchParams.set('token', token);

    const textContent = `Hello ${fullName},\n\nVerify your email address to activate your AssetPass account. Activation is automatic after you verify; no routine administrator approval is required:\n${verificationUrl.toString()}\n\nThis single-use link expires in 24 hours. If you did not create an AssetPass account, you can ignore this email.\n\nAssetPass`;
    const htmlContent = `<div style="font-family:Arial,sans-serif;line-height:1.6;color:#123047"><h2>Verify your email address</h2><p>Hello ${escapeHtml(fullName)},</p><p>Confirm your email address to activate your AssetPass account. Activation is automatic after verification; no routine administrator approval is required.</p><p><a href="${verificationUrl.toString()}" style="display:inline-block;padding:12px 20px;background:#123047;color:#fff;text-decoration:none;border-radius:6px">Verify email address</a></p><p>This link expires in 24 hours. If you did not create an AssetPass account, you can ignore this email.</p><p>AssetPass</p></div>`;

    if (provider === 'brevo') {
      const apiKey = this.config.get<string>('BREVO_API_KEY');
      const senderEmail = this.config.get<string>('BREVO_SENDER_EMAIL');
      const senderName = this.config.get<string>('BREVO_SENDER_NAME') ?? 'AssetPass';
      if (!apiKey || !senderEmail) {
        throw new ServiceUnavailableException('Email delivery is not configured. Please try again later.');
      }

      const response = await fetch('https://api.brevo.com/v3/smtp/email', {
        method: 'POST',
        headers: { 'api-key': apiKey, 'Content-Type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({
          sender: { name: senderName, email: senderEmail },
          to: [{ email }],
          subject: 'Verify your AssetPass email address',
          textContent,
          htmlContent,
        }),
      });
      if (!response.ok) {
        throw new ServiceUnavailableException('We could not send the verification email. Please request another verification email.');
      }
      return;
    }

    if (provider === 'resend') {
      const apiKey = this.config.get<string>('RESEND_API_KEY');
      const from = this.config.get<string>('EMAIL_FROM');
      if (!apiKey || !from) {
        throw new ServiceUnavailableException('Email delivery is not configured. Please try again later.');
      }
      const response = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ from, to: [email], subject: 'Verify your AssetPass email address', text: textContent, html: htmlContent }),
      });
      if (!response.ok) {
        throw new ServiceUnavailableException('We could not send the verification email. Please request another verification email.');
      }
      return;
    }

    throw new ServiceUnavailableException('The configured email provider is not supported.');
  }

  async sendPasswordResetEmail(
    email: string,
    fullName: string,
    token: string,
    clientOrigin?: string | null,
  ): Promise<void> {
    const provider = (this.config.get<string>('EMAIL_PROVIDER') ?? 'brevo').toLowerCase();
    const appOrigin = this.config.getOrThrow<string>('APP_ORIGIN');
    const trustedOrigins = getTrustedOrigins(this.config);
    const selectedOrigin = clientOrigin && trustedOrigins.includes(clientOrigin)
      ? clientOrigin
      : appOrigin;
    const resetUrl = new URL('/reset-password', selectedOrigin);
    // Keep the one-time secret in the URL fragment so it is not sent in HTTP
    // requests or Referer headers before the reset page consumes it.
    resetUrl.hash = token;
    const textContent = `Hello ${fullName},\n\nA password reset was requested for your AssetPass account. Use this one-time link within 15 minutes:\n${resetUrl.toString()}\n\nIf you did not request this reset, ignore this email. Your password and account status have not been changed.\n\nAssetPass`;
    const htmlContent = `<div style="font-family:Arial,sans-serif;line-height:1.6;color:#123047"><h2>Reset your AssetPass password</h2><p>Hello ${escapeHtml(fullName)},</p><p>A password reset was requested for your AssetPass account. Use the one-time link below within <strong>15 minutes</strong>.</p><p><a href="${escapeHtml(resetUrl.toString())}" style="display:inline-block;padding:12px 20px;background:#123047;color:#fff;text-decoration:none;border-radius:6px">Reset password</a></p><p>If you did not request this reset, ignore this email. Your password and account status have not been changed.</p><p>AssetPass</p></div>`;

    if (provider === 'brevo') {
      const apiKey = this.config.get<string>('BREVO_API_KEY');
      const senderEmail = this.config.get<string>('BREVO_SENDER_EMAIL');
      const senderName = this.config.get<string>('BREVO_SENDER_NAME') ?? 'AssetPass';
      if (!apiKey || !senderEmail) throw new ServiceUnavailableException('Email delivery is not configured. Please try again later.');
      const response = await fetch('https://api.brevo.com/v3/smtp/email', {
        method: 'POST',
        headers: { 'api-key': apiKey, 'Content-Type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({ sender: { name: senderName, email: senderEmail }, to: [{ email }], subject: 'Reset your AssetPass password', textContent, htmlContent }),
      });
      if (!response.ok) throw new ServiceUnavailableException('We could not send the password reset email. Please try again later.');
      return;
    }

    if (provider === 'resend') {
      const apiKey = this.config.get<string>('RESEND_API_KEY');
      const from = this.config.get<string>('EMAIL_FROM');
      if (!apiKey || !from) throw new ServiceUnavailableException('Email delivery is not configured. Please try again later.');
      const response = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ from, to: [email], subject: 'Reset your AssetPass password', text: textContent, html: htmlContent }),
      });
      if (!response.ok) throw new ServiceUnavailableException('We could not send the password reset email. Please try again later.');
      return;
    }

    throw new ServiceUnavailableException('The configured email provider is not supported.');
  }

}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[character] as string);
}
