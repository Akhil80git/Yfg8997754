import { Buffer } from 'node:buffer';
import { handleRelayByUrl } from '../lib/relay.js';

export const config = {
  api: {
    bodyParser: false,
  },
};

const MAX_REQ_BODY_BYTES = 1024 * 1024;

function readRawBody(req) {
  const method = (req.method || 'GET').toUpperCase();
  if (method === 'GET' || method === 'HEAD') {
    return Promise.resolve(undefined);
  }

  // Handle pre-parsed bodies provided by @vercel/node or Express middlewares
  if (Buffer.isBuffer(req.body)) {
    return Promise.resolve(req.body);
  }
  if (typeof req.body === 'string') {
    return Promise.resolve(Buffer.from(req.body, 'utf8'));
  }
  if (req.body && typeof req.body === 'object') {
    const ct = String(req.headers['content-type'] || '').toLowerCase();
    if (ct.includes('application/x-www-form-urlencoded')) {
      return Promise.resolve(Buffer.from(new URLSearchParams(req.body).toString(), 'utf8'));
    }
    return Promise.resolve(Buffer.from(JSON.stringify(req.body), 'utf8'));
  }
  if (req.readableEnded) {
    return Promise.resolve(undefined);
  }

  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > MAX_REQ_BODY_BYTES) {
        reject(new Error('Body too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(chunks.length ? Buffer.concat(chunks) : undefined));
    req.on('error', reject);
  });
}

export default async function handler(req, res) {
  let targetUrl = '';
  try {
    const parsed = new URL(req.url || '/', 'http://localhost');
    targetUrl = parsed.searchParams.get('u') || '';
  } catch {
    targetUrl = '';
  }

  if (!targetUrl && req.query && req.query.u) {
    targetUrl = Array.isArray(req.query.u) ? String(req.query.u[0] || '') : String(req.query.u);
  }

  if (!targetUrl) {
    res.statusCode = 400;
    res.end('Missing target URL parameter.');
    return;
  }

  let body;
  try {
    body = await readRawBody(req);
  } catch {
    res.statusCode = 413;
    res.end('Request body too large.');
    return;
  }

  await handleRelayByUrl(targetUrl, req, res, body);
}
