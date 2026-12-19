import { APIFY_X_ACTOR_ID, MIN_ORIGINAL_TWEET_CHARS } from './config.js';

export interface XTweet {
  id: string;
  url: string;
  text: string;
  createdAt: string;
  createdAtMs: number;
  authorHandle: string;
  authorName: string;
  authorFollowers: number;
  likes: number;
  replies: number;
  reposts: number;
  quotes: number;
  bookmarks: number;
  views: number;
  isReply: boolean;
  isRetweet: boolean;
  isQuote: boolean;
  quotedText: string | null;
  quotedAuthor: string | null;
  inReplyToHandle?: string | null;
  inReplyToId?: string | null;
}

interface RawApifyTweet {
  id?: string | number;
  url?: string;
  twitterUrl?: string;
  text?: string;
  fullText?: string;
  createdAt?: string;
  likeCount?: number;
  replyCount?: number;
  retweetCount?: number;
  quoteCount?: number;
  bookmarkCount?: number;
  viewCount?: number;
  isReply?: boolean;
  isRetweet?: boolean;
  isQuote?: boolean;
  isQuoteStatus?: boolean;
  inReplyToUsername?: string | null;
  inReplyToUserName?: string | null;
  inReplyToId?: string | number | null;
  inReplyToStatusId?: string | number | null;
  retweeted_tweet?: unknown;
  retweetedTweet?: unknown;
  quoted_tweet?: {
    text?: string;
    author?: { userName?: string; username?: string };
  } | null;
  quotedTweet?: {
    text?: string;
    author?: { userName?: string; username?: string };
  } | null;
  author?: {
    userName?: string;
    username?: string;
    name?: string;
    followers?: number;
  } | null;
}

export function formatXUtcTimestamp(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}_${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}:${pad(date.getUTCSeconds())}_UTC`;
}

export function formatXDateOnly(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/**
 * Builds a properly parenthesized OR query across handles so `-filter:replies -filter:retweets`
 * applies to ALL handles rather than only the last handle.
 */
export function buildReplyRadarQuery(handles: string[], sinceDate?: Date): string {
  const cleanHandles = handles
    .map((h) => h.trim().replace(/^@/, ''))
    .filter(Boolean);
  if (cleanHandles.length === 0) {
    throw new Error('At least one handle is required for reply radar query');
  }
  const fromClause = `(${cleanHandles.map((h) => `from:${h}`).join(' OR ')})`;
  const sinceClause = sinceDate ? ` since:${formatXUtcTimestamp(sinceDate)}` : '';
  return `${fromClause} -filter:replies -filter:retweets${sinceClause}`;
}

export function buildOwnPostsQuery(handles: string[], sinceDate: Date): string {
  const cleanHandles = handles
    .map((h) => h.trim().replace(/^@/, ''))
    .filter(Boolean);
  if (cleanHandles.length === 0) {
    throw new Error('At least one own handle is required');
  }
  const fromClause = `(${cleanHandles.map((h) => `from:${h}`).join(' OR ')})`;
  return `${fromClause} -filter:replies -filter:retweets since:${formatXDateOnly(sinceDate)}`;
}

export function cleanXHandle(raw: string): string {
  return raw
    .trim()
    .replace(/^https?:\/\/(?:www\.)?(?:x|twitter)\.com\//i, '')
    .replace(/^@+/, '')
    .split(/[/?#]/)[0]
    ?.trim() ?? '';
}

export function isValidXHandle(handle: string): boolean {
  return /^[A-Za-z0-9_]{1,15}$/.test(handle);
}

/**
 * Extracts a numeric X status ID from a tweet URL (x.com / twitter.com / i/web/status)
 * or a raw numeric tweet ID string. Returns null if no valid ID is found.
 */
export function extractTweetId(input: string): string | null {
  const trimmed = input.trim();
  if (/^\d{10,25}$/.test(trimmed)) return trimmed;
  const match = trimmed.match(
    /(?:x\.com|twitter\.com)\/(?:[^/\s]+\/status|i\/web\/status)\/(\d{10,25})/i,
  );
  return match?.[1] ?? null;
}

export function buildUserRecentPostsQuery(handle: string, lookbackDays = 90, now = new Date()): string {
  const clean = cleanXHandle(handle);
  if (!isValidXHandle(clean)) {
    throw new Error(`Invalid X handle: "${handle}"`);
  }
  const since = new Date(now.getTime() - Math.max(1, lookbackDays) * 86_400_000);
  return `from:${clean} -filter:replies -filter:retweets since:${formatXDateOnly(since)}`;
}

function sanitizeSearchTerms(keywords: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of keywords) {
    const clean = raw
      .replace(/["'()\\]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (clean.length < 2 || clean.length > 48) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(clean.includes(' ') ? `"${clean}"` : clean);
    if (out.length >= 8) break;
  }
  return out;
}

export function buildDynamicDebatesQuery(keywords: string[], sinceDate: Date, minFaves = 25): string {
  const terms = sanitizeSearchTerms(keywords);
  if (terms.length === 0) {
    return buildDailyDebatesQuery(sinceDate);
  }
  return `(${terms.join(' OR ')}) min_faves:${Math.max(1, Math.round(minFaves))} -filter:retweets since:${formatXDateOnly(sinceDate)}`;
}

export function buildDynamicComplaintsQuery(keywords: string[], sinceDate: Date, minFaves = 5): string {
  const terms = sanitizeSearchTerms(keywords).slice(0, 6);
  if (terms.length === 0) {
    return buildDailyComplaintsQuery(sinceDate);
  }
  return `("hate" OR "annoying" OR "confusing" OR "tired of" OR "broken" OR "wish there was") (${terms.join(' OR ')}) min_faves:${Math.max(1, Math.round(minFaves))} -filter:retweets since:${formatXDateOnly(sinceDate)}`;
}

export function buildWatchlistDiscoveryQuery(keywords: string[], sinceDate: Date, minFaves = 35): string {
  const terms = sanitizeSearchTerms(keywords).slice(0, 7);
  if (terms.length === 0) {
    return buildSwipeFileQuery(sinceDate);
  }
  return `(${terms.join(' OR ')}) min_faves:${Math.max(5, Math.round(minFaves))} -filter:replies -filter:retweets since:${formatXDateOnly(sinceDate)}`;
}

export function buildDailyDebatesQuery(sinceDate: Date): string {
  return `("tokenized stocks" OR "23/5" OR "onchain stocks" OR "self custody" OR "crypto wallet" OR "index fund" OR "xStocks") min_faves:40 -filter:retweets since:${formatXDateOnly(sinceDate)}`;
}

export function buildDailyComplaintsQuery(sinceDate: Date): string {
  return `("hate" OR "annoying" OR "confusing" OR "tired of" OR "locked my" OR "too many apps") ("crypto wallet" OR "coinbase" OR "robinhood" OR "bridging" OR "swap" OR "markets are closed") min_faves:10 -filter:retweets since:${formatXDateOnly(sinceDate)}`;
}

export function buildSwipeFileQuery(sinceDate: Date): string {
  return `("tokenized stocks" OR "crypto wallet" OR "self custody" OR "onchain" OR "24/7" OR "index fund" OR "xStocks" OR "Base" OR "Solana") min_faves:150 -filter:replies -filter:retweets since:${formatXDateOnly(sinceDate)}`;
}

/**
 * Deterministic engagement score based on X's open-source ranking weights:
 * bookmarks (15x), replies (10x), quotes (10x), reposts (2x), likes (1x).
 */
export function rankScoreForTweet(tweet: Pick<XTweet, 'bookmarks' | 'replies' | 'quotes' | 'reposts' | 'likes'>): number {
  return (
    tweet.bookmarks * 15 +
    tweet.replies * 10 +
    tweet.quotes * 10 +
    tweet.reposts * 2 +
    tweet.likes
  );
}

export function normalizeApifyTweet(raw: RawApifyTweet): XTweet | null {
  const id = raw.id !== undefined ? String(raw.id).trim() : '';
  const text = (raw.text ?? raw.fullText ?? '').trim();
  const handle = (raw.author?.userName ?? raw.author?.username ?? '').trim().replace(/^@/, '');
  if (!id || !text || !handle) return null;

  const createdAt = raw.createdAt ?? '';
  const createdAtMs = Date.parse(createdAt);
  const url =
    (raw.url || raw.twitterUrl || `https://x.com/${handle}/status/${id}`).replace(
      'https://twitter.com/',
      'https://x.com/',
    );

  const quotedObj = raw.quoted_tweet ?? raw.quotedTweet ?? null;
  const isRetweet = Boolean(raw.isRetweet || raw.retweeted_tweet || raw.retweetedTweet || text.startsWith('RT @'));
  const isReply = Boolean(raw.isReply);
  const isQuote = Boolean(raw.isQuote || raw.isQuoteStatus || quotedObj);

  return {
    id,
    url,
    text,
    createdAt,
    createdAtMs: Number.isFinite(createdAtMs) ? createdAtMs : 0,
    authorHandle: handle,
    authorName: (raw.author?.name ?? handle).trim(),
    authorFollowers: Number(raw.author?.followers ?? 0) || 0,
    likes: Number(raw.likeCount ?? 0) || 0,
    replies: Number(raw.replyCount ?? 0) || 0,
    reposts: Number(raw.retweetCount ?? 0) || 0,
    quotes: Number(raw.quoteCount ?? 0) || 0,
    bookmarks: Number(raw.bookmarkCount ?? 0) || 0,
    views: Number(raw.viewCount ?? 0) || 0,
    isReply,
    isRetweet,
    isQuote,
    quotedText: quotedObj?.text?.trim() || null,
    quotedAuthor: (quotedObj?.author?.userName ?? quotedObj?.author?.username)?.trim() || null,
    inReplyToHandle:
      (raw.inReplyToUsername ?? raw.inReplyToUserName ?? '').trim().replace(/^@/, '') || null,
    inReplyToId:
      raw.inReplyToId !== undefined && raw.inReplyToId !== null
        ? String(raw.inReplyToId).trim()
        : raw.inReplyToStatusId !== undefined && raw.inReplyToStatusId !== null
          ? String(raw.inReplyToStatusId).trim()
          : null,
  };
}

export function stripUrlsForLengthCheck(text: string): string {
  return text.replace(/https?:\/\/\S+/g, '').replace(/\s+/g, ' ').trim();
}

export function filterQualifyingRadarTweets(
  tweets: XTweet[],
  options: {
    allowedHandles: string[];
    sinceMs: number;
    minChars?: number;
  },
): XTweet[] {
  const allowed = new Set(options.allowedHandles.map((h) => h.toLowerCase().replace(/^@/, '')));
  const minChars = options.minChars ?? MIN_ORIGINAL_TWEET_CHARS;
  const seen = new Set<string>();
  const kept: XTweet[] = [];

  for (const t of tweets) {
    if (seen.has(t.id)) continue;
    seen.add(t.id);
    if (t.isReply || t.isRetweet) continue;
    if (!allowed.has(t.authorHandle.toLowerCase())) continue;
    if (t.createdAtMs > 0 && t.createdAtMs < options.sinceMs) continue;

    const cleanBody = stripUrlsForLengthCheck(t.text);
    const hasSubstantialQuote = Boolean(
      t.quotedText && stripUrlsForLengthCheck(t.quotedText).length >= 40,
    );
    // Drop bare-link tweets (like "https://t.co/...") with no real commentary, even if they quote something.
    if (cleanBody.length < 15) continue;
    if (cleanBody.length < minChars && !hasSubstantialQuote) continue;
    if (/^(gm|gn|soon|lfg|wagmi|bullish|congrats)[.!?\s]*$/i.test(cleanBody)) continue;
    if (/\b(giveaway|airdrop|drop your (?:wallet|address)|rt.{0,20}win)\b/i.test(cleanBody)) {
      continue;
    }

    kept.push(t);
  }

  return kept.sort((a, b) => b.createdAtMs - a.createdAtMs);
}

export async function runApifyXSearch(params: {
  token: string;
  searchTerms: string[];
  queryType: 'Latest' | 'Top';
  maxItems: number;
  timeoutSec?: number;
}): Promise<XTweet[]> {
  const timeoutSec = params.timeoutSec ?? 75;
  const endpoint = `https://api.apify.com/v2/acts/${APIFY_X_ACTOR_ID}/run-sync-get-dataset-items?token=${encodeURIComponent(params.token)}&timeout=${timeoutSec}`;
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal: AbortSignal.timeout((timeoutSec + 10) * 1_000),
    body: JSON.stringify({
      searchTerms: params.searchTerms,
      queryType: params.queryType,
      maxItems: params.maxItems,
    }),
  });

  if (!res.ok) {
    const errBody = await res.text().catch(() => '');
    throw new Error(`Apify X search failed (${res.status}): ${errBody.slice(0, 300)}`);
  }

  const raw = (await res.json()) as unknown;
  if (!Array.isArray(raw)) return [];

  const normalized: XTweet[] = [];
  for (const item of raw) {
    const parsed = normalizeApifyTweet(item as RawApifyTweet);
    if (parsed) normalized.push(parsed);
  }
  return normalized;
}

/**
 * Fetches specific tweets by numeric tweet ID using the Apify actor's native `tweetIDs` input.
 */
export async function runApifyFetchTweetsByIds(params: {
  token: string;
  tweetIds: string[];
  timeoutSec?: number;
}): Promise<XTweet[]> {
  const cleanIds = Array.from(
    new Set(params.tweetIds.map((id) => id.trim()).filter((id) => /^\d{10,25}$/.test(id))),
  );
  if (cleanIds.length === 0) return [];

  const timeoutSec = params.timeoutSec ?? 45;
  const endpoint = `https://api.apify.com/v2/acts/${APIFY_X_ACTOR_ID}/run-sync-get-dataset-items?token=${encodeURIComponent(params.token)}&timeout=${timeoutSec}`;
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal: AbortSignal.timeout((timeoutSec + 10) * 1_000),
    body: JSON.stringify({
      tweetIDs: cleanIds,
      maxItems: cleanIds.length,
    }),
  });

  if (!res.ok) {
    const errBody = await res.text().catch(() => '');
    throw new Error(`Apify tweetIDs fetch failed (${res.status}): ${errBody.slice(0, 300)}`);
  }

  const raw = (await res.json()) as unknown;
  if (!Array.isArray(raw)) return [];

  const normalized: XTweet[] = [];
  for (const item of raw) {
    const parsed = normalizeApifyTweet(item as RawApifyTweet);
    if (parsed) normalized.push(parsed);
  }
  return normalized;
}
