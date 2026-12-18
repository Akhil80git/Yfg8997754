import { Buffer } from 'node:buffer';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { handleRelayRequest } from '../lib/relay';

export const config = {
  api: {
    bodyParser: false,
  },
};

const MAX_REQ_BODY_BYTES = 1024 * 1024;

function readRawBody(req: IncomingMessage): Promise<Buffer | undefined> {
  const method = (req.method || 'GET').toUpperCase();
  if (method === 'GET' || method === 'HEAD') {
    return Promise.resolve(undefined);
  }
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on('data', (chunk: Buffer) => {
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

export default async function handler(
  req: IncomingMessage,
  res: ServerResponse
): Promise<void> {
  let originToken = '';
  let subPathAndQuery = '/';

  const rawUrl = req.url || '/';
  const parsed = new URL(rawUrl, 'http://localhost');

  if (parsed.pathname.startsWith('/api/p/')) {
    const rest = parsed.pathname.slice('/api/p/'.length);
    const slashIdx = rest.indexOf('/');
    originToken = slashIdx === -1 ? rest : rest.slice(0, slashIdx);
    const subPath = slashIdx === -1 ? '/' : rest.slice(slashIdx) || '/';
    subPathAndQuery = subPath + parsed.search;
  } else if (parsed.searchParams.has('__p')) {
    const packed = parsed.searchParams.get('__p') || '';
    parsed.searchParams.delete('__p');
    const cleanPacked = packed.replace(/^\/+/, '');
    const slashIdx = cleanPacked.indexOf('/');
    originToken = slashIdx === -1 ? cleanPacked : cleanPacked.slice(0, slashIdx);
    const subPath = slashIdx === -1 ? '/' : cleanPacked.slice(slashIdx) || '/';
    const remainingSearch = parsed.searchParams.toString();
    subPathAndQuery = subPath + (remainingSearch ? `?${remainingSearch}` : '');
  } else if (parsed.searchParams.has('__wb_origin')) {
    originToken = parsed.searchParams.get('__wb_origin') || '';
    const rawPath = parsed.searchParams.get('__wb_path') || '';
    parsed.searchParams.delete('__wb_origin');
    parsed.searchParams.delete('__wb_path');
    const normalizedPath = rawPath.startsWith('/') ? rawPath : `/${rawPath}`;
    const remainingSearch = parsed.searchParams.toString();
    subPathAndQuery = normalizedPath + (remainingSearch ? `?${remainingSearch}` : '');
  }

  let body: Buffer | undefined;
  try {
    body = await readRawBody(req);
  } catch {
    res.statusCode = 413;
    res.end('Request body too large.');
    return;
  }

  await handleRelayRequest(originToken, subPathAndQuery, req, res, body);
}
