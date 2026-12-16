import { stripUrlsForLengthCheck, type XTweet } from '../apify.js';
import type { PersonLinkIntel, PersonLinkRelationship, PersonRecord } from './db.js';
import type { ScoredCandidate } from './engagement.js';

export type EngagementAction = 'reply' | 'quote_tweet' | 'skip';

export interface WebsiteDataResult {
  ok: boolean;
  url: string;
  finalUrl: string;
  host: string;
  siteName: string;
  title: string;
  description: string;
  headline: string;
  excerpt: string;
  summaryText: string;
  error?: string;
}

export interface LinkedPageContext {
  url: string;
  finalUrl: string;
  title: string;
  description: string;
  excerpt: string;
  summaryText: string;
}

export interface EngagementDecision {
  action: EngagementAction;
  reason: string;
}

const SKIP_HOST_PATTERN = /^(?:(?:www\.|mobile\.)?(?:x\.com|twitter\.com)|pic\.twitter\.com|pbs\.twimg\.com)$/i;

/**
 * Extracts non-X external http(s) URLs from a tweet so we can fetch linked blogs,
 * docs, GitHub repos, or announcements before drafting a reply.
 */
export function extractExternalUrlsFromTweet(tweetText: string): string[] {
  const matches = tweetText.match(/https?:\/\/[^\s<>"')\]}]+/gi) ?? [];
  const results: string[] = [];
  const seen = new Set<string>();
  for (const raw of matches) {
    const cleaned = raw.replace(/[.,!?;:]+$/, '');
    try {
      const parsed = new URL(cleaned);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') continue;
      if (SKIP_HOST_PATTERN.test(parsed.hostname)) continue;
      if (!seen.has(cleaned)) {
        seen.add(cleaned);
        results.push(cleaned);
      }
    } catch {
      continue;
    }
  }
  return results;
}

/**
 * Strict SSRF guard: blocks loopback, link-local, RFC1918 private networks, and internal hostnames.
 */
export function assertSafePublicUrl(rawUrl: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error(`Invalid URL: ${rawUrl}`);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`Unsupported protocol: ${parsed.protocol}`);
  }
  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (
    host === 'localhost' ||
    host === '0.0.0.0' ||
    host === '::1' ||
    host.startsWith('fc') ||
    host.startsWith('fd') ||
    host.startsWith('fe80:') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.endsWith('.localhost') ||
    /^127\./.test(host) ||
    /^10\./.test(host) ||
    /^192\.168\./.test(host) ||
    /^169\.254\./.test(host) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(host)
  ) {
    throw new Error(`Blocked private/internal URL host: ${host}`);
  }
  return parsed;
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_m, code) => String.fromCharCode(Number(code) || 32));
}

export function extractReadableTextFromHtml(html: string, maxExcerptChars = 1400): {
  title: string;
  description: string;
  excerpt: string;
} {
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = decodeHtmlEntities(titleMatch?.[1] ?? '').replace(/\s+/g, ' ').trim().slice(0, 180);

  const metaDescMatch =
    html.match(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']+)["']/i) ??
    html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+name=["']description["']/i) ??
    html.match(/<meta[^>]+property=["']og:description["'][^>]+content=["']([^"']+)["']/i) ??
    html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:description["']/i);
  const description = decodeHtmlEntities(metaDescMatch?.[1] ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 320);

  const stripped = html
    .replace(/<(script|style|noscript|svg|nav|footer|header)[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<\/(p|div|li|h1|h2|h3|h4|blockquote|article|section|br)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ');
  const excerpt = decodeHtmlEntities(stripped)
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{2,}/g, '\n')
    .trim()
    .slice(0, maxExcerptChars);

  return { title, description, excerpt };
}

/**
 * Fetches and summarizes the first readable external page linked in a tweet (Mini-RAG).
 * Strictly SSRF-safe, capped at 256 KB & 5s timeout, degrades gracefully to null on error.
 */
export async function fetchLinkedContext(
  tweetText: string,
  options?: {
    fetchImpl?: typeof fetch;
    timeoutMs?: number;
    maxBytes?: number;
    maxExcerptChars?: number;
  },
): Promise<LinkedPageContext | null> {
  const urls = extractExternalUrlsFromTweet(tweetText);
  if (urls.length === 0) return null;

  const fetchFn = options?.fetchImpl ?? fetch;
  const timeoutMs = options?.timeoutMs ?? 5_000;
  const maxBytes = options?.maxBytes ?? 256 * 1024;
  const maxExcerptChars = options?.maxExcerptChars ?? 1_200;

  for (const rawUrl of urls.slice(0, 2)) {
    try {
      assertSafePublicUrl(rawUrl);
      const res = await fetchFn(rawUrl, {
        method: 'GET',
        redirect: 'follow',
        headers: {
          Accept: 'text/html, text/plain, application/json;q=0.8',
          'User-Agent': 'SetovaGrowthContextReader/1.0',
        },
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!res.ok) continue;

      const finalUrl = res.url || rawUrl;
      assertSafePublicUrl(finalUrl);

      const contentType = (res.headers.get('content-type') ?? '').toLowerCase();
      if (
        contentType &&
        !contentType.includes('text/html') &&
        !contentType.includes('text/plain') &&
        !contentType.includes('application/json') &&
        !contentType.includes('application/xhtml')
      ) {
        continue;
      }

      const rawText = (await res.text()).slice(0, maxBytes);
      if (!rawText.trim()) continue;

      let title = '';
      let description = '';
      let excerpt = '';
      if (contentType.includes('text/html') || /<html|<head|<body|<title/i.test(rawText.slice(0, 500))) {
        const parsed = extractReadableTextFromHtml(rawText, maxExcerptChars);
        title = parsed.title;
        description = parsed.description;
        excerpt = parsed.excerpt;
      } else {
        excerpt = rawText.replace(/\s+/g, ' ').trim().slice(0, maxExcerptChars);
      }

      const parts = [
        title ? `Title: ${title}` : '',
        description ? `Summary: ${description}` : '',
        excerpt ? `Excerpt: ${excerpt.slice(0, 700)}` : '',
      ].filter(Boolean);
      if (parts.length === 0) continue;

      return {
        url: rawUrl,
        finalUrl,
        title,
        description,
        excerpt,
        summaryText: parts.join('\n'),
      };
    } catch {
      // Never block discovery when an external link times out or is behind bot protection
      continue;
    }
  }

  return null;
}

/**
 * Decides whether a discovered opportunity is best handled as a direct REPLY,
 * a high-leverage QUOTE-TWEET (10x Phoenix out-of-network distribution), or SKIP.
 */
export function decideEngagementAction(
  tweet: XTweet,
  scored: Pick<ScoredCandidate, 'totalScore' | 'topic'>,
  person?: PersonRecord | null,
): EngagementDecision {
  const clean = stripUrlsForLengthCheck(tweet.text);
  if (scored.totalScore < 45 || clean.length < 25) {
    return { action: 'skip', reason: 'Below relevance or substance threshold' };
  }

  const isDirectQuestion = clean.includes('?');
  const isWarmOrMutual =
    Boolean(person?.isMutual) ||
    person?.warmthTier === 'warm' ||
    person?.warmthTier === 'mutual' ||
    person?.warmthTier === 'advocate' ||
    person?.warmthTier === 'vip';

  // Direct questions and warm/mutual relationships are almost always strongest as direct replies
  if (isDirectQuestion || isWarmOrMutual) {
    return {
      action: 'reply',
      reason: isWarmOrMutual
        ? `Direct reply builds mutual/warm Phoenix loop with @${tweet.authorHandle}`
        : 'Direct question invites an in-thread answer and follow-up dialogue',
    };
  }

  // High-traction announcements / debates / comparisons from larger accounts shine as Quote-Tweets
  const highTraction = tweet.likes >= 40 || tweet.bookmarks >= 15 || tweet.reposts >= 10;
  const bigAccountBroadcast = tweet.authorFollowers >= 25_000 && !tweet.isReply;
  const isLaunchOrTake =
    /\b(launching|launched|announcing|shipped|introducing|unpopular opinion|hot take|vs\.?|versus|report|thread|milestone)\b/i.test(
      clean,
    );

  if (!tweet.isReply && ((bigAccountBroadcast && (highTraction || isLaunchOrTake)) || (highTraction && isLaunchOrTake))) {
    return {
      action: 'quote_tweet',
      reason: `High-reach original post (${tweet.likes} likes, ${tweet.bookmarks} bookmarks) — Quote-Tweet adds independent perspective to your own feed`,
    };
  }

  return {
    action: 'reply',
    reason: `Conversational ${scored.topic} thread best engaged directly in-reply`,
  };
}

export function normalizePublicWebsiteUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim().replace(/[.,!?;:)\]]+$/, '');
  if (!trimmed) return '';
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (/^[a-z0-9-]+(?:\.[a-z0-9-]+)+(?:\/.*)?$/i.test(trimmed)) {
    return `https://${trimmed}`;
  }
  return trimmed;
}

/**
 * Fetches structured, readable metadata and content from any public website URL.
 * Strictly SSRF-guarded, capped at 256 KB and 6s timeout.
 */
export async function fetchWebsiteData(
  rawUrl: string,
  options?: {
    fetchImpl?: typeof fetch;
    timeoutMs?: number;
    maxBytes?: number;
    maxExcerptChars?: number;
  },
): Promise<WebsiteDataResult> {
  const normalized = normalizePublicWebsiteUrl(rawUrl);
  if (!normalized) {
    return {
      ok: false,
      url: rawUrl,
      finalUrl: rawUrl,
      host: '',
      siteName: '',
      title: '',
      description: '',
      headline: '',
      excerpt: '',
      summaryText: '',
      error: 'Empty or invalid URL.',
    };
  }

  let parsedInitial: URL;
  try {
    parsedInitial = assertSafePublicUrl(normalized);
  } catch (err) {
    return {
      ok: false,
      url: normalized,
      finalUrl: normalized,
      host: '',
      siteName: '',
      title: '',
      description: '',
      headline: '',
      excerpt: '',
      summaryText: '',
      error: err instanceof Error ? err.message : String(err),
    };
  }

  const fetchFn = options?.fetchImpl ?? fetch;
  const timeoutMs = options?.timeoutMs ?? 6_000;
  const maxBytes = options?.maxBytes ?? 256 * 1024;
  const maxExcerptChars = options?.maxExcerptChars ?? 1_200;

  try {
    const res = await fetchFn(normalized, {
      method: 'GET',
      redirect: 'follow',
      headers: {
        Accept: 'text/html, text/plain, application/json;q=0.8',
        'User-Agent': 'Mozilla/5.0 (compatible; SetovaGrowthBot/1.0; +https://setova.xyz)',
      },
      signal: AbortSignal.timeout(timeoutMs),
    });

    const finalUrl = res.url || normalized;
    const parsedFinal = assertSafePublicUrl(finalUrl);
    const host = parsedFinal.hostname.toLowerCase().replace(/^www\./, '');

    if (!res.ok) {
      return {
        ok: false,
        url: normalized,
        finalUrl,
        host,
        siteName: '',
        title: '',
        description: '',
        headline: '',
        excerpt: '',
        summaryText: '',
        error: `HTTP ${res.status}`,
      };
    }

    const contentType = (res.headers.get('content-type') ?? '').toLowerCase();
    if (
      contentType &&
      !contentType.includes('text/html') &&
      !contentType.includes('text/plain') &&
      !contentType.includes('application/json') &&
      !contentType.includes('application/xhtml')
    ) {
      return {
        ok: false,
        url: normalized,
        finalUrl,
        host,
        siteName: '',
        title: '',
        description: '',
        headline: '',
        excerpt: '',
        summaryText: '',
        error: `Unsupported content-type: ${contentType}`,
      };
    }

    const rawText = (await res.text()).slice(0, maxBytes);
    if (!rawText.trim()) {
      return {
        ok: false,
        url: normalized,
        finalUrl,
        host,
        siteName: '',
        title: '',
        description: '',
        headline: '',
        excerpt: '',
        summaryText: '',
        error: 'Empty response body.',
      };
    }

    let title = '';
    let description = '';
    let excerpt = '';
    let siteName = '';
    let headline = '';

    if (contentType.includes('text/html') || /<html|<head|<body|<title/i.test(rawText.slice(0, 600))) {
      const parsed = extractReadableTextFromHtml(rawText, maxExcerptChars);
      title = parsed.title;
      description = parsed.description;
      excerpt = parsed.excerpt;

      const ogTitle =
        rawText.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i)?.[1] ??
        rawText.match(/<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:title["']/i)?.[1] ??
        '';
      if (!title && ogTitle) {
        title = decodeHtmlEntities(ogTitle).replace(/\s+/g, ' ').trim().slice(0, 180);
      }

      const ogSite =
        rawText.match(/<meta[^>]+property=["']og:site_name["'][^>]+content=["']([^"']+)["']/i)?.[1] ??
        rawText.match(/<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:site_name["']/i)?.[1] ??
        '';
      siteName = decodeHtmlEntities(ogSite).replace(/\s+/g, ' ').trim().slice(0, 100);

      const h1Raw = rawText.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i)?.[1] ?? '';
      headline = decodeHtmlEntities(h1Raw.replace(/<[^>]+>/g, ' '))
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 180);
    } else {
      excerpt = rawText.replace(/\s+/g, ' ').trim().slice(0, maxExcerptChars);
    }

    const summaryParts = [
      title || headline || siteName,
      description || excerpt.slice(0, 260),
    ]
      .map((s) => s.trim())
      .filter(Boolean);
    const summaryText = summaryParts.join(' — ').slice(0, 420);

    return {
      ok: true,
      url: normalized,
      finalUrl,
      host,
      siteName,
      title,
      description,
      headline,
      excerpt,
      summaryText,
    };
  } catch (err) {
    return {
      ok: false,
      url: normalized,
      finalUrl: normalized,
      host: parsedInitial.hostname.toLowerCase().replace(/^www\./, ''),
      siteName: '',
      title: '',
      description: '',
      headline: '',
      excerpt: '',
      summaryText: '',
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

const RELATIONSHIP_LABELS: Record<PersonLinkRelationship, string> = {
  built_project: 'Built / Founder Project',
  founder_company: 'Company / Team Link',
  personal_site: 'Personal Site / Portfolio',
  social_profile: 'Social / Link Hub',
  github_profile: 'GitHub Profile',
  newsletter_blog: 'Newsletter / Blog',
  community_link: 'Community / Group',
  other: 'External Link',
};

const SOCIAL_HOSTS = new Set([
  'linkedin.com',
  'instagram.com',
  'youtube.com',
  'youtu.be',
  'tiktok.com',
  'warpcast.com',
  'farcaster.xyz',
  'bsky.app',
  'threads.net',
  'linktr.ee',
  'bento.me',
  'bio.link',
  'beacons.ai',
  'campsite.bio',
  'cal.com',
  'calendly.com',
  'twitch.tv',
  'reddit.com',
]);

const COMMUNITY_HOSTS = new Set([
  'discord.gg',
  'discord.com',
  't.me',
  'telegram.me',
  'guild.xyz',
  'zealy.io',
  'galxe.com',
  'lu.ma',
]);

const NEWSLETTER_HOSTS = new Set([
  'substack.com',
  'medium.com',
  'mirror.xyz',
  'paragraph.xyz',
  'beehiiv.com',
  'ghost.io',
  'dev.to',
  'hashnode.dev',
]);

function hostMatchesSet(host: string, set: Set<string>): boolean {
  const clean = host.toLowerCase().replace(/^www\./, '');
  if (set.has(clean)) return true;
  for (const domain of set) {
    if (clean.endsWith(`.${domain}`)) return true;
  }
  return false;
}

/**
 * Classifies how an author's bio/profile link relates to them
 * (e.g., product they built vs personal portfolio vs social link vs company/newsletter).
 */
export function classifyProfileLinkRelationship(params: {
  url: string;
  finalUrl?: string;
  siteData?: Pick<WebsiteDataResult, 'host' | 'title' | 'description' | 'headline' | 'siteName'> | null;
  authorHandle: string;
  authorDisplayName?: string;
  authorBio?: string;
}): {
  relationship: PersonLinkRelationship;
  relationshipLabel: string;
  relationshipReason: string;
} {
  const targetUrl = params.finalUrl || params.url;
  let host = params.siteData?.host?.toLowerCase().replace(/^www\./, '') || '';
  let pathname = '/';
  try {
    const u = new URL(normalizePublicWebsiteUrl(targetUrl));
    host = host || u.hostname.toLowerCase().replace(/^www\./, '');
    pathname = u.pathname || '/';
  } catch {
    // keep fallback host
  }

  const bio = (params.authorBio ?? '').toLowerCase();
  const handleClean = params.authorHandle.toLowerCase().replace(/^@/, '').replace(/[^a-z0-9]/g, '');
  const displayTokens = (params.authorDisplayName ?? '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length >= 4);
  const siteText = [
    params.siteData?.siteName ?? '',
    params.siteData?.title ?? '',
    params.siteData?.description ?? '',
    params.siteData?.headline ?? '',
  ]
    .join(' ')
    .toLowerCase();
  const hostRoot = host.split('.')[0] ?? '';

  if (hostMatchesSet(host, COMMUNITY_HOSTS)) {
    return {
      relationship: 'community_link',
      relationshipLabel: RELATIONSHIP_LABELS.community_link,
      relationshipReason: `Links to community/event hub on ${host}`,
    };
  }

  if (hostMatchesSet(host, SOCIAL_HOSTS)) {
    return {
      relationship: 'social_profile',
      relationshipLabel: RELATIONSHIP_LABELS.social_profile,
      relationshipReason: `Social or link-in-bio profile on ${host}`,
    };
  }

  if (hostMatchesSet(host, NEWSLETTER_HOSTS)) {
    return {
      relationship: 'newsletter_blog',
      relationshipLabel: RELATIONSHIP_LABELS.newsletter_blog,
      relationshipReason: `Newsletter or writing platform on ${host}`,
    };
  }

  if (host === 'github.com') {
    const segments = pathname.split('/').filter(Boolean);
    if (segments.length >= 2) {
      return {
        relationship: 'built_project',
        relationshipLabel: RELATIONSHIP_LABELS.built_project,
        relationshipReason: `Links directly to GitHub repo ${segments[0]}/${segments[1]}`,
      };
    }
    return {
      relationship: 'github_profile',
      relationshipLabel: RELATIONSHIP_LABELS.github_profile,
      relationshipReason: 'Links to personal/org GitHub profile',
    };
  }

  const hostCompact = hostRoot.replace(/[^a-z0-9]/g, '');
  const matchesPersonalName =
    (handleClean.length >= 4 && hostCompact.includes(handleClean)) ||
    displayTokens.some((tok) => hostCompact.includes(tok)) ||
    /\b(portfolio|personal site|personal blog|about me|my writing|my work)\b/i.test(siteText);

  const hasBuilderBio =
    /\b(building|built|founder|co-?founder|creator|maker|ceo|cto|shipping|working on|indie hacker|solopreneur)\b/i.test(
      bio,
    );
  const hasCompanyRoleBio =
    /\b(at\s+@?[a-z0-9_]+|engineer at|eng at|lead at|devrel|head of|partner at|investor|vc\b|protocol|team)\b/i.test(
      bio,
    );
  const bioMentionsDomain = hostRoot.length >= 3 && bio.includes(hostRoot);

  if (hasBuilderBio && !matchesPersonalName) {
    return {
      relationship: 'built_project',
      relationshipLabel: RELATIONSHIP_LABELS.built_project,
      relationshipReason: bioMentionsDomain
        ? `Bio mentions building/founding ${hostRoot} (${host})`
        : `Builder/founder bio paired with product domain ${host}`,
    };
  }

  if (matchesPersonalName) {
    return {
      relationship: 'personal_site',
      relationshipLabel: RELATIONSHIP_LABELS.personal_site,
      relationshipReason: `Personal domain/portfolio matching @${params.authorHandle.replace(/^@/, '')}`,
    };
  }

  if (hasCompanyRoleBio) {
    return {
      relationship: 'founder_company',
      relationshipLabel: RELATIONSHIP_LABELS.founder_company,
      relationshipReason: `Company/team website (${host}) referenced by bio role`,
    };
  }

  if (/\b(app|protocol|wallet|ai|platform|api|sdk|cloud|studio|labs|finance|exchange|dex|network)\b/i.test(siteText)) {
    return {
      relationship: 'built_project',
      relationshipLabel: RELATIONSHIP_LABELS.built_project,
      relationshipReason: `Product/project website at ${host}`,
    };
  }

  return {
    relationship: 'other',
    relationshipLabel: RELATIONSHIP_LABELS.other,
    relationshipReason: `External website at ${host || targetUrl}`,
  };
}

/**
 * Fetches 1 primary bio/profile link once and classifies its relationship to the author.
 */
export async function fetchAndClassifyAuthorLink(params: {
  url: string;
  authorHandle: string;
  authorDisplayName?: string;
  authorBio?: string;
  fetchImpl?: typeof fetch;
}): Promise<PersonLinkIntel | null> {
  const normalized = normalizePublicWebsiteUrl(params.url);
  if (!normalized) return null;
  try {
    const parsed = new URL(normalized);
    if (SKIP_HOST_PATTERN.test(parsed.hostname)) return null;
  } catch {
    return null;
  }

  const site = await fetchWebsiteData(normalized, { fetchImpl: params.fetchImpl });
  const cls = classifyProfileLinkRelationship({
    url: normalized,
    finalUrl: site.finalUrl || normalized,
    siteData: site.ok ? site : null,
    authorHandle: params.authorHandle,
    authorDisplayName: params.authorDisplayName,
    authorBio: params.authorBio,
  });

  const summary = site.ok
    ? site.summaryText || site.title || site.description || site.host
    : `${site.host || normalized} (${cls.relationshipLabel})`;

  return {
    url: normalized,
    finalUrl: site.finalUrl || normalized,
    title: site.title || site.headline || site.siteName || site.host || normalized,
    description: site.description || site.excerpt.slice(0, 220),
    summary,
    relationship: cls.relationship,
    relationshipLabel: cls.relationshipLabel,
    relationshipReason: cls.relationshipReason,
    fetchedAt: new Date().toISOString(),
  };
}
