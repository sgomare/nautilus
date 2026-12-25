import { Resend } from 'resend';
import { env, features } from '../../config/env';

// ==============================================================================
// Email delivery via Resend. When RESEND_API_KEY is not configured, emails are
// logged to the console instead (local development). Templates are simple
// enterprise-styled HTML strings.
// ==============================================================================

let client: Resend | null = null;

function resendClient(): Resend | null {
  if (!features.resendConfigured) return null;
  if (!client) client = new Resend(env.RESEND_API_KEY);
  return client;
}

export interface EmailPayload {
  to: string | string[];
  subject: string;
  html: string;
}

export async function sendEmail(payload: EmailPayload): Promise<{ sent: boolean; id?: string }> {
  const resend = resendClient();
  const recipients = Array.isArray(payload.to) ? payload.to : [payload.to];

  if (!resend) {
    // eslint-disable-next-line no-console
    console.log(
      `[email:dev] (RESEND_API_KEY not set - not sent)\n  to: ${recipients.join(', ')}\n  subject: ${payload.subject}`
    );
    return { sent: false };
  }

  try {
    const { data, error } = await resend.emails.send({
      from: env.EMAIL_FROM,
      to: recipients,
      subject: payload.subject,
      html: payload.html,
    });
    if (error) {
      // eslint-disable-next-line no-console
      console.error('[email] Resend error:', error);
      return { sent: false };
    }
    return { sent: true, id: data?.id };
  } catch (err) {
    // eslint-disable-next-line no-console
    console.error('[email] Send failed:', err);
    return { sent: false };
  }
}

// ---------------------------------------------------------------------------
// Template helpers
// ---------------------------------------------------------------------------

const BRAND = {
  navy: '#0f2a4a',
  blue: '#2563eb',
  gray: '#475569',
  light: '#f1f5f9',
};

function layout(title: string, bodyHtml: string): string {
  return `<!doctype html>
<html>
  <body style="margin:0;padding:0;background:${BRAND.light};font-family:-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${BRAND.light};padding:32px 12px;">
      <tr><td align="center">
        <table role="presentation" width="600" cellpadding="0" cellspacing="0" style="background:#ffffff;border-radius:12px;overflow:hidden;box-shadow:0 1px 3px rgba(15,42,74,0.12);">
          <tr>
            <td style="background:${BRAND.navy};padding:20px 32px;">
              <span style="color:#ffffff;font-size:18px;font-weight:700;letter-spacing:0.5px;">🐚 Nautilus</span>
              <span style="color:#94a3b8;font-size:12px;margin-left:8px;">AI Architecture &amp; ROI Assessment</span>
            </td>
          </tr>
          <tr>
            <td style="padding:32px;">
              <h1 style="margin:0 0 16px;font-size:20px;color:${BRAND.navy};">${title}</h1>
              ${bodyHtml}
            </td>
          </tr>
          <tr>
            <td style="padding:16px 32px;background:${BRAND.light};font-size:12px;color:${BRAND.gray};">
              Nautilus - AI Architecture &amp; ROI Assessment Platform. You are receiving this email because you have a Nautilus account.
            </td>
          </tr>
        </table>
      </td></tr>
    </table>
  </body>
</html>`;
}

function button(url: string, label: string): string {
  return `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:24px 0;"><tr><td style="border-radius:8px;background:${BRAND.blue};">
    <a href="${url}" style="display:inline-block;padding:12px 28px;color:#ffffff;font-size:15px;font-weight:600;text-decoration:none;">${label}</a>
  </td></tr></table>`;
}

function p(text: string): string {
  return `<p style="margin:0 0 12px;font-size:14px;line-height:1.6;color:${BRAND.gray};">${text}</p>`;
}

export const templates = {
  welcome(displayName: string): EmailPayload {
    return {
      to: '', // filled by caller
      subject: 'Welcome to Nautilus',
      html: layout(
        `Welcome, ${displayName}!`,
        `${p('Your Nautilus account is ready. Upload your AI or cloud architecture diagram and receive an AI-powered preliminary feasibility and ROI assessment in minutes.')}
         ${button(`${env.PUBLIC_APP_URL}/new-assessment`, 'Analyze My Architecture')}
         ${p('Questions? Reply to this email - a human reads every message.')}`
      ),
    };
  },

  assessmentSubmitted(title: string): EmailPayload {
    return {
      to: '',
      subject: `Assessment submitted: ${title}`,
      html: layout(
        'Your assessment is being analyzed',
        `${p(`We received "<strong>${title}</strong>" and our AI engine is analyzing your architecture now. This usually takes less than two minutes.`)}
         ${button(`${env.PUBLIC_APP_URL}/assessment`, 'View Assessment Status')}
         ${p('You will receive your preliminary results by email and in your dashboard.')}`
      ),
    };
  },

  preliminaryReady(title: string, assessmentId: string): EmailPayload {
    return {
      to: '',
      subject: `Your preliminary assessment is ready: ${title}`,
      html: layout(
        'Preliminary assessment ready',
        `${p(`The preliminary AI analysis of "<strong>${title}</strong>" is complete. It includes an architecture summary, technical feasibility rating, preliminary ROI potential, top risks and improvement opportunities.`)}
         ${button(`${env.PUBLIC_APP_URL}/assessment?id=${assessmentId}`, 'View Preliminary Results')}
         ${p('Want the full technical and financial assessment with cost estimates, ROI scenarios and an implementation roadmap? Upgrade from your dashboard.')}
         <p style="margin:0;font-size:12px;color:#94a3b8;">This is a preliminary analysis based on the uploaded diagram. It is not a production-readiness review.</p>`
      ),
    };
  },

  paymentConfirmed(title: string, assessmentId: string, tierName: string, amount: string): EmailPayload {
    return {
      to: '',
      subject: `Payment confirmed - ${tierName}`,
      html: layout(
        'Payment confirmed',
        `${p(`Thank you! We received your payment of <strong>${amount}</strong> for the <strong>${tierName}</strong> covering "<strong>${title}</strong>".`)}
         ${p('Your assessment is now being generated and will then be reviewed by a human expert before delivery. We will email you when the final report is approved and delivered.')}
         ${button(`${env.PUBLIC_APP_URL}/assessment?id=${assessmentId}`, 'Track Progress')}`
      ),
    };
  },

  reviewQueueNotification(title: string, assessmentId: string, tierName: string): EmailPayload {
    return {
      to: [] as string[],
      subject: `[Review queue] ${tierName} report ready - ${title}`,
      html: layout(
        'A detailed report is awaiting review',
        `${p(`A <strong>${tierName}</strong> report for "<strong>${title}</strong>" has been generated and is waiting for human review.`)}
         ${button(`${env.PUBLIC_APP_URL}/admin/review?id=${assessmentId}`, 'Open Review Dashboard')}
         ${p('Please validate the findings, correct assumptions if needed, then approve or request changes. The customer does NOT receive the report until you approve it.')}`
      ),
    };
  },

  changesRequested(title: string, assessmentId: string, message: string): EmailPayload {
    return {
      to: '',
      subject: `Additional information needed: ${title}`,
      html: layout(
        'We need a little more information',
        `${p(`A reviewer has requested additional information for "<strong>${title}</strong>" before your report can be finalized:`)}
         <blockquote style="margin:16px 0;padding:12px 16px;background:${BRAND.light};border-left:3px solid ${BRAND.blue};font-size:14px;color:${BRAND.navy};">${message}</blockquote>
         ${button(`${env.PUBLIC_APP_URL}/assessment?id=${assessmentId}`, 'Open Assessment')}
         ${p('You can reply to this email with the requested information as well.')}`
      ),
    };
  },

  finalReport(title: string, assessmentId: string, token: string, tierName: string): EmailPayload {
    // The link points at the assessment (not the report document): the report
    // page resolves ?id= as the assessment id and ?token= unlocks the download.
    const url = `${env.PUBLIC_APP_URL}/report?id=${assessmentId}&token=${encodeURIComponent(token)}`;
    return {
      to: '',
      subject: `Your approved report is ready: ${title}`,
      html: layout(
        'Your report has been approved and delivered',
        `${p(`Your <strong>${tierName}</strong> for "<strong>${title}</strong>" has been reviewed and approved by our team. You can view and download the final PDF below.`)}
         ${button(url, 'View & Download Report')}
         ${p(`If the button does not work, paste this link into your browser:<br/><span style="font-size:12px;word-break:break-all;color:${BRAND.blue};">${url}</span>`)}
         <p style="margin:0;font-size:12px;color:#94a3b8;">This secure link expires automatically after a short period for your privacy.</p>`
      ),
    };
  },
};