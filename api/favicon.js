import { handleFaviconRequest } from './_faviconCore.js';

export default async function handler(req, res) {
  let targetUrl = '';
  try {
    const parsedReq = new URL(req.url || '/', 'http://localhost');
    targetUrl = parsedReq.searchParams.get('u') || '';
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

  await handleFaviconRequest(targetUrl, req, res);
}
