import { Buffer } from 'node:buffer';
import { validateExternalUrl } from './_relayCore.js';

const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const FETCH_TIMEOUT_MS = process.env.VERCEL ? 4500 : 6000;
const PROBE_TIMEOUT_MS = process.env.VERCEL ? 3000 : 4000;
const MAX_HTML_BYTES = 200 * 1024;
const MAX_MANIFEST_BYTES = 64 * 1024;
const MAX_ICON_BYTES = 512 * 1024;
const MAX_REDIRECTS = 4;

const HIT_TTL_MS = 12 * 60 * 60 * 1000; // 12h
const MISS_TTL_MS = 15 * 1000; // 15s so transient bot checks/timeouts never stick
const MAX_CACHE_ENTRIES = 600;

/** @type {Map<string, { expiresAt: number, iconUrl: string, contentType?: string, body?: Buffer } | { expiresAt: number, miss: true }>} */
const iconCache = new Map();

/** @type {Map<string, Promise<any>>} */
const inflight = new Map();

function setCache(key, value) {
  if (iconCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = iconCache.keys().next().value;
    if (oldestKey !== undefined) iconCache.delete(oldestKey);
  }
  iconCache.set(key, value);
}

function decodeHtmlAttr(val) {
  return String(val || '')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .trim();
}

function parseAttributes(tagStr) {
  const attrs = {};
  const regex = /([a-zA-Z_:][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/g;
  let match;
  while ((match = regex.exec(tagStr)) !== null) {
    attrs[match[1].toLowerCase()] = decodeHtmlAttr(match[2] ?? match[3] ?? match[4] ?? '');
  }
  return attrs;
}

function parseMaxSize(sizesAttr) {
  if (!sizesAttr) return 0;
  if (/any/i.test(sizesAttr)) return 512;
  let max = 0;
  const regex = /(\d+)x(\d+)/gi;
  let match;
  while ((match = regex.exec(sizesAttr)) !== null) {
    const w = Number(match[1]);
    if (Number.isFinite(w) && w > max) max = w;
  }
  return max;
}

function looksLikeImageContent(contentType, buf) {
  if (!buf || buf.length < 12) return false;
  const ct = String(contentType || '').toLowerCase();

  let headText = buf.subarray(0, 256).toString('utf8');
  if (headText.charCodeAt(0) === 0xfeff) headText = headText.slice(1);
  headText = headText.trimStart().toLowerCase();

  if (
    headText.startsWith('<!doctype html') ||
    headText.startsWith('<html') ||
    headText.startsWith('{"')
  ) {
    return false;
  }

  if (ct.startsWith('image/')) return true;

  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return true; // PNG
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return true; // JPEG
  if (buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46) return true; // GIF
  if (buf[0] === 0x00 && buf[1] === 0x00 && buf[2] === 0x01 && buf[3] === 0x00) return true; // ICO
  if (buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP') return true; // WEBP
  if (headText.startsWith('<svg') || headText.includes('<svg')) return true;

  return false;
}

function inferImageContentType(contentType, url, buf) {
  const ct = String(contentType || '').toLowerCase().split(';')[0].trim();
  if (ct.startsWith('image/')) return ct;

  let headText = buf.subarray(0, 256).toString('utf8');
  if (headText.charCodeAt(0) === 0xfeff) headText = headText.slice(1);
  headText = headText.trimStart().toLowerCase();
  if (headText.includes('<svg')) return 'image/svg+xml';
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'image/png';
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46) return 'image/gif';
  if (buf[0] === 0x00 && buf[1] === 0x00 && buf[2] === 0x01 && buf[3] === 0x00) return 'image/x-icon';
  if (buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP') return 'image/webp';

  if (/\.svg(\?|$)/i.test(url)) return 'image/svg+xml';
  if (/\.png(\?|$)/i.test(url)) return 'image/png';
  if (/\.webp(\?|$)/i.test(url)) return 'image/webp';
  return 'image/x-icon';
}

function parseDataImageUri(dataUri) {
  const match = dataUri.match(/^data:(image\/[a-z0-9.+-]+)(;charset=[^;,]+)?(;base64)?,([\s\S]*)$/i);
  if (!match) return null;
  const contentType = match[1].toLowerCase();
  const isBase64 = Boolean(match[3]);
  const payload = match[4] || '';
  try {
    const body = isBase64
      ? Buffer.from(payload, 'base64')
      : Buffer.from(decodeURIComponent(payload), 'utf8');
    if (body.length === 0 || body.length > MAX_ICON_BYTES) return null;
    if (!looksLikeImageContent(contentType, body)) return null;
    return { contentType, body, iconUrl: dataUri };
  } catch {
    return null;
  }
}

async function readLimitedBytes(res, limit) {
  if (!res.body) return Buffer.alloc(0);
  const reader = res.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (total < limit) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      const chunk = Buffer.from(value);
      const remaining = limit - total;
      if (chunk.length > remaining) {
        chunks.push(chunk.subarray(0, remaining));
        total += remaining;
        break;
      }
      chunks.push(chunk);
      total += chunk.length;
    }
  } finally {
    try {
      await reader.cancel();
    } catch {
      // Ignore cancel error
    }
  }
  return Buffer.concat(chunks);
}

async function safeFetch(rawUrl, requestHost, acceptHeader, timeoutMs = FETCH_TIMEOUT_MS) {
  let currentUrl = rawUrl;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const check = await validateExternalUrl(currentUrl, requestHost);
    if (!check.ok) return null;

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);
    let res;
    try {
      res = await fetch(check.url.href, {
        method: 'GET',
        redirect: 'manual',
        signal: controller.signal,
        headers: {
          'User-Agent': BROWSER_UA,
          Accept: acceptHeader,
          'Accept-Language': 'en-US,en;q=0.9',
        },
      });
    } catch {
      return null;
    } finally {
      clearTimeout(timeout);
    }

    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get('location');
      if (!location) return null;
      try {
        currentUrl = new URL(location, check.url.href).href;
      } catch {
        return null;
      }
      continue;
    }

    return { res, finalUrl: check.url.href };
  }
  return null;
}

function extractHeadLinks(html, baseUrl) {
  const headMatch = html.match(/<head[^>]*>([\s\S]*?)<\/head>/i);
  const scope = headMatch ? headMatch[1] : html.slice(0, 48000);

  const iconCandidates = [];
  const metaCandidates = [];
  let manifestUrl = null;

  const linkRegex = /<link\b[^>]*>/gi;
  let match;
  while ((match = linkRegex.exec(scope)) !== null) {
    const attrs = parseAttributes(match[0]);
    const rel = (attrs.rel || '').toLowerCase();
    const href = (attrs.href || '').trim();
    if (!href) continue;

    const relTokens = rel.split(/\s+/);
    if (relTokens.includes('manifest') && !manifestUrl) {
      try {
        manifestUrl = new URL(href, baseUrl).href;
      } catch {
        // Ignore invalid manifest URL
      }
      continue;
    }

    const isIcon =
      relTokens.includes('icon') ||
      relTokens.includes('apple-touch-icon') ||
      relTokens.includes('apple-touch-icon-precomposed') ||
      relTokens.includes('mask-icon') ||
      rel.includes('shortcut icon');

    if (!isIcon) continue;

    let score = 10;
    const type = (attrs.type || '').toLowerCase();
    const size = parseMaxSize(attrs.sizes);

    if (type.includes('svg') || /\.svg(\?|$)/i.test(href)) score += 60;
    if (relTokens.includes('apple-touch-icon') || relTokens.includes('apple-touch-icon-precomposed')) {
      score += 35;
    }
    if (relTokens.includes('mask-icon')) score -= 10;
    if (size >= 180) score += 45;
    else if (size >= 64) score += 40;
    else if (size >= 32) score += 25;
    if (href.startsWith('data:image/')) score += 25;

    if (href.startsWith('data:image/')) {
      iconCandidates.push({ url: href, score, isData: true });
    } else {
      try {
        const resolved = new URL(href, baseUrl).href;
        if (/^https?:\/\//i.test(resolved)) {
          iconCandidates.push({ url: resolved, score, isData: false });
        }
      } catch {
        // Ignore invalid URL
      }
    }
  }

  const metaRegex = /<meta\b[^>]*>/gi;
  while ((match = metaRegex.exec(scope)) !== null) {
    const attrs = parseAttributes(match[0]);
    const prop = (attrs.property || attrs.name || '').toLowerCase();
    const content = (attrs.content || '').trim();
    if (!content) continue;
    if (prop === 'og:image' || prop === 'twitter:image') {
      try {
        const resolved = new URL(content, baseUrl).href;
        if (/^https?:\/\//i.test(resolved)) {
          metaCandidates.push({ url: resolved, score: prop === 'og:image' ? 20 : 10, isData: false });
        }
      } catch {
        // Ignore invalid URL
      }
    }
  }

  iconCandidates.sort((a, b) => b.score - a.score);
  metaCandidates.sort((a, b) => b.score - a.score);
  return { iconCandidates, metaCandidates, manifestUrl };
}

async function fetchManifestIconUrls(manifestUrl, requestHost) {
  const fetched = await safeFetch(
    manifestUrl,
    requestHost,
    'application/manifest+json, application/json, */*',
    PROBE_TIMEOUT_MS
  );
  if (!fetched || !fetched.res.ok) return [];
  try {
    const buf = await readLimitedBytes(fetched.res, MAX_MANIFEST_BYTES);
    const json = JSON.parse(buf.toString('utf8'));
    if (!json || !Array.isArray(json.icons)) return [];

    const ranked = [];
    for (const icon of json.icons) {
      if (!icon || typeof icon.src !== 'string' || !icon.src.trim()) continue;
      let resolved;
      try {
        resolved = new URL(icon.src.trim(), fetched.finalUrl).href;
      } catch {
        continue;
      }
      if (!/^https?:\/\//i.test(resolved)) continue;
      const size = parseMaxSize(typeof icon.sizes === 'string' ? icon.sizes : '');
      const isSvg = /svg/i.test(String(icon.type || '')) || /\.svg(\?|$)/i.test(resolved);
      const sizeScore = isSvg ? 90 : size >= 48 && size <= 256 ? 80 : size > 256 ? 60 : size;
      ranked.push({ url: resolved, score: sizeScore, isData: false });
    }
    ranked.sort((a, b) => b.score - a.score);
    return ranked;
  } catch {
    return [];
  }
}

async function verifyCandidate(candidate, requestHost, needFullBody) {
  if (candidate.isData) {
    return parseDataImageUri(candidate.url);
  }
  const fetched = await safeFetch(
    candidate.url,
    requestHost,
    'image/avif,image/webp,image/png,image/svg+xml,image/x-icon,image/*;q=0.9,*/*;q=0.1',
    PROBE_TIMEOUT_MS
  );
  if (!fetched || !fetched.res.ok) return null;

  const contentTypeHeader = fetched.res.headers.get('content-type') || '';
  if (contentTypeHeader.toLowerCase().includes('text/html')) return null;

  const lenHeader = Number(fetched.res.headers.get('content-length') || '0');
  if (lenHeader > MAX_ICON_BYTES) return null;

  const limit = needFullBody ? MAX_ICON_BYTES : 512;
  const body = await readLimitedBytes(fetched.res, limit);
  if (!looksLikeImageContent(contentTypeHeader, body)) return null;

  return {
    iconUrl: fetched.finalUrl,
    contentType: inferImageContentType(contentTypeHeader, fetched.finalUrl, body),
    body: needFullBody ? body : undefined,
  };
}

/**
 * Gentle sequential resolver: avoids bursting multiple simultaneous requests
 * to the same origin (which triggers Vercel/Cloudflare 403 bot checkpoints).
 */
async function resolveFavicon(initialUrl, requestHost, isGitHubPages, firstSeg, needFullBody) {
  const basePrefix = firstSeg ? `${initialUrl.origin}/${firstSeg}` : initialUrl.origin;

  // 1) Fetch HTML page once (single request!) to read declared icons, data: SVGs, manifest & og:image
  const pageFetched = await safeFetch(
    initialUrl.href,
    requestHost,
    'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    FETCH_TIMEOUT_MS
  );

  let manifestUrl = null;
  let metaCandidates = [];
  let resolvedOrigin = basePrefix;
  let iconCandidates = [];

  if (pageFetched && pageFetched.res.ok) {
    try {
      const finalParsed = new URL(pageFetched.finalUrl);
      resolvedOrigin = isGitHubPages && firstSeg
        ? `${finalParsed.origin}/${firstSeg}`
        : finalParsed.origin;
    } catch {
      // Keep original prefix
    }
    const ct = (pageFetched.res.headers.get('content-type') || '').toLowerCase();
    if (!ct || ct.includes('html') || ct.includes('xml')) {
      const htmlBuf = await readLimitedBytes(pageFetched.res, MAX_HTML_BYTES);
      const html = htmlBuf.toString('utf8');
      const extracted = extractHeadLinks(html, pageFetched.finalUrl);
      iconCandidates = extracted.iconCandidates;
      manifestUrl = extracted.manifestUrl;
      metaCandidates = extracted.metaCandidates;
    }
  }

  // 2) Verify top HTML-declared icon candidates sequentially (stops on first valid hit!)
  const seen = new Set();
  for (const cand of iconCandidates.slice(0, 4)) {
    if (seen.has(cand.url)) continue;
    seen.add(cand.url);
    const hit = await verifyCandidate(cand, requestHost, needFullBody);
    if (hit) return hit;
  }

  // 3) Check manifest.json icons if declared
  if (manifestUrl) {
    const manifestIcons = await fetchManifestIconUrls(manifestUrl, requestHost);
    for (const cand of manifestIcons.slice(0, 2)) {
      if (seen.has(cand.url)) continue;
      seen.add(cand.url);
      const hit = await verifyCandidate(cand, requestHost, needFullBody);
      if (hit) return hit;
    }
  }

  // 4) Gentle fallback for a few common static icon paths (only if HTML didn't yield one)
  for (const pathName of ['/icon.svg', '/apple-touch-icon.png', '/favicon.ico']) {
    const candidateUrl = `${resolvedOrigin}${pathName}`;
    if (seen.has(candidateUrl)) continue;
    seen.add(candidateUrl);
    const hit = await verifyCandidate({ url: candidateUrl, isData: false }, requestHost, needFullBody);
    if (hit) return hit;
  }

  // 5) Last resort: og:image / twitter:image
  for (const cand of metaCandidates.slice(0, 2)) {
    if (seen.has(cand.url)) continue;
    seen.add(cand.url);
    const hit = await verifyCandidate(cand, requestHost, needFullBody);
    if (hit) return hit;
  }

  return null;
}

function sendJsonResponse(res, statusCode, payload, maxAgeSec) {
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', `public, max-age=${maxAgeSec}, s-maxage=${maxAgeSec}`);
  res.end(JSON.stringify(payload));
}

function sendIconResponse(res, contentType, body) {
  res.statusCode = 200;
  res.setHeader('Content-Type', contentType);
  res.setHeader('Content-Length', String(body.length));
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'public, max-age=604800, s-maxage=604800, stale-while-revalidate=86400');
  if (contentType === 'image/svg+xml') {
    res.setHeader('Content-Security-Policy', "default-src 'none'; img-src data:; style-src 'unsafe-inline'");
  }
  res.end(body);
}

function sendMissResponse(res, jsonMode) {
  if (jsonMode) {
    sendJsonResponse(res, 200, { url: null }, 15);
    return;
  }
  res.statusCode = 404;
  res.setHeader('Cache-Control', 'public, max-age=15, s-maxage=15');
  res.end('');
}

export async function handleFaviconRequest(rawUrl, req, res) {
  let jsonMode = false;
  try {
    const parsedReq = new URL(req.url || '/', 'http://localhost');
    jsonMode = parsedReq.searchParams.get('mode') === 'json';
  } catch {
    jsonMode = false;
  }
  if (!jsonMode && req.query && req.query.mode === 'json') {
    jsonMode = true;
  }

  const requestHost = String(req.headers?.host || '');
  const initialCheck = await validateExternalUrl(rawUrl, requestHost);
  if (!initialCheck.ok) {
    if (jsonMode) {
      sendJsonResponse(res, 400, { url: null, error: initialCheck.reason || 'Invalid URL' }, 0);
    } else {
      res.statusCode = 400;
      res.end(initialCheck.reason || 'Invalid URL');
    }
    return;
  }

  const isGitHubPages = /\.github\.io$/i.test(initialCheck.url.hostname);
  const firstSeg = isGitHubPages
    ? initialCheck.url.pathname.split('/').filter(Boolean)[0] || ''
    : '';
  const basePrefix = firstSeg ? `${initialUrlPrefix(initialCheck.url)}/${firstSeg}` : initialCheck.url.origin;
  const cacheKey = `${basePrefix.toLowerCase()}|${jsonMode ? 'json' : 'bin'}`;

  const cached = iconCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    if (cached.miss) {
      sendMissResponse(res, jsonMode);
      return;
    }
    if (jsonMode) {
      sendJsonResponse(res, 200, { url: cached.iconUrl }, 604800);
      return;
    }
    if (cached.body && cached.contentType) {
      sendIconResponse(res, cached.contentType, cached.body);
      return;
    }
  }

  let pending = inflight.get(cacheKey);
  if (!pending) {
    pending = resolveFavicon(
      initialCheck.url,
      requestHost,
      isGitHubPages,
      firstSeg,
      !jsonMode
    ).finally(() => {
      inflight.delete(cacheKey);
    });
    inflight.set(cacheKey, pending);
  }

  const result = await pending;
  if (!result) {
    setCache(cacheKey, { expiresAt: Date.now() + MISS_TTL_MS, miss: true });
    sendMissResponse(res, jsonMode);
    return;
  }

  setCache(cacheKey, {
    expiresAt: Date.now() + HIT_TTL_MS,
    iconUrl: result.iconUrl,
    contentType: result.contentType,
    body: result.body,
  });

  if (jsonMode) {
    sendJsonResponse(res, 200, { url: result.iconUrl }, 604800);
  } else {
    sendIconResponse(res, result.contentType, result.body);
  }
}

function initialUrlPrefix(urlObj) {
  return urlObj.origin;
}
