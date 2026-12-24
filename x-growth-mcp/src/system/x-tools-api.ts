import crypto from 'node:crypto';
import type http from 'node:http';
import {
  buildReplyRadarQuery,
  cleanXHandle,
  extractTweetId,
  formatXUtcTimestamp,
  rankScoreForTweet,
  type XTweet,
} from '../apify.js';
import { APIFY_X_ACTOR_ID } from '../config.js';
import {
  enrichAuthorProfileViaBrowser,
  fetchBookmarksOrHomeViaBrowser,
  fetchThreadPeerRepliesViaBrowser,
  getBrowserLikeSafetyStatus,
  getBrowserReplySafetyStatus,
  getXBrowserSessionStatus,
  likePostViaBrowser,
  publishPostViaBrowser,
  publishThreadViaBrowser,
  quotePostViaBrowser,
  replyPostViaBrowser,
  verifyEngagementViaBrowser,
} from './browser-harvester.js';
import { detectSuspectedBot } from './crm.js';
import type { GrowthStore, PersonRecord, ThreadPeerRepliesRecord } from './db.js';
import type { XDataProvider } from './provider.js';

export interface XToolsApiDeps {
  store: GrowthStore;
  provider: XDataProvider;
  apiKey?: string;
  readApiKey?: string;
  writeApiKey?: string;
  allowUnauthenticated?: boolean;
}

interface CacheEntry<T> {
  expiresAt: number;
  value: T;
}

const READ_CACHE = new Map<string, CacheEntry<unknown>>();
const DEFAULT_CACHE_TTL_MS = 120_000;
const MAX_CACHE_ENTRIES = 120;

function cacheGet<T>(key: string): T | null {
  const hit = READ_CACHE.get(key);
  if (!hit) return null;
  if (Date.now() > hit.expiresAt) {
    READ_CACHE.delete(key);
    return null;
  }
  return hit.value as T;
}

function cacheSet<T>(key: string, value: T, ttlMs = DEFAULT_CACHE_TTL_MS): void {
  if (READ_CACHE.size >= MAX_CACHE_ENTRIES) {
    const oldest = READ_CACHE.keys().next().value;
    if (oldest) READ_CACHE.delete(oldest);
  }
  READ_CACHE.set(key, { expiresAt: Date.now() + ttlMs, value });
}

export function clearXToolsReadCacheForTests(): void {
  READ_CACHE.clear();
}

function timingSafeMatch(provided: string, expected: string): boolean {
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function extractBearerToken(req: http.IncomingMessage): string {
  const auth = String(req.headers.authorization ?? '').trim();
  const m = auth.match(/^Bearer\s+(.+)$/i);
  if (m?.[1]) return m[1].trim();
  const alt = String(req.headers['x-api-key'] ?? '').trim();
  return alt;
}

function sendJson(res: http.ServerResponse, status: number, payload: unknown): void {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(payload));
}

async function readJsonBody(req: http.IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > 2_000_000) throw new Error('Request body too large');
    chunks.push(buf);
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {};
  return JSON.parse(raw) as Record<string, unknown>;
}

const BULLISH_TERMS =
  /\b(bullish|breakout|long|accumulate|accumulating|undervalued|upside|ath|moon|shipping|shipped|adopted|adoption|outperform|beat|beats|growth|surge|surging|rally|record|milestone|catalyst|strong)\b/i;
const BEARISH_TERMS =
  /\b(bearish|short|overvalued|downside|dump|dumping|rug|scam|exploit|hack|hacked|selloff|crash|weak|miss|missed|delay|delayed|broken|risk|lawsuit|outage|drain|bleeding)\b/i;

export interface TickerPulseResult {
  query: string;
  symbol: string;
  hoursBack: number;
  scannedCount: number;
  filteredBotCount: number;
  sentiment: {
    bullish: number;
    bearish: number;
    neutral: number;
    lean: 'bullish' | 'bearish' | 'mixed' | 'neutral';
  };
  topAuthors: Array<{ handle: string; followers: number; postCount: number; totalScore: number }>;
  posts: Array<XTweet & { phoenixScore: number; sentiment: 'bullish' | 'bearish' | 'neutral' }>;
  cached?: boolean;
}

/**
 * Searches live X posts for a ticker or topic (e.g. NVDA, SOL, Base, Hyperliquid),
 * strips suspected bot/shill noise, ranks by Phoenix engagement weights, and returns
 * top posts + sentiment breakdown + most active authors.
 */
export async function fetchTickerPulse(params: {
  provider: XDataProvider;
  symbolOrTopic: string;
  hoursBack?: number;
  maxItems?: number;
  minFaves?: number;
  queryType?: 'Latest' | 'Top';
  forceRefresh?: boolean;
}): Promise<TickerPulseResult> {
  const raw = params.symbolOrTopic.trim();
  const hoursBack = Math.min(168, Math.max(1, Math.round(params.hoursBack ?? 24)));
  const maxItems = Math.min(50, Math.max(5, Math.round(params.maxItems ?? 25)));
  const minFaves = Math.max(0, Math.round(params.minFaves ?? 5));
  const queryType: 'Latest' | 'Top' = params.queryType === 'Latest' ? 'Latest' : 'Top';

  const cacheKey = `pulse:${raw.toLowerCase()}:${hoursBack}:${maxItems}:${minFaves}:${queryType}`;
  if (!params.forceRefresh) {
    const hit = cacheGet<TickerPulseResult>(cacheKey);
    if (hit) return { ...hit, cached: true };
  }

  const isTickerLike = /^\$?[A-Za-z]{2,8}$/.test(raw);
  const cleanSym = raw.replace(/^\$/, '');
  const termExpr = isTickerLike ? `($${cleanSym.toUpperCase()} OR "${cleanSym}")` : `"${raw.replace(/"/g, '')}"`;
  const since = new Date(Date.now() - hoursBack * 3_600_000);
  const query = `${termExpr}${minFaves > 0 ? ` min_faves:${minFaves}` : ''} -filter:retweets lang:en since:${formatXUtcTimestamp(since)}`;

  const rawTweets = await params.provider.searchTweets({
    searchTerms: [query],
    queryType,
    maxItems,
    timeoutSec: 45,
  });

  const seen = new Set<string>();
  let filteredBotCount = 0;
  const ranked: Array<XTweet & { phoenixScore: number; sentiment: 'bullish' | 'bearish' | 'neutral' }> = [];
  const authorMap = new Map<string, { handle: string; followers: number; postCount: number; totalScore: number }>();

  let bullish = 0;
  let bearish = 0;
  let neutral = 0;

  for (const t of rawTweets) {
    if (seen.has(t.id) || t.isRetweet) continue;
    seen.add(t.id);
    if (detectSuspectedBot(t).isBot) {
      filteredBotCount += 1;
      continue;
    }
    const isBull = BULLISH_TERMS.test(t.text);
    const isBear = BEARISH_TERMS.test(t.text);
    const sentiment: 'bullish' | 'bearish' | 'neutral' =
      isBull && !isBear ? 'bullish' : isBear && !isBull ? 'bearish' : 'neutral';
    if (sentiment === 'bullish') bullish += 1;
    else if (sentiment === 'bearish') bearish += 1;
    else neutral += 1;

    const phoenixScore = rankScoreForTweet(t);
    ranked.push({ ...t, phoenixScore, sentiment });

    const key = t.authorHandle.toLowerCase();
    const prev = authorMap.get(key) ?? {
      handle: t.authorHandle,
      followers: t.authorFollowers,
      postCount: 0,
      totalScore: 0,
    };
    prev.postCount += 1;
    prev.totalScore += phoenixScore;
    prev.followers = Math.max(prev.followers, t.authorFollowers);
    authorMap.set(key, prev);
  }

  ranked.sort((a, b) => b.phoenixScore - a.phoenixScore);
  const topAuthors = [...authorMap.values()]
    .sort((a, b) => b.totalScore - a.totalScore)
    .slice(0, 8);

  const lean: TickerPulseResult['sentiment']['lean'] =
    bullish === 0 && bearish === 0
      ? 'neutral'
      : bullish >= bearish * 1.4
        ? 'bullish'
        : bearish >= bullish * 1.4
          ? 'bearish'
          : 'mixed';

  const result: TickerPulseResult = {
    query,
    symbol: cleanSym,
    hoursBack,
    scannedCount: rawTweets.length,
    filteredBotCount,
    sentiment: { bullish, bearish, neutral, lean },
    topAuthors,
    posts: ranked.slice(0, maxItems),
  };

  cacheSet(cacheKey, result);
  return result;
}

export interface AccountsFeedResult {
  handles: string[];
  hoursBack: number;
  count: number;
  posts: Array<XTweet & { phoenixScore: number }>;
  cached?: boolean;
}

/**
 * Fetches recent posts across a curated list of X handles in one call,
 * deduplicated and sorted by recency or Phoenix engagement.
 */
export async function fetchAccountsFeed(params: {
  provider: XDataProvider;
  handles: string[];
  hoursBack?: number;
  maxItems?: number;
  includeReplies?: boolean;
  sortBy?: 'latest' | 'engagement';
  forceRefresh?: boolean;
}): Promise<AccountsFeedResult> {
  const cleanHandles = Array.from(
    new Set(params.handles.map((h) => cleanXHandle(h).toLowerCase()).filter(Boolean)),
  ).slice(0, 15);
  if (cleanHandles.length === 0) {
    throw new Error('At least one valid X handle is required.');
  }

  const hoursBack = Math.min(168, Math.max(1, Math.round(params.hoursBack ?? 24)));
  const maxItems = Math.min(60, Math.max(1, Math.round(params.maxItems ?? 25)));
  const sortBy: 'latest' | 'engagement' = params.sortBy === 'engagement' ? 'engagement' : 'latest';
  const includeReplies = Boolean(params.includeReplies);

  const cacheKey = `feed:${cleanHandles.join(',')}:${hoursBack}:${maxItems}:${includeReplies}:${sortBy}`;
  if (!params.forceRefresh) {
    const hit = cacheGet<AccountsFeedResult>(cacheKey);
    if (hit) return { ...hit, cached: true };
  }

  const since = new Date(Date.now() - hoursBack * 3_600_000);
  const query = includeReplies
    ? `(${cleanHandles.map((h) => `from:${h}`).join(' OR ')}) -filter:retweets since:${formatXUtcTimestamp(since)}`
    : buildReplyRadarQuery(cleanHandles, since);

  const rawTweets = await params.provider.searchTweets({
    searchTerms: [query],
    queryType: 'Latest',
    maxItems,
    timeoutSec: 45,
  });

  const seen = new Set<string>();
  const posts: Array<XTweet & { phoenixScore: number }> = [];
  for (const t of rawTweets) {
    if (seen.has(t.id) || t.isRetweet) continue;
    if (!includeReplies && t.isReply) continue;
    seen.add(t.id);
    posts.push({ ...t, phoenixScore: rankScoreForTweet(t) });
  }

  if (sortBy === 'engagement') {
    posts.sort((a, b) => b.phoenixScore - a.phoenixScore);
  } else {
    posts.sort((a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0));
  }

  const result: AccountsFeedResult = {
    handles: cleanHandles,
    hoursBack,
    count: posts.length,
    posts: posts.slice(0, maxItems),
  };
  cacheSet(cacheKey, result);
  return result;
}

export interface PostDetailWithRepliesResult {
  ok: boolean;
  tweetId: string;
  postUrl: string;
  post: XTweet | null;
  replies: ThreadPeerRepliesRecord | null;
  authorProfile: PersonRecord | null;
  error?: string;
}

/**
 * Fetches full detail for an X post (via Apify tweetIDs lookup) PLUS the top human
 * replies BELOW the post via VM Chromium (`fetchThreadPeerRepliesViaBrowser`),
 * and optionally enriches the author's profile.
 */
export async function fetchPostDetailWithReplies(params: {
  store: GrowthStore;
  provider: XDataProvider;
  postRef: string;
  includeReplies?: boolean;
  includeAuthorProfile?: boolean;
  sessionHandle?: string;
  forceRefresh?: boolean;
}): Promise<PostDetailWithRepliesResult> {
  const raw = params.postRef.trim();
  const tweetId = extractTweetId(raw);
  if (!tweetId) {
    return {
      ok: false,
      tweetId: '',
      postUrl: raw,
      post: null,
      replies: null,
      authorProfile: null,
      error: `Could not extract a valid X tweet ID from "${raw}".`,
    };
  }

  let post: XTweet | null = null;
  try {
    const fetched = await params.provider.fetchTweetsByIds([tweetId], 30);
    post = fetched.find((t) => t.id === tweetId) ?? fetched[0] ?? null;
  } catch {
    post = null;
  }

  const handleFromUrl = raw.match(/(?:x|twitter)\.com\/([A-Za-z0-9_]{1,30})\/status\//i)?.[1] ?? '';
  const authorHandle = post?.authorHandle || handleFromUrl || 'i';
  const postUrl =
    post?.url ||
    (/^https?:\/\/(?:x|twitter)\.com\//i.test(raw) ? raw : `https://x.com/${authorHandle}/status/${tweetId}`);

  let replies: ThreadPeerRepliesRecord | null = null;
  if (params.includeReplies !== false) {
    const scan = await fetchThreadPeerRepliesViaBrowser({
      store: params.store,
      postUrl,
      postId: tweetId,
      authorHandle,
      focalPostText: post?.text ?? '',
      sessionHandle: params.sessionHandle,
      forceRescan: params.forceRefresh === true,
    }).catch(() => ({ ok: false, cached: false, record: null }));
    replies = scan.record;
  }

  let authorProfile: PersonRecord | null = null;
  if (params.includeAuthorProfile && authorHandle && authorHandle !== 'i') {
    const enriched = await enrichAuthorProfileViaBrowser({
      store: params.store,
      authorHandle,
      sessionHandle: params.sessionHandle,
      forceRefresh: params.forceRefresh === true,
    }).catch(() => ({ ok: false, cached: false, person: null }));
    authorProfile = enriched.person;
  }

  return {
    ok: Boolean(post || replies),
    tweetId,
    postUrl,
    post,
    replies,
    authorProfile,
    ...(!post && !replies ? { error: 'Neither Apify nor VM browser returned data for this post.' } : {}),
  };
}

const WRITE_PATHS = new Set([
  '/api/v1/x/post',
  '/api/v1/x/reply',
  '/api/v1/x/quote',
  '/api/v1/x/like',
  '/api/v1/x/thread-publish',
]);

/**
 * Handles `/api/v1/x/*` REST API requests for Setova web routes, L1 ingest clients, and scripts.
 * Returns `true` if handled, `false` otherwise.
 */
export async function handleXToolsApiRequest(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  urlPath: string,
  method: string,
  deps: XToolsApiDeps,
): Promise<boolean> {
  if (!urlPath.startsWith('/api/v1/x/')) return false;

  const isWrite = WRITE_PATHS.has(urlPath);
  const readKey = (deps.readApiKey ?? process.env.X_TOOLS_API_KEY ?? deps.apiKey ?? '').trim();
  const writeKey = (deps.writeApiKey ?? process.env.X_TOOLS_WRITE_API_KEY ?? deps.apiKey ?? '').trim();
  const expectedKey = isWrite ? writeKey : readKey;

  if (!deps.allowUnauthenticated && expectedKey) {
    const provided = extractBearerToken(req);
    if (!provided || !timingSafeMatch(provided, expectedKey)) {
      sendJson(res, 401, {
        ok: false,
        error: isWrite
          ? 'Unauthorized: valid Bearer write token required for /api/v1/x write endpoints.'
          : 'Unauthorized: valid Bearer token required for /api/v1/x endpoints.',
      });
      return true;
    }
  }

  if (urlPath === '/api/v1/x/health' && method === 'GET') {
    const accounts = deps.store.listAccounts();
    const sessions = accounts.map((a) => ({
      handle: a.handle,
      session: getXBrowserSessionStatus(deps.store, a.handle),
      replySafety: getBrowserReplySafetyStatus(deps.store, a.handle),
      likeSafety: getBrowserLikeSafetyStatus(deps.store, a.handle),
    }));
    sendJson(res, 200, {
      ok: true,
      service: 'x-vm-tools',
      apifyActor: APIFY_X_ACTOR_ID,
      provider: deps.provider.name,
      accounts: sessions,
      endpoints: {
        read: [
          'GET /api/v1/x/health',
          'POST /api/v1/x/search',
          'POST /api/v1/x/post-detail',
          'POST /api/v1/x/thread-replies',
          'POST /api/v1/x/profile',
          'POST /api/v1/x/timeline',
          'POST /api/v1/x/ticker-pulse',
          'POST /api/v1/x/accounts-feed',
          'POST /api/v1/x/home-feed',
          'POST /api/v1/x/verify-engagement',
        ],
        write: [
          'POST /api/v1/x/post',
          'POST /api/v1/x/reply',
          'POST /api/v1/x/quote',
          'POST /api/v1/x/like',
          'POST /api/v1/x/thread-publish',
        ],
      },
    });
    return true;
  }

  if (method !== 'POST') {
    sendJson(res, 405, { ok: false, error: `Method ${method} not allowed on ${urlPath}. Use POST.` });
    return true;
  }

  let body: Record<string, unknown>;
  try {
    body = await readJsonBody(req);
  } catch (err) {
    sendJson(res, 400, { ok: false, error: err instanceof Error ? err.message : 'Invalid JSON body' });
    return true;
  }

  try {
    if (urlPath === '/api/v1/x/search') {
      const searchTerms = Array.isArray(body.searchTerms)
        ? body.searchTerms.map((s) => String(s).trim()).filter(Boolean)
        : typeof body.query === 'string' && body.query.trim()
          ? [body.query.trim()]
          : [];
      if (searchTerms.length === 0) {
        sendJson(res, 400, { ok: false, error: 'query or searchTerms[] is required.' });
        return true;
      }
      const queryType: 'Latest' | 'Top' = body.queryType === 'Top' ? 'Top' : 'Latest';
      const maxItems = Math.min(50, Math.max(1, Number(body.maxItems) || 20));
      const cacheKey = `search:${searchTerms.join('|')}:${queryType}:${maxItems}`;
      if (body.forceRefresh !== true) {
        const hit = cacheGet<XTweet[]>(cacheKey);
        if (hit) {
          sendJson(res, 200, { ok: true, count: hit.length, cached: true, tweets: hit });
          return true;
        }
      }
      const tweets = await deps.provider.searchTweets({
        searchTerms,
        queryType,
        maxItems,
        timeoutSec: 45,
      });
      cacheSet(cacheKey, tweets);
      sendJson(res, 200, { ok: true, count: tweets.length, cached: false, tweets });
      return true;
    }

    if (urlPath === '/api/v1/x/post-detail') {
      const postRef = String(body.postUrl ?? body.tweetId ?? body.postRef ?? '').trim();
      if (!postRef) {
        sendJson(res, 400, { ok: false, error: 'postUrl, tweetId, or postRef is required.' });
        return true;
      }
      const detail = await fetchPostDetailWithReplies({
        store: deps.store,
        provider: deps.provider,
        postRef,
        includeReplies: body.includeReplies !== false,
        includeAuthorProfile: body.includeAuthorProfile === true,
        sessionHandle: typeof body.sessionHandle === 'string' ? body.sessionHandle : undefined,
        forceRefresh: body.forceRefresh === true,
      });
      sendJson(res, detail.ok ? 200 : 404, detail);
      return true;
    }

    if (urlPath === '/api/v1/x/thread-replies') {
      const rawRef = String(body.postUrl ?? body.tweetId ?? '').trim();
      const tweetId = extractTweetId(rawRef);
      if (!tweetId) {
        sendJson(res, 400, { ok: false, error: 'Valid postUrl or tweetId is required.' });
        return true;
      }
      const authorHandle = cleanXHandle(String(body.authorHandle ?? '')) ||
        rawRef.match(/(?:x|twitter)\.com\/([A-Za-z0-9_]{1,30})\/status\//i)?.[1] ||
        'i';
      const postUrl = /^https?:\/\/(?:x|twitter)\.com\//i.test(rawRef)
        ? rawRef
        : `https://x.com/${authorHandle}/status/${tweetId}`;
      const scan = await fetchThreadPeerRepliesViaBrowser({
        store: deps.store,
        postUrl,
        postId: tweetId,
        authorHandle,
        focalPostText: String(body.focalPostText ?? ''),
        sessionHandle: typeof body.sessionHandle === 'string' ? body.sessionHandle : undefined,
        forceRescan: body.forceRefresh === true,
      });
      sendJson(res, scan.ok ? 200 : 502, scan);
      return true;
    }

    if (urlPath === '/api/v1/x/profile') {
      const handle = cleanXHandle(String(body.handle ?? body.authorHandle ?? ''));
      if (!handle) {
        sendJson(res, 400, { ok: false, error: 'handle is required.' });
        return true;
      }
      const resProf = await enrichAuthorProfileViaBrowser({
        store: deps.store,
        authorHandle: handle,
        sessionHandle: typeof body.sessionHandle === 'string' ? body.sessionHandle : undefined,
        forceRefresh: body.forceRefresh === true,
      });
      sendJson(res, resProf.ok ? 200 : 502, resProf);
      return true;
    }

    if (urlPath === '/api/v1/x/timeline') {
      const handle = cleanXHandle(String(body.handle ?? ''));
      if (!handle) {
        sendJson(res, 400, { ok: false, error: 'handle is required.' });
        return true;
      }
      const maxItems = Math.min(50, Math.max(1, Number(body.maxItems) || 20));
      const daysBack = Math.min(90, Math.max(1, Number(body.daysBack) || 14));
      const includeReplies = body.includeReplies === true;
      const since = new Date(Date.now() - daysBack * 86_400_000);
      const query = includeReplies
        ? `from:${handle} -filter:retweets since:${formatXUtcTimestamp(since)}`
        : `from:${handle} -filter:replies -filter:retweets since:${formatXUtcTimestamp(since)}`;
      const tweets = await deps.provider.searchTweets({
        searchTerms: [query],
        queryType: 'Latest',
        maxItems,
        timeoutSec: 45,
      });
      sendJson(res, 200, { ok: true, handle: `@${handle}`, count: tweets.length, tweets });
      return true;
    }

    if (urlPath === '/api/v1/x/ticker-pulse') {
      const symbol = String(body.symbol ?? body.topic ?? body.query ?? '').trim();
      if (!symbol) {
        sendJson(res, 400, { ok: false, error: 'symbol or topic is required.' });
        return true;
      }
      const pulse = await fetchTickerPulse({
        provider: deps.provider,
        symbolOrTopic: symbol,
        hoursBack: typeof body.hoursBack === 'number' ? body.hoursBack : undefined,
        maxItems: typeof body.maxItems === 'number' ? body.maxItems : undefined,
        minFaves: typeof body.minFaves === 'number' ? body.minFaves : undefined,
        queryType: body.queryType === 'Latest' ? 'Latest' : 'Top',
        forceRefresh: body.forceRefresh === true,
      });
      sendJson(res, 200, { ok: true, ...pulse });
      return true;
    }

    if (urlPath === '/api/v1/x/accounts-feed') {
      const handles = Array.isArray(body.handles)
        ? body.handles.map((h) => String(h))
        : typeof body.handles === 'string'
          ? body.handles.split(/[,\s]+/)
          : [];
      if (handles.length === 0) {
        sendJson(res, 400, { ok: false, error: 'handles[] is required.' });
        return true;
      }
      const feed = await fetchAccountsFeed({
        provider: deps.provider,
        handles,
        hoursBack: typeof body.hoursBack === 'number' ? body.hoursBack : undefined,
        maxItems: typeof body.maxItems === 'number' ? body.maxItems : undefined,
        includeReplies: body.includeReplies === true,
        sortBy: body.sortBy === 'engagement' ? 'engagement' : 'latest',
        forceRefresh: body.forceRefresh === true,
      });
      sendJson(res, 200, { ok: true, ...feed });
      return true;
    }

    if (urlPath === '/api/v1/x/home-feed') {
      const feed: 'bookmarks' | 'home' = body.feed === 'home' ? 'home' : 'bookmarks';
      const out = await fetchBookmarksOrHomeViaBrowser({
        store: deps.store,
        accountHandle: typeof body.accountHandle === 'string' ? body.accountHandle : undefined,
        feed,
        maxItems: typeof body.maxItems === 'number' ? body.maxItems : undefined,
      });
      sendJson(res, out.ok ? 200 : 502, out);
      return true;
    }

    if (urlPath === '/api/v1/x/verify-engagement') {
      const userHandle = cleanXHandle(String(body.userHandle ?? ''));
      const targetHandle = cleanXHandle(String(body.targetHandle ?? 'setova_xyz')) || 'setova_xyz';
      const postId = typeof body.postId === 'string' && /^\d{1,24}$/.test(body.postId.trim()) ? body.postId.trim() : null;
      const checkFollow = body.checkFollow !== false;
      const checkRepost = body.checkRepost !== false;
      const sharePostUrl = typeof body.sharePostUrl === 'string' && body.sharePostUrl.trim() ? body.sharePostUrl.trim() : null;
      const requiredSubstring = typeof body.requiredSubstring === 'string' && body.requiredSubstring.trim() ? body.requiredSubstring.trim().slice(0, 200) : null;
      const forceRefresh = body.forceRefresh === true;
      if (!userHandle) {
        sendJson(res, 400, { ok: false, error: 'userHandle is required.' });
        return true;
      }
      const cacheKey = `verify:${userHandle}:${targetHandle}:${postId ?? 'pinned'}:${checkFollow ? 1 : 0}:${checkRepost ? 1 : 0}:${sharePostUrl ?? ''}:${requiredSubstring ?? ''}`;
      if (!forceRefresh) {
        const hit = cacheGet<Record<string, unknown>>(cacheKey);
        if (hit) {
          sendJson(res, 200, { ...hit, cached: true });
          return true;
        }
      }
      const out = await verifyEngagementViaBrowser({
        store: deps.store,
        userHandle,
        targetHandle,
        postId,
        checkFollow,
        checkRepost,
        sharePostUrl,
        requiredSubstring,
        sessionHandle: typeof body.sessionHandle === 'string' ? body.sessionHandle : undefined,
      });
      if (out.ok) {
        cacheSet(cacheKey, out, 30_000);
      }
      sendJson(res, out.ok ? 200 : 502, out);
      return true;
    }

    // ---- Write Endpoints (Admin-only, safety-locked) ----

    if (urlPath === '/api/v1/x/post') {
      const text = String(body.text ?? '').trim();
      const accountHandle = cleanXHandle(String(body.accountHandle ?? 'samywalters')) || 'samywalters';
      if (!text) {
        sendJson(res, 400, { ok: false, error: 'text is required.' });
        return true;
      }
      const mediaUrls = Array.isArray(body.mediaUrls) ? body.mediaUrls.map((u) => String(u)) : undefined;
      const out = await publishPostViaBrowser({
        store: deps.store,
        accountHandle,
        text,
        dedupKey: typeof body.dedupKey === 'string' ? body.dedupKey : null,
        mediaUrls,
      });
      sendJson(res, out.ok ? 200 : out.disabled ? 403 : 400, out);
      return true;
    }

    if (urlPath === '/api/v1/x/reply' || urlPath === '/api/v1/x/quote') {
      const rawRef = String(body.postUrl ?? body.tweetId ?? '').trim();
      const tweetId = extractTweetId(rawRef);
      const text = String(body.text ?? '').trim();
      const accountHandle = cleanXHandle(String(body.accountHandle ?? 'samywalters')) || 'samywalters';
      if (!tweetId || !text) {
        sendJson(res, 400, { ok: false, error: 'postUrl/tweetId and text are required.' });
        return true;
      }
      const postUrl = /^https?:\/\/(?:x|twitter)\.com\//i.test(rawRef)
        ? rawRef
        : `https://x.com/i/status/${tweetId}`;
      const fn = urlPath === '/api/v1/x/quote' ? quotePostViaBrowser : replyPostViaBrowser;
      const out = await fn({
        store: deps.store,
        accountHandle,
        tweetId,
        postUrl,
        text,
      });
      sendJson(res, out.ok ? 200 : out.disabled ? 403 : 400, out);
      return true;
    }

    if (urlPath === '/api/v1/x/like') {
      const rawRef = String(body.postUrl ?? body.tweetId ?? '').trim();
      const tweetId = extractTweetId(rawRef);
      const accountHandle = cleanXHandle(String(body.accountHandle ?? 'samywalters')) || 'samywalters';
      if (!tweetId) {
        sendJson(res, 400, { ok: false, error: 'postUrl or tweetId is required.' });
        return true;
      }
      const postUrl = /^https?:\/\/(?:x|twitter)\.com\//i.test(rawRef)
        ? rawRef
        : `https://x.com/i/status/${tweetId}`;
      const out = await likePostViaBrowser({
        store: deps.store,
        accountHandle,
        tweetId,
        postUrl,
      });
      sendJson(res, out.ok ? 200 : out.disabled ? 403 : 400, out);
      return true;
    }

    if (urlPath === '/api/v1/x/thread-publish') {
      const accountHandle = cleanXHandle(String(body.accountHandle ?? 'samywalters')) || 'samywalters';
      const rawTweets = Array.isArray(body.tweets) ? body.tweets : [];
      const tweets = rawTweets.map((item) => {
        if (typeof item === 'string') return { text: item };
        const obj = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>;
        return {
          text: String(obj.text ?? ''),
          mediaUrls: Array.isArray(obj.mediaUrls) ? obj.mediaUrls.map((u) => String(u)) : undefined,
        };
      });
      if (tweets.length === 0) {
        sendJson(res, 400, { ok: false, error: 'tweets[] array is required.' });
        return true;
      }
      const out = await publishThreadViaBrowser({
        store: deps.store,
        accountHandle,
        tweets,
        dedupKey: typeof body.dedupKey === 'string' ? body.dedupKey : null,
      });
      sendJson(res, out.ok ? 200 : 400, out);
      return true;
    }

    sendJson(res, 404, { ok: false, error: `Unknown X tools endpoint: ${urlPath}` });
    return true;
  } catch (err) {
    sendJson(res, 500, {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    });
    return true;
  }
}
