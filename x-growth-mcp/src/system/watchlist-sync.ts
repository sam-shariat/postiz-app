import { cleanXHandle } from '../apify.js';
import type { GrowthStore } from './db.js';
import type { XDataProvider } from './provider.js';

export interface WatchlistSyncResult {
  account: string;
  mode: 'x_api_likes' | 'apify_engagements';
  minThreshold: number;
  scannedItems: number;
  qualifiedAuthors: Array<{ handle: string; count: number; followers: number; added: boolean }>;
  addedHandles: string[];
  alreadyWatchedCount: number;
  estimatedApiCostUsd: number;
}

export function resolveXUserAccessToken(store: GrowthStore, rawHandle: string): string {
  const clean = cleanXHandle(rawHandle).toLowerCase();
  const fromDb = store.getSetting(`x_user_token_${clean}`)?.trim();
  if (fromDb) return fromDb;
  const envKey = `X_USER_ACCESS_TOKEN_${clean.toUpperCase()}`;
  return (process.env[envKey] ?? '').trim();
}

/**
 * Syncs accounts liked >= `minLikes` times (default 2) by `@handle` using the official X API v2
 * `GET /2/users/:id/liked_tweets` endpoint (requires OAuth 2.0 User Context token with `like.read`).
 * X made user Likes private in June 2024, so official API user-context auth is the only compliant way
 * to read likes. Under X Pay-Per-Use, cost is ~$0.005/tweet read (~$0.50 per 100 liked tweets).
 */
export async function syncWatchlistFromLikes(params: {
  store: GrowthStore;
  handle: string;
  minLikes?: number;
  maxResults?: number;
  accessToken?: string;
  fetchImpl?: typeof fetch;
}): Promise<WatchlistSyncResult> {
  const clean = cleanXHandle(params.handle);
  const account = params.store.getAccountByHandle(clean);
  if (!account) {
    throw new Error(`Social account not found: @${clean}`);
  }
  const token = (params.accessToken ?? resolveXUserAccessToken(params.store, clean)).trim();
  if (!token) {
    throw new Error(
      `Missing X OAuth 2.0 user token (with like.read scope) for @${clean}. Add it in Config & Prompts → X User Tokens (or set X_USER_ACCESS_TOKEN_${clean.toUpperCase()}), or use the $0 Replies/Quotes Engagement Sync instead.`,
    );
  }

  const fetchFn = params.fetchImpl ?? fetch;
  const minLikes = Math.max(1, params.minLikes ?? 2);
  const maxResults = Math.min(100, Math.max(10, params.maxResults ?? 100));
  const headers = {
    Authorization: `Bearer ${token}`,
    Accept: 'application/json',
  };

  // 1. Resolve authenticated X user ID
  const meRes = await fetchFn('https://api.x.com/2/users/me', {
    headers,
    signal: AbortSignal.timeout(15_000),
  });
  if (!meRes.ok) {
    const errText = await meRes.text().catch(() => '');
    throw new Error(`X API /2/users/me failed (${meRes.status}): ${errText.slice(0, 220)}`);
  }
  const meJson = (await meRes.json()) as { data?: { id?: string; username?: string } };
  const userId = meJson.data?.id;
  if (!userId) {
    throw new Error('X API /2/users/me returned no user id.');
  }

  // 2. Fetch recent liked tweets + expanded author metadata
  const likedUrl = `https://api.x.com/2/users/${encodeURIComponent(userId)}/liked_tweets?max_results=${maxResults}&tweet.fields=author_id,created_at&expansions=author_id&user.fields=username,name,public_metrics`;
  const likedRes = await fetchFn(likedUrl, {
    headers,
    signal: AbortSignal.timeout(20_000),
  });
  if (!likedRes.ok) {
    const errText = await likedRes.text().catch(() => '');
    throw new Error(`X API liked_tweets failed (${likedRes.status}): ${errText.slice(0, 240)}`);
  }
  const likedJson = (await likedRes.json()) as {
    data?: Array<{ id?: string; author_id?: string }>;
    includes?: {
      users?: Array<{
        id?: string;
        username?: string;
        name?: string;
        public_metrics?: { followers_count?: number };
      }>;
    };
  };

  const tweets = likedJson.data ?? [];
  const usersById = new Map<string, { username: string; name: string; followers: number }>();
  for (const u of likedJson.includes?.users ?? []) {
    if (u.id && u.username) {
      usersById.set(u.id, {
        username: cleanXHandle(u.username),
        name: u.name ?? '',
        followers: Number(u.public_metrics?.followers_count) || 0,
      });
    }
  }

  const ownHandles = new Set(params.store.listAccounts().map((a) => a.handle.toLowerCase()));
  const counts = new Map<string, { handle: string; name: string; followers: number; count: number }>();
  for (const t of tweets) {
    if (!t.author_id) continue;
    const author = usersById.get(t.author_id);
    if (!author?.username) continue;
    const low = author.username.toLowerCase();
    if (ownHandles.has(low)) continue;
    const prev = counts.get(low) ?? {
      handle: author.username,
      name: author.name,
      followers: author.followers,
      count: 0,
    };
    prev.count += 1;
    counts.set(low, prev);
  }

  return applyQualifiedAuthorsToWatchlist({
    store: params.store,
    accountHandle: account.handle,
    existingWatchlist: account.watchlist,
    counts,
    minThreshold: minLikes,
    mode: 'x_api_likes',
    scannedItems: tweets.length,
    noteVerb: 'liked posts',
    estimatedApiCostUsd: Math.round(tweets.length * 0.005 * 1000) / 1000,
  });
}

/**
 * $0 Free Alternative using Apify: scans `@handle`'s recent public replies, quotes, and reposts
 * (`from:<handle>`), counts authors interacted with >= `minInteractions` times (default 2),
 * and auto-adds them to the watchlist + CRM `warm` tier!
 */
export async function syncWatchlistFromEngagements(params: {
  store: GrowthStore;
  provider: XDataProvider;
  handle: string;
  minInteractions?: number;
  maxItems?: number;
}): Promise<WatchlistSyncResult> {
  const clean = cleanXHandle(params.handle);
  const account = params.store.getAccountByHandle(clean);
  if (!account) {
    throw new Error(`Social account not found: @${clean}`);
  }
  const minInteractions = Math.max(1, params.minInteractions ?? 2);
  const maxItems = Math.min(120, Math.max(20, params.maxItems ?? 80));

  const tweets = await params.provider.searchTweets({
    searchTerms: [`from:${clean}`],
    queryType: 'Latest',
    maxItems,
    timeoutSec: 45,
  });

  const ownHandles = new Set(params.store.listAccounts().map((a) => a.handle.toLowerCase()));
  const counts = new Map<string, { handle: string; name: string; followers: number; count: number }>();

  for (const t of tweets) {
    const targets = new Set<string>();
    if (t.inReplyToHandle) targets.add(cleanXHandle(t.inReplyToHandle));
    if (t.quotedAuthor) targets.add(cleanXHandle(t.quotedAuthor));
    // Also extract leading @mentions on replies if inReplyToHandle wasn't populated
    if (t.isReply && targets.size === 0) {
      const m = t.text.match(/^@([a-zA-Z0-9_]{1,30})/);
      if (m?.[1]) targets.add(cleanXHandle(m[1]));
    }
    for (const rawTarget of targets) {
      const low = rawTarget.toLowerCase();
      if (!low || ownHandles.has(low)) continue;
      const prev = counts.get(low) ?? { handle: rawTarget, name: '', followers: 0, count: 0 };
      prev.count += 1;
      counts.set(low, prev);
    }
  }

  return applyQualifiedAuthorsToWatchlist({
    store: params.store,
    accountHandle: account.handle,
    existingWatchlist: account.watchlist,
    counts,
    minThreshold: minInteractions,
    mode: 'apify_engagements',
    scannedItems: tweets.length,
    noteVerb: 'replies/quotes',
    estimatedApiCostUsd: 0,
  });
}

function applyQualifiedAuthorsToWatchlist(params: {
  store: GrowthStore;
  accountHandle: string;
  existingWatchlist: string[];
  counts: Map<string, { handle: string; name: string; followers: number; count: number }>;
  minThreshold: number;
  mode: 'x_api_likes' | 'apify_engagements';
  scannedItems: number;
  noteVerb: string;
  estimatedApiCostUsd: number;
}): WatchlistSyncResult {
  const existingLower = new Set(params.existingWatchlist.map((h) => cleanXHandle(h).toLowerCase()));
  const qualified = [...params.counts.values()]
    .filter((c) => c.count >= params.minThreshold)
    .sort((a, b) => b.count - a.count || b.followers - a.followers);

  const addedHandles: string[] = [];
  let alreadyWatchedCount = 0;
  const nextWatchlist = [...params.existingWatchlist];

  const qualifiedAuthors = qualified.map((q) => {
    const low = q.handle.toLowerCase();
    const already = existingLower.has(low);
    if (!already) {
      existingLower.add(low);
      nextWatchlist.push(q.handle);
      addedHandles.push(q.handle);
    } else {
      alreadyWatchedCount += 1;
    }

    const existingPerson = params.store.getPerson(q.handle);
    const shouldUpgradeWarmth =
      !existingPerson || existingPerson.warmthTier === 'stranger' || existingPerson.warmthTier === 'engaged';
    params.store.upsertPerson({
      handle: q.handle,
      displayName: q.name || existingPerson?.displayName,
      followers: q.followers || existingPerson?.followers,
      warmthTier: shouldUpgradeWarmth ? 'warm' : existingPerson.warmthTier,
      notes: existingPerson?.notes
        ? existingPerson.notes
        : `Auto-synced from ${q.count} ${params.noteVerb} by @${params.accountHandle}`,
    });

    return {
      handle: `@${q.handle}`,
      count: q.count,
      followers: q.followers,
      added: !already,
    };
  });

  if (addedHandles.length > 0) {
    params.store.upsertAccount({
      handle: params.accountHandle,
      watchlist: nextWatchlist,
    });
  }

  return {
    account: `@${params.accountHandle}`,
    mode: params.mode,
    minThreshold: params.minThreshold,
    scannedItems: params.scannedItems,
    qualifiedAuthors,
    addedHandles: addedHandles.map((h) => `@${h}`),
    alreadyWatchedCount,
    estimatedApiCostUsd: params.estimatedApiCostUsd,
  };
}
