import { createHmac, timingSafeEqual } from 'node:crypto';
import { get, list } from '@vercel/blob';

const COOKIE_NAME = 'rashmi_rsvp_admin';
const SESSION_MS = 12 * 60 * 60 * 1000;

function json(res, status, payload) {
  res.setHeader('Cache-Control', 'no-store, max-age=0');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  return res.status(status).json(payload);
}
function makeSignature(expiresAt, secret) {
  return createHmac('sha256', secret).update('rashmi-rsvp-admin:' + expiresAt).digest('hex');
}
function sessionCookie(req) {
  const raw = req.headers.cookie || '';
  const entry = raw.split(';').map(part => part.trim()).find(part => part.startsWith(COOKIE_NAME + '='));
  return entry ? decodeURIComponent(entry.slice(COOKIE_NAME.length + 1)) : '';
}
function hasSession(req) {
  const secret = process.env.RSVP_ADMIN_PASSWORD;
  if (!secret) return false;
  const value = sessionCookie(req);
  const parts = value.split('.');
  const expiresAt = Number(parts[0]);
  if (!Number.isFinite(expiresAt) || expiresAt < Date.now() || expiresAt > Date.now() + SESSION_MS + 60000) return false;
  const expected = Buffer.from(makeSignature(expiresAt, secret), 'hex');
  const supplied = Buffer.from(parts[1] || '', 'hex');
  return supplied.length === expected.length && timingSafeEqual(supplied, expected);
}
function setSession(res) {
  const expiresAt = Date.now() + SESSION_MS;
  const value = expiresAt + '.' + makeSignature(expiresAt, process.env.RSVP_ADMIN_PASSWORD);
  res.setHeader('Set-Cookie', COOKIE_NAME + '=' + encodeURIComponent(value) + '; Path=/api; HttpOnly; Secure; SameSite=Strict; Max-Age=' + Math.floor(SESSION_MS / 1000));
}
async function readAllRecords() {
  const blobs = [];
  let cursor;
  let rounds = 0;
  do {
    const page = await list({ prefix: 'rsvps/', limit: 1000, cursor });
    blobs.push(...page.blobs);
    cursor = page.cursor;
    rounds += 1;
  } while (cursor && rounds < 20);
  const records = await Promise.all(blobs.map(async blob => {
    try {
      const result = await get(blob.pathname, { access: 'private', useCache: false });
      if (!result || result.statusCode !== 200 || !result.stream) return null;
      const raw = await new Response(result.stream).text();
      const row = JSON.parse(raw);
      return {
        id: String(row.id || ''),
        name: String(row.name || ''),
        attendance: row.attendance === 'yes' ? 'yes' : 'no',
        message: String(row.message || ''),
        createdAt: String(row.createdAt || blob.uploadedAt || ''),
        notificationStatus: ['sent', 'failed', 'pending', 'not_configured'].includes(row.notificationStatus) ? row.notificationStatus : 'not_configured',
        notificationError: String(row.notificationError || '')
      };
    } catch (error) {
      console.error('Could not read an RSVP record:', error?.message || error);
      return null;
    }
  }));
  return records.filter(Boolean).sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
}
export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store, max-age=0');
  if (req.method === 'POST') {
    try {
      const body = typeof req.body === 'string' ? JSON.parse(req.body) : (req.body || {});
      const secret = process.env.RSVP_ADMIN_PASSWORD;
      if (!secret) return json(res, 503, { success: false, error: 'Dashboard authentication is not configured.' });
      const supplied = Buffer.from(String(body.password || ''));
      const expected = Buffer.from(secret);
      const valid = supplied.length === expected.length && timingSafeEqual(supplied, expected);
      if (!valid) return json(res, 401, { success: false, error: 'Incorrect password.' });
      setSession(res);
      return json(res, 200, { success: true });
    } catch {
      return json(res, 400, { success: false, error: 'Invalid login request.' });
    }
  }
  if (req.method === 'DELETE') {
    res.setHeader('Set-Cookie', COOKIE_NAME + '=; Path=/api; HttpOnly; Secure; SameSite=Strict; Max-Age=0');
    return json(res, 200, { success: true });
  }
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET, POST, DELETE');
    return json(res, 405, { success: false, error: 'Method not allowed.' });
  }
  if (!hasSession(req)) return json(res, 401, { success: false, error: 'Please log in to view RSVPs.' });
  try {
    const records = await readAllRecords();
    const yes = records.filter(record => record.attendance === 'yes').length;
    return json(res, 200, { success: true, records, stats: { total: records.length, yes, no: records.length - yes } });
  } catch (error) {
    console.error('RSVP dashboard read failed:', error?.message || error);
    return json(res, 500, { success: false, error: 'Could not load RSVP records.' });
  }
}