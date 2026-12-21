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
const MOBILE_UA =
  'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';

/** @type {Map<string, Map<string, any>>} */
const sessionCookieJars = new Map();

const MAX_JAR_COOKIE_BYTES = 3400;

function isHttpsRequest(req) {
  const forwardedProto = req.headers['x-forwarded-proto'];
  return (
    forwardedProto === 'https' ||
    (Array.isArray(forwardedProto) && forwardedProto.includes('https')) ||
    Boolean(req.socket && req.socket.encrypted)
  );
}

function buildCookieString(name, value, isHttps) {
  return isHttps
    ? `${name}=${value}; Path=/api/relay; HttpOnly; Secure; SameSite=None; Partitioned`
    : `${name}=${value}; Path=/api/relay; HttpOnly; SameSite=Lax`;
}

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

function hydrateJarFromBrowserCookie(jar, encodedJar) {
  if (!encodedJar) return;
  try {
    const rawJson = Buffer.from(encodedJar, 'base64url').toString('utf8');
    const items = JSON.parse(rawJson);
    if (!Array.isArray(items)) return;
    const now = Date.now();
    for (const item of items) {
      if (!Array.isArray(item) || item.length < 7) continue;
      const [domain, cookiePath, name, value, hostOnly, secure, expiresAt, httpOnly] = item;
      if (!domain || !name) continue;
      if (expiresAt !== null && expiresAt <= now) continue;
      const storageKey = `${domain}|${cookiePath || '/'}|${name}`;
      if (!jar.has(storageKey)) {
        jar.set(storageKey, {
          name: String(name),
          value: String(value ?? ''),
          domain: String(domain),
          hostOnly: Boolean(hostOnly),
          path: String(cookiePath || '/'),
          secure: Boolean(secure),
          httpOnly: Boolean(httpOnly),
          expiresAt: typeof expiresAt === 'number' ? expiresAt : null,
        });
      }
    }
  } catch {
    // Ignore malformed browser cookie jar
  }
}

function serializeJarForCookie(jar) {
  if (!jar || jar.size === 0) return '';
  const now = Date.now();
  const entries = [];
  for (const entry of jar.values()) {
    if (entry.expiresAt !== null && entry.expiresAt <= now) continue;
    entries.push([
      entry.domain,
      entry.path,
      entry.name,
      entry.value,
      entry.hostOnly ? 1 : 0,
      entry.secure ? 1 : 0,
      entry.expiresAt,
      entry.httpOnly ? 1 : 0,
    ]);
  }
  // Keep newest entries within browser 4KB cookie budget
  while (entries.length > 0) {
    const encoded = Buffer.from(JSON.stringify(entries), 'utf8').toString('base64url');
    if (encoded.length <= MAX_JAR_COOKIE_BYTES) {
      return encoded;
    }
    entries.shift();
  }
  return '';
}

function getOrCreateSession(req) {
  const cookies = parseWebDockCookies(req.headers.cookie);
  const existing = cookies.webdock_sid;
  let sid = existing && /^[a-f0-9]{32,64}$/.test(existing) ? existing : '';
  const isNewSid = !sid;

  if (!sid) {
    sid = crypto.randomBytes(24).toString('hex');
  }

  let jar = sessionCookieJars.get(sid);
  if (!jar) {
    if (sessionCookieJars.size >= MAX_SESSIONS) {
      const oldestKey = sessionCookieJars.keys().next().value;
      if (oldestKey) sessionCookieJars.delete(oldestKey);
    }
    jar = new Map();
    sessionCookieJars.set(sid, jar);
  }

  if (cookies.webdock_jar) {
    hydrateJarFromBrowserCookie(jar, cookies.webdock_jar);
  }

  return { sid, isNewSid, jar };
}

function storeUpstreamCookies(jar, targetUrl, setCookieHeaders) {
  if (!jar || !setCookieHeaders.length) return false;

  const targetHost = targetUrl.hostname.toLowerCase();
  const now = Date.now();
  let changed = false;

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
    let httpOnly = false;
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
      } else if (attrName === 'httponly') {
        httpOnly = true;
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
      if (jar.delete(storageKey)) changed = true;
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
      httpOnly,
      expiresAt,
    });
    changed = true;
  }

  return changed;
}

function getMatchedUpstreamCookies(jar, targetUrl, includeHttpOnly = true) {
  if (!jar || jar.size === 0) return [];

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
    if (!includeHttpOnly && entry.httpOnly) continue;
    if (entry.secure && !isHttps) continue;
    const domainMatch = entry.hostOnly
      ? targetHost === entry.domain
      : targetHost === entry.domain || targetHost.endsWith('.' + entry.domain);
    if (!domainMatch) continue;
    if (!targetPath.startsWith(entry.path)) continue;
    matched.push(entry);
  }

  return matched;
}

function getUpstreamCookieHeader(jar, targetUrl, extraClientCookies = '') {
  const matched = getMatchedUpstreamCookies(jar, targetUrl, true);
  const map = new Map();
  for (const entry of matched) {
    map.set(entry.name, entry.value);
  }
  if (extraClientCookies) {
    for (const part of extraClientCookies.split(';')) {
      const idx = part.indexOf('=');
      if (idx <= 0) continue;
      const k = part.slice(0, idx).trim();
      const v = part.slice(idx + 1).trim();
      if (k) map.set(k, v);
    }
  }
  return Array.from(map.entries())
    .map(([k, v]) => `${k}=${v}`)
    .join('; ');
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

export async function validateExternalUrl(rawUrl, requestHost) {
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

function decodeHtmlEntities(str) {
  if (!str || !str.includes('&')) return str;
  return str
    .replace(/&amp;/gi, '&')
    .replace(/&#38;/g, '&')
    .replace(/&#x26;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#34;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#x27;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>');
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
  return decodeHtmlEntities(srcset)
    .split(',')
    .map((entry) => {
      const parts = entry.trim().split(/\s+/);
      if (!parts[0]) return entry;
      const proxied = toRelayUrl(parts[0], currentUrl);
      return parts.length > 1 ? `${proxied} ${parts.slice(1).join(' ')}` : proxied;
    })
    .join(', ');
}

function buildInjectedClientScript(targetUrl, initialJsCookies = []) {
  const originJson = JSON.stringify(targetUrl.origin);
  const hrefJson = JSON.stringify(targetUrl.href);
  const realPathJson = JSON.stringify(targetUrl.pathname + targetUrl.search + targetUrl.hash);
  const cookiesJson = JSON.stringify(initialJsCookies);

  return `<script data-webdock="shim">
(function(){
  var TARGET_ORIGIN = ${originJson};
  var TARGET_HREF = ${hrefJson};
  var REAL_PATH = ${realPathJson};
  var INITIAL_COOKIES = ${cookiesJson};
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

  function cleanText(raw, maxLen){
    if (!raw) return "";
    return String(raw).replace(/\\s+/g, " ").trim().slice(0, maxLen);
  }

  function isTransparentColor(c){
    return !c || c === "transparent" || c === "rgba(0, 0, 0, 0)";
  }

  function captureViewSnapshot(){
    var y = Math.round(window.scrollY || window.pageYOffset || 0);
    var docEl = document.documentElement;
    var body = document.body;
    var maxScroll = Math.max(0, Math.max((body && body.scrollHeight) || 0, (docEl && docEl.scrollHeight) || 0) - window.innerHeight);
    var scrollPct = maxScroll > 0 ? Math.min(100, Math.max(0, Math.round((y / maxScroll) * 100))) : 0;

    var bg = "";
    var fg = "";
    try {
      if (body) {
        var bStyle = window.getComputedStyle(body);
        bg = bStyle.backgroundColor || "";
        fg = bStyle.color || "";
      }
      if (isTransparentColor(bg) && docEl) {
        var dStyle = window.getComputedStyle(docEl);
        bg = dStyle.backgroundColor || "";
        if (!fg) fg = dStyle.color || "";
      }
    } catch (e) {}

    var heading = "";
    var snippetParts = [];
    try {
      var vh = window.innerHeight || 700;
      var heads = document.querySelectorAll("h1, h2, h3");
      for (var i = 0; i < heads.length && i < 60; i++) {
        var h = heads[i];
        var r = h.getBoundingClientRect();
        if (r.height > 0 && r.bottom > 0 && r.top < vh * 0.8) {
          var t = cleanText(h.innerText || h.textContent, 110);
          if (t.length >= 2) { heading = t; break; }
        }
      }
      if (!heading) {
        var firstH = document.querySelector("h1, h2");
        if (firstH) heading = cleanText(firstH.innerText || firstH.textContent, 110);
      }

      var blocks = document.querySelectorAll("main p, article p, p, li, pre");
      var totalLen = 0;
      for (var j = 0; j < blocks.length && j < 120 && totalLen < 260; j++) {
        var el = blocks[j];
        var br = el.getBoundingClientRect();
        if (br.height < 8 || br.bottom < 0 || br.top > vh) continue;
        var bt = cleanText(el.innerText || el.textContent, 160);
        if (bt.length < 18) continue;
        if (bt === heading) continue;
        snippetParts.push(bt);
        totalLen += bt.length;
        if (snippetParts.length >= 3) break;
      }
    } catch (e) {}

    return {
      scrollY: y,
      scrollPct: scrollPct,
      pageTitle: cleanText(document.title, 120),
      previewHeading: heading,
      previewSnippet: snippetParts.join(" ").slice(0, 260),
      previewBg: isTransparentColor(bg) ? "" : bg,
      previewText: isTransparentColor(fg) ? "" : fg
    };
  }

  function notifyParent(urlStr){
    try {
      var snap = captureViewSnapshot();
      window.parent.postMessage({
        type: "webdock:location",
        url: urlStr,
        origin: TARGET_ORIGIN,
        scrollY: snap.scrollY,
        scrollPct: snap.scrollPct,
        pageTitle: snap.pageTitle,
        previewHeading: snap.previewHeading,
        previewSnippet: snap.previewSnippet,
        previewBg: snap.previewBg,
        previewText: snap.previewText
      }, APP_ORIGIN);
    } catch (e) {}
  }

  var scrollTimer = null;
  function sendScrollSnapshot(){
    try {
      var snap = captureViewSnapshot();
      window.parent.postMessage({
        type: "webdock:scroll",
        url: currentVirtualHref(),
        origin: TARGET_ORIGIN,
        scrollY: snap.scrollY,
        scrollPct: snap.scrollPct,
        pageTitle: snap.pageTitle,
        previewHeading: snap.previewHeading,
        previewSnippet: snap.previewSnippet,
        previewBg: snap.previewBg,
        previewText: snap.previewText
      }, APP_ORIGIN);
    } catch (e) {}
  }

  window.addEventListener("load", function(){
    setTimeout(sendScrollSnapshot, 250);
  });

  window.addEventListener("scroll", function(){
    if (scrollTimer) return;
    scrollTimer = setTimeout(function(){
      scrollTimer = null;
      sendScrollSnapshot();
    }, 250);
  }, { passive: true });
  window.addEventListener("pagehide", sendScrollSnapshot);

  // Press-and-hold (touch ~380ms) inside Relay opens WebDock's Recent Apps switcher
  // before Android Chrome's native Copy/Share/Select-all popup triggers (~400-500ms).
  var lpTimer = null;
  var lpUnlockTimer = null;
  var lpStartAt = 0;
  var lpX = 0;
  var lpY = 0;
  var lpScrollY = 0;
  var lpScrollParent = null;
  var lpScrollParentTop = 0;
  var lpTarget = null;
  var lpFired = false;
  var lpSuppressUntil = 0;
  var lpStyleReady = false;
  var LP_HOLD_MS = 380;
  var LP_MOVE_PX = 18;
  var LP_EDGE_PX = 36;

  function ensureLpStyle(){
    if (lpStyleReady) return;
    try {
      var parent = document.head || document.documentElement;
      if (!parent) return;
      if (!document.querySelector('style[data-webdock="lp-style"]')) {
        var st = document.createElement("style");
        st.setAttribute("data-webdock", "lp-style");
        st.textContent = "html.wd-lp-lock{ -webkit-user-select:none !important; user-select:none !important; -webkit-touch-callout:none !important; }";
        parent.appendChild(st);
      }
      lpStyleReady = true;
    } catch (e) {}
  }
  function setLpLock(on){
    try {
      if (on) {
        ensureLpStyle();
        if (lpUnlockTimer) { clearTimeout(lpUnlockTimer); lpUnlockTimer = null; }
        document.documentElement.classList.add("wd-lp-lock");
      } else {
        document.documentElement.classList.remove("wd-lp-lock");
      }
    } catch (e) {}
  }
  function clearSelectionNow(){
    try {
      var sel = window.getSelection && window.getSelection();
      if (sel && sel.removeAllRanges) sel.removeAllRanges();
    } catch (e) {}
  }
  function findScrollAncestor(el){
    var node = el;
    while (node && node !== document.body && node !== document.documentElement) {
      try {
        var cs = window.getComputedStyle(node);
        if (
          cs &&
          (/(auto|scroll)/i.test(cs.overflowY || "") || /(auto|scroll)/i.test(cs.overflowX || "")) &&
          (node.scrollHeight > node.clientHeight + 2 || node.scrollWidth > node.clientWidth + 2)
        ) {
          return node;
        }
      } catch (e) {}
      node = node.parentElement;
    }
    return null;
  }
  function isEdgeTouch(x){
    var w = window.innerWidth || (document.documentElement && document.documentElement.clientWidth) || 400;
    return x <= LP_EDGE_PX || x >= w - LP_EDGE_PX;
  }
  function clearLp(unlockNow){
    if (lpTimer) { clearTimeout(lpTimer); lpTimer = null; }
    lpTarget = null;
    lpScrollParent = null;
    if (unlockNow && !lpFired) {
      setLpLock(false);
    } else if (lpFired) {
      if (lpUnlockTimer) clearTimeout(lpUnlockTimer);
      lpUnlockTimer = setTimeout(function(){
        lpUnlockTimer = null;
        lpFired = false;
        setLpLock(false);
      }, 450);
    }
  }
  function isEditableEl(el){
    if (!el || !el.closest) return false;
    return Boolean(el.closest('input, textarea, select, [contenteditable="true"], [contenteditable=""]'));
  }
  function findWebDockHost(){
    var win = window;
    for (var depth = 0; depth < 6; depth++) {
      if (!win.parent || win.parent === win) break;
      try {
        if (win.parent.location.origin === APP_ORIGIN) {
          win = win.parent;
          continue;
        }
      } catch (e) {
        break;
      }
      break;
    }
    return win === window ? window.parent : win;
  }
  function triggerWebDockRecents(){
    var called = false;
    var win = window;
    for (var depth = 0; depth < 6; depth++) {
      if (!win.parent || win.parent === win) break;
      var p = win.parent;
      try {
        if (typeof p.__webdockOpenRecents === "function") {
          p.__webdockOpenRecents();
          called = true;
          break;
        }
      } catch (e) {
        break;
      }
      win = p;
    }
    if (!called) {
      try {
        var destWin = findWebDockHost();
        if (destWin && destWin !== window) {
          destWin.postMessage({ type: "webdock:open-recents" }, APP_ORIGIN);
        }
      } catch (e) {}
      try {
        if (window.parent && window.parent !== window) {
          window.parent.postMessage({ type: "webdock:open-recents" }, APP_ORIGIN);
        }
      } catch (e) {}
    }
  }
  function startLp(x, y, target){
    if (isEditableEl(target)) return;
    var now = Date.now();
    // Deduplicate touchstart + pointerdown firing for the same single touch
    if (lpTimer && now - lpStartAt < 100) return;
    if (lpTimer) { clearTimeout(lpTimer); lpTimer = null; }
    lpStartAt = now;
    lpX = x;
    lpY = y;
    lpScrollY = window.scrollY || window.pageYOffset || 0;
    lpTarget = target || null;
    lpScrollParent = findScrollAncestor(target);
    lpScrollParentTop = lpScrollParent ? lpScrollParent.scrollTop : 0;
    lpFired = false;
    setLpLock(true);
    lpTimer = setTimeout(function(){
      lpTimer = null;
      lpFired = true;
      lpSuppressUntil = Date.now() + 1200;
      clearSelectionNow();
      try {
        if (navigator.vibrate) navigator.vibrate(22);
      } catch (e) {}
      triggerWebDockRecents();
    }, LP_HOLD_MS);
  }
  function moveLp(x, y){
    if (!lpTimer) return;
    var dx = x - lpX;
    var dy = y - lpY;
    if (Math.sqrt(dx * dx + dy * dy) > LP_MOVE_PX) clearLp(true);
  }
  ensureLpStyle();
  window.addEventListener("touchstart", function(ev){
    if (!ev.touches || ev.touches.length !== 1) { clearLp(true); return; }
    startLp(ev.touches[0].clientX, ev.touches[0].clientY, ev.target);
  }, { passive: true, capture: true });
  window.addEventListener("pointerdown", function(ev){
    if (ev.pointerType !== "touch" && ev.pointerType !== "pen") return;
    startLp(ev.clientX, ev.clientY, ev.target);
  }, { passive: true, capture: true });
  window.addEventListener("touchmove", function(ev){
    if (!ev.touches || !ev.touches[0]) return;
    moveLp(ev.touches[0].clientX, ev.touches[0].clientY);
  }, { passive: true, capture: true });
  window.addEventListener("pointermove", function(ev){
    if (ev.pointerType !== "touch" && ev.pointerType !== "pen") return;
    moveLp(ev.clientX, ev.clientY);
  }, { passive: true, capture: true });
  window.addEventListener("touchend", function(){ clearLp(true); }, { passive: true, capture: true });
  window.addEventListener("pointerup", function(){ clearLp(true); }, { passive: true, capture: true });
  window.addEventListener("touchcancel", function(){
    // On Android Chrome, scrollable lists can fire spurious touchcancel on stationary holds.
    // Still cancel immediately if the touch started near the left/right edge (OS Back gesture).
    if (isEdgeTouch(lpX)) clearLp(true);
  }, { passive: true, capture: true });
  window.addEventListener("pointercancel", function(){
    if (isEdgeTouch(lpX)) clearLp(true);
  }, { passive: true, capture: true });
  window.addEventListener("scroll", function(ev){
    if (!lpTimer) return;
    var winY = window.scrollY || window.pageYOffset || 0;
    if (Math.abs(winY - lpScrollY) > 4) {
      clearLp(true);
      return;
    }
    if (lpScrollParent && ev.target === lpScrollParent && Math.abs(lpScrollParent.scrollTop - lpScrollParentTop) > 4) {
      clearLp(true);
    }
  }, { passive: true, capture: true });
  window.addEventListener("selectstart", function(ev){
    if (isEditableEl(ev.target)) return;
    if (lpTimer || lpFired || Date.now() < lpSuppressUntil) {
      ev.preventDefault();
      ev.stopPropagation();
      clearSelectionNow();
    }
  }, true);
  document.addEventListener("selectionchange", function(){
    if (lpTimer || lpFired || Date.now() < lpSuppressUntil) {
      clearSelectionNow();
    }
  }, true);
  window.addEventListener("contextmenu", function(ev){
    if (isEditableEl(ev.target)) return;
    if (lpTimer || lpFired || Date.now() < lpSuppressUntil) {
      ev.preventDefault();
      ev.stopPropagation();
    }
  }, true);
  window.addEventListener("keydown", function(ev){
    if (ev.repeat || ev.ctrlKey || ev.metaKey || ev.altKey) return;
    if (!ev.shiftKey || String(ev.key || "").toLowerCase() !== "x") return;
    if (isEditableEl(ev.target)) return;
    ev.preventDefault();
    ev.stopPropagation();
    var called = false;
    var win = window;
    for (var depth = 0; depth < 6; depth++) {
      if (!win.parent || win.parent === win) break;
      var p = win.parent;
      try {
        if (typeof p.__webdockToggleRecents === "function") {
          p.__webdockToggleRecents();
          called = true;
          break;
        }
      } catch (e) {
        break;
      }
      win = p;
    }
    if (!called) {
      try {
        var destWin = findWebDockHost();
        if (destWin && destWin !== window) {
          destWin.postMessage({ type: "webdock:toggle-recents" }, APP_ORIGIN);
        }
      } catch (e) {}
    }
  }, true);
  window.addEventListener("click", function(ev){
    if (Date.now() < lpSuppressUntil) {
      ev.preventDefault();
      ev.stopPropagation();
      lpSuppressUntil = 0;
    }
  }, true);

  window.addEventListener("message", function(ev){
    if (ev.origin !== APP_ORIGIN || !ev.data || ev.data.type !== "webdock:restore-scroll") return;
    var y = Number(ev.data.scrollY);
    if (!isFinite(y) || y <= 0) return;
    var apply = function(){
      try { window.scrollTo(0, y); } catch (e) {}
    };
    apply();
    setTimeout(apply, 200);
    setTimeout(apply, 600);
    setTimeout(apply, 1200);
  });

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

  // Per-origin virtual document.cookie store so sites verify cookies are enabled & keep CSRF/client cookies
  var cookieStoreKey = "wd_ck:" + TARGET_ORIGIN;
  var virtualCookies = {};
  try {
    var saved = sessionStorage.getItem(cookieStoreKey);
    if (saved) virtualCookies = JSON.parse(saved) || {};
  } catch (e) {}
  if (Array.isArray(INITIAL_COOKIES)) {
    for (var ci = 0; ci < INITIAL_COOKIES.length; ci++) {
      var ck = INITIAL_COOKIES[ci];
      if (ck && ck.name) virtualCookies[ck.name] = ck.value;
    }
    try { sessionStorage.setItem(cookieStoreKey, JSON.stringify(virtualCookies)); } catch (e) {}
  }

  function formatVirtualCookies(){
    var out = [];
    for (var k in virtualCookies) {
      if (Object.prototype.hasOwnProperty.call(virtualCookies, k)) {
        out.push(k + "=" + virtualCookies[k]);
      }
    }
    return out.join("; ");
  }

  try {
    Object.defineProperty(document, "cookie", {
      configurable: true,
      get: function(){ return formatVirtualCookies(); },
      set: function(val){
        if (typeof val !== "string") return;
        var first = val.split(";")[0] || "";
        var eq = first.indexOf("=");
        if (eq <= 0) return;
        var cname = first.slice(0, eq).trim();
        var cval = first.slice(eq + 1).trim();
        if (/max-age\\s*=\\s*0\\b/i.test(val) || /expires\\s*=\\s*Thu,\\s*01\\s+Jan\\s+1970/i.test(val)) {
          delete virtualCookies[cname];
        } else {
          virtualCookies[cname] = cval;
        }
        try { sessionStorage.setItem(cookieStoreKey, JSON.stringify(virtualCookies)); } catch (e) {}
      }
    });
  } catch (e) {}

  try {
    if (typeof window.navigation !== "undefined" && window.navigation && window.navigation.addEventListener) {
      window.navigation.addEventListener("navigate", function(ev){
        try {
          if (inHistoryCall || !ev || !ev.destination || !ev.destination.url) return;
          if (ev.navigationType === "reload" || ev.hashChange || ev.downloadRequest) return;
          var dest = new URL(ev.destination.url);
          if (dest.protocol !== "http:" && dest.protocol !== "https:") return;
          if (dest.origin === APP_ORIGIN && dest.pathname === "/api/relay") return;
          var rawDest = dest.origin === APP_ORIGIN
            ? dest.pathname + dest.search + dest.hash
            : dest.href;
          var proxiedDest = proxyUrl(rawDest);
          if (proxiedDest && proxiedDest.indexOf("/api/relay") === 0 && ev.cancelable) {
            ev.preventDefault();
            window.location.replace(proxiedDest);
          }
        } catch (err) {}
      });
    }
  } catch (e) {}

  var origFetch = window.fetch;
  if (origFetch) {
    window.fetch = function(resource, init){
      try {
        var clientCk = formatVirtualCookies();
        if (typeof resource === "string") {
          resource = proxyUrl(resource);
        } else if (typeof URL !== "undefined" && resource instanceof URL) {
          resource = proxyUrl(resource.href);
        } else if (resource && typeof Request !== "undefined" && resource instanceof Request) {
          var nextUrl = proxyUrl(resource.url);
          if (nextUrl !== resource.url) {
            var clonedHeaders = new Headers(resource.headers);
            if (clientCk) clonedHeaders.set("X-WebDock-Client-Cookies", clientCk);
            var reqInit = {
              method: resource.method,
              headers: clonedHeaders,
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
        if (typeof resource === "string" && resource.indexOf("/api/relay") === 0 && clientCk) {
          init = init ? Object.assign({}, init) : {};
          var h = new Headers(init.headers || {});
          if (!h.has("X-WebDock-Client-Cookies")) h.set("X-WebDock-Client-Cookies", clientCk);
          init.headers = h;
        }
      } catch (e) {}
      return origFetch.call(this, resource, init);
    };
  }

  var origXhrOpen = XMLHttpRequest.prototype.open;
  var origXhrSend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function(method, url){
    var args = Array.prototype.slice.call(arguments);
    var target = typeof url === "string" ? url : (typeof URL !== "undefined" && url instanceof URL ? url.href : "");
    if (target) {
      var proxied = proxyUrl(target);
      args[1] = proxied;
      this.__webdockProxied = proxied.indexOf("/api/relay") === 0;
    }
    return origXhrOpen.apply(this, args);
  };
  XMLHttpRequest.prototype.send = function(){
    try {
      if (this.__webdockProxied) {
        var clientCk = formatVirtualCookies();
        if (clientCk) this.setRequestHeader("X-WebDock-Client-Cookies", clientCk);
      }
    } catch (e) {}
    return origXhrSend.apply(this, arguments);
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

  try {
    var origPostMsg = window.postMessage;
    window.postMessage = function(message, targetOrigin, transfer){
      if (targetOrigin === TARGET_ORIGIN) targetOrigin = APP_ORIGIN;
      return origPostMsg.call(this, message, targetOrigin, transfer);
    };
  } catch (e) {}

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
      const rawVal = dbl !== undefined ? dbl : sgl !== undefined ? sgl : unq;
      const val = decodeHtmlEntities(rawVal);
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

function rewriteHtml(html, currentUrl, initialJsCookies = []) {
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

  const shim = buildInjectedClientScript(currentUrl, initialJsCookies);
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

const BLOCKED_FORWARD_HEADERS = new Set([
  'host',
  'connection',
  'keep-alive',
  'transfer-encoding',
  'upgrade',
  'proxy-connection',
  'te',
  'trailer',
  'cookie',
  'referer',
  'origin',
  'content-length',
  'accept-encoding',
  'x-webdock-client-cookies',
  'x-forwarded-for',
  'x-forwarded-host',
  'x-forwarded-proto',
  'x-forwarded-port',
  'x-real-ip',
]);

export async function handleRelayByUrl(targetRawUrl, req, res, rawBody) {
  let targetUrl;
  try {
    targetUrl = new URL(targetRawUrl);
  } catch {
    res.statusCode = 400;
    res.end('Invalid target URL.');
    return;
  }

  const { sid, isNewSid, jar } = getOrCreateSession(req);
  const isHttps = isHttpsRequest(req);
  const requestHost = typeof req.headers.host === 'string' ? req.headers.host : undefined;
  const extraClientCookies =
    typeof req.headers['x-webdock-client-cookies'] === 'string'
      ? req.headers['x-webdock-client-cookies']
      : '';

  let currentUrl = targetUrl;
  let upstreamRes = null;
  let jarModified = false;
  let method = (req.method || 'GET').toUpperCase();
  const allowedMethods = new Set(['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE']);
  if (!allowedMethods.has(method)) {
    res.statusCode = 405;
    res.end('Method not allowed.');
    return;
  }

  let viewportMode = 'mobile';
  try {
    const parsedReq = new URL(req.url || '/', 'http://localhost');
    if (parsedReq.searchParams.get('vp') === 'desktop') {
      viewportMode = 'desktop';
    }
  } catch {
    // Default to mobile preview
  }
  const activeUserAgent = viewportMode === 'desktop' ? BROWSER_UA : MOBILE_UA;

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
        'User-Agent': activeUserAgent,
        Accept:
          typeof req.headers.accept === 'string'
            ? req.headers.accept
            : 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language':
          typeof req.headers['accept-language'] === 'string'
            ? req.headers['accept-language']
            : 'en-US,en;q=0.9',
        Referer: currentUrl.origin + '/',
      };

      // Forward auth, CSRF, XHR, Range, and custom API headers cleanly
      for (const [hKey, hVal] of Object.entries(req.headers)) {
        const lowerKey = hKey.toLowerCase();
        if (
          BLOCKED_FORWARD_HEADERS.has(lowerKey) ||
          lowerKey.startsWith('x-vercel-') ||
          lowerKey.startsWith('cf-') ||
          lowerKey.startsWith('sec-fetch-') ||
          lowerKey.startsWith('sec-ch-')
        ) {
          continue;
        }
        if (typeof hVal === 'string' && hVal.length > 0 && !(lowerKey in forwardHeaders)) {
          forwardHeaders[hKey] = hVal;
        }
      }

      if (method !== 'GET' && method !== 'HEAD') {
        forwardHeaders.Origin = currentUrl.origin;
      } else {
        delete forwardHeaders['Content-Type'];
        delete forwardHeaders['content-type'];
      }

      const cookieHeader = getUpstreamCookieHeader(jar, currentUrl, extraClientCookies);
      if (cookieHeader) {
        forwardHeaders.Cookie = cookieHeader;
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
        if (storeUpstreamCookies(jar, currentUrl, setCookies)) {
          jarModified = true;
        }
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
        if (
          upstreamRes.status === 301 ||
          upstreamRes.status === 302 ||
          upstreamRes.status === 303
        ) {
          method = 'GET';
        }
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

  // Persist session ID and serialized upstream cookies across serverless containers
  const setCookieList = [];
  if (isNewSid) {
    setCookieList.push(buildCookieString('webdock_sid', sid, isHttps));
  }
  if (jarModified) {
    const serialized = serializeJarForCookie(jar);
    if (serialized) {
      setCookieList.push(buildCookieString('webdock_jar', serialized, isHttps));
    }
  }
  if (setCookieList.length > 0) {
    res.setHeader('Set-Cookie', setCookieList);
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
  res.setHeader('Access-Control-Allow-Origin', '*');

  const contentRange = upstreamRes.headers.get('content-range');
  if (contentRange) res.setHeader('Content-Range', contentRange);
  const acceptRanges = upstreamRes.headers.get('accept-ranges');
  if (acceptRanges) res.setHeader('Accept-Ranges', acceptRanges);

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
    const jsCookies = getMatchedUpstreamCookies(jar, currentUrl, false).map((c) => ({
      name: c.name,
      value: c.value,
    }));
    let rewritten = rewriteHtml(htmlStr, currentUrl, jsCookies);
    if (viewportMode === 'desktop') {
      if (/<meta\b[^>]*name=["']viewport["'][^>]*>/i.test(rewritten)) {
        rewritten = rewritten.replace(
          /<meta\b[^>]*name=["']viewport["'][^>]*>/i,
          '<meta name="viewport" content="width=1280, initial-scale=1">'
        );
      } else if (/<head[^>]*>/i.test(rewritten)) {
        rewritten = rewritten.replace(
          /(<head[^>]*>)/i,
          '$1<meta name="viewport" content="width=1280, initial-scale=1">'
        );
      }
    }
    res.end(rewritten);
    return;
  }

  if (lowerType.includes('text/css')) {
    const rewritten = rewriteCss(buf.toString('utf8'), currentUrl);
    res.end(rewritten);
    return;
  }

  if (lowerType.includes('javascript')) {
    const rewritten = rewriteJsModuleImports(buf.toString('utf8'), currentUrl);
    res.end(rewritten);
    return;
  }

  res.end(buf);
}
