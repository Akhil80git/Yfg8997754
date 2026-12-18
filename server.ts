import { Buffer } from 'node:buffer';
import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import type { NextFunction, Request, Response } from 'express';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';
const MAX_REDIRECTS = 6;
const FETCH_TIMEOUT_MS = 18000;
const MAX_TEXT_BYTES = 8 * 1024 * 1024;
const MAX_BINARY_BYTES = 25 * 1024 * 1024;
const MAX_SESSIONS = 200;
const MAX_COOKIES_PER_SESSION = 120;

const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

interface StoredCookie {
  name: string;
  value: string;
  domain: string;
  hostOnly: boolean;
  path: string;
  secure: boolean;
  expiresAt: number | null;
}

// Per-browser-session isolated upstream cookie jar (never shared across users)
const sessionCookieJars = new Map<string, Map<string, StoredCookie>>();

function parseWebDockCookies(cookieHeader: string | undefined): Record<string, string> {
  const result: Record<string, string> = {};
  if (!cookieHeader) return result;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) result[key] = val;
  }
  return result;
}

function getOrCreateSessionId(req: Request, res: Response): string {
  const cookies = parseWebDockCookies(req.headers.cookie);
  const existing = cookies.webdock_sid;
  if (existing && /^[a-f0-9]{32,64}$/.test(existing)) {
    if (!sessionCookieJars.has(existing)) {
      if (sessionCookieJars.size >= MAX_SESSIONS) {
        const oldestKey = sessionCookieJars.keys().next().value;
        if (oldestKey) sessionCookieJars.delete(oldestKey);
      }
      sessionCookieJars.set(existing, new Map());
    }
    return existing;
  }

  const sid = crypto.randomBytes(24).toString('hex');
  if (sessionCookieJars.size >= MAX_SESSIONS) {
    const oldestKey = sessionCookieJars.keys().next().value;
    if (oldestKey) sessionCookieJars.delete(oldestKey);
  }
  sessionCookieJars.set(sid, new Map());

  const isHttps = req.secure || req.headers['x-forwarded-proto'] === 'https';
  const cookieAttrs = isHttps
    ? `webdock_sid=${sid}; Path=/api/p; HttpOnly; Secure; SameSite=None; Partitioned`
    : `webdock_sid=${sid}; Path=/api/p; HttpOnly; SameSite=Lax`;
  res.setHeader('Set-Cookie', cookieAttrs);
  return sid;
}

function storeUpstreamCookies(sid: string, targetUrl: URL, setCookieHeaders: string[]): void {
  const jar = sessionCookieJars.get(sid);
  if (!jar || !setCookieHeaders.length) return;

  const targetHost = targetUrl.hostname.toLowerCase();
  const now = Date.now();

  for (const rawCookie of setCookieHeaders) {
    const segments = rawCookie.split(';').map((s) => s.trim());
    const first = segments[0];
    if (!first) continue;
    const eqIdx = first.indexOf('=');
    if (eqIdx <= 0) continue;

    const name = first.slice(0, eqIdx).trim();
    const value = first.slice(eqIdx + 1).trim();

    let domain = targetHost;
    let hostOnly = true;
    let cookiePath = '/';
    let secure = false;
    let expiresAt: number | null = null;

    for (let i = 1; i < segments.length; i++) {
      const seg = segments[i];
      const sep = seg.indexOf('=');
      const attrName = (sep === -1 ? seg : seg.slice(0, sep)).trim().toLowerCase();
      const attrVal = sep === -1 ? '' : seg.slice(sep + 1).trim();

      if (attrName === 'domain' && attrVal) {
        const cleaned = attrVal.replace(/^\./, '').toLowerCase();
        if (targetHost === cleaned || targetHost.endsWith('.' + cleaned)) {
          domain = cleaned;
          hostOnly = false;
        }
      } else if (attrName === 'path' && attrVal.startsWith('/')) {
        cookiePath = attrVal;
      } else if (attrName === 'secure') {
        secure = true;
      } else if (attrName === 'max-age') {
        const secs = Number(attrVal);
        if (!Number.isNaN(secs)) {
          expiresAt = secs <= 0 ? 0 : now + secs * 1000;
        }
      } else if (attrName === 'expires' && expiresAt === null) {
        const parsed = Date.parse(attrVal);
        if (!Number.isNaN(parsed)) {
          expiresAt = parsed;
        }
      }
    }

    const storageKey = `${domain}|${cookiePath}|${name}`;
    if (expiresAt !== null && expiresAt <= now) {
      jar.delete(storageKey);
      continue;
    }

    if (jar.size >= MAX_COOKIES_PER_SESSION && !jar.has(storageKey)) {
      const oldest = jar.keys().next().value;
      if (oldest) jar.delete(oldest);
    }

    jar.set(storageKey, {
      name,
      value,
      domain,
      hostOnly,
      path: cookiePath,
      secure,
      expiresAt,
    });
  }
}

function getUpstreamCookieHeader(sid: string, targetUrl: URL): string {
  const jar = sessionCookieJars.get(sid);
  if (!jar || jar.size === 0) return '';

  const targetHost = targetUrl.hostname.toLowerCase();
  const targetPath = targetUrl.pathname || '/';
  const isHttps = targetUrl.protocol === 'https:';
  const now = Date.now();
  const matched: string[] = [];

  for (const [key, entry] of jar.entries()) {
    if (entry.expiresAt !== null && entry.expiresAt <= now) {
      jar.delete(key);
      continue;
    }
    if (entry.secure && !isHttps) continue;
    const domainMatch = entry.hostOnly
      ? targetHost === entry.domain
      : targetHost === entry.domain || targetHost.endsWith('.' + entry.domain);
    if (!domainMatch) continue;
    if (!targetPath.startsWith(entry.path)) continue;
    matched.push(`${entry.name}=${entry.value}`);
  }

  return matched.join('; ');
}

function encodeOrigin(origin: string): string {
  return Buffer.from(origin, 'utf8').toString('base64url');
}

function decodeOrigin(token: string): string | null {
  try {
    const decoded = Buffer.from(token, 'base64url').toString('utf8');
    const parsed = new URL(decoded);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    return parsed.origin;
  } catch {
    return null;
  }
}

function isPrivateIpv4(ip: string): boolean {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = parts;
  if (a === 0) return true;
  if (a === 10) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 0 && parts[2] === 0) return true;
  if (a === 192 && b === 168) return true;
  if (a === 198 && (b === 18 || b === 19)) return true;
  if (a >= 224) return true;
  return false;
}

function isPrivateIp(ip: string): boolean {
  const normalized = ip.toLowerCase().split('%')[0];
  const version = net.isIP(normalized);
  if (version === 4) {
    return isPrivateIpv4(normalized);
  }
  if (version === 6) {
    if (normalized === '::' || normalized === '::1') return true;
    if (normalized.startsWith('::ffff:')) {
      const mapped = normalized.slice(7);
      if (net.isIP(mapped) === 4) return isPrivateIpv4(mapped);
    }
    if (normalized.startsWith('fc') || normalized.startsWith('fd')) return true;
    if (/^fe[89ab]/.test(normalized)) return true;
    if (normalized.startsWith('ff')) return true;
    return false;
  }
  return true;
}

async function validateExternalUrl(
  rawUrl: string,
  requestHost?: string
): Promise<{ ok: true; url: URL } | { ok: false; reason: string }> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { ok: false, reason: 'Invalid URL' };
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { ok: false, reason: 'Unsupported URL protocol' };
  }

  if (parsed.username || parsed.password) {
    return { ok: false, reason: 'Embedded URL credentials are not allowed' };
  }

  const host = parsed.hostname.toLowerCase();
  if (
    !host ||
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    return { ok: false, reason: 'Local or internal hosts cannot be proxied' };
  }

  if (requestHost) {
    const reqHostname = requestHost.split(':')[0].toLowerCase();
    if (host === reqHostname) {
      return { ok: false, reason: 'Self-referential proxy requests are blocked' };
    }
  }

  if (net.isIP(host)) {
    if (isPrivateIp(host)) {
      return { ok: false, reason: 'Private IP addresses cannot be proxied' };
    }
    return { ok: true, url: parsed };
  }

  try {
    const records = await dns.lookup(host, { all: true });
    if (!records.length) {
      return { ok: false, reason: 'Host could not be resolved' };
    }
    for (const rec of records) {
      if (isPrivateIp(rec.address)) {
        return { ok: false, reason: 'Target host resolved to a restricted network address' };
      }
    }
  } catch {
    return { ok: false, reason: 'Could not resolve target domain' };
  }

  return { ok: true, url: parsed };
}

function toProxyPath(rawRef: string, currentUrl: URL): string {
  const trimmed = rawRef.trim();
  if (
    !trimmed ||
    trimmed.startsWith('#') ||
    trimmed.startsWith('/api/p/') ||
    /^(javascript|data|vbscript|mailto|tel|blob|about):/i.test(trimmed)
  ) {
    return rawRef;
  }

  try {
    const resolved = new URL(trimmed, currentUrl);
    if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') {
      return rawRef;
    }
    return `/api/p/${encodeOrigin(resolved.origin)}${resolved.pathname}${resolved.search}${resolved.hash}`;
  } catch {
    return rawRef;
  }
}

function rewriteSrcset(srcset: string, currentUrl: URL): string {
  return srcset
    .split(',')
    .map((entry) => {
      const parts = entry.trim().split(/\s+/);
      if (!parts[0]) return entry;
      const proxied = toProxyPath(parts[0], currentUrl);
      return parts.length > 1 ? `${proxied} ${parts.slice(1).join(' ')}` : proxied;
    })
    .join(', ');
}

function buildInjectedClientScript(targetUrl: URL): string {
  const originJson = JSON.stringify(targetUrl.origin);
  const hrefJson = JSON.stringify(targetUrl.href);
  const tokenJson = JSON.stringify(encodeOrigin(targetUrl.origin));
  const realPathJson = JSON.stringify(targetUrl.pathname + targetUrl.search + targetUrl.hash);

  return `<script data-webdock="shim">
(function(){
  var TARGET_ORIGIN = ${originJson};
  var TARGET_HREF = ${hrefJson};
  var ORIGIN_TOKEN = ${tokenJson};
  var PROXY_PREFIX = "/api/p/" + ORIGIN_TOKEN;
  var REAL_PATH = ${realPathJson};
  var APP_ORIGIN = window.location.origin;

  function toB64Url(str){
    try {
      var bytes = new TextEncoder().encode(str);
      var bin = "";
      for (var i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
      return btoa(bin).replace(/\\+/g, "-").replace(/\\//g, "_").replace(/=+$/, "");
    } catch (e) {
      return ORIGIN_TOKEN;
    }
  }

  function currentVirtualHref(){
    var p = window.location.pathname || "/";
    if (p.indexOf("/api/p/") === 0) {
      p = p.replace(/^\\/api\\/p\\/[^/]+/, "") || "/";
    }
    return TARGET_ORIGIN + p + window.location.search + window.location.hash;
  }

  function proxyUrl(input){
    if (input === null || input === undefined) return input;
    var str = typeof input === "string" ? input : String(input);
    var trimmed = str.trim();
    if (!trimmed || trimmed.startsWith("#") || trimmed.startsWith("/api/p/") || /^(data|blob|javascript|mailto|tel|about):/i.test(trimmed)) {
      return str;
    }
    try {
      if (trimmed.startsWith(APP_ORIGIN + "/api/p/")) {
        return str;
      }
      if (/^https?:\\/\\//i.test(trimmed) || trimmed.startsWith("//")) {
        var abs = new URL(trimmed, TARGET_HREF);
        if (abs.origin === APP_ORIGIN) {
          if (abs.pathname.startsWith("/api/p/")) return str;
          return PROXY_PREFIX + abs.pathname + abs.search + abs.hash;
        }
        return "/api/p/" + toB64Url(abs.origin) + abs.pathname + abs.search + abs.hash;
      }
      var resolved = new URL(trimmed, currentVirtualHref());
      if (resolved.origin === APP_ORIGIN) {
        return PROXY_PREFIX + resolved.pathname + resolved.search + resolved.hash;
      }
      return "/api/p/" + toB64Url(resolved.origin) + resolved.pathname + resolved.search + resolved.hash;
    } catch (e) {
      return str;
    }
  }

  function notifyParent(urlStr){
    try {
      window.parent.postMessage({ type: "webdock:location", url: urlStr }, APP_ORIGIN);
    } catch (e) {}
  }

  var origPush = history.pushState;
  var origReplace = history.replaceState;

  // Restore real site path immediately so Next.js / React / YouTube routers see the true route instead of /api/p/...
  try {
    if (window.location.pathname.indexOf("/api/p/") === 0 && origReplace) {
      origReplace.call(history, history.state, "", REAL_PATH || "/");
    }
  } catch (e) {}
  notifyParent(TARGET_HREF);

  function toCleanHistoryPath(url){
    if (!url || typeof url !== "string") return url;
    try {
      var u = new URL(url, currentVirtualHref());
      if (u.pathname.indexOf("/api/p/") === 0) {
        var clean = u.pathname.replace(/^\\/api\\/p\\/[^/]+/, "") || "/";
        return clean + u.search + u.hash;
      }
      if (u.origin === TARGET_ORIGIN || u.origin === APP_ORIGIN) {
        return u.pathname + u.search + u.hash;
      }
      return url;
    } catch (e) {
      return url;
    }
  }

  history.pushState = function(state, title, url){
    var clean = toCleanHistoryPath(url);
    var res = origPush.call(this, state, title, clean);
    notifyParent(currentVirtualHref());
    return res;
  };
  history.replaceState = function(state, title, url){
    var clean = toCleanHistoryPath(url);
    var res = origReplace.call(this, state, title, clean);
    notifyParent(currentVirtualHref());
    return res;
  };

  var origFetch = window.fetch;
  if (origFetch) {
    window.fetch = function(resource, init){
      try {
        if (typeof resource === "string") {
          resource = proxyUrl(resource);
        } else if (resource && typeof Request !== "undefined" && resource instanceof Request) {
          var nextUrl = proxyUrl(resource.url);
          if (nextUrl !== resource.url) {
            resource = new Request(nextUrl, resource);
          }
        }
      } catch (e) {}
      return origFetch.call(this, resource, init);
    };
  }

  var origXhrOpen = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function(method, url){
    var args = Array.prototype.slice.call(arguments);
    if (typeof url === "string") {
      args[1] = proxyUrl(url);
    }
    return origXhrOpen.apply(this, args);
  };

  if (navigator.sendBeacon) {
    var origBeacon = navigator.sendBeacon.bind(navigator);
    navigator.sendBeacon = function(url, data){
      return origBeacon(typeof url === "string" ? proxyUrl(url) : url, data);
    };
  }

  // Intercept dynamic DOM URL properties & setAttribute so JS-injected scripts/styles/images route via relay
  var URL_ATTRS = { src: 1, href: 1, action: 1, poster: 1, "data-src": 1 };
  var origSetAttr = Element.prototype.setAttribute;
  Element.prototype.setAttribute = function(name, value){
    var lower = String(name).toLowerCase();
    if (lower === "integrity" || lower === "crossorigin") {
      return;
    }
    if (URL_ATTRS[lower] && typeof value === "string") {
      if (!(this.tagName === "A" && value.trim().startsWith("#"))) {
        value = proxyUrl(value);
      }
    }
    if (lower === "target" && (value === "_top" || value === "_parent")) {
      value = "_self";
    }
    return origSetAttr.call(this, name, value);
  };

  function wrapUrlProp(Ctor, prop){
    try {
      if (!Ctor || !Ctor.prototype) return;
      var desc = Object.getOwnPropertyDescriptor(Ctor.prototype, prop);
      if (!desc || !desc.set || !desc.get) return;
      Object.defineProperty(Ctor.prototype, prop, {
        configurable: true,
        enumerable: desc.enumerable,
        get: function(){ return desc.get.call(this); },
        set: function(val){
          var next = val;
          try {
            var str = typeof val === "string" ? val : String(val);
            if (!(Ctor === HTMLAnchorElement && str.trim().startsWith("#"))) {
              next = proxyUrl(str);
            }
          } catch (e) {}
          return desc.set.call(this, next);
        }
      });
    } catch (e) {}
  }

  wrapUrlProp(typeof HTMLScriptElement !== "undefined" ? HTMLScriptElement : null, "src");
  wrapUrlProp(typeof HTMLImageElement !== "undefined" ? HTMLImageElement : null, "src");
  wrapUrlProp(typeof HTMLIFrameElement !== "undefined" ? HTMLIFrameElement : null, "src");
  wrapUrlProp(typeof HTMLSourceElement !== "undefined" ? HTMLSourceElement : null, "src");
  wrapUrlProp(typeof HTMLMediaElement !== "undefined" ? HTMLMediaElement : null, "src");
  wrapUrlProp(typeof HTMLLinkElement !== "undefined" ? HTMLLinkElement : null, "href");
  wrapUrlProp(typeof HTMLFormElement !== "undefined" ? HTMLFormElement : null, "action");

  var origOpen = window.open;
  if (origOpen) {
    window.open = function(url, target, features){
      if (typeof url === "string" && url.trim()) {
        url = proxyUrl(url);
      }
      return origOpen.call(this, url, target || "_self", features);
    };
  }

  document.addEventListener("click", function(e){
    var el = e.target;
    while (el && el.tagName !== "A") el = el.parentElement;
    if (!el || !el.getAttribute) return;
    var href = el.getAttribute("href");
    if (!href || href.startsWith("#") || /^(javascript|mailto|tel):/i.test(href)) return;
    if (el.getAttribute("target") === "_top" || el.getAttribute("target") === "_parent") {
      origSetAttr.call(el, "target", "_self");
    }
    if (!href.startsWith("/api/p/")) {
      var rewritten = proxyUrl(href);
      if (rewritten !== href) {
        origSetAttr.call(el, "href", rewritten);
      }
    }
  }, true);

  document.addEventListener("submit", function(e){
    var form = e.target;
    if (!form || form.tagName !== "FORM" || !form.getAttribute) return;
    var action = form.getAttribute("action") || window.location.pathname;
    if (!action.startsWith("/api/p/")) {
      origSetAttr.call(form, "action", proxyUrl(action));
    }
  }, true);
})();
</script>`;
}

function rewriteTagAttributes(tagHtml: string, currentUrl: URL): string {
  const isScriptOrLink = /^<(script|link)\b/i.test(tagHtml);
  let out = tagHtml;

  if (isScriptOrLink) {
    out = out
      .replace(/\s+integrity\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
      .replace(/\s+crossorigin(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?/gi, '');
  }

  out = out.replace(
    /\b(src|href|action|poster|data-src)\s*=\s*(?:"([^"]*)"|'([^']*)')/gi,
    (_match, attr, dbl, sgl) => {
      const val = dbl !== undefined ? dbl : sgl;
      const quote = dbl !== undefined ? '"' : "'";
      const next = toProxyPath(val, currentUrl);
      return `${attr}=${quote}${next}${quote}`;
    }
  );

  out = out.replace(
    /\bsrcset\s*=\s*(?:"([^"]*)"|'([^']*)')/gi,
    (_match, dbl, sgl) => {
      const val = dbl !== undefined ? dbl : sgl;
      const quote = dbl !== undefined ? '"' : "'";
      return `srcset=${quote}${rewriteSrcset(val, currentUrl)}${quote}`;
    }
  );

  out = out.replace(
    /\bstyle\s*=\s*(?:"([^"]*)"|'([^']*)')/gi,
    (_match, dbl, sgl) => {
      const val = dbl !== undefined ? dbl : sgl;
      const quote = dbl !== undefined ? '"' : "'";
      return `style=${quote}${rewriteCss(val, currentUrl)}${quote}`;
    }
  );

  if (/^<meta\b/i.test(tagHtml) && /http-equiv\s*=\s*["']?refresh["']?/i.test(tagHtml)) {
    out = out.replace(
      /\bcontent\s*=\s*(?:"([^"]*)"|'([^']*)')/gi,
      (_m, dbl, sgl) => {
        const val = dbl !== undefined ? dbl : sgl;
        const quote = dbl !== undefined ? '"' : "'";
        const updated = val.replace(/url\s*=\s*(.+)$/i, (_uMatch: string, ref: string) => {
          return `url=${toProxyPath(ref.trim(), currentUrl)}`;
        });
        return `content=${quote}${updated}${quote}`;
      }
    );
  }

  out = out.replace(/\btarget\s*=\s*["']?_(top|parent)["']?/gi, 'target="_self"');
  return out;
}

function rewriteHtml(html: string, currentUrl: URL): string {
  // Strip meta CSP, meta X-Frame-Options, and existing <base> tags
  let out = html
    .replace(/<meta[^>]+http-equiv\s*=\s*["']?(content-security-policy|x-frame-options)["']?[^>]*>/gi, '')
    .replace(/<base\b[^>]*>/gi, '');

  // Rewrite HTML tags & <style> blocks safely without corrupting <script> JSON/JS bodies
  out = out.replace(
    /(<script\b[^>]*>)([\s\S]*?)(<\/script>)|(<style\b[^>]*>)([\s\S]*?)(<\/style>)|(<[a-zA-Z][^>]*>)/gi,
    (
      full,
      scriptOpen,
      scriptBody,
      scriptClose,
      styleOpen,
      styleBody,
      styleClose,
      genericTag
    ) => {
      if (scriptOpen) {
        return `${rewriteTagAttributes(scriptOpen, currentUrl)}${scriptBody}${scriptClose}`;
      }
      if (styleOpen) {
        return `${rewriteTagAttributes(styleOpen, currentUrl)}${rewriteCss(styleBody, currentUrl)}${styleClose}`;
      }
      if (genericTag) {
        return rewriteTagAttributes(genericTag, currentUrl);
      }
      return full;
    }
  );

  const shim = buildInjectedClientScript(currentUrl);
  if (/<head\b[^>]*>/i.test(out)) {
    out = out.replace(/<head\b([^>]*)>/i, `<head$1>${shim}`);
  } else if (/<html\b[^>]*>/i.test(out)) {
    out = out.replace(/<html\b([^>]*)>/i, `<html$1><head>${shim}</head>`);
  } else {
    out = `${shim}${out}`;
  }

  return out;
}

function rewriteCss(css: string, currentUrl: URL): string {
  let out = css.replace(/url\(\s*(['"]?)([^'")]+)\1\s*\)/gi, (_match, quote, ref) => {
    const trimmed = ref.trim();
    if (!trimmed || trimmed.startsWith('data:') || trimmed.startsWith('#') || trimmed.startsWith('/api/p/')) {
      return `url(${quote}${ref}${quote})`;
    }
    if (trimmed.startsWith('/') || /^https?:\/\//i.test(trimmed) || trimmed.startsWith('//')) {
      return `url(${quote}${toProxyPath(trimmed, currentUrl)}${quote})`;
    }
    return `url(${quote}${ref}${quote})`;
  });

  out = out.replace(/@import\s+(['"])([^'"]+)\1/gi, (_match, quote, ref) => {
    const trimmed = ref.trim();
    if (!trimmed || trimmed.startsWith('/api/p/') || trimmed.startsWith('data:')) {
      return `@import ${quote}${ref}${quote}`;
    }
    return `@import ${quote}${toProxyPath(trimmed, currentUrl)}${quote}`;
  });

  return out;
}

function renderFriendlyProxyError(
  targetHref: string,
  reason: string,
  allowDirectSwitch = false
): string {
  const safeHref = targetHref
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
  const safeReason = reason
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');

  const directBtn = allowDirectSwitch
    ? `<button type="button" onclick="try{window.parent.postMessage({type:'webdock:try-direct'},window.location.origin)}catch(e){}" class="btn-secondary">Try Direct Mode</button>`
    : '';

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>Cannot Preview Page</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; background: #f8fafc; color: #0f172a; display: flex; align-items: center; justify-content: center; min-height: 100vh; margin: 0; padding: 24px; }
    .card { max-width: 420px; width: 100%; background: #ffffff; border: 1px solid #e2e8f0; border-radius: 16px; padding: 24px; text-align: center; box-shadow: 0 4px 16px rgba(15,23,42,0.06); }
    h1 { font-size: 16px; margin: 0 0 8px; }
    p { font-size: 13px; color: #475569; margin: 0 0 18px; line-height: 1.5; }
    .actions { display: flex; flex-wrap: wrap; gap: 8px; justify-content: center; }
    a, .btn-secondary { display: inline-flex; align-items: center; justify-content: center; font-size: 13px; font-weight: 600; padding: 10px 16px; border-radius: 10px; cursor: pointer; text-decoration: none; border: 0; }
    a { background: #2563eb; color: #ffffff; }
    a:hover { background: #1d4ed8; }
    .btn-secondary { background: #f1f5f9; color: #0f172a; }
    .btn-secondary:hover { background: #e2e8f0; }
  </style>
</head>
<body>
  <div class="card">
    <h1>Unable to load inside frame</h1>
    <p>${safeReason}</p>
    <div class="actions">
      ${directBtn}
      <a href="${safeHref}" target="_blank" rel="noopener noreferrer">Open Website in New Tab</a>
    </div>
  </div>
</body>
</html>`;
}

async function handleProxiedRequest(
  originToken: string,
  subPathAndQuery: string,
  req: Request,
  res: Response
): Promise<void> {
  const origin = decodeOrigin(originToken);
  if (!origin) {
    res.status(400).send('Invalid proxy origin.');
    return;
  }

  let targetUrl: URL;
  try {
    targetUrl = new URL(subPathAndQuery || '/', origin);
  } catch {
    res.status(400).send('Invalid target path.');
    return;
  }

  const sid = getOrCreateSessionId(req, res);
  const requestHost = typeof req.headers.host === 'string' ? req.headers.host : undefined;

  let currentUrl = targetUrl;
  let upstreamRes: globalThis.Response | null = null;
  let method = req.method.toUpperCase();
  const allowedMethods = new Set(['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE']);
  if (!allowedMethods.has(method)) {
    res.status(405).send('Method not allowed.');
    return;
  }

  try {
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      const check = await validateExternalUrl(currentUrl.href, requestHost);
      if (check.ok === false) {
        res.status(403).type('html').send(renderFriendlyProxyError(currentUrl.href, check.reason));
        return;
      }

      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

      const forwardHeaders: Record<string, string> = {
        'User-Agent': BROWSER_UA,
        Accept:
          typeof req.headers.accept === 'string'
            ? req.headers.accept
            : 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.9',
        Referer: currentUrl.origin + '/',
      };

      if (method !== 'GET' && method !== 'HEAD') {
        forwardHeaders.Origin = currentUrl.origin;
      }

      const cookieHeader = getUpstreamCookieHeader(sid, currentUrl);
      if (cookieHeader) {
        forwardHeaders.Cookie = cookieHeader;
      }

      if (
        (method === 'POST' || method === 'PUT' || method === 'PATCH') &&
        typeof req.headers['content-type'] === 'string'
      ) {
        forwardHeaders['Content-Type'] = req.headers['content-type'];
      }

      let bodyPayload: Buffer | undefined;
      if (method === 'POST' || method === 'PUT' || method === 'PATCH') {
        bodyPayload = Buffer.isBuffer(req.body) ? req.body : undefined;
      }

      try {
        upstreamRes = await fetch(currentUrl.href, {
          method,
          headers: forwardHeaders,
          body: bodyPayload ? new Uint8Array(bodyPayload) : undefined,
          redirect: 'manual',
          signal: controller.signal,
        });
      } finally {
        clearTimeout(timeout);
      }

      const setCookies =
        typeof upstreamRes.headers.getSetCookie === 'function'
          ? upstreamRes.headers.getSetCookie()
          : [];
      if (setCookies.length > 0) {
        storeUpstreamCookies(sid, currentUrl, setCookies);
      }

      if (
        upstreamRes.status >= 300 &&
        upstreamRes.status < 400 &&
        upstreamRes.headers.get('location')
      ) {
        const loc = upstreamRes.headers.get('location')!;
        const nextUrl = new URL(loc, currentUrl);
        const redirCheck = await validateExternalUrl(nextUrl.href, requestHost);
        if (redirCheck.ok === false) {
          res.status(403).type('html').send(renderFriendlyProxyError(nextUrl.href, redirCheck.reason));
          return;
        }
        if (nextUrl.origin !== currentUrl.origin && (method === 'GET' || method === 'HEAD')) {
          res.redirect(
            302,
            `/api/p/${encodeOrigin(nextUrl.origin)}${nextUrl.pathname}${nextUrl.search}${nextUrl.hash}`
          );
          return;
        }
        currentUrl = nextUrl;
        if (upstreamRes.status === 303) method = 'GET';
        continue;
      }

      break;
    }
  } catch (err) {
    const message =
      err instanceof Error && err.name === 'AbortError'
        ? 'The website took too long to respond.'
        : 'Could not reach this website right now.';
    res.status(502).type('html').send(renderFriendlyProxyError(currentUrl.href, message));
    return;
  }

  if (!upstreamRes) {
    res.status(502).type('html').send(renderFriendlyProxyError(currentUrl.href, 'No response received from website.'));
    return;
  }

  const contentType = upstreamRes.headers.get('content-type') || 'application/octet-stream';
  const lowerType = contentType.toLowerCase();

  res.status(upstreamRes.status);
  res.setHeader('Content-Type', contentType);
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Robots-Tag', 'noindex');

  if (method === 'HEAD') {
    res.end();
    return;
  }

  const arrayBuf = await upstreamRes.arrayBuffer();
  const isText =
    lowerType.includes('text/html') ||
    lowerType.includes('application/xhtml+xml') ||
    lowerType.includes('text/css');

  if (isText && arrayBuf.byteLength > MAX_TEXT_BYTES) {
    res.status(413).type('html').send(renderFriendlyProxyError(currentUrl.href, 'Page is too large to preview inside frame.'));
    return;
  }
  if (!isText && arrayBuf.byteLength > MAX_BINARY_BYTES) {
    res.status(413).send('Asset exceeds maximum preview size.');
    return;
  }

  const buf = Buffer.from(arrayBuf);

  if (lowerType.includes('text/html') || lowerType.includes('application/xhtml+xml')) {
    const htmlStr = buf.toString('utf8');
    if (
      (upstreamRes.status === 403 || upstreamRes.status === 503) &&
      (/__cf_chl_|cf-browser-verification|challenge-platform/i.test(htmlStr) ||
        (/Just a moment\.\.\./i.test(htmlStr) && /cloudflare/i.test(htmlStr)))
    ) {
      res
        .status(200)
        .type('html')
        .send(
          renderFriendlyProxyError(
            currentUrl.href,
            'This site requires an interactive browser verification check that cannot run inside the relay.',
            true
          )
        );
      return;
    }
    const rewritten = rewriteHtml(htmlStr, currentUrl);
    res.send(rewritten);
    return;
  }

  if (lowerType.includes('text/css')) {
    res.setHeader('Access-Control-Allow-Origin', '*');
    const rewritten = rewriteCss(buf.toString('utf8'), currentUrl);
    res.send(rewritten);
    return;
  }

  if (lowerType.includes('font') || lowerType.includes('woff')) {
    res.setHeader('Access-Control-Allow-Origin', '*');
  }

  res.send(buf);
}

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');

  const rawBodyParser = express.raw({ type: '*/*', limit: '1mb' });

  // Primary Frame Relay route: /api/p/:originToken/<path>
  app.use('/api/p/:originToken', rawBodyParser, (req: Request, res: Response) => {
    const token = Array.isArray(req.params.originToken)
      ? req.params.originToken[0]
      : req.params.originToken;
    void handleProxiedRequest(token, req.url, req, res);
  });

  // Referer fallback for dynamic root-relative assets/APIs
  app.use((req: Request, res: Response, next: NextFunction) => {
    const referer = typeof req.headers.referer === 'string' ? req.headers.referer : '';
    const refMatch = referer.match(/\/api\/p\/([A-Za-z0-9_-]+)/);
    if (!refMatch) {
      next();
      return;
    }

    const reqPath = req.path;
    if (
      reqPath === '/' ||
      reqPath.startsWith('/api/p/') ||
      reqPath.startsWith('/src/') ||
      reqPath.startsWith('/@') ||
      reqPath.startsWith('/node_modules/') ||
      reqPath === '/sw.js' ||
      reqPath === '/dev-sw.js' ||
      reqPath === '/manifest.webmanifest' ||
      reqPath === '/icon.svg' ||
      reqPath === '/apple-touch-icon.png' ||
      reqPath.startsWith('/workbox-') ||
      reqPath.startsWith('/pwa-')
    ) {
      next();
      return;
    }

    if (IS_PROD && reqPath.startsWith('/assets/')) {
      const localAsset = path.resolve(__dirname, 'dist', reqPath.slice(1));
      if (localAsset.startsWith(path.resolve(__dirname, 'dist') + path.sep) && fs.existsSync(localAsset)) {
        next();
        return;
      }
    }

    void handleProxiedRequest(refMatch[1], req.originalUrl, req, res);
  });

  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`WebDock server running on http://0.0.0.0:${PORT}`);
  });
}

void startServer();
