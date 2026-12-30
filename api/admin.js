import { get, list } from '@vercel/blob';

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

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store, max-age=0');
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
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