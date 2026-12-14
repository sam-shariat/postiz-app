import {
  buildUserRecentPostsQuery,
  cleanXHandle,
  formatXUtcTimestamp,
  runApifyFetchTweetsByIds,
  runApifyXSearch,
  type XTweet,
} from '../apify.js';

/**
 * Pluggable X data ingestion boundary.
 * Default implementation uses Apify ($0/mo free credit) since X Free Tier is write-only;
 * an official X API v2 Basic/Pay-Per-Use provider can implement the exact same interface later.
 */
export interface XDataProvider {
  readonly name: string;
  searchTweets(params: {
    searchTerms: string[];
    queryType: 'Latest' | 'Top';
    maxItems: number;
    timeoutSec?: number;
  }): Promise<XTweet[]>;
  fetchTweetsByIds(tweetIds: string[], timeoutSec?: number): Promise<XTweet[]>;
  fetchUserRecentPosts(handle: string, limit: number, lookbackDays?: number): Promise<XTweet[]>;
  fetchInboundInteractions(handles: string[], sinceDate: Date, maxItems?: number): Promise<XTweet[]>;
}

export async function withExponentialBackoff<T>(
  fn: () => Promise<T>,
  options?: { maxAttempts?: number; baseDelayMs?: number },
): Promise<T> {
  const maxAttempts = Math.max(1, options?.maxAttempts ?? 3);
  const baseDelayMs = options?.baseDelayMs ?? 600;
  let lastErr: unknown;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      const msg = err instanceof Error ? err.message : String(err);
      const isNonRetryable = /\b(400|401|403|404)\b|Invalid X handle|not configured/i.test(msg);
      if (isNonRetryable || attempt === maxAttempts) {
        throw err;
      }
      const jitter = Math.floor(Math.random() * 150);
      await new Promise((r) => setTimeout(r, baseDelayMs * 2 ** (attempt - 1) + jitter));
    }
  }
  throw lastErr;
}

/**
 * Builds a single query that captures BOTH direct replies (`to:handle`) and mentions (`@handle`)
 * across all monitored own accounts while excluding self-authored posts and retweets.
 */
export function buildInboundMentionsQuery(ownHandles: string[], sinceDate: Date): string {
  const clean = Array.from(new Set(ownHandles.map(cleanXHandle).filter(Boolean)));
  if (clean.length === 0) {
    throw new Error('At least one own handle is required for inbound monitoring');
  }
  const targetClause = clean.map((h) => `to:${h} OR @${h}`).join(' OR ');
  const excludeSelf = clean.map((h) => `-from:${h}`).join(' ');
  return `(${targetClause}) ${excludeSelf} -filter:retweets since:${formatXUtcTimestamp(sinceDate)}`;
}

export class ApifyXDataProvider implements XDataProvider {
  readonly name = 'apify';

  constructor(
    private readonly getToken: () => string,
    private readonly overrides?: {
      searchFn?: typeof runApifyXSearch;
      fetchByIdsFn?: typeof runApifyFetchTweetsByIds;
    },
  ) {}

  private requireToken(): string {
    const token = this.getToken().trim();
    if (!token) {
      throw new Error('APIFY_TOKEN is not configured.');
    }
    return token;
  }

  async searchTweets(params: {
    searchTerms: string[];
    queryType: 'Latest' | 'Top';
    maxItems: number;
    timeoutSec?: number;
  }): Promise<XTweet[]> {
    const token = this.requireToken();
    const searchFn = this.overrides?.searchFn ?? runApifyXSearch;
    return withExponentialBackoff(() =>
      searchFn({
        token,
        searchTerms: params.searchTerms,
        queryType: params.queryType,
        maxItems: params.maxItems,
        timeoutSec: params.timeoutSec ?? 45,
      }),
    );
  }

  async fetchTweetsByIds(tweetIds: string[], timeoutSec = 45): Promise<XTweet[]> {
    const token = this.requireToken();
    const fetchFn = this.overrides?.fetchByIdsFn ?? runApifyFetchTweetsByIds;
    return withExponentialBackoff(() => fetchFn({ token, tweetIds, timeoutSec }));
  }

  async fetchUserRecentPosts(handle: string, limit: number, lookbackDays = 90): Promise<XTweet[]> {
    const query = buildUserRecentPostsQuery(handle, lookbackDays);
    return this.searchTweets({
      searchTerms: [query],
      queryType: 'Latest',
      maxItems: limit,
    });
  }

  async fetchInboundInteractions(
    handles: string[],
    sinceDate: Date,
    maxItems = 35,
  ): Promise<XTweet[]> {
    const query = buildInboundMentionsQuery(handles, sinceDate);
    return this.searchTweets({
      searchTerms: [query],
      queryType: 'Latest',
      maxItems,
    });
  }
}
