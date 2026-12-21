import type { FrameMode, PreviewMode, SiteItem } from '../types';

export const DEFAULT_SITES: SiteItem[] = [
  {
    id: 'starter-w3schools',
    name: 'W3Schools',
    url: 'https://www.w3schools.com/',
    createdAt: 1700000001000,
  },
  {
    id: 'starter-emergent',
    name: 'Emergent',
    url: 'https://emergent.sh/',
    createdAt: 1700000002000,
  },
  {
    id: 'starter-wikipedia',
    name: 'Wikipedia',
    url: 'https://en.wikipedia.org/wiki/Main_Page',
    createdAt: 1700000003000,
  },
  {
    id: 'starter-osm',
    name: 'OpenStreetMap',
    url: 'https://www.openstreetmap.org/export/embed.html?bbox=77.12,28.54,77.30,28.69&layer=mapnik',
    createdAt: 1700000004000,
  },
];

/**
 * Encodes an origin string to URL-safe base64 matching Node's Buffer.toString('base64url').
 */
export function toBase64Url(input: string): string {
  const bytes = new TextEncoder().encode(input);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/**
 * Normalizes user-entered URLs safely without throwing.
 * Automatically prepends https:// when protocol is missing.
 */
export function normalizeSiteUrl(raw: string): { valid: boolean; url: string; error?: string } {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { valid: false, url: '', error: 'Please enter a website URL.' };
  }

  if (/^(javascript|data|vbscript|file):/i.test(trimmed)) {
    return { valid: false, url: '', error: 'Only http:// or https:// website URLs are supported.' };
  }

  const withProtocol = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;

  try {
    const parsed = new URL(withProtocol);
    if (!parsed.hostname || !parsed.hostname.includes('.')) {
      if (parsed.hostname !== 'localhost') {
        return { valid: false, url: '', error: 'Enter a valid domain like w3schools.com.' };
      }
    }
    return { valid: true, url: parsed.toString() };
  } catch {
    return { valid: false, url: '', error: 'Enter a valid website address (e.g. w3schools.com).' };
  }
}

/**
 * Extracts a clean human-readable hostname for display.
 */
export function getDisplayHost(url: string): string {
  try {
    const parsed = new URL(url);
    return parsed.hostname.replace(/^www\./i, '');
  } catch {
    return url;
  }
}

/**
 * Converts popular media/code share URLs into their official embeddable iframe URLs
 * so videos, tracks, and pens play directly with native media controls.
 */
export function resolveEmbedUrl(rawUrl: string): { embedUrl: string; wasTransformed: boolean } {
  try {
    const parsed = new URL(rawUrl);
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '');

    if (host === 'youtube.com' || host === 'm.youtube.com') {
      if (parsed.pathname === '/watch') {
        const videoId = parsed.searchParams.get('v');
        if (videoId) {
          return {
            embedUrl: `https://www.youtube-nocookie.com/embed/${encodeURIComponent(videoId)}`,
            wasTransformed: true,
          };
        }
      }
      if (parsed.pathname.startsWith('/shorts/')) {
        const videoId = parsed.pathname.split('/')[2];
        if (videoId) {
          return {
            embedUrl: `https://www.youtube-nocookie.com/embed/${encodeURIComponent(videoId)}`,
            wasTransformed: true,
          };
        }
      }
    }

    if (host === 'youtu.be') {
      const videoId = parsed.pathname.replace(/^\//, '').split('/')[0];
      if (videoId) {
        return {
          embedUrl: `https://www.youtube-nocookie.com/embed/${encodeURIComponent(videoId)}`,
          wasTransformed: true,
        };
      }
    }

    if (host === 'vimeo.com') {
      const match = parsed.pathname.match(/^\/(\d+)/);
      if (match?.[1]) {
        return {
          embedUrl: `https://player.vimeo.com/video/${match[1]}`,
          wasTransformed: true,
        };
      }
    }

    if (host === 'open.spotify.com' && !parsed.pathname.startsWith('/embed/')) {
      const parts = parsed.pathname.split('/').filter(Boolean);
      if (parts.length >= 2 && ['track', 'album', 'playlist', 'episode', 'show'].includes(parts[0])) {
        return {
          embedUrl: `https://open.spotify.com/embed/${parts[0]}/${parts[1]}`,
          wasTransformed: true,
        };
      }
    }

    if (host === 'codepen.io') {
      const match = parsed.pathname.match(/^\/([^/]+)\/pen\/([^/]+)/);
      if (match) {
        return {
          embedUrl: `https://codepen.io/${match[1]}/embed/${match[2]}?default-tab=result`,
          wasTransformed: true,
        };
      }
    }

    return { embedUrl: rawUrl, wasTransformed: false };
  } catch {
    return { embedUrl: rawUrl, wasTransformed: false };
  }
}

export function buildRelayUrl(rawUrl: string, previewMode?: PreviewMode): string {
  try {
    const parsed = new URL(rawUrl);
    const vpSuffix = previewMode === 'desktop' ? '&vp=desktop' : '';
    return `/api/relay?u=${encodeURIComponent(parsed.href)}${vpSuffix}`;
  } catch {
    return rawUrl;
  }
}

export function resolveSiteFrameTarget(
  rawUrl: string,
  preferredMode?: FrameMode,
  previewMode?: PreviewMode
): { src: string; activeMode: FrameMode } {
  const { embedUrl, wasTransformed } = resolveEmbedUrl(rawUrl);
  const isNativeEmbed =
    wasTransformed ||
    /openstreetmap\.org\/export\/embed\.html/i.test(rawUrl) ||
    /youtube-nocookie\.com\/embed\//i.test(rawUrl);

  let activeMode: FrameMode;
  if (preferredMode) {
    activeMode = preferredMode;
  } else if (isNativeEmbed) {
    activeMode = 'direct';
  } else {
    activeMode = 'tab';
  }

  if (activeMode === 'tab') {
    return { src: rawUrl, activeMode: 'tab' };
  }

  if (activeMode === 'direct') {
    return { src: embedUrl, activeMode: 'direct' };
  }

  return { src: buildRelayUrl(rawUrl, previewMode), activeMode: 'relay' };
}
