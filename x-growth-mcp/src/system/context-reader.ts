import { stripUrlsForLengthCheck, type XTweet } from '../apify.js';
import type { PersonRecord } from './db.js';
import type { ScoredCandidate } from './engagement.js';

export type EngagementAction = 'reply' | 'quote_tweet' | 'skip';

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
