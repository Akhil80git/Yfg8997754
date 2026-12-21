const STORAGE_KEY = 'webdock_favicon_cache_v3';
const HIT_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
const MISS_TTL_MS = 10 * 60 * 1000; // 10 minutes
const MAX_CONCURRENT_SITES = 8;
const IMAGE_PROBE_TIMEOUT_MS = 3200;
const MAX_STORED_ENTRIES = 600;
const MAX_DATA_URI_LEN = 8000;

interface CacheEntry {
  url: string | null;
  ts: number;
}

let memoryCache: Record<string, CacheEntry> | null = null;
let persistTimer: ReturnType<typeof setTimeout> | null = null;

function loadCache(): Record<string, CacheEntry> {
  if (memoryCache) return memoryCache;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        memoryCache = parsed as Record<string, CacheEntry>;
        return memoryCache;
      }
    }
  } catch {
    // Ignore storage read errors
  }
  memoryCache = {};
  return memoryCache;
}

function schedulePersist() {
  if (persistTimer) return;
  persistTimer = setTimeout(() => {
    persistTimer = null;
    if (!memoryCache) return;
    try {
      const keys = Object.keys(memoryCache);
      if (keys.length > MAX_STORED_ENTRIES) {
        keys
          .sort((a, b) => (memoryCache![a]?.ts || 0) - (memoryCache![b]?.ts || 0))
          .slice(0, keys.length - MAX_STORED_ENTRIES)
          .forEach((k) => {
            delete memoryCache![k];
          });
      }
      localStorage.setItem(STORAGE_KEY, JSON.stringify(memoryCache));
    } catch {
      // Ignore storage quota errors
    }
  }, 400);
}

export function getCachedFavicon(targetKey: string): { hit: boolean; url: string | null } {
  const cache = loadCache();
  const entry = cache[targetKey];
  if (!entry) return { hit: false, url: null };
  const ttl = entry.url ? HIT_TTL_MS : MISS_TTL_MS;
  if (Date.now() - entry.ts > ttl) {
    delete cache[targetKey];
    return { hit: false, url: null };
  }
  return { hit: true, url: entry.url };
}

export function setCachedFavicon(targetKey: string, url: string | null) {
  if (url && url.startsWith('data:') && url.length > MAX_DATA_URI_LEN) {
    return;
  }
  const cache = loadCache();
  cache[targetKey] = { url, ts: Date.now() };
  schedulePersist();
}

/**
 * Loads an image URL directly in the user's real browser so Vercel/Cloudflare
 * server-side bot checkpoints never block real site logos.
 */
function probeImageInBrowser(url: string): Promise<boolean> {
  return new Promise((resolve) => {
    const img = new Image();
    let settled = false;
    const done = (ok: boolean) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      img.onload = null;
      img.onerror = null;
      resolve(ok);
    };
    const timer = setTimeout(() => done(false), IMAGE_PROBE_TIMEOUT_MS);
    img.referrerPolicy = 'no-referrer';
    img.onload = () => done(img.naturalWidth > 0 || img.naturalHeight > 0);
    img.onerror = () => done(false);
    img.src = url;
  });
}

const DIRECT_ICON_PATHS = [
  'icon.svg',
  'favicon.svg',
  'apple-touch-icon.png',
  'pwa-192x192.png',
  'favicon.png',
  'favicon.ico',
];

const EXTRA_DIRECT_ICON_PATHS = [
  'logo.svg',
  'logo.png',
  'icon.png',
  'android-chrome-192x192.png',
  'logo192.png',
];

async function probeDirectBatch(basePrefix: string, paths: string[]): Promise<string | null> {
  const normalizedBase = basePrefix.endsWith('/') ? basePrefix : `${basePrefix}/`;
  const results = await Promise.all(
    paths.map(async (relPath, idx) => {
      const candidate = `${normalizedBase}${relPath}`;
      const ok = await probeImageInBrowser(candidate);
      return ok ? { candidate, idx } : null;
    })
  );
  const hits = results.filter((x): x is { candidate: string; idx: number } => Boolean(x));
  if (hits.length === 0) return null;
  hits.sort((a, b) => a.idx - b.idx);
  return hits[0].candidate;
}

async function resolveViaApi(targetKey: string): Promise<string | null> {
  try {
    const res = await fetch(
      `/api/favicon?mode=json&u=${encodeURIComponent(targetKey)}`
    );
    if (!res.ok) return null;
    const data = (await res.json()) as { url?: string | null };
    return typeof data.url === 'string' && data.url ? data.url : null;
  } catch {
    return null;
  }
}

async function runSiteResolution(targetKey: string): Promise<string | null> {
  // 1) Direct browser probe on standard paths FIRST: superfast & immune to Vercel/Cloudflare 403!
  const directHit = await probeDirectBatch(targetKey, DIRECT_ICON_PATHS);
  if (directHit) {
    setCachedFavicon(targetKey, directHit);
    return directHit;
  }

  // 2) Gentle server-side HTML/manifest/data-URI lookup for custom icon paths
  //    (e.g. /+static/apple-touch-icon.png, hashed /assets/logo.png, inline data:image/svg+xml)
  const apiUrl = await resolveViaApi(targetKey);
  if (apiUrl) {
    setCachedFavicon(targetKey, apiUrl);
    return apiUrl;
  }

  // 3) Extra direct browser paths commonly used by CRA / Vite / custom PWAs
  const extraHit = await probeDirectBatch(targetKey, EXTRA_DIRECT_ICON_PATHS);
  if (extraHit) {
    setCachedFavicon(targetKey, extraHit);
    return extraHit;
  }

  setCachedFavicon(targetKey, null);
  return null;
}

// Smooth concurrency queue so visible cards resolve fast without saturating mobile connections
type QueueTask = () => void;
const pendingQueue: QueueTask[] = [];
const inflightMap = new Map<string, Promise<string | null>>();
let activeCount = 0;

function drainQueue() {
  while (activeCount < MAX_CONCURRENT_SITES && pendingQueue.length > 0) {
    const task = pendingQueue.shift();
    if (task) task();
  }
}

export function resolveFaviconUrl(targetKey: string): Promise<string | null> {
  const cached = getCachedFavicon(targetKey);
  if (cached.hit) return Promise.resolve(cached.url);

  const existing = inflightMap.get(targetKey);
  if (existing) return existing;

  const promise = new Promise<string | null>((resolve) => {
    const run = async () => {
      activeCount++;
      try {
        const result = await runSiteResolution(targetKey);
        resolve(result);
      } finally {
        activeCount--;
        inflightMap.delete(targetKey);
        drainQueue();
      }
    };
    pendingQueue.push(run);
    drainQueue();
  });

  inflightMap.set(targetKey, promise);
  return promise;
}
