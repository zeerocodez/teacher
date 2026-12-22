import crypto from 'crypto';
import nodemailer from 'nodemailer';
import { db } from '../db.js';

const APP_URL = (process.env.APP_URL || process.env.CLIENT_ORIGIN || (process.env.VERCEL ? 'https://eduvistar.com' : '${APP_URL}')).replace(/\/+$/, '');

// ── Sent-email audit log (database-backed) ─────────────────────────────────
// Records live in the 'sentEmails' db collection, NOT in a local file: the
// old sent_emails.json sat in per-instance /tmp storage on Vercel, so the
// admin panel read an empty file from a different instance than the one
// that sent the mail. Reads go through the db layer's cache like every
// other collection read in this codebase (cf. GET /api/admin/users), so
// this stays synchronous for existing callers. Logging is best-effort by
// contract: a logging failure must never throw into, or delay, a send.
const EMAIL_LOG_COLLECTION = 'sentEmails';

export function readSentEmails() {
  try {
    return db.find(EMAIL_LOG_COLLECTION, () => true);
  } catch (err) {
    console.error("Error reading sent emails log:", err);
    return [];
  }
}

// Insert the record when the send starts. Never rejects — callers chain
// the completion update onto this promise so the update cannot overtake
// the insert in the backing store.
async function logEmailInsert(record) {
  try {
    await db.insert(EMAIL_LOG_COLLECTION, record);
  } catch (err) {
    console.error("Failed to record email in the audit log:", err);
  }
}

// Patch the record once the send resolves (sent / failed). Never rejects.
async function logEmailUpdate(id, updates) {
  try {
    await db.update(EMAIL_LOG_COLLECTION, id, updates);
  } catch (err) {
    console.error("Failed to update email audit record:", err);
  }
}

/**
 * Is any real mail provider configured? Zeptomail needs its API key;
 * the SMTP fallback needs at least a password (SMTP_PASS). Without
 * one of these, no email can leave the building — callers and logs
 * must say so honestly instead of recording a pretend "sent".
 */
export function isMailConfigured() {
  return Boolean(process.env.ZEPTOMAIL_API_KEY || process.env.SMTP_PASS);
}

// ── Notification copy routing (Emmanuel, 22 Dec 2026) ─────────────────────
// "Send all EduVistar email notifications to morichcare@gmail.com."
// User-facing mail still goes TO the teacher/parent it belongs to;
// Morichcare receives a blind copy (BCC) of every transactional email so
// the operating inbox sees every event. NOTIFICATION_EMAIL can override
// the address in deployment env; blank/invalid values fall back to the
// Morichcare default so a stray env edit cannot silently stop the copies,
// and the literal value "off" disables copying deliberately.
// Sole exception: password_reset — a live reset link is a credential for
// the account holder only and must never be copied to any other inbox.
export const DEFAULT_NOTIFICATION_EMAIL = 'morichcare@gmail.com';
const NOTIFICATION_COPY_EXCLUDED_TEMPLATES = new Set(['password_reset']);
const EMAIL_ADDRESS_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function notificationEmail(env = process.env) {
  const configured = typeof env?.NOTIFICATION_EMAIL === 'string'
    ? env.NOTIFICATION_EMAIL.trim().toLowerCase()
    : '';
  if (configured === 'off') return null;
  return EMAIL_ADDRESS_RE.test(configured) ? configured : DEFAULT_NOTIFICATION_EMAIL;
}

export function notificationCopyFor(to, templateName, env = process.env) {
  if (NOTIFICATION_COPY_EXCLUDED_TEMPLATES.has(templateName)) return null;
  const copyTo = notificationEmail(env);
  if (!copyTo) return null;
  if (typeof to === 'string' && to.trim().toLowerCase() === copyTo) return null;
  return copyTo;
}

// Admin-only alert (no user-facing recipient): sent once, directly to the
// notification inbox, instead of once per Admin account in the database.
export function sendAdminNotificationEmail(subject, message) {
  const to = notificationEmail();
  if (!to) return null;
  return sendTransactionalEmail(to, subject, 'alert', { message });
}

let transporter = null;

function getTransporter() {
  if (!transporter) {
    const host = process.env.SMTP_HOST || 'smtp.resend.com';
    const port = parseInt(process.env.SMTP_PORT || '465', 10);
    const user = process.env.SMTP_USER || 'resend';
    const pass = process.env.SMTP_PASS || '';

    transporter = nodemailer.createTransport({
      host: host,
      port: port,
      secure: port === 465,
      auth: {
        user,
        pass
      }
    });
  }
  return transporter;
}

/**
 * HTML Email Styling Wrapper
 */
function getHtmlWrapper(title, contentHtml) {
  return `
    <!DOCTYPE html>
    <html>
      <head>
        <meta charset="utf-8">
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
        <title>${String(title).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')}</title>
        <style>
          body { font-family: 'Plus Jakarta Sans', Arial, sans-serif; background-color: #F2F0E9; color: #1A1A1A; margin: 0; padding: 20px; }
          .container { max-width: 600px; background-color: #ffffff; border: 1px solid rgba(46,64,54,0.1); border-radius: 24px; overflow: hidden; margin: 0 auto; box-shadow: 0 4px 12px rgba(0,0,0,0.03); }
          .header { background-color: #2E4036; padding: 30px 20px; text-align: center; }
          .header h1 { color: #F2F0E9; margin: 0; font-size: 24px; font-weight: bold; letter-spacing: 0.5px; }
          .content { padding: 40px 30px; font-size: 15px; line-height: 1.6; color: #1A1A1A; }
          .footer { background-color: #1A1A1A; color: #F2F0E9; text-align: center; padding: 20px; font-size: 11px; }
          .button { display: inline-block; background-color: #CC5833; color: #ffffff !important; text-decoration: none; padding: 12px 28px; border-radius: 9999px; font-weight: bold; margin-top: 20px; }
          .badge { display: inline-block; background-color: rgba(204,88,51,0.1); color: #CC5833; padding: 4px 12px; border-radius: 12px; font-size: 12px; font-weight: bold; }
          ul { padding-left: 20px; margin: 15px 0; }
          li { margin-bottom: 8px; }
        </style>
      </head>
      <body>
        <div class="container">
          <div class="header">
            <!-- Brand emblem (logo restored everywhere it belongs,
                 7 Dec 2026; colours corrected to the real logo,
                 8 Dec 2026): hosted PNG of the real EduVistar emblem.
                 Its disc is the logo black, so it sits on the band as
                 a badge; the <h1> name below stays as the text
                 fallback when a client blocks images. -->
            <img src="https://eduvistar.com/images/logo-emblem.png" alt="EduVista Africa" width="56" height="56" style="display: block; margin: 0 auto 10px auto; border: 0;" />
            <h1>EduVista</h1>
          </div>
          <div class="content">
            ${contentHtml}
          </div>
          <div class="footer">
            <p>SYSTEM ACTIVE // ESCROW PROTECTED</p>
            <p>© 2026 EduVista Africa. A product of Zeerocodes Automation Limited. All rights reserved.</p>
          </div>
        </div>
      </body>
    </html>
  `;
}

/**
 * Zeptomail REST API Sender
 */
async function sendViaZeptomailAPI(to, subject, textBody, htmlBody, bcc = null) {
  const apiKey = process.env.ZEPTOMAIL_API_KEY;
  const fromEmail = process.env.ZEPTOMAIL_SENDER_EMAIL || 'onboarding@zeptomail.com';
  const fromName = process.env.ZEPTOMAIL_SENDER_NAME || 'EduVista';
  
  const payload = {
    from: {
      address: fromEmail,
      name: fromName
    },
    to: [
      {
        email_address: {
          address: to,
          name: to.split('@')[0]
        }
      }
    ],
    subject: subject,
    htmlbody: htmlBody,
    textbody: textBody
  };

  if (bcc) {
    payload.bcc = [
      {
        email_address: {
          address: bcc,
          name: bcc.split('@')[0]
        }
      }
    ];
  }

  const res = await fetch('https://api.zeptomail.com/v1.1/email', {
    method: 'POST',
    headers: {
      'Accept': 'application/json',
      'Content-Type': 'application/json',
      'Authorization': `Zoho-enczapikey ${apiKey}`
    },
    body: JSON.stringify(payload)
  });

  if (!res.ok) {
    const errorText = await res.text();
    throw new Error(`Zeptomail API failed with status ${res.status}: ${errorText}`);
  }

  return await res.json();
}

/**
 * Sends a transactional email by logging it in the console, recording it
 * in the database-backed audit log ('sentEmails' collection), and sending
 * via SMTP or Zeptomail REST API.
 */
// Every template interpolates templateData into HTML. Names, subjects,
// reasons and messages in it are user-controlled, so escape the whole
// structure once, centrally — an unescaped displayName was a phishing
// injection into official EduVistar mail. (& < > " only: apostrophes
// stay readable in the plain-text body, which shares these strings.)
function escapeTemplateData(value) {
  if (typeof value === 'string') {
    return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  if (Array.isArray(value)) return value.map(escapeTemplateData);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, escapeTemplateData(v)]));
  }
  return value;
}

export function sendTransactionalEmail(to, subject, templateName, rawTemplateData) {
  const templateData = escapeTemplateData(rawTemplateData || {});
  const emailId = `email_${crypto.randomUUID()}`;
  const sentAt = new Date().toISOString();

  let body = '';
  let htmlBody = '';

  if (templateName === 'welcome') {
    const verificationUrl = `${APP_URL}/verify-email?token=${crypto.randomBytes(16).toString('hex')}`;
    
    if (templateData.role === 'Teacher') {
      const teacherSteps = [
        ['1. Verify your email', 'Use the button below to activate your account.'],
        ['2. Complete your application', 'The application is staged: your personal information, tutoring location, qualifications, your profile with bio, subjects, and at least one active social or professional profile, LinkedIn, Instagram, X, Facebook, TikTok or YouTube. Years of experience is required.'],
        ['3. Answer the interview question', 'One written question: tell us about a time you helped a student overcome a learning difficulty. Your story, in your own words, is part of your verification.'],
        ['4. Record a video', 'Record a video of at most 2 minutes introducing yourself with your name, years of experience, where you are from, what makes you unique, and how you will create an extraordinary learning experience. Your camera should be on a tripod or stable support, never hand-held. Upload it directly in your application, or upload to YouTube and paste the link.'],
        ['5. Add a high-quality photo', 'A clear headshot, good light, plain background, at least 800×800 pixels.'],
        ['6. Set your rate and availability', 'Set your hourly rate and the slots parents can book. Be realistic with your rate.'],
        ['7. Understand your Teacher Grade', 'There are two grades. Grade B (Verified Teacher) means your application is complete and approved, that application is your verification. Grade A (Academy Certified) is Grade B plus one thing: completing the EduVistar Academy course. Your application shows exactly where you stand; once all 7 stages are complete and approved, your dashboard opens.'],
        ['8. The Academy course (optional)', 'Completing the Academy course is the only step from Grade B to Grade A which you can enrol in from your dashboard once it opens, whenever you are ready.'],
        ['9. How bookings and payment work', 'A parent books and pays into escrow first. You confirm the lesson, teach it, and the parent signs off (or 24 hours pass) — then your payment is released to you minus the 15% platform commission. For home lessons, the parent gives you their arrival PIN to clock in.'],
        ['10. After EVERY lesson: the Communication Book', 'This is required, not optional. After each lesson, record in the Communication Book notes, what you taught, how the student did, and the homework you set. Parents read this after every lesson, this is how they see progress and why they keep booking you.'],
      ];
      body = `Welcome to EduVistar, ${templateData.displayName}!\n\nYour educator account is ready. Here is everything you need to begin:\n\n${teacherSteps.map(([t, d]) => `${t}: ${d}`).join('\n')}\n\nVerify Email: ${verificationUrl}\n\nBest regards,\nEduVistar Support`;
      htmlBody = getHtmlWrapper(subject, `
        <div style="text-align: center; margin-bottom: 25px;">
          <span class="badge" style="letter-spacing: 1px; text-transform: uppercase;">Educator Portal</span>
        </div>
        <h2 style="font-family: 'Plus Jakarta Sans', Arial, sans-serif; font-size: 24px; color: #2E4036; margin-top: 0; line-height: 1.3; font-weight: bold;">Welcome aboard — here is everything you need to begin.</h2>
        <p>Welcome to EduVistar, <strong>${templateData.displayName}</strong>. Your educator account is ready. Work through this checklist and our vetting team will review you for your first grade.</p>
        <div style="background-color: #F9F8F6; border: 1px solid rgba(46,64,54,0.08); border-radius: 16px; padding: 20px; margin: 25px 0;">
          <h3 style="color: #2E4036; font-size: 15px; margin-top: 0; font-weight: bold;">Your getting-started guide:</h3>
          <ol style="padding-left: 20px; margin: 0; color: #1A1A1A; line-height: 1.6;">
            ${teacherSteps.map(([t, d]) => `<li style="margin-bottom: 10px;"><strong>${t.replace(/^\d+\.\s*/, '')}:</strong> ${d}</li>`).join('')}
          </ol>
        </div>
        <div style="text-align: center;">
          <a class="button" href="${verificationUrl}">Verify Account & Start Onboarding</a>
        </div>
        <p style="margin-top: 30px; font-size: 14px;">Warm regards,<br>The EduVistar Team</p>
      `);
    } else {
      // Parent-role accounts have two audiences: parents booking for a
      // child (the original copy below, unchanged) and self-learners —
      // the "For Myself" fork (learnerType 'self' on the parents record)
      // — who book lessons for THEMSELVES and must never be addressed
      // as if the learner were their child. Only the steps that assume
      // a child branch; everything else is shared verbatim.
      const isSelfLearner = templateData.learnerType === 'self';
      const parentSteps = [
        ['1. Browse teachers — and check their grade', 'Every teacher in the directory completed the full EduVistar application and carries a public grade shown with the checklist behind it: Grade B (Verified Teacher), or Grade A (Academy Certified) for teachers who also completed the EduVistar Academy course. A teacher whose application is not complete is not listed at all.'],
        ['2. Watch the intro video before you book', 'Every teacher records a short intro video introducing themselves. Watch it — it tells you more than any profile text.'],
        isSelfLearner
          ? ['3. Your learner profile', 'Your own learner profile is already set up on your account — it is the profile you book lessons for. Add the subjects you want to learn and your goals from your dashboard, and update them any time.']
          : ['3. Add your children', 'From your dashboard, add each child and the subjects they need help with.'],
        ['4. How payment and escrow work', 'You pay for a lesson into escrow first. The money stays in escrow until the lesson happens: it is released to the teacher when you sign off after the lesson, or automatically 24 hours later. For home lessons, you will receive an arrival PIN — the lesson clock starts when the teacher enters it at your door.'],
        isSelfLearner
          ? ['5. After EVERY lesson: the Communication Book', 'Your teacher records what was taught, how you did, and the homework set — after every single lesson, in your dashboard. If a report has not been written yet it shows as "report pending"; we never fill it in with generic text.']
          : ['5. After EVERY lesson: the Communication Book', 'Your teacher records what was taught, how your child did, and the homework set — after every single lesson, in your dashboard. If a report has not been written yet it shows as "report pending"; we never fill it in with generic text.'],
        isSelfLearner
          ? ['6. Your weekly digest', 'Once lessons are underway, a weekly progress digest arrives in your dashboard notifications every Monday, built from your actual lessons and reports.']
          : ['6. Your weekly digest', 'Once lessons are underway, a weekly progress digest arrives in your dashboard notifications every Monday, built from your child\'s actual lessons and reports.'],
        ['7. Can\'t find the right teacher?', 'Submit a tutor request with the subject, curriculum and area you need. Your request is matched against teachers automatically and our team is notified — you will see how many teachers matched.'],
      ];
      body = `Welcome to EduVistar, ${templateData.displayName}!\n\n${isSelfLearner ? 'Your account is ready. EduVistar connects you with private tutors for online and home lessons — for your own learning. Here is how it works:' : 'Your parent account is ready. EduVistar connects you with private tutors for online and home lessons — here is how it works:'}\n\n${parentSteps.map(([t, d]) => `${t}: ${d}`).join('\n')}\n\nOpen your dashboard: ${APP_URL}/\n\nWarm regards,\nThe EduVistar Team`;
      htmlBody = getHtmlWrapper(subject, `
        <div style="text-align: center; margin-bottom: 25px;">
          <span class="badge" style="letter-spacing: 1px; text-transform: uppercase;">${isSelfLearner ? 'Learner Portal' : 'Parent Portal'}</span>
        </div>
        <h2 style="font-family: 'Plus Jakarta Sans', Arial, sans-serif; font-size: 24px; color: #2E4036; margin-top: 0; line-height: 1.3; font-weight: bold;">Welcome aboard — here is how EduVistar works.</h2>
        <p>Welcome to EduVistar, <strong>${templateData.displayName}</strong>. ${isSelfLearner ? 'Your account is ready. EduVistar connects you with private tutors for online and home lessons — for your own learning:' : 'Your parent account is ready. EduVistar connects you with private tutors for online and home lessons:'}</p>
        <div style="background-color: #F9F8F6; border: 1px solid rgba(46,64,54,0.08); border-radius: 16px; padding: 20px; margin: 25px 0;">
          <h3 style="color: #2E4036; font-size: 15px; margin-top: 0; font-weight: bold;">Getting started:</h3>
          <ol style="padding-left: 20px; margin: 0; color: #1A1A1A; line-height: 1.6;">
            ${parentSteps.map(([t, d]) => `<li style="margin-bottom: 10px;"><strong>${t.replace(/^\d+\.\s*/, '')}:</strong> ${d}</li>`).join('')}
          </ol>
        </div>
        <p style="color: #4A4A4A; font-size: 14px; line-height: 1.5; margin-bottom: 30px;">
          Two protections are built into every booking: your payment is held in escrow until the lesson actually happens, and every teacher's grade — with the reasons behind it — is public on their profile.
        </p>
        <div style="text-align: center;">
          <a class="button" href="${APP_URL}/">Open Your Dashboard</a>
        </div>
        <p style="margin-top: 30px; font-size: 14px;">Warm regards,<br>The EduVistar Team</p>
      `);
    }
  } else if (templateName === 'booking_secured') {
    body = `Hello Parent,\n\nYour session with ${templateData.teacherName} has been booked. A payment of ${templateData.formattedCost} has been safely locked in the EduVista Timed Escrow Engine for the slot: ${templateData.slot.day} at ${templateData.slot.time}.\n\nEscrow details: ${APP_URL}/dashboard/billing\n\nThanks,\nEduVista Billing`;
    htmlBody = getHtmlWrapper(subject, `
      <h2>Escrow Payment Secured</h2>
      <p>Hello Parent,</p>
      <p>Your 1-on-1 private lesson session with <strong>${templateData.teacherName}</strong> has been booked. A payment of <strong>${templateData.formattedCost}</strong> has been safely locked in the EduVista Timed Escrow Engine for the slot: <strong>${templateData.slot.day} at ${templateData.slot.time}</strong>.</p>
      <p><a class="button" href="${APP_URL}/dashboard/billing">View Escrow Details</a></p>
      <p>Thanks,<br>EduVista Billing</p>
    `);
  } else if (templateName === 'booking_received') {
    body = `Hello Teacher,\n\nYou have received a new tutoring request from Parent ${templateData.parentName} for student ${templateData.studentName}.\n\nDetails:\n- Subject: ${templateData.subject}\n- Syllabus: ${templateData.curriculum}\n- Slot: ${templateData.slot.day} at ${templateData.slot.time}\n- Payout Share: ${templateData.formattedPayout}\n\nPlease respond to this request in your dashboard: ${APP_URL}/dashboard\n\nThanks,\nEduVista Team`;
    htmlBody = getHtmlWrapper(subject, `
      <h2>New Session Booking Request</h2>
      <p>Hello Teacher,</p>
      <p>You have received a new 1-on-1 online tutoring request from parent <strong>${templateData.parentName}</strong> for student <strong>${templateData.studentName}</strong>.</p>
      <p><strong>Details:</strong></p>
      <ul>
        <li>Subject: ${templateData.subject}</li>
        <li>Syllabus: ${templateData.curriculum}</li>
        <li>Time: ${templateData.slot.day} at ${templateData.slot.time}</li>
        <li>Your Payout Share: <strong>${templateData.formattedPayout}</strong></li>
      </ul>
      <p>Please review and accept/decline this session request from your dashboard.</p>
      <p><a class="button" href="${APP_URL}/dashboard">Respond to Request</a></p>
    `);
  } else if (templateName === 'booking_confirmed') {
    body = `Hello Parent,\n\nGreat news! Your booking request with private tutor ${templateData.teacherName} has been confirmed for ${templateData.slot.day} at ${templateData.slot.time}. Your classroom is now scheduled.\n\nOpen dashboard: ${APP_URL}/dashboard\n\nWarm regards,\nEduVista Support`;
    htmlBody = getHtmlWrapper(subject, `
      <h2>Lessons Scheduled!</h2>
      <p>Hello Parent,</p>
      <p>Great news! Your booking request with private tutor <strong>${templateData.teacherName}</strong> has been confirmed for <strong>${templateData.slot.day} at ${templateData.slot.time}</strong>. Your online classroom link is now active.</p>
      <p><a class="button" href="${APP_URL}/dashboard">Open Parent Portal</a></p>
      <p>Warm regards,<br>EduVista Support</p>
    `);
  } else if (templateName === 'lesson_start_requested') {
    body = `Hello Parent,\n\n${templateData.teacherName} is ready to start ${templateData.studentName}'s ${templateData.subject} lesson (${templateData.slot.day} at ${templateData.slot.time}) and has asked you to confirm the lesson start.\n\nOpen your dashboard and tap "Confirm lesson start" — the lesson clock starts with your tap. If your tutor has not arrived, tap "Tutor hasn't arrived" instead.\n\nOpen dashboard: ${APP_URL}/dashboard\n\nWarm regards,\nEduVista Support`;
    htmlBody = getHtmlWrapper(subject, `
      <h2>Confirm Your Lesson Start</h2>
      <p>Hello Parent,</p>
      <p><strong>${templateData.teacherName}</strong> is ready to start <strong>${templateData.studentName}</strong>'s ${templateData.subject} lesson (${templateData.slot.day} at ${templateData.slot.time}) and has asked you to confirm the lesson start.</p>
      <p>Tap <strong>Confirm lesson start</strong> in your dashboard — the lesson clock starts with your tap. If your tutor has not arrived, tap <strong>Tutor hasn't arrived</strong> instead.</p>
      <p><a class="button" href="${APP_URL}/dashboard">Open Parent Portal</a></p>
      <p>Warm regards,<br>EduVista Support</p>
    `);
  } else if (templateName === 'booking_rejected') {
    body = `Hello Parent,\n\nYour booking request with tutor ${templateData.teacherName} has been declined. The escrow amount of ${templateData.formattedCost} has been fully refunded back to your wallet balance.\n\nCheck billing: ${APP_URL}/dashboard\n\nEduVista Billing`;
    htmlBody = getHtmlWrapper(subject, `
      <h2>Booking Request Declined</h2>
      <p>Hello Parent,</p>
      <p>Your booking request with private tutor <strong>${templateData.teacherName}</strong> has been declined. The escrow amount of <strong>${templateData.formattedCost}</strong> has been fully refunded back to your wallet balance.</p>
      <p><a class="button" href="${APP_URL}/dashboard">Open Parent Portal</a></p>
      <p>Warm regards,<br>EduVista Billing</p>
    `);
  } else if (templateName === 'teacher_no_show') {
    const strikeLine = templateData.bookingsPaused
      ? `This was no-show ${templateData.strikeNumber} on your record. Because it has reached the limit, new bookings on your account are paused until the EduVistar team reviews and reinstates them.`
      : `This has been recorded as no-show ${templateData.strikeNumber} on your account. A further no-show will pause new bookings on your account pending review.`;
    body = `Hello ${templateData.teacherName || 'Teacher'},\\n\\nYou did not arrive for ${templateData.studentName || 'your student'}'s ${templateData.subject || 'lesson'} (${templateData.slot?.day || 'scheduled day'} at ${templateData.slot?.time || 'scheduled time'}), and the parent reported a no-show after the 20-minute grace period.\\n\\nThe full ${templateData.formattedRefund} held in escrow for this lesson has been returned to the parent's wallet — no payment is due for this lesson.\\n\\n${strikeLine}\\n\\nIf you believe this was recorded in error, please contact EduVistar support.\\n\\nWarm regards,\\nEduVista Support`;
    htmlBody = getHtmlWrapper(subject, `
      <h2>No-Show Recorded</h2>
      <p>Hello ${templateData.teacherName || 'Teacher'},</p>
      <p>You did not arrive for <strong>${templateData.studentName || 'your student'}</strong>'s ${templateData.subject || 'lesson'} (${templateData.slot?.day || 'scheduled day'} at ${templateData.slot?.time || 'scheduled time'}), and the parent reported a no-show after the 20-minute grace period.</p>
      <p>The full <strong>${templateData.formattedRefund}</strong> held in escrow for this lesson has been returned to the parent's wallet — no payment is due for this lesson.</p>
      <p>${strikeLine}</p>
      <p>If you believe this was recorded in error, please contact EduVistar support.</p>
      <p><a class="button" href="${APP_URL}/dashboard">Open Teacher Dashboard</a></p>
      <p>Warm regards,<br>EduVista Support</p>
    `);
  } else if (templateName === 'session_completed') {
    body = `Hello Parent,\n\nYour private online lesson with tutor ${templateData.teacherName} is complete. The server classroom timer recorded a duration of 58 minutes. Escrow funds have been settled.\n\nView AI report: ${APP_URL}/dashboard/progress`;
    htmlBody = getHtmlWrapper(subject, `
      <h2>Tutoring Session Complete</h2>
      <p>Hello Parent,</p>
      <p>Your private online lesson with tutor <strong>${templateData.teacherName}</strong> is complete. The server classroom timer recorded a duration of <strong>58 minutes</strong>. Escrow funds have been settled.</p>
      <p><a class="button" href="${APP_URL}/dashboard/progress">View Student Progress</a></p>
    `);
  } else if (templateName === 'escrow_released') {
    body = `Hello Teacher,\n\nYour session payment has been settled! A payout of ${templateData.formattedPayout} has been released and transferred to your wallet balance (commission fee: ${templateData.formattedCommission}).\n\nOpen wallet: ${APP_URL}/dashboard`;
    htmlBody = getHtmlWrapper(subject, `
      <h2>Escrow Funds Released</h2>
      <p>Hello Teacher,</p>
      <p>Your session payment has been settled! A payout of <strong>${templateData.formattedPayout}</strong> has been released and transferred to your wallet balance (commission fee: ${templateData.formattedCommission}).</p>
      <p><a class="button" href="${APP_URL}/dashboard">View Wallet Balance</a></p>
    `);
  } else if (templateName === 'assignment_submitted') {
    body = `Hello Teacher,\n\nStudent ${templateData.studentName} has submitted homework for review.\n\nAssignment: "${templateData.title}"\nSubmitted At: ${templateData.submittedAt}\n\nPlease grade the submission: ${APP_URL}/dashboard`;
    htmlBody = getHtmlWrapper(subject, `
      <h2>Homework Assignment Submitted</h2>
      <p>Hello Teacher,</p>
      <p>Student <strong>${templateData.studentName}</strong> has submitted homework for review.</p>
      <p><strong>Details:</strong></p>
      <ul>
        <li>Assignment: "${templateData.title}"</li>
        <li>Submitted At: ${templateData.submittedAt}</li>
      </ul>
      <p>Please grade the submission in your dashboard.</p>
      <p><a class="button" href="${APP_URL}/dashboard">Grade Assignment</a></p>
    `);
  } else if (templateName === 'assignment_graded') {
    body = `Hi Parent,\n\nAn assignment score card has been posted for ${templateData.studentName}.\n\nAssignment: "${templateData.title}"\nGrade: ${templateData.score}/100\nFeedback: "${templateData.feedback}"\n\nCheck detailed grades: ${APP_URL}/dashboard/progress`;
    htmlBody = getHtmlWrapper(subject, `
      <h2>Homework Score Card Ready</h2>
      <p>Hi Parent,</p>
      <p>An assignment score card has been posted for <strong>${templateData.studentName}</strong>.</p>
      <p><strong>Details:</strong></p>
      <ul>
        <li>Assignment: "${templateData.title}"</li>
        <li>Grade: <span class="badge">${templateData.score}/100</span></li>
        <li>Teacher Feedback: "${templateData.feedback}"</li>
      </ul>
      <p><a class="button" href="${APP_URL}/dashboard/progress">View Student Progress</a></p>
    `);
  } else if (templateName === 'payout_approved') {
    body = `Hello Teacher,\n\nYour payout request has been approved! The amount of ${templateData.formattedAmount} is being processed and sent to your bank card/mobile money wallet.\n\nOpen wallet: ${APP_URL}/dashboard`;
    htmlBody = getHtmlWrapper(subject, `
      <h2>Payout Request Approved</h2>
      <p>Hello Teacher,</p>
      <p>Your payout request has been approved! The amount of <strong>${templateData.formattedAmount}</strong> is being processed and sent to your bank card/mobile money wallet.</p>
      <p><a class="button" href="${APP_URL}/dashboard">Go to Wallet</a></p>
    `);
  } else if (templateName === 'payout_rejected') {
    body = `Hello Teacher,\n\nYour payout request for ${templateData.formattedAmount} was declined.\n\nReason: "${templateData.reason}"\n\nThe funds have been returned to your wallet balance.`;
    htmlBody = getHtmlWrapper(subject, `
      <h2>Payout Request Declined</h2>
      <p>Hello Teacher,</p>
      <p>Your payout request for <strong>${templateData.formattedAmount}</strong> was declined.</p>
      <p><strong>Reason:</strong> "${templateData.reason}"</p>
      <p>The funds have been returned to your wallet balance.</p>
      <p><a class="button" href="${APP_URL}/dashboard">View Details</a></p>
    `);
  } else if (templateName === 'dispute_created') {
    body = `Hello,\n\nA billing dispute has been opened for the session on ${templateData.slot.day} at ${templateData.slot.time} by Parent ${templateData.parentName}.\n\nDispute Reason: "${templateData.reason}"\n\nFunds are locked in dispute escrow. Admin will review within 24 hours.`;
    htmlBody = getHtmlWrapper(subject, `
      <h2>Billing Dispute Opened</h2>
      <p>Hello,</p>
      <p>A billing dispute has been opened for the session on <strong>${templateData.slot.day} at ${templateData.slot.time}</strong> by Parent <strong>${templateData.parentName}</strong>.</p>
      <p><strong>Dispute Reason:</strong></p>
      <p><em>"${templateData.reason}"</em></p>
      <p>Funds are locked in dispute escrow. An administrator will review within 24 hours.</p>
    `);
  } else if (templateName === 'wallet_topup') {
    body = `Hello ${templateData.displayName},\n\nYour wallet top-up of ${templateData.formattedAmount} was successful!\n\nReference: ${templateData.reference}\nDate: ${new Date().toLocaleString()}\n\nThank you for using EduVista,\nEduVista Billing`;
    htmlBody = getHtmlWrapper(subject, `
      <div style="text-align: center; margin-bottom: 25px;">
        <span class="badge" style="letter-spacing: 1px; text-transform: uppercase;">Payment Confirmed</span>
      </div>
      <h2 style="font-family: 'Plus Jakarta Sans', Arial, sans-serif; font-size: 24px; color: #2E4036; margin-top: 0; line-height: 1.3; font-weight: bold;">Wallet Top-up Successful.</h2>
      <p>Hello <strong>${templateData.displayName}</strong>,</p>
      <p>We are pleased to confirm that a deposit of <strong>${templateData.formattedAmount}</strong> has been successfully credited to your wallet balance.</p>
      
      <div style="background-color: #F9F8F6; border: 1px solid rgba(46,64,54,0.08); border-radius: 16px; padding: 20px; margin: 25px 0;">
        <table style="width: 100%; border-collapse: collapse; font-size: 14px;">
          <tr>
            <td style="padding: 6px 0; color: #4A4A4A;"><strong>Transaction Ref:</strong></td>
            <td style="padding: 6px 0; text-align: right; font-family: monospace; color: #1A1A1A;">${templateData.reference}</td>
          </tr>
          <tr>
            <td style="padding: 6px 0; color: #4A4A4A;"><strong>Amount:</strong></td>
            <td style="padding: 6px 0; text-align: right; color: #2E4036; font-weight: bold;">${templateData.formattedAmount}</td>
          </tr>
          <tr>
            <td style="padding: 6px 0; color: #4A4A4A;"><strong>Payment Gateway:</strong></td>
            <td style="padding: 6px 0; text-align: right; color: #1A1A1A; text-transform: capitalize;">${templateData.paymentProcessor || 'Paystack'}</td>
          </tr>
        </table>
      </div>

      <p style="color: #4A4A4A; font-size: 14px; line-height: 1.5; margin-bottom: 30px;">
        These funds are now available in your wallet and can be used immediately to book 1-on-1 private lesson sessions.
      </p>

      <div style="text-align: center;">
        <a class="button" href="${APP_URL}/dashboard/billing">View Wallet Balance</a>
      </div>
      <p style="margin-top: 30px; font-size: 14px;">Best regards,<br>EduVista Billing</p>
    `);
  } else if (templateName === 'booking_invoice') {
    // Booking invoice (server/lib/bookingInvoice.js). The template data
    // contract is SNAKE_CASE, defined by buildBookingInvoiceData() —
    // the renderer below reads exactly those keys and nothing else.
    // tests/bookingInvoice.test.js renders this template with realistic
    // data and fails if any field comes out blank or "undefined".
    const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    const lines = Array.isArray(templateData.lines) ? templateData.lines : [];
    const escrowNote = 'This payment is held in escrow by EduVistar. It is released to your tutor only after you confirm the lesson has taken place — or automatically 24 hours after the lesson if you do not confirm.';
    const textLines = lines.map((l, i) => `${i + 1}. ${l.tutor_name} — ${l.subject}\n   Lesson: ${l.lesson_date} at ${l.lesson_time} (${l.duration_label})\n   Amount: ${l.formatted_amount}`).join('\n');
    body = `Hello ${templateData.parent_name},\n\nThank you for booking with EduVistar. Here is your invoice.\n\nInvoice number: ${templateData.invoice_number}\nIssued: ${templateData.issued_date}\nBilled to: ${templateData.parent_name} (${templateData.parent_email})\nPayment method: ${templateData.payment_method}\n\nItems:\n${textLines}\n\nTotal paid: ${templateData.formatted_total}\n\n${escrowNote}\n\nView your bookings: ${APP_URL}/dashboard\n\nWarm regards,\nEduVista Billing`;
    const htmlLines = lines.map((l) => `
          <tr>
            <td style="padding: 10px 0; border-bottom: 1px solid rgba(46,64,54,0.08);">
              <strong style="color: #1A1A1A;">${esc(l.tutor_name)}</strong><br>
              <span style="color: #4A4A4A;">${esc(l.subject)}</span><br>
              <span style="color: #4A4A4A; font-size: 13px;">${esc(l.lesson_date)}${l.lesson_time ? ` at ${esc(l.lesson_time)}` : ''} · ${esc(l.duration_label)}</span>
            </td>
            <td style="padding: 10px 0; border-bottom: 1px solid rgba(46,64,54,0.08); text-align: right; color: #1A1A1A; white-space: nowrap;">${esc(l.formatted_amount)}</td>
          </tr>`).join('');
    htmlBody = getHtmlWrapper(subject, `
      <div style="text-align: center; margin-bottom: 25px;">
        <span class="badge" style="letter-spacing: 1px; text-transform: uppercase;">Invoice</span>
      </div>
      <h2 style="font-family: 'Plus Jakarta Sans', Arial, sans-serif; font-size: 24px; color: #2E4036; margin-top: 0; line-height: 1.3; font-weight: bold;">Invoice ${esc(templateData.invoice_number)}</h2>
      <p>Hello <strong>${esc(templateData.parent_name)}</strong>,</p>
      <p>Thank you for booking with EduVistar. Your payment has been received — here is your invoice for the booking.</p>

      <div style="background-color: #F9F8F6; border: 1px solid rgba(46,64,54,0.08); border-radius: 16px; padding: 20px; margin: 25px 0;">
        <table style="width: 100%; border-collapse: collapse; font-size: 14px;">
          <tr>
            <td style="padding: 6px 0; color: #4A4A4A;"><strong>Invoice number:</strong></td>
            <td style="padding: 6px 0; text-align: right; font-family: monospace; color: #1A1A1A;">${esc(templateData.invoice_number)}</td>
          </tr>
          <tr>
            <td style="padding: 6px 0; color: #4A4A4A;"><strong>Issued:</strong></td>
            <td style="padding: 6px 0; text-align: right; color: #1A1A1A;">${esc(templateData.issued_date)}</td>
          </tr>
          <tr>
            <td style="padding: 6px 0; color: #4A4A4A;"><strong>Billed to:</strong></td>
            <td style="padding: 6px 0; text-align: right; color: #1A1A1A;">${esc(templateData.parent_name)}<br><span style="color: #4A4A4A;">${esc(templateData.parent_email)}</span></td>
          </tr>
          <tr>
            <td style="padding: 6px 0; color: #4A4A4A;"><strong>Payment method:</strong></td>
            <td style="padding: 6px 0; text-align: right; color: #1A1A1A;">${esc(templateData.payment_method)}</td>
          </tr>
        </table>
        <table style="width: 100%; border-collapse: collapse; font-size: 14px; margin-top: 10px;">
          ${htmlLines}
          <tr>
            <td style="padding: 12px 0 0; color: #2E4036;"><strong>Total paid</strong></td>
            <td style="padding: 12px 0 0; text-align: right; color: #2E4036; font-weight: bold; font-size: 16px; white-space: nowrap;">${esc(templateData.formatted_total)}</td>
          </tr>
        </table>
      </div>

      <p style="color: #4A4A4A; font-size: 14px; line-height: 1.5; margin-bottom: 30px;">
        ${escrowNote}
      </p>

      <div style="text-align: center;">
        <a class="button" href="${APP_URL}/dashboard">View Your Bookings</a>
      </div>
      <p style="margin-top: 30px; font-size: 14px;">Warm regards,<br>EduVista Billing</p>
    `);
  } else if (templateName === 'review_nudge') {
    // Review nudge (Phase 3 — server/lib/reviewNudge.js). The template
    // data contract is SNAKE_CASE, defined by buildReviewNudgeData() —
    // the renderer below reads exactly those keys and nothing else.
    // One gentle ask per completed, unreviewed lesson; the sweep's
    // stamp + fresh reviewed-set guarantee it never repeats.
    const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    const firstName = String(templateData.parent_name || 'Parent').split(' ')[0];
    const whenLine = templateData.slot_label ? ` (${templateData.slot_label})` : '';
    // Self-learner accounts (learner_type 'self' — the "For Myself"
    // fork) are learners, not parents choosing for a child: the one
    // audience word in this template branches for them. Anything else
    // renders the original word, byte-identically.
    const audienceWord = templateData.learner_type === 'self' ? 'learners' : 'parents';
    body = `Hello ${firstName},\n\nYour ${templateData.subject} lesson with ${templateData.teacher_name}${whenLine} is complete — we hope it went well.\n\nWould you take a moment to review the lesson? Your star rating and a few words appear on ${templateData.teacher_name}'s public profile, help other ${audienceWord} choose with confidence, and help your tutor improve.\n\nIt takes less than a minute: open your dashboard, find the completed lesson, and tap "Leave a Review".\n\nOpen your dashboard: ${APP_URL}/dashboard\n\nWarm regards,\nThe EduVistar Team`;
    htmlBody = getHtmlWrapper(subject, `
      <div style="text-align: center; margin-bottom: 25px;">
        <span class="badge" style="letter-spacing: 1px; text-transform: uppercase;">Your Lesson</span>
      </div>
      <h2 style="font-family: 'Plus Jakarta Sans', Arial, sans-serif; font-size: 24px; color: #2E4036; margin-top: 0; line-height: 1.3; font-weight: bold;">How was your lesson?</h2>
      <p>Hello <strong>${esc(firstName)}</strong>,</p>
      <p>Your ${esc(templateData.subject)} lesson with <strong>${esc(templateData.teacher_name)}</strong>${esc(whenLine)} is complete — we hope it went well.</p>
      <p>Would you take a moment to review the lesson? Your star rating and a few words appear on ${esc(templateData.teacher_name)}'s public profile, help other ${audienceWord} choose with confidence, and help your tutor improve.</p>
      <p>It takes less than a minute: open your dashboard, find the completed lesson, and tap <strong>Leave a Review</strong>.</p>
      <div style="text-align: center;">
        <a class="button" href="${APP_URL}/dashboard">Review Your Lesson</a>
      </div>
      <p style="margin-top: 30px; font-size: 14px;">Warm regards,<br>The EduVistar Team</p>
    `);
  } else if (templateName === 'academy_enrollment') {
    // Academy enrolment confirmation (server/lib/academyPayment.js).
    // The template data contract is SNAKE_CASE, defined by
    // grantAcademyEnrollment() — the renderer below reads exactly those
    // keys and nothing else. tests/academyPayment.test.js renders this
    // template with realistic data and fails if any field comes out
    // blank or "undefined". Fires for every payment path; the split
    // path (payment_method "Wallet + Card") itemises both legs.
    const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    const isSplit = templateData.payment_method === 'Wallet + Card';
    const splitText = isSplit
      ? `\nWallet portion: ${templateData.formatted_wallet_amount}\nCard portion: ${templateData.formatted_card_amount}`
      : '';
    const splitRows = isSplit ? `
          <tr>
            <td style="padding: 6px 0; color: #4A4A4A;"><strong>Paid from wallet:</strong></td>
            <td style="padding: 6px 0; text-align: right; color: #1A1A1A;">${esc(templateData.formatted_wallet_amount)}</td>
          </tr>
          <tr>
            <td style="padding: 6px 0; color: #4A4A4A;"><strong>Paid by card:</strong></td>
            <td style="padding: 6px 0; text-align: right; color: #1A1A1A;">${esc(templateData.formatted_card_amount)}</td>
          </tr>` : '';
    body = `Hello ${templateData.teacher_name},\n\nYour payment for Academy Certification was verified, and your certification programme is now open. (Registering as a tutor on EduVistar is always free — this payment was only for Academy Certification.)\n\nPayment reference: ${templateData.reference}\nAmount: ${templateData.formatted_amount}\nPayment method: ${templateData.payment_method}${splitText}\nEnrolled: ${templateData.enrolled_date}\n\nYou can now work through all 12 Academy modules — lessons, quizzes and marked practicals — from your teacher dashboard. Your certificate is earned by completing the programme.\n\nOpen the Academy: ${APP_URL}/dashboard\n\nWarm regards,\nEduVista Billing`;
    htmlBody = getHtmlWrapper(subject, `
      <div style="text-align: center; margin-bottom: 25px;">
        <span class="badge" style="letter-spacing: 1px; text-transform: uppercase;">Enrollment Confirmed</span>
      </div>
      <h2 style="font-family: 'Plus Jakarta Sans', Arial, sans-serif; font-size: 24px; color: #2E4036; margin-top: 0; line-height: 1.3; font-weight: bold;">Welcome to the Elite Teachers Academy.</h2>
      <p>Hello <strong>${esc(templateData.teacher_name)}</strong>,</p>
      <p>Your payment for Academy Certification was verified, and your certification programme is now open. You can work through all 12 modules — lessons, quizzes and marked practicals — from your teacher dashboard; your certificate is earned by completing the programme.</p>

      <div style="background-color: #F9F8F6; border: 1px solid rgba(46,64,54,0.08); border-radius: 16px; padding: 20px; margin: 25px 0;">
        <table style="width: 100%; border-collapse: collapse; font-size: 14px;">
          <tr>
            <td style="padding: 6px 0; color: #4A4A4A;"><strong>Payment Ref:</strong></td>
            <td style="padding: 6px 0; text-align: right; font-family: monospace; color: #1A1A1A;">${esc(templateData.reference)}</td>
          </tr>
          <tr>
            <td style="padding: 6px 0; color: #4A4A4A;"><strong>Amount:</strong></td>
            <td style="padding: 6px 0; text-align: right; color: #2E4036; font-weight: bold;">${esc(templateData.formatted_amount)}</td>
          </tr>
          <tr>
            <td style="padding: 6px 0; color: #4A4A4A;"><strong>Payment Method:</strong></td>
            <td style="padding: 6px 0; text-align: right; color: #1A1A1A;">${esc(templateData.payment_method)}</td>
          </tr>${splitRows}
          <tr>
            <td style="padding: 6px 0; color: #4A4A4A;"><strong>Enrolled:</strong></td>
            <td style="padding: 6px 0; text-align: right; color: #1A1A1A;">${esc(templateData.enrolled_date)}</td>
          </tr>
        </table>
      </div>

      <div style="text-align: center;">
        <a class="button" href="${APP_URL}/dashboard">Open the Academy</a>
      </div>
      <p style="margin-top: 30px; font-size: 14px;">Warm regards,<br>EduVista Billing</p>
    `);
  } else if (templateName === 'docs_incomplete') {
    const missingItems = Array.isArray(templateData.missingItems) ? templateData.missingItems : [];
    // One standing, true for every recipient (gate reversal, 9 Dec
    // 2026): an incomplete application is not publicly listed — the
    // 7 Dec relist variant that told cohort teachers they were listed
    // while completing was retired with the override itself.
    body = `Hello ${templateData.displayName},\n\nYour EduVistar teacher application is not complete yet, so you are not featured in the directory and parents cannot find you.\n\nStill outstanding in your application:\n${missingItems.map(item => `- ${item}`).join('\n')}\n\nOnce everything above is in place and your application is approved, you become Grade B — Verified Teacher, and your listing goes live. Parents see your grade on your public profile.\n\nComplete your application: ${APP_URL}/dashboard\n\nWarm regards,\nThe EduVistar Team`;
    htmlBody = getHtmlWrapper(subject, `
      <div style="text-align: center; margin-bottom: 25px;">
        <span class="badge" style="letter-spacing: 1px; text-transform: uppercase;">Teacher Profile</span>
      </div>
      <h2 style="font-family: 'Plus Jakarta Sans', Arial, sans-serif; font-size: 24px; color: #2E4036; margin-top: 0; line-height: 1.3; font-weight: bold;">Your teacher profile is not complete yet.</h2>
      <p>Hello <strong>${templateData.displayName}</strong>,</p>
      <p>Your EduVistar teacher application is <strong>not complete yet</strong>, so you are not featured in the directory — because some sections of your application are still outstanding:</p>
      <div style="background-color: #F9F8F6; border: 1px solid rgba(46,64,54,0.08); border-radius: 16px; padding: 20px; margin: 25px 0;">
        <h3 style="color: #2E4036; font-size: 15px; margin-top: 0; font-weight: bold;">Still outstanding on your profile:</h3>
        <ul style="padding-left: 20px; margin: 0; color: #1A1A1A; line-height: 1.6;">
          ${missingItems.map(item => `<li style="margin-bottom: 8px;">${item}</li>`).join('')}
        </ul>
      </div>
      <p style="color: #4A4A4A; font-size: 14px; line-height: 1.5; margin-bottom: 30px;">
        Once everything above is in place and your application is approved, you become Grade B — Verified Teacher, and your listing goes live. Parents see your grade on your public profile.
      </p>
      <div style="text-align: center;">
        <a class="button" href="${APP_URL}/dashboard">Complete Your Profile</a>
      </div>
      <p style="margin-top: 30px; font-size: 14px;">Warm regards,<br>The EduVistar Team</p>
    `);
  } else if (templateName === 'announcement') {
    // Admin announcement (POST /api/admin/announcements). templateData.body
    // is the admin's copy with {firstName} / {pageUrl} ALREADY substituted
    // per recipient by server/lib/announcements.js — render it as-is.
    const announcementBody = typeof templateData.body === 'string' ? templateData.body : '';
    const escapeHtml = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    const bodyHtml = announcementBody
      .split(/\n{2,}/)
      .map((para) => `<p>${para.replace(/\n/g, '<br>')}</p>`)
      .join('\n');
    body = announcementBody;
    htmlBody = getHtmlWrapper(subject, `
      <div style="text-align: center; margin-bottom: 25px;">
        <span class="badge" style="letter-spacing: 1px; text-transform: uppercase;">Announcement</span>
      </div>
      <h2 style="font-family: 'Plus Jakarta Sans', Arial, sans-serif; font-size: 24px; color: #2E4036; margin-top: 0; line-height: 1.3; font-weight: bold;">${escapeHtml(subject)}</h2>
      ${bodyHtml}
      ${templateData.pageUrl ? `
      <div style="text-align: center;">
        <a class="button" href="${templateData.pageUrl}">View Your Page</a>
      </div>
      <p style="margin-top: 16px; font-size: 13px; text-align: center;">${templateData.pageUrl}</p>` : ''}
    `);
  } else if (templateName === 'admin_direct_email') {
    // Direct admin → one teacher email (POST /api/admin/teachers/:id/email).
    // templateData.body is the admin's message exactly as written in the
    // dossier composer — render it as-is, like the announcement template,
    // but with no broadcast framing and no page button.
    const directBody = typeof templateData.body === 'string' ? templateData.body : '';
    const escapeHtml = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    const bodyHtml = directBody
      .split(/\n{2,}/)
      .map((para) => `<p>${para.replace(/\n/g, '<br>')}</p>`)
      .join('\n');
    body = directBody;
    htmlBody = getHtmlWrapper(subject, `
      <div style="text-align: center; margin-bottom: 25px;">
        <span class="badge" style="letter-spacing: 1px; text-transform: uppercase;">Message from EduVistar</span>
      </div>
      <h2 style="font-family: 'Plus Jakarta Sans', Arial, sans-serif; font-size: 24px; color: #2E4036; margin-top: 0; line-height: 1.3; font-weight: bold;">${escapeHtml(subject)}</h2>
      ${bodyHtml}
    `);
  } else if (templateName === 'password_reset') {
    const resetUrl = templateData.resetUrl || `${APP_URL}/`;
    body = `Hello ${templateData.displayName || 'User'},\n\nWe received a request to reset the password for your EduVistar account. Use the link below within 1 hour to choose a new password:\n\n${resetUrl}\n\nIf you did not request this, you can ignore this email — your password will not change.\n\nWarm regards,\nThe EduVistar Team`;
    htmlBody = getHtmlWrapper(subject, `
      <h2>Reset your password</h2>
      <p>Hello <strong>${templateData.displayName || 'User'}</strong>,</p>
      <p>We received a request to reset the password for your EduVistar account. Choose a new password using the button below — the link expires in 1 hour.</p>
      <p><a class="button" href="${resetUrl}">Reset Password</a></p>
      <p style="font-size: 13px; color: #4A4A4A;">If you did not request this, you can ignore this email — your password will not change.</p>
      <p>Warm regards,<br>The EduVistar Team</p>
    `);
  } else if (templateName === 'parent_activation') {
    // Parent activation drip (Funnel E2 — server/lib/parentActivation.js).
    // templateData.touch is 1, 2 or 3; the copy describes only mechanics
    // that exist — no counts, results or discounts are claimed.
    // templateData.learnerType is 'self' for "For Myself" accounts (the
    // lessons are for the account holder) — those touches address the
    // learner directly; 'child'/absent renders the original copy.
    const firstName = (templateData.displayName || 'Parent').split(' ')[0];
    const touch = [1, 2, 3].includes(templateData.touch) ? templateData.touch : 1;
    const isSelfLearner = templateData.learnerType === 'self';
    if (touch === 1) {
      body = `Hello ${firstName},\n\nWelcome to EduVistar — we are glad you are here.\n\n${isSelfLearner ? 'EduVistar connects you with verified private teachers for online and home lessons — for your own learning.' : 'EduVistar connects your child with verified private teachers for online and home lessons.'} Every teacher on the platform is checked by our team, and every lesson is booked and paid for through EduVistar, so there is always a record of it.\n\nHere is how it works:\n1. Browse teachers by subject, level and location — every profile shows the teacher's grade and the vetting checklist behind it.\n2. Pick a time that suits ${isSelfLearner ? 'you' : 'your family'} and book.\n3. Your payment is held safely in escrow and only released to the teacher after the lesson takes place.\n\nBrowse teachers: ${APP_URL}/\n\nWarm regards,\nThe EduVistar Team`;
      htmlBody = getHtmlWrapper(subject, `
      <div style="text-align: center; margin-bottom: 25px;">
        <span class="badge" style="letter-spacing: 1px; text-transform: uppercase;">Welcome</span>
      </div>
      <h2 style="font-family: 'Plus Jakarta Sans', Arial, sans-serif; font-size: 24px; color: #2E4036; margin-top: 0; line-height: 1.3; font-weight: bold;">Welcome to EduVistar.</h2>
      <p>Hello <strong>${firstName}</strong>,</p>
      <p>${isSelfLearner ? 'EduVistar connects you with verified private teachers for online and home lessons — for your own learning.' : 'EduVistar connects your child with verified private teachers for online and home lessons.'} Every teacher on the platform is checked by our team, and every lesson is booked and paid for through EduVistar, so there is always a record of it.</p>
      <div style="background-color: #F9F8F6; border: 1px solid rgba(46,64,54,0.08); border-radius: 16px; padding: 20px; margin: 25px 0;">
        <h3 style="color: #2E4036; font-size: 15px; margin-top: 0; font-weight: bold;">Here is how it works:</h3>
        <ul style="padding-left: 20px; margin: 0; color: #1A1A1A; line-height: 1.6;">
          <li style="margin-bottom: 8px;">Browse teachers by subject, level and location — every profile shows the teacher's grade and the vetting checklist behind it.</li>
          <li style="margin-bottom: 8px;">Pick a time that suits ${isSelfLearner ? 'you' : 'your family'} and book.</li>
          <li style="margin-bottom: 8px;">Your payment is held safely in escrow and only released to the teacher after the lesson takes place.</li>
        </ul>
      </div>
      <div style="text-align: center;">
        <a class="button" href="${APP_URL}/">Browse Teachers</a>
      </div>
      <p style="margin-top: 30px; font-size: 14px;">Warm regards,<br>The EduVistar Team</p>
    `);
    } else if (touch === 2) {
      body = `Hello ${firstName},\n\n${isSelfLearner ? 'Still looking for the right teacher for yourself? Here is how learners find one on EduVistar:' : 'Still looking for the right teacher for your child? Here is how parents find one on EduVistar:'}\n\n- Filter by subject and level — ${isSelfLearner ? 'from French and IELTS preparation to piano, coding and professional exams.' : 'from Primary and Common Entrance to WAEC, JAMB and IGCSE.'}\n- Choose online lessons from anywhere, or home lessons in your city.\n- Check the grade on each teacher's profile: it shows exactly what our team has verified — government ID, qualifications, and more.\n- Compare rates openly — every teacher's hourly rate is on their profile before you book.\n\nFind a teacher: ${APP_URL}/\n\nWarm regards,\nThe EduVistar Team`;
      htmlBody = getHtmlWrapper(subject, `
      <div style="text-align: center; margin-bottom: 25px;">
        <span class="badge" style="letter-spacing: 1px; text-transform: uppercase;">Finding a Teacher</span>
      </div>
      <h2 style="font-family: 'Plus Jakarta Sans', Arial, sans-serif; font-size: 24px; color: #2E4036; margin-top: 0; line-height: 1.3; font-weight: bold;">Finding the right teacher.</h2>
      <p>Hello <strong>${firstName}</strong>,</p>
      <p>${isSelfLearner ? 'Still looking for the right teacher for yourself? Here is how learners find one on EduVistar:' : 'Still looking for the right teacher for your child? Here is how parents find one on EduVistar:'}</p>
      <div style="background-color: #F9F8F6; border: 1px solid rgba(46,64,54,0.08); border-radius: 16px; padding: 20px; margin: 25px 0;">
        <ul style="padding-left: 20px; margin: 0; color: #1A1A1A; line-height: 1.6;">
          <li style="margin-bottom: 8px;">Filter by subject and level — ${isSelfLearner ? 'from French and IELTS preparation to piano, coding and professional exams.' : 'from Primary and Common Entrance to WAEC, JAMB and IGCSE.'}</li>
          <li style="margin-bottom: 8px;">Choose online lessons from anywhere, or home lessons in your city.</li>
          <li style="margin-bottom: 8px;">Check the grade on each teacher's profile: it shows exactly what our team has verified — government ID, qualifications, and more.</li>
          <li style="margin-bottom: 8px;">Compare rates openly — every teacher's hourly rate is on their profile before you book.</li>
        </ul>
      </div>
      <div style="text-align: center;">
        <a class="button" href="${APP_URL}/">Find a Teacher</a>
      </div>
      <p style="margin-top: 30px; font-size: 14px;">Warm regards,<br>The EduVistar Team</p>
    `);
    } else {
      body = `Hello ${firstName},\n\nYour EduVistar account is ready whenever you are — booking your first lesson takes just a few minutes:\n\n1. Choose your teacher and a time that suits ${isSelfLearner ? 'you' : 'your family'}.\n2. Pay securely — your money is held in escrow, never sent straight to the teacher.\n3. For home lessons, your teacher checks in on arrival with the 4-digit PIN shown on your dashboard, so you know the lesson has started. For online lessons, you receive a classroom link.\n4. The teacher is paid only after the lesson — and afterwards you get a written report of what was covered in your Communication Book.\n\nBook your first lesson: ${APP_URL}/\n\nWarm regards,\nThe EduVistar Team`;
      htmlBody = getHtmlWrapper(subject, `
      <div style="text-align: center; margin-bottom: 25px;">
        <span class="badge" style="letter-spacing: 1px; text-transform: uppercase;">Getting Started</span>
      </div>
      <h2 style="font-family: 'Plus Jakarta Sans', Arial, sans-serif; font-size: 24px; color: #2E4036; margin-top: 0; line-height: 1.3; font-weight: bold;">Your first lesson is a few minutes away.</h2>
      <p>Hello <strong>${firstName}</strong>,</p>
      <p>Your EduVistar account is ready whenever you are — booking your first lesson takes just a few minutes:</p>
      <div style="background-color: #F9F8F6; border: 1px solid rgba(46,64,54,0.08); border-radius: 16px; padding: 20px; margin: 25px 0;">
        <ul style="padding-left: 20px; margin: 0; color: #1A1A1A; line-height: 1.6;">
          <li style="margin-bottom: 8px;">Choose your teacher and a time that suits ${isSelfLearner ? 'you' : 'your family'}.</li>
          <li style="margin-bottom: 8px;">Pay securely — your money is held in escrow, never sent straight to the teacher.</li>
          <li style="margin-bottom: 8px;">For home lessons, your teacher checks in on arrival with the 4-digit PIN shown on your dashboard, so you know the lesson has started. For online lessons, you receive a classroom link.</li>
          <li style="margin-bottom: 8px;">The teacher is paid only after the lesson — and afterwards you get a written report of what was covered in your Communication Book.</li>
        </ul>
      </div>
      <div style="text-align: center;">
        <a class="button" href="${APP_URL}/">Book Your First Lesson</a>
      </div>
      <p style="margin-top: 30px; font-size: 14px;">Warm regards,<br>The EduVistar Team</p>
    `);
    }
  } else if (templateName === 'tutor_request_matches') {
    // Tutor-request lead acknowledgement (Funnel E2 —
    // server/lib/tutorRequestEmail.js builds templateData from the
    // match results stored on the request at submission).
    // templateData.learnerType is 'self' when the requester asked for
    // lessons for themselves ("For Myself" fork) — the no-match copy
    // then searches for a fit for "you", not "your child".
    const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    const matches = Array.isArray(templateData.matches) ? templateData.matches : [];
    const hasMatches = Boolean(templateData.hasMatches) && matches.length > 0;
    const requestLine = `${templateData.subjectsLabel || 'tutoring'}${templateData.studentClass ? ` (${templateData.studentClass})` : ''}${templateData.locationCity ? ` in ${templateData.locationCity}` : ''}`;
    const matchTextLines = matches.map((m, i) => {
      const bits = [m.subjectsLine, m.city, m.formattedRate, m.gradeLabel].filter(Boolean).join(' · ');
      const link = m.username ? `${APP_URL}/teacher/${m.username}` : `${APP_URL}/`;
      return `${i + 1}. ${m.name}${bits ? ` — ${bits}` : ''}\n   View profile: ${link}`;
    });
    const matchHtmlItems = matches.map((m) => {
      const bits = [m.subjectsLine, m.city, m.formattedRate, m.gradeLabel].filter(Boolean).join(' · ');
      const link = m.username ? `${APP_URL}/teacher/${esc(m.username)}` : `${APP_URL}/`;
      return `<li style="margin-bottom: 14px;"><strong>${esc(m.name)}</strong>${bits ? `<br><span style="color: #4A4A4A;">${esc(bits)}</span>` : ''}<br><a href="${link}" style="color: #CC5833; font-weight: bold;">View profile</a></li>`;
    });
    if (hasMatches) {
      body = `Hello ${templateData.parentName},\n\nThank you — we have received your request for ${requestLine}.\n\nOur matching has already found ${matches.length} teacher${matches.length === 1 ? '' : 's'} who fit what you asked for:\n\n${matchTextLines.join('\n\n')}\n\nAn EduVistar advisor will review this shortlist and contact you shortly. You can also open any profile above and book directly — your payment is held in escrow and only released after the lesson.\n\nWarm regards,\nThe EduVistar Team`;
      htmlBody = getHtmlWrapper(subject, `
      <div style="text-align: center; margin-bottom: 25px;">
        <span class="badge" style="letter-spacing: 1px; text-transform: uppercase;">Request Received</span>
      </div>
      <h2 style="font-family: 'Plus Jakarta Sans', Arial, sans-serif; font-size: 24px; color: #2E4036; margin-top: 0; line-height: 1.3; font-weight: bold;">We found teachers who match.</h2>
      <p>Hello <strong>${esc(templateData.parentName)}</strong>,</p>
      <p>Thank you — we have received your request for <strong>${esc(requestLine)}</strong>. Our matching has already found ${matches.length} teacher${matches.length === 1 ? '' : 's'} who fit what you asked for:</p>
      <div style="background-color: #F9F8F6; border: 1px solid rgba(46,64,54,0.08); border-radius: 16px; padding: 20px; margin: 25px 0;">
        <ul style="padding-left: 20px; margin: 0; color: #1A1A1A; line-height: 1.6;">
          ${matchHtmlItems.join('')}
        </ul>
      </div>
      <p style="color: #4A4A4A; font-size: 14px; line-height: 1.5; margin-bottom: 30px;">
        An EduVistar advisor will review this shortlist and contact you shortly. You can also open any profile above and book directly — your payment is held in escrow and only released after the lesson.
      </p>
      <p style="margin-top: 30px; font-size: 14px;">Warm regards,<br>The EduVistar Team</p>
    `);
    } else {
      body = `Hello ${templateData.parentName},\n\nThank you — we have received your request for ${requestLine}.\n\nWe are searching our teacher network for the right fit for ${templateData.learnerType === 'self' ? 'you' : 'your child'}. An EduVistar advisor will review your request and contact you shortly with options.\n\nWarm regards,\nThe EduVistar Team`;
      htmlBody = getHtmlWrapper(subject, `
      <div style="text-align: center; margin-bottom: 25px;">
        <span class="badge" style="letter-spacing: 1px; text-transform: uppercase;">Request Received</span>
      </div>
      <h2 style="font-family: 'Plus Jakarta Sans', Arial, sans-serif; font-size: 24px; color: #2E4036; margin-top: 0; line-height: 1.3; font-weight: bold;">We are on it.</h2>
      <p>Hello <strong>${esc(templateData.parentName)}</strong>,</p>
      <p>Thank you — we have received your request for <strong>${esc(requestLine)}</strong>.</p>
      <p style="color: #4A4A4A; font-size: 14px; line-height: 1.5; margin-bottom: 30px;">
        We are searching our teacher network for the right fit for ${templateData.learnerType === 'self' ? 'you' : 'your child'}. An EduVistar advisor will review your request and contact you shortly with options.
      </p>
      <p style="margin-top: 30px; font-size: 14px;">Warm regards,<br>The EduVistar Team</p>
    `);
    }
  } else if (templateName === 'tutor_request_declined') {
    // Tutor-request decline (admin Decline Request action —
    // server/lib/tutorRequestEmail.js builds templateData from the
    // request record). Courteous and truthful: we are unable to take
    // on the request at this time, with an open invitation to submit
    // a new request with adjusted details. The admin's internal
    // decline reason is deliberately NOT in templateData and never
    // reaches the parent.
    const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    const requestLine = `${templateData.subjectsLabel || 'tutoring'}${templateData.studentClass ? ` (${templateData.studentClass})` : ''}${templateData.locationCity ? ` in ${templateData.locationCity}` : ''}`;
    body = `Hello ${templateData.parentName},\n\nThank you for your request for ${requestLine}.\n\nAfter careful review, we are unable to take on this request at this time. We would rather tell you plainly now than keep you waiting while we search without success.\n\nIf your needs change, you are very welcome to submit a new request with adjusted details — for example a different schedule, lesson mode or area — and we will be glad to look again. You can also browse our verified teachers and book directly at ${APP_URL}/.\n\nWarm regards,\nThe EduVistar Team`;
    htmlBody = getHtmlWrapper(subject, `
      <div style="text-align: center; margin-bottom: 25px;">
        <span class="badge" style="letter-spacing: 1px; text-transform: uppercase;">Request Update</span>
      </div>
      <h2 style="font-family: 'Plus Jakarta Sans', Arial, sans-serif; font-size: 24px; color: #2E4036; margin-top: 0; line-height: 1.3; font-weight: bold;">An update on your tutor request.</h2>
      <p>Hello <strong>${esc(templateData.parentName)}</strong>,</p>
      <p>Thank you for your request for <strong>${esc(requestLine)}</strong>.</p>
      <p style="color: #4A4A4A; font-size: 14px; line-height: 1.5;">
        After careful review, we are unable to take on this request at this time. We would rather tell you plainly now than keep you waiting while we search without success.
      </p>
      <p style="color: #4A4A4A; font-size: 14px; line-height: 1.5; margin-bottom: 30px;">
        If your needs change, you are very welcome to submit a new request with adjusted details — for example a different schedule, lesson mode or area — and we will be glad to look again. You can also browse our verified teachers and book directly at any time.
      </p>
      <p style="margin-top: 30px; font-size: 14px;">Warm regards,<br>The EduVistar Team</p>
    `);
  } else if (templateName === 'admin_notification' || templateName === 'custom' || templateName === 'alert') {

    body = `Dear ${templateData.displayName || 'User'},\n\nWe have a new update for you regarding your EduVista account:\n\n${templateData.message}\n\nTo view this update and take action, please log in to your dashboard at ${APP_URL}/\n\nWarm regards,\nEduVista Administration`;
    htmlBody = getHtmlWrapper(subject, `
      <h2>EduVista Administration Update</h2>
      <p>Dear ${templateData.displayName || 'User'},</p>
      <p>We have a new update for you regarding your EduVista account:</p>
      <p style="background-color: #f7f7f7; padding: 15px; border-radius: 8px; font-style: italic;">
        "${templateData.message}"
      </p>
      <p>To view this update and take action, please log in to your dashboard:</p>
      <p><a class="button" href="${APP_URL}/">Log In to Dashboard</a></p>
      <p>Warm regards,<br>EduVista Administration</p>
    `);
  } else {
    body = `Subject: ${subject}\nData: ${JSON.stringify(templateData)}`;
    htmlBody = getHtmlWrapper(subject, `
      <h2>EduVista Alert</h2>
      <p><strong>Subject:</strong> ${subject}</p>
      <pre style="background-color: #f7f7f7; padding: 15px; border-radius: 8px;">${JSON.stringify(templateData, null, 2)}</pre>
    `);
  }

  const notificationCopy = notificationCopyFor(to, templateName);
  const emailRecord = {
    id: emailId,
    to,
    ...(notificationCopy ? { bcc: notificationCopy } : {}),
    subject,
    template: templateName,
    body,
    htmlBody,
    data: templateData,
    sentAt,
    status: 'pending'
  };

  // 1. Record in the database-backed audit log. With no provider
  // configured the final status is known right now, so it is set on the
  // record BEFORE the insert (a single write, no follow-up update);
  // otherwise the record starts as 'pending' and the send callbacks
  // below patch it by id once the provider responds. The insert promise
  // never rejects, and the completion updates chain onto it so an
  // update can never land before the insert in the backing store.
  const mailConfigured = isMailConfigured();
  if (!mailConfigured) {
    emailRecord.status = 'not_sent_no_provider';
    emailRecord.provider = 'none';
  }
  const logReady = logEmailInsert(emailRecord);

  // 2. Print beautiful ASCII card to terminal for local auditing
  console.log(`
┌────────────────────────────────────────────────────────────┐
│                  EDUVISTA TRANS-EMAIL LOG                 │
├────────────────────────────────────────────────────────────┤
│ ID:      ${emailId.substring(0, 32)}...
│ TO:      ${to}${notificationCopy ? `\n│ BCC:     ${notificationCopy}` : ''}
│ SUBJECT: ${subject}
│ TEMPLATE: ${templateName}
│ SENT AT: ${sentAt}
├────────────────────────────────────────────────────────────┤
${body.split('\n').map(line => `│ ${line.padEnd(58).substring(0, 58)}│`).join('\n')}
└────────────────────────────────────────────────────────────┘
  `);

  // 3. Send email via Zeptomail API or SMTP — only when a provider is
  // actually configured. With no keys set, say so plainly (console +
  // the log record's status) instead of attempting a doomed send with
  // empty credentials or leaving the record looking "sent".
  if (!mailConfigured) {
    console.warn(`[EMAIL] No mail provider configured (set ZEPTOMAIL_API_KEY, or SMTP_PASS for the SMTP fallback) — email to ${to} ("${subject}") was NOT sent. Recorded as not_sent_no_provider.`);
    return emailRecord;
  }

  if (process.env.ZEPTOMAIL_API_KEY) {
    // A. Send via Zeptomail REST API
    sendViaZeptomailAPI(to, subject, body, htmlBody, notificationCopy)
      .then(info => {
        console.log(`[Zeptomail API] Email successfully sent to ${to} (Resp: ${JSON.stringify(info)})`);
        void logReady.then(() => logEmailUpdate(emailId, {
          status: 'sent',
          provider: 'zeptomail_api',
          providerResponse: info
        }));
      })
      .catch(err => {
        console.error(`[Zeptomail API] Failed to send email to ${to}:`, err);
        void logReady.then(() => logEmailUpdate(emailId, {
          status: 'failed',
          error: err.message
        }));
      });
  } else {
    // B. Fallback to SMTP
    const from = process.env.SMTP_FROM || 'EduVista <onboarding@resend.dev>';
    const client = getTransporter();

    client.sendMail({
      from,
      to,
      ...(notificationCopy ? { bcc: notificationCopy } : {}),
      subject,
      text: body,
      html: htmlBody
    })
    .then(info => {
      console.log(`[SMTP] Email successfully sent to ${to} (Message ID: ${info.messageId})`);
      void logReady.then(() => logEmailUpdate(emailId, {
        status: 'sent',
        provider: 'smtp',
        messageId: info.messageId
      }));
    })
    .catch(err => {
      console.error(`[SMTP] Failed to send email to ${to}:`, err);
      void logReady.then(() => logEmailUpdate(emailId, {
        status: 'failed',
        error: err.message
      }));
    });
  }

  return emailRecord;
}
