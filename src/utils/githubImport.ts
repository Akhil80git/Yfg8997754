export interface GitHubRateLimit {
  limit: number;
  remaining: number;
  resetAt: number; // epoch ms
}

export interface GitHubRepoSummary {
  name: string;
  full_name: string;
  owner: { login: string };
  html_url: string;
  homepage: string | null;
  has_pages: boolean;
  default_branch: string;
  fork: boolean;
  archived: boolean;
}

export interface DiscoveredDeploySite {
  name: string;
  url: string;
  repoFullName: string;
  platform: string;
  source: 'homepage' | 'pages' | 'readme' | 'deployment';
}

export interface GitHubScanProgress {
  phase: 'repos' | 'readme' | 'deployments' | 'done';
  message: string;
  reposFetched: number;
  readmesScanned: number;
  readmesTotal: number;
  deploymentsScanned: number;
  deploymentsTotal: number;
  foundCount: number;
  rateLimit: GitHubRateLimit | null;
}

export interface GitHubScanResult {
  username: string;
  totalRepos: number;
  discovered: DiscoveredDeploySite[];
  unresolvedRepos: GitHubRepoSummary[];
  readmesScanned: number;
  rateLimit: GitHubRateLimit | null;
  aborted: boolean;
  rateLimited: boolean;
}

const KNOWN_DEPLOY_HOST_PATTERNS: Array<{ label: string; regex: RegExp }> = [
  { label: 'Vercel', regex: /\.vercel\.app$/i },
  { label: 'Netlify', regex: /\.netlify\.app$/i },
  { label: 'Render', regex: /\.onrender\.com$/i },
  { label: 'GitHub Pages', regex: /\.github\.io$/i },
  { label: 'Cloudflare Pages', regex: /\.pages\.dev$/i },
  { label: 'Railway', regex: /\.(up\.)?railway\.app$/i },
  { label: 'Fly.io', regex: /\.fly\.dev$/i },
  { label: 'Firebase', regex: /\.(web\.app|firebaseapp\.com)$/i },
  { label: 'Heroku', regex: /\.herokuapp\.com$/i },
  { label: 'Surge', regex: /\.surge\.sh$/i },
  { label: 'Cloudflare Workers', regex: /\.workers\.dev$/i },
  { label: 'Deno Deploy', regex: /\.deno\.dev$/i },
  { label: 'Streamlit', regex: /\.streamlit\.app$/i },
  { label: 'Hugging Face', regex: /\.hf\.space$/i },
  { label: 'Replit', regex: /\.replit\.app$/i },
  { label: 'Glitch', regex: /\.glitch\.me$/i },
  { label: 'Koyeb', regex: /\.koyeb\.app$/i },
  { label: 'Zeabur', regex: /\.zeabur\.app$/i },
  { label: 'AWS Amplify', regex: /\.amplifyapp\.com$/i },
  { label: 'Azure', regex: /\.azurewebsites\.net$/i },
  { label: 'PythonAnywhere', regex: /\.pythonanywhere\.com$/i },
  { label: 'Lovable', regex: /\.lovable\.app$/i },
  { label: 'Bolt', regex: /\.bolt\.host$/i },
  { label: 'OnRender', regex: /\.render\.com$/i },
  { label: 'Cyclic', regex: /\.cyclic\.app$/i },
  { label: 'CodeSandbox', regex: /\.csb\.app$/i },
  { label: 'StackBlitz', regex: /\.stackblitz\.io$/i },
];

const IGNORED_HOSTS = new Set([
  'github.com',
  'www.github.com',
  'raw.githubusercontent.com',
  'user-images.githubusercontent.com',
  'camo.githubusercontent.com',
  'gist.github.com',
  'gitlab.com',
  'bitbucket.org',
  'npmjs.com',
  'www.npmjs.com',
  'pypi.org',
  'hub.docker.com',
  'docker.com',
  'crates.io',
  'pkg.go.dev',
  'shields.io',
  'img.shields.io',
  'badge.fury.io',
  'badgen.net',
  'codecov.io',
  'coveralls.io',
  'travis-ci.org',
  'travis-ci.com',
  'circleci.com',
  'sonarcloud.io',
  'codacy.com',
  'imgur.com',
  'i.imgur.com',
  'giphy.com',
  'youtube.com',
  'www.youtube.com',
  'youtu.be',
  'vimeo.com',
  'twitter.com',
  'x.com',
  'linkedin.com',
  'www.linkedin.com',
  'facebook.com',
  'instagram.com',
  'tiktok.com',
  'discord.gg',
  'discord.com',
  't.me',
  'telegram.me',
  'reddit.com',
  'medium.com',
  'dev.to',
  'hashnode.com',
  'stackoverflow.com',
  'figma.com',
  'www.figma.com',
  'notion.so',
  'docs.google.com',
  'drive.google.com',
  'fonts.googleapis.com',
  'fonts.gstatic.com',
  'cdn.jsdelivr.net',
  'unpkg.com',
  'cdnjs.cloudflare.com',
  'w3.org',
  'www.w3.org',
  'mozilla.org',
  'developer.mozilla.org',
  'reactjs.org',
  'react.dev',
  'nextjs.org',
  'vuejs.org',
  'angular.io',
  'svelte.dev',
  'tailwindcss.com',
  'vitejs.dev',
  'nodejs.org',
  'typescriptlang.org',
  'getbootstrap.com',
  'buymeacoffee.com',
  'patreon.com',
  'ko-fi.com',
  'opencollective.com',
  'license.org',
  'opensource.org',
  'choosealicense.com',
  'example.com',
  'www.example.com',
  'yourdomain.com',
  'localhost',
  '127.0.0.1',
  '0.0.0.0',
  'vercel.com',
  'www.vercel.com',
  'app.netlify.com',
  'netlify.com',
  'www.netlify.com',
  'dashboard.render.com',
  'render.com',
  'www.render.com',
  'railway.app',
  'docs.railway.app',
  'fly.io',
  'heroku.com',
  'dashboard.heroku.com',
  'cloudflare.com',
  'developers.cloudflare.com',
  'firebase.google.com',
  'console.firebase.google.com',
  'streamlit.io',
  'huggingface.co',
  'replit.com',
  'codesandbox.io',
  'stackblitz.com',
  'codepen.io',
  'skillicons.dev',
  'readme-typing-svg.demolab.com',
  'github-readme-stats.vercel.app',
  'github-readme-streak-stats.herokuapp.com',
  'github-profile-trophy.vercel.app',
  'streak-stats.demolab.com',
  'contrib.rocks',
  'komarev.com',
  'visitor-badge.laobi.icu',
  'hits.seeyoufarm.com',
]);

const IMAGE_EXT_REGEX = /\.(png|jpe?g|gif|svg|webp|ico|bmp|avif|mp4|webm|pdf|zip|tar|gz)$/i;
const LIVE_LABEL_REGEX =
  /\b(live|demo|website|site|app|visit|preview|deploy(ed|ment)?|production|launch|view\s+live|open\s+app)\b/i;

export function parseGitHubUsername(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  // Accept full GitHub profile URLs like https://github.com/octocat or github.com/octocat
  if (/github\.com\//i.test(trimmed)) {
    try {
      const normalized = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
      const parsed = new URL(normalized);
      const firstSeg = parsed.pathname.split('/').filter(Boolean)[0];
      if (firstSeg && /^[a-z0-9](?:[a-z0-9-]{0,38})$/i.test(firstSeg)) {
        return firstSeg;
      }
      return null;
    } catch {
      return null;
    }
  }

  const cleaned = trimmed.replace(/^@+/, '').trim();
  if (/^[a-z0-9](?:[a-z0-9-]{0,38})$/i.test(cleaned)) {
    return cleaned;
  }
  return null;
}

export function classifyDeployPlatform(urlStr: string): string {
  try {
    const host = new URL(urlStr).hostname.toLowerCase();
    for (const entry of KNOWN_DEPLOY_HOST_PATTERNS) {
      if (entry.regex.test(host)) {
        return entry.label;
      }
    }
    return 'Custom';
  } catch {
    return 'Custom';
  }
}

export function isKnownDeployHost(urlStr: string): boolean {
  try {
    const host = new URL(urlStr).hostname.toLowerCase();
    return KNOWN_DEPLOY_HOST_PATTERNS.some((entry) => entry.regex.test(host));
  } catch {
    return false;
  }
}

export function getComparableUrlKey(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
    const path = parsed.pathname.replace(/\/+$/, '');
    return `${host}${path}${parsed.search}`.toLowerCase();
  } catch {
    return rawUrl.trim().toLowerCase().replace(/\/+$/, '');
  }
}

export function cleanCandidateLiveUrl(raw: string): string | null {
  if (!raw) return null;
  let cleaned = raw.trim();

  // Strip surrounding angle brackets, quotes, or trailing punctuation from markdown/text
  cleaned = cleaned.replace(/^[<("'`]+/, '').replace(/[>)"'`,.;:!?]+$/, '');
  if (!cleaned) return null;

  // Reject template placeholders
  if (/[{}<>]/.test(cleaned) || /\$\{/.test(cleaned)) return null;

  if (!/^https?:\/\//i.test(cleaned)) {
    if (/^[a-z0-9-]+(\.[a-z0-9-]+)+(\/.*)?$/i.test(cleaned)) {
      cleaned = `https://${cleaned}`;
    } else {
      return null;
    }
  }

  let parsed: URL;
  try {
    parsed = new URL(cleaned);
  } catch {
    return null;
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;

  const host = parsed.hostname.toLowerCase();
  if (!host || !host.includes('.')) return null;
  if (IGNORED_HOSTS.has(host)) return null;
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host)) return null;
  if (IMAGE_EXT_REGEX.test(parsed.pathname)) return null;

  // Reject obvious "deploy your own" / template / clone links
  const lowerHref = parsed.href.toLowerCase();
  if (
    lowerHref.includes('your-app') ||
    lowerHref.includes('your-domain') ||
    lowerHref.includes('my-app.vercel') ||
    lowerHref.includes('example.vercel') ||
    lowerHref.includes('/new/clone') ||
    lowerHref.includes('/start/deploy') ||
    lowerHref.includes('vercel.com/new') ||
    lowerHref.includes('netlify.com/start')
  ) {
    return null;
  }

  // Prefer https for known deploy hosts
  if (parsed.protocol === 'http:' && isKnownDeployHost(parsed.href)) {
    parsed.protocol = 'https:';
  }

  return parsed.toString();
}

export function buildGitHubPagesUrl(owner: string, repoName: string): string {
  const lowerOwner = owner.toLowerCase();
  const lowerRepo = repoName.toLowerCase();
  if (lowerRepo === `${lowerOwner}.github.io`) {
    return `https://${lowerOwner}.github.io/`;
  }
  return `https://${lowerOwner}.github.io/${encodeURIComponent(repoName)}/`;
}

/**
 * Extracts the most likely deployed live URL from a repository README.
 * Prioritizes known hosting platforms (Vercel, Netlify, Render, Pages, Railway, etc.)
 * and explicitly labeled live/demo links.
 */
export function extractLiveUrlFromReadme(markdown: string): string | null {
  if (!markdown) return null;

  // 1) Collect markdown links [label](url)
  const mdLinkRegex = /\[([^\]]{0,120})\]\((https?:\/\/[^\s)]+)\)/gi;
  let labeledKnownUrl: string | null = null;
  let labeledCustomUrl: string | null = null;
  let anyKnownUrl: string | null = null;

  let match: RegExpExecArray | null;
  while ((match = mdLinkRegex.exec(markdown)) !== null) {
    const label = match[1] || '';
    const candidate = cleanCandidateLiveUrl(match[2]);
    if (!candidate) continue;

    // Skip badge image links nested as [![alt](img)](url)
    if (label.trim().startsWith('![')) {
      if (!anyKnownUrl && isKnownDeployHost(candidate)) {
        anyKnownUrl = candidate;
      }
      continue;
    }

    const isKnown = isKnownDeployHost(candidate);
    const hasLiveLabel = LIVE_LABEL_REGEX.test(label);

    if (isKnown && hasLiveLabel) {
      return candidate;
    }
    if (isKnown && !labeledKnownUrl) {
      labeledKnownUrl = candidate;
    } else if (hasLiveLabel && !labeledCustomUrl) {
      labeledCustomUrl = candidate;
    }
  }

  if (labeledKnownUrl) return labeledKnownUrl;
  if (labeledCustomUrl) return labeledCustomUrl;
  if (anyKnownUrl) return anyKnownUrl;

  // 2) Scan HTML href="https://..." or plain URLs for known deploy platforms
  const plainUrlRegex = /https?:\/\/[^\s<>"')\]`]+/gi;
  while ((match = plainUrlRegex.exec(markdown)) !== null) {
    const candidate = cleanCandidateLiveUrl(match[0]);
    if (candidate && isKnownDeployHost(candidate)) {
      return candidate;
    }
  }

  return null;
}

function readRateLimit(headers: Headers): GitHubRateLimit | null {
  const limitRaw = headers.get('x-ratelimit-limit');
  const remainingRaw = headers.get('x-ratelimit-remaining');
  const resetRaw = headers.get('x-ratelimit-reset');
  if (!limitRaw || !remainingRaw || !resetRaw) return null;

  const limit = Number(limitRaw);
  const remaining = Number(remainingRaw);
  const resetSec = Number(resetRaw);
  if (!Number.isFinite(limit) || !Number.isFinite(remaining) || !Number.isFinite(resetSec)) {
    return null;
  }
  return {
    limit,
    remaining,
    resetAt: resetSec * 1000,
  };
}

function hasNextPageLink(linkHeader: string | null): boolean {
  if (!linkHeader) return false;
  return /rel="next"/i.test(linkHeader);
}

async function fetchReadmeRaw(
  owner: string,
  repo: string,
  branch: string,
  signal: AbortSignal
): Promise<string | null> {
  const safeBranch = encodeURIComponent(branch || 'main');
  const candidates = [
    `https://raw.githubusercontent.com/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/${safeBranch}/README.md`,
  ];

  for (const url of candidates) {
    if (signal.aborted) return null;
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 5000);
      const onParentAbort = () => controller.abort();
      signal.addEventListener('abort', onParentAbort, { once: true });

      try {
        const res = await fetch(url, { signal: controller.signal });
        if (!res.ok) continue;
        const text = await res.text();
        return text.slice(0, 40000);
      } finally {
        clearTimeout(timeout);
        signal.removeEventListener('abort', onParentAbort);
      }
    } catch {
      // Ignore network/timeout failures for individual READMEs
    }
  }
  return null;
}

export function formatResetTime(resetAt: number): string {
  const diffMs = Math.max(0, resetAt - Date.now());
  const mins = Math.ceil(diffMs / 60000);
  if (mins <= 1) return 'about 1 min';
  return `${mins} min`;
}

export async function fetchGitHubDeployedSites(options: {
  username: string;
  scanReadmes: boolean;
  signal: AbortSignal;
  onProgress: (progress: GitHubScanProgress) => void;
}): Promise<GitHubScanResult> {
  const { username, scanReadmes, signal, onProgress } = options;
  const allRepos: GitHubRepoSummary[] = [];
  const discovered: DiscoveredDeploySite[] = [];
  const unresolvedRepos: GitHubRepoSummary[] = [];
  let rateLimit: GitHubRateLimit | null = null;
  let rateLimited = false;

  // Step 1: Fetch all public repos using per_page=100 (only 1 request per 100 repos!)
  const maxPages = 10; // supports up to 1,000 repos cleanly
  for (let page = 1; page <= maxPages; page++) {
    if (signal.aborted) {
      return {
        username,
        totalRepos: allRepos.length,
        discovered,
        unresolvedRepos,
        readmesScanned: 0,
        rateLimit,
        aborted: true,
        rateLimited,
      };
    }

    onProgress({
      phase: 'repos',
      message: `Fetching repositories (page ${page})…`,
      reposFetched: allRepos.length,
      readmesScanned: 0,
      readmesTotal: 0,
      deploymentsScanned: 0,
      deploymentsTotal: 0,
      foundCount: discovered.length,
      rateLimit,
    });

    const url = `https://api.github.com/users/${encodeURIComponent(username)}/repos?per_page=100&page=${page}&sort=updated&type=owner`;
    const res = await fetch(url, {
      headers: { Accept: 'application/vnd.github+json' },
      signal,
    });

    const latestLimit = readRateLimit(res.headers);
    if (latestLimit) rateLimit = latestLimit;

    if (res.status === 404) {
      throw new Error(`GitHub user "${username}" not found.`);
    }

    if (res.status === 403 || res.status === 429) {
      rateLimited = true;
      if (allRepos.length === 0) {
        const waitText = rateLimit ? ` Try again in ${formatResetTime(rateLimit.resetAt)}.` : '';
        throw new Error(`GitHub rate limit reached (60/hr).${waitText}`);
      }
      break;
    }

    if (!res.ok) {
      throw new Error(`GitHub returned error ${res.status}. Please try again.`);
    }

    const batch = (await res.json()) as GitHubRepoSummary[];
    if (!Array.isArray(batch) || batch.length === 0) break;

    allRepos.push(...batch);

    if (batch.length < 100 || !hasNextPageLink(res.headers.get('link'))) {
      break;
    }
  }

  // Extract instant URLs from repo.homepage & GitHub Pages (0 extra API calls!)
  for (const repo of allRepos) {
    const cleanHome = repo.homepage ? cleanCandidateLiveUrl(repo.homepage) : null;
    if (cleanHome) {
      discovered.push({
        name: repo.name,
        url: cleanHome,
        repoFullName: repo.full_name,
        platform: classifyDeployPlatform(cleanHome),
        source: 'homepage',
      });
      continue;
    }

    if (repo.has_pages) {
      const pagesUrl = buildGitHubPagesUrl(repo.owner.login, repo.name);
      discovered.push({
        name: repo.name,
        url: pagesUrl,
        repoFullName: repo.full_name,
        platform: 'GitHub Pages',
        source: 'pages',
      });
      continue;
    }

    if (!repo.fork) {
      unresolvedRepos.push(repo);
    }
  }

  // Step 2: Scan raw README.md files on raw.githubusercontent.com (DOES NOT count against 60/hr API limit!)
  let readmesScanned = 0;
  const stillUnresolved: GitHubRepoSummary[] = [];

  if (scanReadmes && unresolvedRepos.length > 0 && !signal.aborted) {
    const totalToScan = unresolvedRepos.length;
    const concurrency = 10;
    let cursor = 0;

    onProgress({
      phase: 'readme',
      message: `Scanning READMEs for live links (0/${totalToScan})…`,
      reposFetched: allRepos.length,
      readmesScanned: 0,
      readmesTotal: totalToScan,
      deploymentsScanned: 0,
      deploymentsTotal: 0,
      foundCount: discovered.length,
      rateLimit,
    });

    const workers = Array.from({ length: Math.min(concurrency, totalToScan) }, async () => {
      while (!signal.aborted) {
        const index = cursor++;
        if (index >= totalToScan) break;

        const repo = unresolvedRepos[index];
        const markdown = await fetchReadmeRaw(
          repo.owner.login,
          repo.name,
          repo.default_branch,
          signal
        );
        readmesScanned++;

        if (markdown) {
          const foundUrl = extractLiveUrlFromReadme(markdown);
          if (foundUrl) {
            discovered.push({
              name: repo.name,
              url: foundUrl,
              repoFullName: repo.full_name,
              platform: classifyDeployPlatform(foundUrl),
              source: 'readme',
            });
          } else {
            stillUnresolved.push(repo);
          }
        } else {
          stillUnresolved.push(repo);
        }

        if (readmesScanned % 3 === 0 || readmesScanned === totalToScan) {
          onProgress({
            phase: 'readme',
            message: `Scanning READMEs (${readmesScanned}/${totalToScan})…`,
            reposFetched: allRepos.length,
            readmesScanned,
            readmesTotal: totalToScan,
            deploymentsScanned: 0,
            deploymentsTotal: 0,
            foundCount: discovered.length,
            rateLimit,
          });
        }
      }
    });

    await Promise.all(workers);
  } else {
    stillUnresolved.push(...unresolvedRepos);
  }

  onProgress({
    phase: 'done',
    message: 'Done',
    reposFetched: allRepos.length,
    readmesScanned,
    readmesTotal: scanReadmes ? unresolvedRepos.length : 0,
    deploymentsScanned: 0,
    deploymentsTotal: 0,
    foundCount: discovered.length,
    rateLimit,
  });

  return {
    username,
    totalRepos: allRepos.length,
    discovered,
    unresolvedRepos: stillUnresolved,
    readmesScanned,
    rateLimit,
    aborted: signal.aborted,
    rateLimited,
  };
}

/**
 * Optional pass that uses remaining GitHub REST API quota (up to 60/hr unauthenticated)
 * to inspect /deployments statuses for repos that didn't advertise a live URL in homepage/pages/README.
 */
export async function scanGitHubDeployments(options: {
  repos: GitHubRepoSummary[];
  initialRateLimit: GitHubRateLimit | null;
  signal: AbortSignal;
  onProgress: (progress: GitHubScanProgress) => void;
}): Promise<{
  discovered: DiscoveredDeploySite[];
  rateLimit: GitHubRateLimit | null;
  scannedCount: number;
  rateLimited: boolean;
}> {
  const { repos, signal, onProgress } = options;
  let rateLimit = options.initialRateLimit;
  const discovered: DiscoveredDeploySite[] = [];
  let scannedCount = 0;
  let rateLimited = false;

  // Each repo check takes 1–2 API calls; cap responsibly at remaining quota
  const maxChecks = rateLimit ? Math.max(0, Math.floor(rateLimit.remaining / 2)) : 20;
  const queue = repos.slice(0, maxChecks);

  for (const repo of queue) {
    if (signal.aborted) break;
    if (rateLimit && rateLimit.remaining <= 1) {
      rateLimited = true;
      break;
    }

    onProgress({
      phase: 'deployments',
      message: `Checking GitHub Deployments (${scannedCount + 1}/${queue.length})…`,
      reposFetched: 0,
      readmesScanned: 0,
      readmesTotal: 0,
      deploymentsScanned: scannedCount,
      deploymentsTotal: queue.length,
      foundCount: discovered.length,
      rateLimit,
    });

    try {
      const depUrl = `https://api.github.com/repos/${encodeURIComponent(repo.owner.login)}/${encodeURIComponent(repo.name)}/deployments?per_page=1`;
      const depRes = await fetch(depUrl, {
        headers: { Accept: 'application/vnd.github+json' },
        signal,
      });
      const limit1 = readRateLimit(depRes.headers);
      if (limit1) rateLimit = limit1;
      scannedCount++;

      if (depRes.status === 403 || depRes.status === 429) {
        rateLimited = true;
        break;
      }
      if (!depRes.ok) continue;

      const deployments = (await depRes.json()) as Array<{ id: number }>;
      if (!Array.isArray(deployments) || deployments.length === 0) continue;

      if (rateLimit && rateLimit.remaining <= 0) {
        rateLimited = true;
        break;
      }

      const statusUrl = `https://api.github.com/repos/${encodeURIComponent(repo.owner.login)}/${encodeURIComponent(repo.name)}/deployments/${deployments[0].id}/statuses?per_page=1`;
      const statusRes = await fetch(statusUrl, {
        headers: { Accept: 'application/vnd.github+json' },
        signal,
      });
      const limit2 = readRateLimit(statusRes.headers);
      if (limit2) rateLimit = limit2;

      if (statusRes.status === 403 || statusRes.status === 429) {
        rateLimited = true;
        break;
      }
      if (!statusRes.ok) continue;

      const statuses = (await statusRes.json()) as Array<{
        environment_url?: string | null;
        target_url?: string | null;
      }>;
      const latest = statuses?.[0];
      const rawUrl = latest?.environment_url || latest?.target_url;
      const cleanUrl = rawUrl ? cleanCandidateLiveUrl(rawUrl) : null;
      if (cleanUrl) {
        discovered.push({
          name: repo.name,
          url: cleanUrl,
          repoFullName: repo.full_name,
          platform: classifyDeployPlatform(cleanUrl),
          source: 'deployment',
        });
      }
    } catch {
      if (signal.aborted) break;
    }
  }

  return {
    discovered,
    rateLimit,
    scannedCount,
    rateLimited,
  };
}
