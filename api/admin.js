import { del, get, list } from '@vercel/blob';

function json(res, status, payload) {
  res.setHeader('Cache-Control', 'no-store, max-age=0');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  return res.status(status).json(payload);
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
        side: row.side === 'bride' ? 'bride' : row.side === 'groom' ? 'groom' : '',
        message: String(row.message || ''),
        createdAt: String(row.createdAt || blob.uploadedAt || '')
      };
    } catch (error) {
      console.error('Could not read an RSVP record:', error?.message || error);
      return null;
    }
  }));
  return records.filter(Boolean).sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
}

async function findBlobPathByRecordId(id) {
  let cursor;
  let rounds = 0;
  do {
    const page = await list({ prefix: 'rsvps/', limit: 1000, cursor });
    for (const blob of page.blobs) {
      try {
        const result = await get(blob.pathname, { access: 'private', useCache: false });
        if (!result || result.statusCode !== 200 || !result.stream) continue;
        const raw = await new Response(result.stream).text();
        const row = JSON.parse(raw);
        if (String(row.id || '') === id) return blob.pathname;
      } catch (error) {
        console.error('Could not inspect an RSVP record for deletion:', error?.message || error);
      }
    }
    cursor = page.cursor;
    rounds += 1;
  } while (cursor && rounds < 20);
  return null;
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store, max-age=0');
  if (req.method === 'DELETE') {
    try {
      const body = typeof req.body === 'string' ? JSON.parse(req.body) : (req.body || {});
      const id = typeof body.id === 'string' ? body.id.trim() : '';
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)) {
        return json(res, 400, { success: false, error: 'A valid RSVP ID is required.' });
      }
      const pathname = await findBlobPathByRecordId(id);
      if (!pathname) return json(res, 404, { success: false, error: 'This RSVP could not be found. Refresh the dashboard.' });
      await del(pathname);
      return json(res, 200, { success: true, deleted: id });
    } catch (error) {
      console.error('RSVP delete failed:', error?.message || error);
      return json(res, 500, { success: false, error: 'Could not delete this RSVP. Please try again.' });
    }
  }
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET, DELETE');
    return json(res, 405, { success: false, error: 'Method not allowed.' });
  }
  try {
    const records = await readAllRecords();
    const yes = records.filter(record => record.attendance === 'yes').length;
    return json(res, 200, { success: true, records, stats: { total: records.length, yes, no: records.length - yes } });
  } catch (error) {
    console.error('RSVP dashboard read failed:', error?.message || error);
    return json(res, 500, { success: false, error: 'Could not load RSVP records.' });
  }
}