import { put } from '@vercel/blob';
import { randomUUID } from 'node:crypto';

const NOTIFICATION_TO = 'payal.mona2402@gmail.com';
const BLOB_OPTIONS = {
  access: 'private',
  contentType: 'application/json; charset=utf-8',
  addRandomSuffix: false
};

function send(res, status, payload) {
  res.setHeader('Cache-Control', 'no-store, max-age=0');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  return res.status(status).json(payload);
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, char => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[char]);
}

async function notifyFamily(record) {
  const apiKey = process.env.RESEND_API_KEY;
  const from = process.env.RSVP_NOTIFICATION_FROM;
  if (!apiKey || !from) {
    return {
      sent: false,
      status: 'not_configured',
      error: 'RESEND_API_KEY and RSVP_NOTIFICATION_FROM are not configured.'
    };
  }

  const accepted = record.attendance === 'yes';
  const responseLabel = accepted ? 'YES — Joyfully accepts' : 'NO — Regretfully declines';
  const time = new Date(record.createdAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' });
  const noteText = record.message || 'No additional note.';
  const text = [
    'A new wedding RSVP has been received.',
    '',
    'Wedding: Rashmi & Shriram',
    'Name: ' + record.name,
    'Response: ' + responseLabel,
    'Note: ' + noteText,
    'Received: ' + time,
    'RSVP ID: ' + record.id
  ].join('\n');

  const html = `<!doctype html><html><body style="margin:0;padding:24px;background:#f8f1e6;font-family:Arial,sans-serif;color:#39251f">
    <div style="max-width:560px;margin:0 auto;padding:28px;background:#fffdf8;border:1px solid #e5d2b3;border-radius:16px">
      <p style="margin:0 0 8px;color:#a37b42;font-size:12px;letter-spacing:2px;text-transform:uppercase">Wedding RSVP</p>
      <h1 style="margin:0 0 22px;color:#650b21;font-size:24px;font-weight:600">A new response has arrived</h1>
      <p style="margin:0 0 8px"><strong>Wedding:</strong> Rashmi &amp; Shriram</p>
      <p style="margin:0 0 8px"><strong>Name:</strong> ${escapeHtml(record.name)}</p>
      <p style="margin:0 0 8px"><strong>Response:</strong> ${escapeHtml(responseLabel)}</p>
      <p style="margin:0 0 8px"><strong>Note:</strong><br>${escapeHtml(noteText).replace(/\n/g, '<br>')}</p>
      <p style="margin:18px 0 0;color:#806b58;font-size:12px">Received ${escapeHtml(time)} · RSVP ID ${escapeHtml(record.id)}</p>
    </div>
  </body></html>`;

  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: 'Bearer ' + apiKey,
      'Content-Type': 'application/json',
      'Idempotency-Key': 'rashmi-rsvp-' + record.id
    },
    body: JSON.stringify({
      from,
      to: [NOTIFICATION_TO],
      subject: 'New wedding RSVP — ' + record.name + ' (' + (accepted ? 'YES' : 'NO') + ')',
      text,
      html
    })
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) {
    const detail = typeof result.message === 'string' ? result.message.slice(0, 300) : 'Resend returned HTTP ' + response.status;
    return { sent: false, status: 'failed', error: detail };
  }
  return { sent: true, status: 'sent', emailId: String(result.id || '') };
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return send(res, 405, { success: false, error: 'Method not allowed.' });
  }

  try {
    const body = typeof req.body === 'string' ? JSON.parse(req.body) : (req.body || {});
    if (body.website) return send(res, 200, { success: true, spam: true });

    const name = typeof body.name === 'string' ? body.name.trim().replace(/\s+/g, ' ') : '';
    const attendance = body.attendance === 'yes' ? 'yes' : body.attendance === 'no' ? 'no' : '';
    const message = typeof body.message === 'string' ? body.message.trim() : '';

    if (!name || name.length > 100) return send(res, 400, { success: false, error: 'Please enter your name (up to 100 characters).' });
    if (!attendance) return send(res, 400, { success: false, error: 'Please choose Yes or No.' });
    if (message.length > 500) return send(res, 400, { success: false, error: 'Your note is too long.' });

    const record = {
      id: randomUUID(),
      name,
      attendance,
      message,
      createdAt: new Date().toISOString(),
      notificationStatus: 'pending'
    };
    const pathname = 'rsvps/' + record.createdAt.slice(0, 10) + '/' + record.id + '.json';

    await put(pathname, JSON.stringify(record), BLOB_OPTIONS);

    let notification;
    try {
      notification = await notifyFamily(record);
    } catch (error) {
      console.error('RSVP email notification failed:', error?.message || error);
      notification = { sent: false, status: 'failed', error: 'Email notification could not be delivered.' };
    }

    record.notificationStatus = notification.status;
    if (notification.error) record.notificationError = notification.error;
    if (notification.emailId) record.notificationEmailId = notification.emailId;

    try {
      await put(pathname, JSON.stringify(record), { ...BLOB_OPTIONS, allowOverwrite: true });
    } catch (error) {
      console.error('Could not update RSVP notification status:', error?.message || error);
    }

    return send(res, 201, {
      success: true,
      id: record.id,
      notificationSent: notification.sent,
      notificationStatus: notification.status
    });
  } catch (error) {
    console.error('RSVP save failed:', error?.message || error);
    return send(res, 500, { success: false, error: 'We could not save your RSVP. Please try again.' });
  }
}
