import { put } from '@vercel/blob';
import { randomUUID } from 'node:crypto';

function send(res, status, payload) {
  res.setHeader('Cache-Control', 'no-store, max-age=0');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  return res.status(status).json(payload);
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return send(res, 405, { success: false, error: 'Method not allowed.' });
  }
  try {
    const body = typeof req.body === 'string' ? JSON.parse(req.body) : (req.body || {});
    if (body.website) return send(res, 200, { success: true });
    const name = typeof body.name === 'string' ? body.name.trim().replace(/\s+/g, ' ') : '';
    const attendance = body.attendance === 'yes' ? 'yes' : body.attendance === 'no' ? 'no' : '';
    const message = typeof body.message === 'string' ? body.message.trim() : '';
    if (!name || name.length > 100) return send(res, 400, { success: false, error: 'Please enter your name (up to 100 characters).' });
    if (!attendance) return send(res, 400, { success: false, error: 'Please choose Yes or No.' });
    if (message.length > 500) return send(res, 400, { success: false, error: 'Your note is too long.' });
    const record = { id: randomUUID(), name, attendance, message, createdAt: new Date().toISOString() };
    await put('rsvps/' + record.createdAt.slice(0, 10) + '/' + record.id + '.json', JSON.stringify(record), {
      access: 'private', contentType: 'application/json; charset=utf-8', addRandomSuffix: false
    });
    return send(res, 201, { success: true, id: record.id });
  } catch (error) {
    console.error('RSVP save failed:', error?.message || error);
    return send(res, 500, { success: false, error: 'We could not save your RSVP. Please try again.' });
  }
}