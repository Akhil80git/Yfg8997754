import { Buffer } from 'node:buffer';
import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import net from 'node:net';

const MAX_REDIRECTS = 6;
const FETCH_TIMEOUT_MS = process.env.VERCEL ? 8500 : 14000;
const MAX_TEXT_BYTES = 8 * 1024 * 1024;
const MAX_BINARY_BYTES = 25 * 1024 * 1024;
const MAX_SESSIONS = 200;
const MAX_COOKIES_PER_SESSION = 120;

const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

/** @type {Map<string, Map<string, any>>} */
const sessionCookieJars = new Map();

function parseWebDockCookies(cookieHeader) {
  const result = {};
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

function getOrCreateSessionId(req, res) {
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

  const forwardedProto = req.headers['x-forwarded-proto'];
  const isHttps =
    forwardedProto === 'https' ||
    (Array.isArray(forwardedProto) && forwardedProto.includes('https')) ||
    Boolean(req.socket && req.socket.encrypted);

  const cookieAttrs = isHttps
    ? `webdock_sid=${sid}; Path=/api/relay; HttpOnly; Secure; SameSite=None; Partitioned`
    : `webdock_sid=${sid}; Path=/api/relay; HttpOnly; SameSite=Lax`;
  res.setHeader('Set-Cookie', cookieAttrs);
  return sid;
}

function storeUpstreamCookies(sid, targetUrl, setCookieHeaders) {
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
    let expiresAt = null;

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

function getUpstreamCookieHeader(sid, targetUrl) {
  const jar = sessionCookieJars.get(sid);
  if (!jar || jar.size === 0) return '';

  const targetHost = targetUrl.hostname.toLowerCase();
  const targetPath = targetUrl.pathname || '/';
  const isHttps = targetUrl.protocol === 'https:';
  const now = Date.now();
  const matched = [];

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

function isPrivateIpv4(ip) {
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

function isPrivateIp(ip) {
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

async function validateExternalUrl(rawUrl, requestHost) {
  let parsed;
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

function toRelayUrl(rawRef, currentUrl) {
  const trimmed = rawRef.trim();
  if (
    !trimmed ||
    trimmed.startsWith('#') ||
    trimmed.startsWith('/api/relay') ||
    /^(javascript|data|vbscript|mailto|tel|blob|about):/i.test(trimmed)
  ) {
    return rawRef;
  }

  try {
    const resolved = new URL(trimmed, currentUrl);
    if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') {
      return rawRef;
    }
    return `/api/relay?u=${encodeURIComponent(resolved.href)}`;
  } catch {
    return rawRef;
  }
}

function rewriteSrcset(srcset, currentUrl) {
  return srcset
    .split(',')
    .map((entry) => {
      const parts = entry.trim().split(/\s+/);
      if (!parts[0]) return entry;
      const proxied = toRelayUrl(parts[0], currentUrl);
      return parts.length > 1 ? `${proxied} ${parts.slice(1).join(' ')}` : proxied;
    })
    .join(', ');
}

function buildInjectedClientScript(targetUrl) {
  const originJson = JSON.stringify(targetUrl.origin);
  const hrefJson = JSON.stringify(targetUrl.href);
  const realPathJson = JSON.stringify(targetUrl.pathname + targetUrl.search + targetUrl.hash);

  return `<script data-webdock="shim">
(function(){
  var TARGET_ORIGIN = ${originJson};
  var TARGET_HREF = ${hrefJson};
  var REAL_PATH = ${realPathJson};
  var APP_ORIGIN = window.location.origin;

  function currentVirtualHref(){
    var p = window.location.pathname || "/";
    if (p === "/api/relay") {
      try {
        var sp = new URLSearchParams(window.location.search);
        var u = sp.get("u");
        if (u) return u;
      } catch (e) {}
      return TARGET_HREF;
    }
    return TARGET_ORIGIN + p + window.location.search + window.location.hash;
  }

  function proxyUrl(input){
    if (input === null || input === undefined) return input;
    var str = typeof input === "string" ? input : String(input);
    var trimmed = str.trim();
    if (!trimmed || trimmed.charAt(0) === "#" || trimmed.indexOf("/api/relay") === 0 || /^(data|blob|javascript|mailto|tel|about):/i.test(trimmed)) {
      return str;
    }
    if (trimmed.indexOf(APP_ORIGIN + "/api/relay") === 0) {
      return str;
    }
    try {
      var resolved;
      if (/^https?:\\/\\//i.test(trimmed) || trimmed.indexOf("//") === 0) {
        resolved = new URL(trimmed, TARGET_HREF);
      } else {
        resolved = new URL(trimmed, currentVirtualHref());
      }
      if (resolved.origin === APP_ORIGIN) {
        if (resolved.pathname === "/api/relay") return str;
        resolved = new URL(resolved.pathname + resolved.search + resolved.hash, TARGET_ORIGIN);
      }
      if (resolved.protocol !== "http:" && resolved.protocol !== "https:") {
        return str;
      }
      return "/api/relay?u=" + encodeURIComponent(resolved.href);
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
  var inHistoryCall = false;

  try {
    if (window.location.pathname === "/api/relay" && origReplace) {
      inHistoryCall = true;
      try {
        origReplace.call(history, history.state, "", REAL_PATH || "/");
      } finally {
        inHistoryCall = false;
      }
    }
  } catch (e) {}
  notifyParent(TARGET_HREF);

  try {
    if (typeof navigator !== "undefined" && navigator.serviceWorker) {
      Object.defineProperty(navigator, "serviceWorker", {
        configurable: true,
        get: function(){
          return {
            controller: null,
            ready: new Promise(function(){}),
            register: function(){ return Promise.reject(new Error("ServiceWorker disabled in WebDock frame")); },
            getRegistration: function(){ return Promise.resolve(undefined); },
            getRegistrations: function(){ return Promise.resolve([]); },
            addEventListener: function(){},
            removeEventListener: function(){},
            startMessages: function(){}
          };
        }
      });
    }
  } catch (e) {}

  function toCleanHistoryPath(url){
    if (!url || typeof url !== "string") return url;
    try {
      var u = new URL(url, currentVirtualHref());
      if (u.pathname === "/api/relay") {
        var realU = u.searchParams.get("u");
        if (realU) {
          var ru = new URL(realU);
          return ru.pathname + ru.search + ru.hash;
        }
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
    inHistoryCall = true;
    try {
      var res = origPush.call(this, state, title, clean);
      notifyParent(currentVirtualHref());
      return res;
    } finally {
      inHistoryCall = false;
    }
  };
  history.replaceState = function(state, title, url){
    var clean = toCleanHistoryPath(url);
    inHistoryCall = true;
    try {
      var res = origReplace.call(this, state, title, clean);
      notifyParent(currentVirtualHref());
      return res;
    } finally {
      inHistoryCall = false;
    }
  };

  try {
    if (typeof window.navigation !== "undefined" && window.navigation && window.navigation.addEventListener) {
      window.navigation.addEventListener("navigate", function(ev){
        try {
          if (inHistoryCall || !ev || !ev.destination || !ev.destination.url) return;
          if (ev.navigationType === "reload" || ev.hashChange || ev.downloadRequest) return;
          var dest = new URL(ev.destination.url);
          if (dest.origin === APP_ORIGIN && dest.pathname !== "/api/relay") {
            var proxiedDest = proxyUrl(dest.pathname + dest.search + dest.hash);
            if (proxiedDest && proxiedDest.indexOf("/api/relay") === 0 && ev.cancelable) {
              ev.preventDefault();
              window.location.replace(proxiedDest);
            }
          }
        } catch (err) {}
      });
    }
  } catch (e) {}

  var origFetch = window.fetch;
  if (origFetch) {
    window.fetch = function(resource, init){
      try {
        if (typeof resource === "string") {
          resource = proxyUrl(resource);
        } else if (typeof URL !== "undefined" && resource instanceof URL) {
          resource = proxyUrl(resource.href);
        } else if (resource && typeof Request !== "undefined" && resource instanceof Request) {
          var nextUrl = proxyUrl(resource.url);
          if (nextUrl !== resource.url) {
            var reqInit = {
              method: resource.method,
              headers: resource.headers,
              credentials: resource.credentials,
              cache: resource.cache,
              redirect: resource.redirect,
              referrer: resource.referrer,
              referrerPolicy: resource.referrerPolicy,
            };
            if (resource.mode && resource.mode !== "navigate") {
              reqInit.mode = resource.mode;
            }
            if (resource.method !== "GET" && resource.method !== "HEAD" && !resource.bodyUsed) {
              reqInit.body = resource.clone().body;
            }
            resource = new Request(nextUrl, reqInit);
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
    } else if (typeof URL !== "undefined" && url instanceof URL) {
      args[1] = proxyUrl(url.href);
    }
    return origXhrOpen.apply(this, args);
  };

  if (navigator.sendBeacon) {
    var origBeacon = navigator.sendBeacon.bind(navigator);
    navigator.sendBeacon = function(url, data){
      return origBeacon(typeof url === "string" ? proxyUrl(url) : url, data);
    };
  }

  var URL_ATTRS = { src: 1, href: 1, action: 1, poster: 1, "data-src": 1 };
  var origSetAttr = Element.prototype.setAttribute;
  Element.prototype.setAttribute = function(name, value){
    var lower = String(name).toLowerCase();
    if (lower === "integrity" || lower === "crossorigin") {
      return;
    }
    if (URL_ATTRS[lower] && typeof value === "string") {
      if (!(this.tagName === "A" && value.trim().charAt(0) === "#")) {
        value = proxyUrl(value);
      }
    }
    if (lower === "target" && (value === "_top" || value === "_parent")) {
      value = "_self";
    }
    return origSetAttr.call(this, name, value);
  };

  function rewriteHtmlFragment(val){
    if (
      typeof val === "string" &&
      /<(img|script|link|iframe|source|video|audio|a|form)\\b/i.test(val)
    ) {
      return val.replace(/\\b(src|href|action|poster|data-src)\\s*=\\s*(?:"([^"]*)"|'([^']*)')/gi, function(m, attr, dbl, sgl){
        var raw = dbl !== undefined ? dbl : sgl;
        var q = dbl !== undefined ? '"' : "'";
        if (!raw || raw.trim().charAt(0) === "#" || raw.indexOf("/api/relay") === 0) return m;
        return attr + "=" + q + proxyUrl(raw) + q;
      });
    }
    return val;
  }

  try {
    var origInnerDesc = Object.getOwnPropertyDescriptor(Element.prototype, "innerHTML");
    if (origInnerDesc && origInnerDesc.set && origInnerDesc.get) {
      Object.defineProperty(Element.prototype, "innerHTML", {
        configurable: true,
        enumerable: origInnerDesc.enumerable,
        get: function(){ return origInnerDesc.get.call(this); },
        set: function(val){
          if (this.tagName !== "SCRIPT" && this.tagName !== "STYLE") {
            val = rewriteHtmlFragment(val);
          }
          return origInnerDesc.set.call(this, val);
        }
      });
    }
    var origInsertAdj = Element.prototype.insertAdjacentHTML;
    if (origInsertAdj) {
      Element.prototype.insertAdjacentHTML = function(position, html){
        return origInsertAdj.call(this, position, rewriteHtmlFragment(html));
      };
    }
  } catch (e) {}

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
            if (!(Ctor === HTMLAnchorElement && str.trim().charAt(0) === "#")) {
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
    if (!href || href.charAt(0) === "#" || /^(javascript|mailto|tel):/i.test(href)) return;
    if (el.getAttribute("target") === "_top" || el.getAttribute("target") === "_parent") {
      origSetAttr.call(el, "target", "_self");
    }
    if (href.indexOf("/api/relay") !== 0) {
      var rewritten = proxyUrl(href);
      if (rewritten !== href) {
        origSetAttr.call(el, "href", rewritten);
      }
    }
  }, true);

  document.addEventListener("submit", function(e){
    var form = e.target;
    if (!form || form.tagName !== "FORM" || !form.getAttribute) return;
    var method = (form.getAttribute("method") || "GET").toUpperCase();
    var rawAction = form.getAttribute("action") || currentVirtualHref();
    var realAction = rawAction;
    if (rawAction.indexOf("/api/relay") === 0) {
      try {
        var parsedAction = new URL(rawAction, APP_ORIGIN);
        realAction = parsedAction.searchParams.get("u") || currentVirtualHref();
      } catch (err) {
        realAction = currentVirtualHref();
      }
    } else {
      try {
        realAction = new URL(rawAction, currentVirtualHref()).href;
      } catch (err) {
        realAction = currentVirtualHref();
      }
    }
    if (method === "GET") {
      e.preventDefault();
      try {
        var targetUrl = new URL(realAction);
        var fd = new FormData(form);
        fd.forEach(function(val, key){
          if (typeof val === "string") targetUrl.searchParams.append(key, val);
        });
        window.location.href = "/api/relay?u=" + encodeURIComponent(targetUrl.href);
      } catch (err) {}
    } else {
      origSetAttr.call(form, "action", "/api/relay?u=" + encodeURIComponent(realAction));
    }
  }, true);
})();
</script>`;
}

function rewriteTagAttributes(tagHtml, currentUrl) {
  const isScriptOrLink = /^<(script|link)\b/i.test(tagHtml);
  let out = tagHtml;

  if (isScriptOrLink) {
    out = out
      .replace(/\s+integrity\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
      .replace(/\s+crossorigin(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?/gi, '');
  }

  out = out.replace(
    /\b(src|href|action|poster|data-src)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/gi,
    (_match, attr, dbl, sgl, unq) => {
      const val = dbl !== undefined ? dbl : sgl !== undefined ? sgl : unq;
      const quote = sgl !== undefined ? "'" : '"';
      const next = toRelayUrl(val, currentUrl);
      return `${attr}=${quote}${next}${quote}`;
    }
  );

  out = out.replace(
    /\b(srcset|imagesrcset|data-srcset)\s*=\s*(?:"([^"]*)"|'([^']*)')/gi,
    (_match, attr, dbl, sgl) => {
      const val = dbl !== undefined ? dbl : sgl;
      const quote = dbl !== undefined ? '"' : "'";
      return `${attr}=${quote}${rewriteSrcset(val, currentUrl)}${quote}`;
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
        const updated = val.replace(/url\s*=\s*(.+)$/i, (_uMatch, ref) => {
          return `url=${toRelayUrl(ref.trim(), currentUrl)}`;
        });
        return `content=${quote}${updated}${quote}`;
      }
    );
  }

  out = out.replace(/\btarget\s*=\s*["']?_(top|parent)["']?/gi, 'target="_self"');
  return out;
}

function rewriteHtml(html, currentUrl) {
  let out = html
    .replace(/<meta[^>]+http-equiv\s*=\s*["']?(content-security-policy|x-frame-options)["']?[^>]*>/gi, '')
    .replace(/<base\b[^>]*>/gi, '');

  out = out.replace(
    /(<script\b(?:[^"'>]|"[^"]*"|'[^']*')*>)([\s\S]*?)(<\/script>)|(<style\b(?:[^"'>]|"[^"]*"|'[^']*')*>)([\s\S]*?)(<\/style>)|(<[a-zA-Z](?:[^"'>]|"[^"]*"|'[^']*')*>)/gi,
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
        const nextOpen = rewriteTagAttributes(scriptOpen, currentUrl);
        const isModule = /\btype\s*=\s*["']?module["']?/i.test(scriptOpen);
        const nextBody = isModule ? rewriteJsModuleImports(scriptBody, currentUrl) : scriptBody;
        return `${nextOpen}${nextBody}${scriptClose}`;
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

function rewriteCss(css, currentUrl) {
  let out = css.replace(/url\(\s*(['"]?)([^'")]+)\1\s*\)/gi, (_match, quote, ref) => {
    const trimmed = ref.trim();
    if (
      !trimmed ||
      trimmed.startsWith('data:') ||
      trimmed.startsWith('blob:') ||
      trimmed.startsWith('#') ||
      trimmed.startsWith('/api/relay')
    ) {
      return `url(${quote}${ref}${quote})`;
    }
    return `url(${quote}${toRelayUrl(trimmed, currentUrl)}${quote})`;
  });

  out = out.replace(/@import\s+(['"])([^'"]+)\1/gi, (_match, quote, ref) => {
    const trimmed = ref.trim();
    if (!trimmed || trimmed.startsWith('/api/relay') || trimmed.startsWith('data:')) {
      return `@import ${quote}${ref}${quote}`;
    }
    return `@import ${quote}${toRelayUrl(trimmed, currentUrl)}${quote}`;
  });

  return out;
}

function rewriteJsModuleImports(js, currentUrl) {
  // Rewrite static & dynamic ES module relative/root imports so Vite/Next/Astro/SPA chunks resolve via relay
  let out = js.replace(
    /(^|[;\n\r{}])(\s*(?:import|export)\b[^;\n\r]*?\bfrom\s*)(['"])((?:\.{1,2}\/|\/)[^'"]+)\3/g,
    (_m, sep, prefix, quote, spec) => `${sep}${prefix}${quote}${toRelayUrl(spec, currentUrl)}${quote}`
  );
  out = out.replace(
    /(^|[;\n\r{}])(\s*import\s*)(['"])((?:\.{1,2}\/|\/)[^'"]+)\3/g,
    (_m, sep, prefix, quote, spec) => `${sep}${prefix}${quote}${toRelayUrl(spec, currentUrl)}${quote}`
  );
  out = out.replace(
    /(\bimport\s*\(\s*)(['"])((?:\.{1,2}\/|\/)[^'"]+)\2(\s*\))/g,
    (_m, prefix, quote, spec, suffix) => `${prefix}${quote}${toRelayUrl(spec, currentUrl)}${quote}${suffix}`
  );
  return out;
}

function renderFriendlyProxyError(targetHref, reason, allowDirectSwitch = false) {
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

function sendHtml(res, statusCode, html) {
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.end(html);
}

export async function handleRelayByUrl(targetRawUrl, req, res, rawBody) {
  let targetUrl;
  try {
    targetUrl = new URL(targetRawUrl);
  } catch {
    res.statusCode = 400;
    res.end('Invalid target URL.');
    return;
  }

  const sid = getOrCreateSessionId(req, res);
  const requestHost = typeof req.headers.host === 'string' ? req.headers.host : undefined;

  let currentUrl = targetUrl;
  let upstreamRes = null;
  let method = (req.method || 'GET').toUpperCase();
  const allowedMethods = new Set(['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE']);
  if (!allowedMethods.has(method)) {
    res.statusCode = 405;
    res.end('Method not allowed.');
    return;
  }

  try {
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      const check = await validateExternalUrl(currentUrl.href, requestHost);
      if (check.ok === false) {
        sendHtml(res, 403, renderFriendlyProxyError(currentUrl.href, check.reason));
        return;
      }

      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

      const forwardHeaders = {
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

      const bodyPayload =
        method === 'POST' || method === 'PUT' || method === 'PATCH' ? rawBody : undefined;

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
        const loc = upstreamRes.headers.get('location');
        const nextUrl = new URL(loc, currentUrl);
        const redirCheck = await validateExternalUrl(nextUrl.href, requestHost);
        if (redirCheck.ok === false) {
          sendHtml(res, 403, renderFriendlyProxyError(nextUrl.href, redirCheck.reason));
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
    sendHtml(res, 502, renderFriendlyProxyError(currentUrl.href, message));
    return;
  }

  if (!upstreamRes) {
    sendHtml(res, 502, renderFriendlyProxyError(currentUrl.href, 'No response received from website.'));
    return;
  }

  const contentType = upstreamRes.headers.get('content-type') || 'application/octet-stream';
  const lowerType = contentType.toLowerCase();

  res.statusCode = upstreamRes.status;
  res.setHeader('Content-Type', contentType);
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Robots-Tag', 'noindex');

  if (
    method === 'HEAD' ||
    upstreamRes.status === 204 ||
    upstreamRes.status === 205 ||
    upstreamRes.status === 304
  ) {
    res.end();
    return;
  }

  const arrayBuf = await upstreamRes.arrayBuffer();
  const isText =
    lowerType.includes('text/html') ||
    lowerType.includes('application/xhtml+xml') ||
    lowerType.includes('text/css') ||
    lowerType.includes('javascript');

  if (isText && arrayBuf.byteLength > MAX_TEXT_BYTES) {
    sendHtml(res, 413, renderFriendlyProxyError(currentUrl.href, 'Page is too large to preview inside frame.'));
    return;
  }
  if (!isText && arrayBuf.byteLength > MAX_BINARY_BYTES) {
    res.statusCode = 413;
    res.end('Asset exceeds maximum preview size.');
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
      sendHtml(
        res,
        200,
        renderFriendlyProxyError(
          currentUrl.href,
          'This site requires an interactive browser verification check that cannot run inside the relay.',
          true
        )
      );
      return;
    }
    const rewritten = rewriteHtml(htmlStr, currentUrl);
    res.end(rewritten);
    return;
  }

  if (lowerType.includes('text/css')) {
    res.setHeader('Access-Control-Allow-Origin', '*');
    const rewritten = rewriteCss(buf.toString('utf8'), currentUrl);
    res.end(rewritten);
    return;
  }

  if (lowerType.includes('javascript')) {
    res.setHeader('Access-Control-Allow-Origin', '*');
    const rewritten = rewriteJsModuleImports(buf.toString('utf8'), currentUrl);
    res.end(rewritten);
    return;
  }

  if (lowerType.includes('font') || lowerType.includes('woff')) {
    res.setHeader('Access-Control-Allow-Origin', '*');
  }

  res.end(buf);
}
