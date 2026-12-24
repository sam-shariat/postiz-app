import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { cleanXHandle, type XTweet } from '../apify.js';
import {
  assertSafePublicUrl,
  extractExternalUrlsFromTweet,
  fetchAndClassifyAuthorLink,
  normalizePublicWebsiteUrl,
} from './context-reader.js';
import type {
  BrowserLikeRecord,
  BrowserReplyRecord,
  GrowthStore,
  PersonRecord,
  ThreadPeerRepliesRecord,
} from './db.js';
import { syncSinglePersonToGbrain } from './gbrain.js';
import { analyzeThreadPeerReplies } from './thread-context.js';

// Single-flight mutex so timeline harvests, thread peer scans, and browser likes never run overlapping Chromium processes
let BROWSER_MUTEX_CHAIN: Promise<void> = Promise.resolve();
let LAST_BROWSER_LIKE_MS = 0;
let LAST_BROWSER_REPLY_MS = 0;

export async function withBrowserLock<T>(fn: () => Promise<T>): Promise<T> {
  const prev = BROWSER_MUTEX_CHAIN;
  let release!: () => void;
  BROWSER_MUTEX_CHAIN = new Promise<void>((resolve) => {
    release = resolve;
  });
  await prev;
  try {
    return await fn();
  } finally {
    release();
  }
}

export function resolveAuthenticatedBrowserSession(
  store: GrowthStore,
  preferredHandle?: string,
): { sessionOwnerHandle: string; session: StoredBrowserSession } | null {
  if (preferredHandle) {
    const cleanPref = cleanXHandle(preferredHandle).toLowerCase();
    const pref = getXBrowserSession(store, cleanPref);
    if (pref) return { sessionOwnerHandle: cleanPref, session: pref };
  }
  for (const acct of store.listAccounts()) {
    const candidate = getXBrowserSession(store, acct.handle);
    if (candidate) return { sessionOwnerHandle: acct.handle.toLowerCase(), session: candidate };
  }
  return null;
}

const X_RATE_LIMIT_GQL_CODES = new Set([226, 326, 64, 88, 429]);

/**
 * Strict exact-account browser session lookup for write actions (like/reply).
 * Never falls back to another account's cookies and rejects verified username mismatches.
 */
export function resolveStrictAccountBrowserSession(
  store: GrowthStore,
  accountHandle: string,
): { session: StoredBrowserSession } | { error: string } {
  const clean = cleanXHandle(accountHandle).toLowerCase();
  if (!clean) {
    return { error: 'Invalid X account handle for VM browser session.' };
  }
  const session = getXBrowserSession(store, clean);
  if (!session) {
    return {
      error: `No VM X browser cookies saved for @${clean}. Open Cookie Settings for @${clean} to add auth_token + ct0.`,
    };
  }
  if (session.verifiedUsername) {
    const verifiedClean = cleanXHandle(session.verifiedUsername).toLowerCase();
    if (verifiedClean && verifiedClean !== clean) {
      return {
        error: `Cookie mismatch: saved session for @${clean} is verified as @${verifiedClean}.`,
      };
    }
  }
  return { session };
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Finds the index of the focal target tweet among all rendered `<article>` elements on an X thread page.
 * Avoids matching parent/ancestor tweets above or quoted tweets that merely link to the target status.
 */
export function findFocalArticleIndex(
  articles: Array<{ statusHrefs: string[] }>,
  tweetId: string,
): number {
  const cleanId = tweetId.trim();
  if (!cleanId) return -1;
  const rx = new RegExp(`/status/${escapeRegExp(cleanId)}(?:/|\\?|$)`);

  for (let i = 0; i < articles.length; i += 1) {
    const firstHref = articles[i]?.statusHrefs?.[0] ?? '';
    if (rx.test(firstHref)) return i;
  }

  for (let i = articles.length - 1; i >= 0; i -= 1) {
    const hrefs = articles[i]?.statusHrefs ?? [];
    if (hrefs.some((h) => rx.test(h))) return i;
  }

  return -1;
}

export function parseFavoriteTweetGraphqlResult(
  status: number,
  bodyText: string,
): { ok: boolean; rateLimited: boolean; error: string | null } {
  if (status === 403 || status === 429) {
    return { ok: false, rateLimited: true, error: `HTTP ${status}` };
  }
  let parsed: { errors?: Array<{ code?: number; message?: string }> } | null = null;
  if (bodyText.trim()) {
    try {
      parsed = JSON.parse(bodyText) as { errors?: Array<{ code?: number; message?: string }> };
    } catch {
      parsed = null;
    }
  }
  if (parsed && Array.isArray(parsed.errors) && parsed.errors.length > 0) {
    const first = parsed.errors[0];
    const code = Number(first?.code);
    const rateLimited = Number.isFinite(code) && X_RATE_LIMIT_GQL_CODES.has(code);
    const msg = `${Number.isFinite(code) ? `code ${code}: ` : ''}${first?.message ?? 'GraphQL error'}`;
    return { ok: false, rateLimited, error: msg };
  }
  if (status === 200) {
    return { ok: true, rateLimited: false, error: null };
  }
  return { ok: false, rateLimited: false, error: `HTTP ${status}` };
}

export function parseCreateTweetGraphqlResult(
  status: number,
  bodyText: string,
): { ok: boolean; replyTweetId: string | null; rateLimited: boolean; error: string | null } {
  if (status === 403 || status === 429) {
    return { ok: false, replyTweetId: null, rateLimited: true, error: `HTTP ${status}` };
  }
  type CreateTweetGqlPayload = {
    errors?: Array<{ code?: number; message?: string }>;
    data?: {
      create_tweet?: {
        tweet_results?: {
          result?: {
            rest_id?: string;
            tweet?: { rest_id?: string };
          };
        };
      };
    };
  };
  let parsed: CreateTweetGqlPayload | null = null;
  if (bodyText.trim()) {
    try {
      parsed = JSON.parse(bodyText) as CreateTweetGqlPayload;
    } catch {
      parsed = null;
    }
  }
  if (parsed && Array.isArray(parsed.errors) && parsed.errors.length > 0) {
    const first = parsed.errors[0];
    const code = Number(first?.code);
    const rateLimited = Number.isFinite(code) && X_RATE_LIMIT_GQL_CODES.has(code);
    const msg = `${Number.isFinite(code) ? `code ${code}: ` : ''}${first?.message ?? 'GraphQL error'}`;
    return { ok: false, replyTweetId: null, rateLimited, error: msg };
  }
  const resObj = parsed?.data?.create_tweet?.tweet_results?.result;
  const restId = resObj?.rest_id ?? resObj?.tweet?.rest_id ?? null;
  if (status === 200 && restId) {
    return { ok: true, replyTweetId: String(restId), rateLimited: false, error: null };
  }
  if (status === 200) {
    return {
      ok: false,
      replyTweetId: null,
      rateLimited: false,
      error: 'CreateTweet 200 returned no rest_id.',
    };
  }
  return { ok: false, replyTweetId: null, rateLimited: false, error: `HTTP ${status}` };
}

async function locateFocalArticleOnPage(page: import('playwright-core').Page, cleanTweetId: string) {
  await page.waitForSelector('article', { timeout: 15_000 }).catch(() => null);
  await page.waitForTimeout(1_000);
  const articles = await page.evaluate(() =>
    [...document.querySelectorAll('article')].map((a) => ({
      statusHrefs: [...a.querySelectorAll('a[href*="/status/"]')].map(
        (el) => el.getAttribute('href') || '',
      ),
    })),
  );
  const idx = findFocalArticleIndex(articles, cleanTweetId);
  if (idx < 0) return null;
  return page.locator('article').nth(idx);
}

export interface StoredXCookie {
  name: string;
  value: string;
  domain: string;
  path: string;
  httpOnly?: boolean;
  secure?: boolean;
  sameSite?: 'Lax' | 'Strict' | 'None';
  expires?: number;
}

export interface StoredBrowserSession {
  handle: string;
  cookies: StoredXCookie[];
  verifiedUsername: string | null;
  updatedAt: string;
  lastError: string | null;
}

export interface BrowserSessionPublicStatus {
  handle: string;
  configured: boolean;
  hasAuthToken: boolean;
  hasCt0: boolean;
  cookieCount: number;
  verifiedUsername: string | null;
  updatedAt: string | null;
  lastError: string | null;
  chromiumAvailable: boolean;
}

const SESSION_KEY_PREFIX = 'x_browser_session_';

export function resolveChromiumExecutablePath(): string | null {
  const candidates = [
    process.env.PLAYWRIGHT_EXECUTABLE_PATH?.trim(),
    '/usr/bin/chromium-browser',
    '/usr/bin/chromium',
    '/usr/bin/google-chrome',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  ].filter((p): p is string => Boolean(p));

  for (const p of candidates) {
    try {
      if (fs.existsSync(p)) return p;
    } catch {
      // keep checking candidates
    }
  }
  return null;
}

export function normalizeXCookiesInput(input: {
  authToken?: string;
  ct0?: string;
  cookiesJson?: string | unknown[];
}): StoredXCookie[] {
  const out: StoredXCookie[] = [];
  const seen = new Set<string>();

  const pushCookie = (raw: Partial<StoredXCookie>) => {
    const name = String(raw.name ?? '').trim();
    const value = String(raw.value ?? '').trim();
    if (!name || !value) return;
    const domain = String(raw.domain ?? '.x.com').trim() || '.x.com';
    const key = `${name}:${domain}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push({
      name,
      value,
      domain: domain.startsWith('.') ? domain : `.${domain.replace(/^\.+/, '')}`,
      path: String(raw.path ?? '/').trim() || '/',
      httpOnly: raw.httpOnly !== undefined ? Boolean(raw.httpOnly) : name === 'auth_token',
      secure: raw.secure !== undefined ? Boolean(raw.secure) : true,
      sameSite: raw.sameSite === 'Strict' || raw.sameSite === 'None' ? raw.sameSite : 'Lax',
      ...(typeof raw.expires === 'number' && Number.isFinite(raw.expires) ? { expires: raw.expires } : {}),
    });
  };

  if (input.cookiesJson) {
    try {
      const parsed =
        typeof input.cookiesJson === 'string'
          ? (JSON.parse(input.cookiesJson) as unknown)
          : input.cookiesJson;
      if (Array.isArray(parsed)) {
        for (const item of parsed) {
          if (!item || typeof item !== 'object') continue;
          const obj = item as Record<string, unknown>;
          const domain = String(obj.domain ?? '.x.com');
          if (!/x\.com|twitter\.com/i.test(domain)) continue;
          pushCookie({
            name: String(obj.name ?? ''),
            value: String(obj.value ?? ''),
            domain: domain.replace('twitter.com', 'x.com'),
            path: typeof obj.path === 'string' ? obj.path : '/',
            httpOnly: typeof obj.httpOnly === 'boolean' ? obj.httpOnly : undefined,
            secure: typeof obj.secure === 'boolean' ? obj.secure : true,
          });
        }
      }
    } catch {
      throw new Error('Invalid cookiesJson format: expected a JSON array of browser cookies.');
    }
  }

  if (input.authToken?.trim()) {
    pushCookie({ name: 'auth_token', value: input.authToken.trim(), domain: '.x.com', httpOnly: true, secure: true });
  }
  if (input.ct0?.trim()) {
    pushCookie({ name: 'ct0', value: input.ct0.trim(), domain: '.x.com', httpOnly: false, secure: true });
  }

  return out;
}

export function saveXBrowserSession(
  store: GrowthStore,
  handle: string,
  input: {
    authToken?: string;
    ct0?: string;
    cookiesJson?: string | unknown[];
    verifiedUsername?: string | null;
    lastError?: string | null;
  },
): BrowserSessionPublicStatus {
  const clean = cleanXHandle(handle);
  if (!clean) throw new Error(`Invalid handle: "${handle}"`);

  const cookies = normalizeXCookiesInput(input);
  const key = `${SESSION_KEY_PREFIX}${clean.toLowerCase()}`;
  if (cookies.length === 0) {
    store.setSetting(key, '');
    return getXBrowserSessionStatus(store, clean);
  }

  const hasAuth = cookies.some((c) => c.name === 'auth_token');
  const hasCt0 = cookies.some((c) => c.name === 'ct0');
  if (!hasAuth || !hasCt0) {
    throw new Error('Both `auth_token` and `ct0` X cookies are required for authenticated VM browsing.');
  }

  const session: StoredBrowserSession = {
    handle: clean,
    cookies,
    verifiedUsername: input.verifiedUsername ?? null,
    updatedAt: new Date().toISOString(),
    lastError: input.lastError ?? null,
  };
  store.setSetting(key, JSON.stringify(session));
  return getXBrowserSessionStatus(store, clean);
}

export function getXBrowserSession(store: GrowthStore, handle: string): StoredBrowserSession | null {
  const clean = cleanXHandle(handle);
  if (!clean) return null;
  const raw = store.getSetting(`${SESSION_KEY_PREFIX}${clean.toLowerCase()}`);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as StoredBrowserSession;
    if (!parsed || !Array.isArray(parsed.cookies) || parsed.cookies.length === 0) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function getXBrowserSessionStatus(store: GrowthStore, handle: string): BrowserSessionPublicStatus {
  const clean = cleanXHandle(handle);
  const s = getXBrowserSession(store, clean);
  const chromiumAvailable = Boolean(resolveChromiumExecutablePath());
  if (!s) {
    return {
      handle: `@${clean}`,
      configured: false,
      hasAuthToken: false,
      hasCt0: false,
      cookieCount: 0,
      verifiedUsername: null,
      updatedAt: null,
      lastError: null,
      chromiumAvailable,
    };
  }
  return {
    handle: `@${clean}`,
    configured: true,
    hasAuthToken: s.cookies.some((c) => c.name === 'auth_token'),
    hasCt0: s.cookies.some((c) => c.name === 'ct0'),
    cookieCount: s.cookies.length,
    verifiedUsername: s.verifiedUsername ?? null,
    updatedAt: s.updatedAt ?? null,
    lastError: s.lastError ?? null,
    chromiumAvailable,
  };
}

/**
 * Recursively extracts structured XTweet objects from both legacy X GraphQL payloads
 * (`x.com/i/api/graphql/*`) and the 2026 `api.x.com/graphql/*` (`UserOriginalsTimeline`,
 * `UserRepliesTimeline`, `details`/`counts`/`core`) schema.
 */
export function extractTweetsFromGraphQlPayload(
  payload: unknown,
  options?: { targetAuthorFilter?: string },
): XTweet[] {
  const results = new Map<string, XTweet>();
  const targetLower = options?.targetAuthorFilter
    ? cleanXHandle(options.targetAuthorFilter).toLowerCase()
    : null;

  const tryParseTweetResult = (node: unknown) => {
    if (!node || typeof node !== 'object') return;
    const obj = node as Record<string, unknown>;
    const tweetObj =
      obj.__typename === 'TweetWithVisibilityResults' && obj.tweet && typeof obj.tweet === 'object'
        ? (obj.tweet as Record<string, unknown>)
        : obj;

    const legacy = tweetObj.legacy as Record<string, unknown> | undefined;
    const details = tweetObj.details as Record<string, unknown> | undefined;
    const counts = tweetObj.counts as Record<string, unknown> | undefined;
    const restId = String(tweetObj.rest_id ?? legacy?.id_str ?? '').trim();
    if (!/^\d{10,25}$/.test(restId) || (!legacy && !details)) return;

    // Extract author from core.user_results.result (supports both legacy and 2026 user.core + relationship_counts)
    const core = tweetObj.core as Record<string, unknown> | undefined;
    const userRes = (core?.user_results as Record<string, unknown> | undefined)?.result as
      | Record<string, unknown>
      | undefined;
    const userLegacy = userRes?.legacy as Record<string, unknown> | undefined;
    const userCore = userRes?.core as Record<string, unknown> | undefined;
    const userRelCounts = userRes?.relationship_counts as Record<string, unknown> | undefined;
    const authorHandle = cleanXHandle(
      String(userCore?.screen_name ?? userLegacy?.screen_name ?? ''),
    );
    const authorName = String(userCore?.name ?? userLegacy?.name ?? authorHandle).trim();
    if (!authorHandle) return;

    const fullTextCandidate = String(details?.full_text ?? legacy?.full_text ?? '').trim();
    const isRetweet = Boolean(
      tweetObj.retweeted_status_result ||
        tweetObj.repost_results ||
        legacy?.retweeted_status_result ||
        fullTextCandidate.startsWith('RT @'),
    );
    if (isRetweet) return;

    if (targetLower && authorHandle.toLowerCase() !== targetLower) {
      return;
    }

    // Long posts >280 chars live inside note_tweet.note_tweet_results.result.text
    const noteTweet = tweetObj.note_tweet as Record<string, unknown> | undefined;
    const noteText = String(
      ((noteTweet?.note_tweet_results as Record<string, unknown> | undefined)?.result as Record<string, unknown> | undefined)
        ?.text ?? '',
    ).trim();
    const rawText = (noteText || fullTextCandidate).trim();
    if (!rawText) return;

    const detailsCreatedMs = Number(details?.created_at_ms ?? 0);
    const legacyCreatedAt = String(legacy?.created_at ?? '').trim();
    const parsedLegacyMs = legacyCreatedAt ? Date.parse(legacyCreatedAt) : NaN;
    const createdAtMs =
      Number.isFinite(detailsCreatedMs) && detailsCreatedMs > 0
        ? detailsCreatedMs
        : Number.isFinite(parsedLegacyMs)
          ? parsedLegacyMs
          : 0;
    const createdAt =
      legacyCreatedAt || (createdAtMs > 0 ? new Date(createdAtMs).toUTCString() : '');

    const viewsObj = tweetObj.views as Record<string, unknown> | undefined;
    const replyUserObj = (
      (tweetObj.reply_to_user_results as Record<string, unknown> | undefined)?.result as
        | Record<string, unknown>
        | undefined
    )?.core as Record<string, unknown> | undefined;
    const replyUserLegacy = (
      (tweetObj.reply_to_user_results as Record<string, unknown> | undefined)?.result as
        | Record<string, unknown>
        | undefined
    )?.legacy as Record<string, unknown> | undefined;

    const rawInReplyHandle =
      legacy?.in_reply_to_screen_name ??
      replyUserObj?.screen_name ??
      replyUserLegacy?.screen_name ??
      null;
    const inReplyToHandle = rawInReplyHandle ? cleanXHandle(String(rawInReplyHandle)) : null;

    const replyToResult = (tweetObj.reply_to_results as Record<string, unknown> | undefined)?.result as
      | Record<string, unknown>
      | undefined;
    const rawInReplyId = legacy?.in_reply_to_status_id_str ?? replyToResult?.rest_id ?? null;
    const inReplyToId = rawInReplyId ? String(rawInReplyId).trim() : null;

    const quotedResult = (
      (tweetObj.quoted_status_result ?? tweetObj.quoted_tweet_results) as Record<string, unknown> | undefined
    )?.result as Record<string, unknown> | undefined;
    const quotedLegacy = quotedResult?.legacy as Record<string, unknown> | undefined;
    const quotedDetails = quotedResult?.details as Record<string, unknown> | undefined;
    const quotedUserRes = (
      (quotedResult?.core as Record<string, unknown> | undefined)?.user_results as
        | Record<string, unknown>
        | undefined
    )?.result as Record<string, unknown> | undefined;
    const quotedAuthor = cleanXHandle(
      String(
        (quotedUserRes?.core as Record<string, unknown> | undefined)?.screen_name ??
          (quotedUserRes?.legacy as Record<string, unknown> | undefined)?.screen_name ??
          '',
      ),
    );
    const quotedTextRaw = quotedDetails?.full_text ?? quotedLegacy?.full_text;

    const parsed: XTweet = {
      id: restId,
      url: `https://x.com/${authorHandle}/status/${restId}`,
      text: rawText,
      createdAt,
      createdAtMs,
      authorHandle,
      authorName: authorName || authorHandle,
      authorFollowers: Number(userRelCounts?.followers ?? userLegacy?.followers_count ?? 0) || 0,
      likes: Number(counts?.favorite_count ?? legacy?.favorite_count ?? 0) || 0,
      replies: Number(counts?.reply_count ?? legacy?.reply_count ?? 0) || 0,
      reposts: Number(counts?.retweet_count ?? legacy?.retweet_count ?? 0) || 0,
      quotes: Number(counts?.quote_count ?? legacy?.quote_count ?? 0) || 0,
      bookmarks: Number(counts?.bookmark_count ?? legacy?.bookmark_count ?? 0) || 0,
      views: Number(viewsObj?.count ?? 0) || 0,
      isReply: Boolean(inReplyToId || inReplyToHandle || tweetObj.reply_to_results || tweetObj.reply_to_user_results),
      isRetweet: false,
      isQuote: Boolean(legacy?.is_quote_status || quotedTextRaw || quotedResult),
      quotedText: quotedTextRaw ? String(quotedTextRaw).trim() : null,
      quotedAuthor: quotedAuthor || null,
      inReplyToHandle,
      inReplyToId,
    };
    results.set(restId, parsed);
  };

  const stack: unknown[] = [payload];
  const visited = new Set<unknown>();
  let steps = 0;
  while (stack.length > 0 && steps < 25_000) {
    steps += 1;
    const cur = stack.pop();
    if (!cur || typeof cur !== 'object' || visited.has(cur)) continue;
    visited.add(cur);

    if (Array.isArray(cur)) {
      for (const item of cur) stack.push(item);
      continue;
    }

    const rec = cur as Record<string, unknown>;
    if (rec.__typename === 'Tweet' || rec.__typename === 'TweetWithVisibilityResults' || (rec.rest_id && rec.legacy)) {
      tryParseTweetResult(rec);
    }
    for (const val of Object.values(rec)) {
      if (val && typeof val === 'object') stack.push(val);
    }
  }

  return [...results.values()];
}

async function launchXBrowserContext(cookies: StoredXCookie[]) {
  const { chromium } = await import('playwright-core');
  const executablePath = resolveChromiumExecutablePath();
  if (!executablePath) {
    throw new Error(
      'Chromium binary not found on host/container (checked PLAYWRIGHT_EXECUTABLE_PATH and /usr/bin/chromium-browser).',
    );
  }
  const browser = await chromium.launch({
    headless: true,
    executablePath,
    args: [
      '--no-sandbox',
      '--disable-setuid-sandbox',
      '--disable-dev-shm-usage',
      '--disable-blink-features=AutomationControlled',
    ],
  });
  const context = await browser.newContext({
    viewport: { width: 1366, height: 900 },
    locale: 'en-US',
    userAgent:
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  });
  if (cookies.length > 0) {
    await context.addCookies(cookies);
  }
  return { browser, context };
}

/**
 * Verifies whether stored X session cookies actually authenticate against x.com/home without hitting a login redirect.
 */
export async function verifyXBrowserSession(
  store: GrowthStore,
  handle: string,
): Promise<{
  ok: boolean;
  authenticated: boolean;
  currentUrl: string;
  message: string;
  status: BrowserSessionPublicStatus;
}> {
  const clean = cleanXHandle(handle);
  const session = getXBrowserSession(store, clean);
  if (!session) {
    return {
      ok: false,
      authenticated: false,
      currentUrl: '',
      message: 'No browser cookies saved yet for this account.',
      status: getXBrowserSessionStatus(store, clean),
    };
  }

  return withBrowserLock(async () => {
    const { browser, context } = await launchXBrowserContext(session.cookies);
    let seenAuthedApi = false;
    let detectedHandle: string | null = null;
    const pendingApiReads: Array<Promise<void>> = [];

    try {
      const page = await context.newPage();
      page.on('response', (res) => {
        if (res.status() !== 200) return;
        const url = res.url();
        if (
          !/\/(?:i\/api\/)?1\.1\/account\/settings\.json|\/graphql\/[^?]*?(?:HomeTimeline|Viewer|AccountSwitcher|fetchNotificationBadgeCountsQuery|earlyActiveUserRequestQuery)/i.test(
            url,
          )
        ) {
          return;
        }
        seenAuthedApi = true;
        if (/\/1\.1\/account\/settings\.json/i.test(url)) {
          pendingApiReads.push(
            res
              .json()
              .then((json: unknown) => {
                const screenName =
                  json && typeof json === 'object' && 'screen_name' in json
                    ? String((json as { screen_name?: unknown }).screen_name ?? '').trim()
                    : '';
                if (/^[A-Za-z0-9_]{1,15}$/.test(screenName)) {
                  detectedHandle = screenName;
                }
              })
              .catch(() => {}),
          );
        }
      });

      await page.goto('https://x.com/home', { waitUntil: 'domcontentloaded', timeout: 30_000 });

      const deadline = Date.now() + 15_000;
      let currentUrl = page.url();
      let loginGate = false;
      let challengeGate = false;
      let domAuthenticated = false;

      while (Date.now() < deadline) {
        currentUrl = page.url();
        if (/\/i\/flow\/login|\/login/i.test(currentUrl)) {
          loginGate = true;
          break;
        }
        if (/\/account\/access/i.test(currentUrl)) {
          challengeGate = true;
          break;
        }
        domAuthenticated = await page
          .locator(
            '[data-testid="AppTabBar_Profile_Link"], [data-testid="SideNav_AccountSwitcher_Button"], [data-testid="SideNav_NewTweet_Button"], [data-testid="primaryColumn"]',
          )
          .count()
          .then((n) => n > 0)
          .catch(() => false);
        if (domAuthenticated || seenAuthedApi) break;
        await page.waitForTimeout(500);
      }

      currentUrl = page.url();
      if (/\/i\/flow\/login|\/login/i.test(currentUrl)) loginGate = true;
      if (/\/account\/access/i.test(currentUrl)) challengeGate = true;

      if (pendingApiReads.length > 0) {
        await Promise.race([
          Promise.allSettled(pendingApiReads),
          new Promise<void>((resolve) => setTimeout(resolve, 2_000)),
        ]);
      }

      const authenticated = !loginGate && !challengeGate && (domAuthenticated || seenAuthedApi);
      if (authenticated && !detectedHandle) {
        const reserved = new Set(['home', 'explore', 'notifications', 'messages', 'i', 'search', 'settings', 'compose']);
        const domHandle = await page
          .evaluate((reservedList: string[]) => {
            const skip = new Set(reservedList);
            const candidates = [
              document.querySelector('[data-testid="AppTabBar_Profile_Link"]'),
              document.querySelector('a[aria-label="Profile"]'),
              ...[...document.querySelectorAll('header a[href]')].find(
                (el) => el.textContent?.trim() === 'Profile',
              )
                ? [
                    [...document.querySelectorAll('header a[href]')].find(
                      (el) => el.textContent?.trim() === 'Profile',
                    )!,
                  ]
                : [],
            ].filter(Boolean) as Element[];
            for (const el of candidates) {
              const href = el.getAttribute('href')?.trim() ?? '';
              const m = /^\/([A-Za-z0-9_]{1,15})$/.exec(href);
              if (m?.[1] && !skip.has(m[1].toLowerCase())) return m[1];
            }
            const switcher = document.querySelector('[data-testid="SideNav_AccountSwitcher_Button"]');
            const swMatch = switcher?.textContent ? /@([A-Za-z0-9_]{1,15})/.exec(switcher.textContent) : null;
            if (swMatch?.[1]) return swMatch[1];
            const headerText = document.querySelector('header')?.textContent ?? '';
            const hdrMatch = /@([A-Za-z0-9_]{1,15})\b/.exec(headerText);
            return hdrMatch?.[1] ?? null;
          }, [...reserved])
          .catch(() => null);
        if (domHandle) detectedHandle = domHandle;
      }

      if (authenticated && detectedHandle && detectedHandle.toLowerCase() !== clean.toLowerCase()) {
        const mismatchMsg = `Cookies belong to @${detectedHandle}, expected @${clean}. Switch to @${clean} on x.com before copying auth_token & ct0.`;
        session.verifiedUsername = null;
        session.lastError = `Cookies belong to @${detectedHandle}, expected @${clean}`;
        session.updatedAt = new Date().toISOString();
        store.setSetting(`${SESSION_KEY_PREFIX}${clean.toLowerCase()}`, JSON.stringify(session));
        return {
          ok: false,
          authenticated: false,
          currentUrl,
          message: mismatchMsg,
          status: getXBrowserSessionStatus(store, clean),
        };
      }

      if (authenticated) {
        const verifiedHandle = detectedHandle ?? clean;
        session.verifiedUsername = verifiedHandle;
        session.lastError = null;
        session.updatedAt = new Date().toISOString();
        store.setSetting(`${SESSION_KEY_PREFIX}${clean.toLowerCase()}`, JSON.stringify(session));
        return {
          ok: true,
          authenticated: true,
          currentUrl,
          message: `Authenticated browser session verified for @${verifiedHandle}.`,
          status: getXBrowserSessionStatus(store, clean),
        };
      }

      const pageTitle = await page.title().catch(() => '');
      const diagnostic = loginGate
        ? 'Cookies expired or invalid (redirected to login). Re-copy auth_token & ct0 from x.com.'
        : challengeGate
          ? 'X requested an account security/unlock check (/account/access). Open x.com in your browser to clear it, then re-copy cookies.'
          : `Could not confirm logged-in X home screen at ${currentUrl}${pageTitle ? ` (title: "${pageTitle}")` : ''} after 15s.`;
      session.verifiedUsername = null;
      session.lastError = diagnostic;
      session.updatedAt = new Date().toISOString();
      store.setSetting(`${SESSION_KEY_PREFIX}${clean.toLowerCase()}`, JSON.stringify(session));

      return {
        ok: false,
        authenticated: false,
        currentUrl,
        message: diagnostic,
        status: getXBrowserSessionStatus(store, clean),
      };
    } finally {
      await browser.close();
    }
  });
}

/**
 * One-time credential login helper on the VM Chromium browser.
 * If X raises a CAPTCHA / anti-bot / 2FA challenge, immediately stops and returns
 * `{ challengeRequired: true, screenshotBase64 }` rather than bypassing anything.
 */
export async function attemptXBrowserCredentialLogin(params: {
  store: GrowthStore;
  handle: string;
  username: string;
  password: string;
  emailOrPhone?: string;
}): Promise<{
  ok: boolean;
  authenticated: boolean;
  challengeRequired: boolean;
  message: string;
  screenshotBase64?: string;
  status: BrowserSessionPublicStatus;
}> {
  const clean = cleanXHandle(params.handle);
  const { browser, context } = await launchXBrowserContext([]);
  try {
    const page = await context.newPage();
    await page.goto('https://x.com/i/flow/login', { waitUntil: 'domcontentloaded', timeout: 30_000 });
    await page.waitForTimeout(2_500);

    const userInput = page.locator('input[autocomplete="username"], input[name="text"]').first();
    if ((await userInput.count()) === 0) {
      const shot = (await page.screenshot({ type: 'jpeg', quality: 65 })).toString('base64');
      return {
        ok: false,
        authenticated: false,
        challengeRequired: true,
        message: 'X login form did not render (possible block/challenge on VM IP). Use the 10-second auth_token + ct0 cookie import instead.',
        screenshotBase64: shot,
        status: getXBrowserSessionStatus(params.store, clean),
      };
    }

    await userInput.fill(params.username.trim().replace(/^@/, ''));
    await page.keyboard.press('Enter');
    await page.waitForTimeout(2_200);

    // Occasional unusual-activity identifier step (email/phone)
    const verifyInput = page.locator('input[data-testid="ocfEnterTextTextInput"]');
    if ((await verifyInput.count()) > 0 && params.emailOrPhone?.trim()) {
      await verifyInput.fill(params.emailOrPhone.trim());
      await page.keyboard.press('Enter');
      await page.waitForTimeout(2_000);
    }

    const passInput = page.locator('input[name="password"], input[type="password"]').first();
    if ((await passInput.count()) === 0) {
      const shot = (await page.screenshot({ type: 'jpeg', quality: 65 })).toString('base64');
      return {
        ok: false,
        authenticated: false,
        challengeRequired: true,
        message: 'X requested extra verification / CAPTCHA before password step. Paste auth_token + ct0 cookies instead.',
        screenshotBase64: shot,
        status: getXBrowserSessionStatus(params.store, clean),
      };
    }

    await passInput.fill(params.password);
    await page.keyboard.press('Enter');
    await page.waitForTimeout(4_000);

    const cookies = await context.cookies('https://x.com');
    const authCookie = cookies.find((c) => c.name === 'auth_token');
    const ct0Cookie = cookies.find((c) => c.name === 'ct0');

    if (authCookie && ct0Cookie && !/\/i\/flow\/login/i.test(page.url())) {
      const status = saveXBrowserSession(params.store, clean, {
        cookiesJson: cookies,
        verifiedUsername: clean,
        lastError: null,
      });
      return {
        ok: true,
        authenticated: true,
        challengeRequired: false,
        message: `Logged into X in VM browser and persisted ${cookies.length} session cookies for @${clean}.`,
        status,
      };
    }

    const shot = (await page.screenshot({ type: 'jpeg', quality: 65 })).toString('base64');
    return {
      ok: false,
      authenticated: false,
      challengeRequired: true,
      message: `X asked for 2FA or challenge verification at ${page.url()}. Paste auth_token & ct0 cookies from your logged-in Chrome browser instead.`,
      screenshotBase64: shot,
      status: getXBrowserSessionStatus(params.store, clean),
    };
  } finally {
    await browser.close();
  }
}

export interface BrowserHarvestProgress {
  stage: 'opening_profile' | 'scrolling_timeline' | 'scrolling_replies' | 'indexing_vectors' | 'done' | 'error';
  currentUrl: string;
  scrollStep: number;
  maxSteps: number;
  capturedCount: number;
  graphqlResponsesCaptured: number;
  skippedRetweetsCount: number;
  message: string;
}

/**
 * Scrolls `https://x.com/<handle>` and `https://x.com/<handle>/with_replies` inside headless VM Chromium
 * while intercepting X's live GraphQL (`UserTweets`, `UserRepliesTimeline`, `UserTweetsAndReplies`, etc.)
 * JSON responses + DOM fallback, capturing hundreds of historical posts & replies that X Search hides or truncates.
 */
export async function harvestAccountTimelineViaBrowser(params: {
  store: GrowthStore;
  handle: string;
  sessionHandle?: string;
  includeReplies?: boolean;
  maxPosts?: number;
  maxScrollStepsPerTab?: number;
  onProgress?: (progress: BrowserHarvestProgress) => void;
}): Promise<{
  tweets: XTweet[];
  graphqlResponsesCaptured: number;
  skippedRetweetsCount: number;
  scrollStepsExecuted: number;
  urlsVisited: string[];
}> {
  const clean = cleanXHandle(params.handle);
  if (!clean) throw new Error(`Invalid handle: "${params.handle}"`);

  let sessionOwnerHandle = '';
  let session =
    params.sessionHandle ? getXBrowserSession(params.store, params.sessionHandle) : null;
  if (session) {
    sessionOwnerHandle = cleanXHandle(params.sessionHandle ?? '').toLowerCase();
  }
  // Prefer connected own-account sessions first so reference handles use your logged-in X session without overwriting anything
  if (!session) {
    for (const acct of params.store.listAccounts()) {
      const candidate = getXBrowserSession(params.store, acct.handle);
      if (candidate) {
        session = candidate;
        sessionOwnerHandle = acct.handle.toLowerCase();
        break;
      }
    }
  }
  if (!session) {
    session = getXBrowserSession(params.store, clean);
    if (session) sessionOwnerHandle = clean.toLowerCase();
  }
  if (!session) {
    throw new Error(
      `No VM X browser session configured yet (checked @${clean} and connected accounts). Save auth_token + ct0 cookies first.`,
    );
  }

  const maxPosts = Math.min(1000, Math.max(20, Math.round(params.maxPosts ?? 500)));
  const maxSteps = Math.min(120, Math.max(10, Math.round(params.maxScrollStepsPerTab ?? 80)));
  const includeReplies = params.includeReplies !== false;

  return withBrowserLock(async () => {
  const { browser, context } = await launchXBrowserContext(session.cookies);
  const collected = new Map<string, XTweet>();
  const pendingParses: Array<Promise<void>> = [];
  let graphqlResponsesCaptured = 0;
  let skippedRetweetsCount = 0;
  let scrollStepsExecuted = 0;
  const urlsVisited: string[] = [];

  const emit = (stage: BrowserHarvestProgress['stage'], currentUrl: string, scrollStep: number, message: string) => {
    console.error(`[x-growth-browser] @${clean} [${stage}] step=${scrollStep}/${maxSteps} captured=${collected.size} gql=${graphqlResponsesCaptured} — ${message}`);
    params.onProgress?.({
      stage,
      currentUrl,
      scrollStep,
      maxSteps,
      capturedCount: collected.size,
      graphqlResponsesCaptured,
      skippedRetweetsCount,
      message,
    });
  };

  try {
    const page = await context.newPage();

    page.on('response', (res) => {
      const url = res.url();
      // Strictly intercept tweet/timeline GraphQL feeds (both api.x.com/graphql/* & x.com/i/api/graphql/*)
      // Ignoring background polling queries like earlyActiveUserRequestQuery / viewer_context.json prevents response-body deadlocks.
      const isTimelineGraphQl =
        /\/graphql\/[^?]*?(?:UserOriginalsTimeline|UserRepliesTimeline|UserTweets|UserTweetsAndReplies|UserMedia|TweetDetail|SearchTimeline|HomeTimeline|ListLatestTweetsTimeline)/i.test(
          url,
        );
      if (!isTimelineGraphQl) return;
      if (res.status() !== 200) return;

      const job = Promise.race([
        res.json(),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 6_000)),
      ])
        .then((json: unknown) => {
          if (!json) return;
          const parsed = extractTweetsFromGraphQlPayload(json, { targetAuthorFilter: clean });
          if (parsed.length > 0) {
            graphqlResponsesCaptured += 1;
            for (const t of parsed) collected.set(t.id, t);
          } else {
            // Detect other-author entries / reposts inside timeline batches so progress accurately reflects skips
            try {
              const allAuthorsInBatch = extractTweetsFromGraphQlPayload(json);
              const nonTargetCount = allAuthorsInBatch.filter(
                (t) => t.authorHandle.toLowerCase() !== clean.toLowerCase(),
              ).length;
              if (nonTargetCount > 0) {
                skippedRetweetsCount += nonTargetCount;
                graphqlResponsesCaptured += 1;
              }
            } catch {}
          }
          // Count explicit retweeted_status_result / repost nodes or filtered other-author entries alongside parsed items
          try {
            const rawStr = JSON.stringify(json);
            const rtMatches = rawStr.match(/"retweeted_status_result"|"repost_results"/g);
            if (rtMatches) {
              skippedRetweetsCount += rtMatches.length;
            } else if (parsed.length > 0) {
              const allAuthorsInBatch = extractTweetsFromGraphQlPayload(json);
              const extraOthers = allAuthorsInBatch.length - parsed.length;
              if (extraOthers > 0) {
                skippedRetweetsCount += extraOthers;
              }
            }
          } catch {}
        })
        .catch(() => {});
      pendingParses.push(job);
    });

    const tabs: Array<{ url: string; stage: BrowserHarvestProgress['stage'] }> = [
      { url: `https://x.com/${clean}`, stage: 'scrolling_timeline' },
    ];
    if (includeReplies) {
      tabs.push({ url: `https://x.com/${clean}/with_replies`, stage: 'scrolling_replies' });
    }

    for (const tab of tabs) {
      if (collected.size >= maxPosts) break;
      urlsVisited.push(tab.url);
      emit('opening_profile', tab.url, 0, `Opening ${tab.url}...`);
      await page.goto(tab.url, { waitUntil: 'domcontentloaded', timeout: 30_000 });
      await page.waitForTimeout(3_000);

      if (/\/i\/flow\/login|\/login/i.test(page.url())) {
        throw new Error(
          `X redirected to login while visiting ${tab.url}. Your auth_token/ct0 session cookies may have expired.`,
        );
      }

      const drainPendingParses = () =>
        pendingParses.length > 0
          ? Promise.race([
              Promise.allSettled(pendingParses.splice(0, pendingParses.length)),
              new Promise<void>((r) => setTimeout(r, 6_000)),
            ])
          : Promise.resolve();

      let staleRounds = 0;
      for (let step = 0; step < maxSteps; step++) {
        if (collected.size >= maxPosts) break;
        await drainPendingParses();
        const prevCount = collected.size;

        // DOM fallback ONLY populates tweets missing from GraphQL (never overwrites full GraphQL metadata)
        const domCards = await page
          .evaluate((targetHandle: string) => {
            const out: Array<{
              id: string;
              url: string;
              text: string;
              createdAt: string;
              isReply: boolean;
            }> = [];
            const articles = document.querySelectorAll('article[data-testid="tweet"]');
            articles.forEach((art) => {
              const timeEl = art.querySelector('time');
              const linkEl = timeEl?.closest('a') as HTMLAnchorElement | null;
              const href = linkEl?.getAttribute('href') || '';
              const m = href.match(/^\/([^/]+)\/status\/(\d{10,25})/);
              if (!m) return;
              if (m[1]!.toLowerCase() !== targetHandle.toLowerCase()) return;
              const textEl = art.querySelector('[data-testid="tweetText"]');
              const text = textEl?.textContent?.trim() || '';
              if (!text) return;
              const socialCtx = art.querySelector('[data-testid="socialContext"]')?.textContent || '';
              if (/reposted/i.test(socialCtx)) return;
              out.push({
                id: m[2]!,
                url: `https://x.com/${m[1]}/status/${m[2]}`,
                text,
                createdAt: timeEl?.getAttribute('datetime') || '',
                isReply: /replying to/i.test(art.textContent || ''),
              });
            });
            return out;
          }, clean)
          .catch(() => []);

        for (const d of domCards) {
          if (!collected.has(d.id)) {
            const ms = Date.parse(d.createdAt);
            collected.set(d.id, {
              id: d.id,
              url: d.url,
              text: d.text,
              createdAt: d.createdAt,
              createdAtMs: Number.isFinite(ms) ? ms : 0,
              authorHandle: clean,
              authorName: clean,
              authorFollowers: 0,
              likes: 0,
              replies: 0,
              reposts: 0,
              quotes: 0,
              bookmarks: 0,
              views: 0,
              isReply: d.isReply,
              isRetweet: false,
              isQuote: false,
              quotedText: null,
              quotedAuthor: null,
            });
          }
        }

        scrollStepsExecuted += 1;
        await page.evaluate((round: number) => {
          // Occasional tiny nudge up on stalled virtualizer triggers lazy load of older timeline pages
          if (round === 3 || round === 6) {
            window.scrollBy(0, -600);
          }
          window.scrollTo(0, document.documentElement.scrollHeight);
        }, staleRounds);
        await page.waitForTimeout(1_600 + (step % 3) * 200);
        await drainPendingParses();

        emit(
          tab.stage,
          tab.url,
          step + 1,
          `Scrolled ${tab.url.endsWith('with_replies') ? 'Replies tab' : 'Main timeline'} (step ${step + 1}/${maxSteps}, captured ${collected.size})`,
        );

        if (collected.size === prevCount) {
          staleRounds += 1;
          if (staleRounds >= 9) break;
        } else {
          staleRounds = 0;
        }
      }
    }

    await Promise.race([
      Promise.allSettled(pendingParses),
      new Promise<void>((r) => setTimeout(r, 4_000)),
    ]);
    // Only refresh verifiedUsername/updatedAt under the actual authenticated session owner (never overwrite target reference handle!)
    if (sessionOwnerHandle) {
      session.updatedAt = new Date().toISOString();
      params.store.setSetting(`${SESSION_KEY_PREFIX}${sessionOwnerHandle}`, JSON.stringify(session));
    }

    return {
      tweets: [...collected.values()].sort((a, b) => b.createdAtMs - a.createdAtMs).slice(0, maxPosts),
      graphqlResponsesCaptured,
      skippedRetweetsCount,
      scrollStepsExecuted,
      urlsVisited,
    };
  } finally {
    await browser.close();
  }
  });
}

/**
 * Opens a tweet's status page in VM Chromium, intercepts `TweetDetail` GraphQL payloads,
 * ranks the 3-5 most natural human peer replies (filtering spam/bots/AI essays),
 * and caches the result in SQLite (`thread_peer_replies`) for 12h.
 */
export async function fetchThreadPeerRepliesViaBrowser(params: {
  store: GrowthStore;
  postUrl: string;
  postId: string;
  authorHandle: string;
  focalPostText: string;
  sessionHandle?: string;
  maxScrollSteps?: number;
  cacheTtlHours?: number;
  forceRescan?: boolean;
}): Promise<{
  ok: boolean;
  cached: boolean;
  record: ThreadPeerRepliesRecord | null;
  error?: string;
}> {
  const cleanPostId = params.postId.trim();
  const cleanAuthor = cleanXHandle(params.authorHandle);
  const ttlHours = params.cacheTtlHours ?? 12;

  if (!params.forceRescan) {
    const cached = params.store.getThreadPeerReplies(cleanPostId, ttlHours);
    if (cached) {
      return { ok: true, cached: true, record: cached };
    }
  }

  const resolved = resolveAuthenticatedBrowserSession(params.store, params.sessionHandle);
  if (!resolved) {
    return {
      ok: false,
      cached: false,
      record: null,
      error: 'No VM X browser session configured yet.',
    };
  }

  const targetUrl =
    params.postUrl && /^https?:\/\/(?:x|twitter)\.com\//i.test(params.postUrl)
      ? params.postUrl
      : `https://x.com/${cleanAuthor || 'i'}/status/${cleanPostId}`;
  const scrollSteps = Math.min(4, Math.max(1, params.maxScrollSteps ?? 2));

  try {
    return await withBrowserLock(async () => {
      const { browser, context } = await launchXBrowserContext(resolved.session.cookies);
      const collected = new Map<string, XTweet>();
      const pending: Array<Promise<void>> = [];

      try {
        const page = await context.newPage();
        page.on('response', (res) => {
          const url = res.url();
          if (!/\/graphql\/[^?]*?(?:TweetDetail|ConversationTimeline|ThreadedConversation)/i.test(url)) return;
          if (res.status() !== 200) return;
          const job = Promise.race([
            res.json(),
            new Promise<null>((resolve) => setTimeout(() => resolve(null), 6_000)),
          ])
            .then((json: unknown) => {
              if (!json) return;
              // Extract ALL authors in the thread (no targetAuthorFilter) so we see peer replies + author reply-backs
              const tweets = extractTweetsFromGraphQlPayload(json);
              for (const t of tweets) {
                collected.set(t.id, t);
              }
            })
            .catch(() => {});
          pending.push(job);
        });

        await page.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: 25_000 });
        await page.waitForTimeout(2_600);

        if (/\/i\/flow\/login|\/login/i.test(page.url())) {
          return {
            ok: false,
            cached: false,
            record: null,
            error: 'X redirected to login while scanning thread replies. Refresh auth_token/ct0 cookies.',
          };
        }

        const drain = () =>
          pending.length > 0
            ? Promise.race([
                Promise.allSettled(pending.splice(0, pending.length)),
                new Promise<void>((r) => setTimeout(r, 6_000)),
              ])
            : Promise.resolve();

        await drain();
        for (let step = 0; step < scrollSteps; step++) {
          await page.evaluate(() => window.scrollBy(0, 1400));
          await page.waitForTimeout(1_400);
          await drain();
        }

        // X's 2026 x-web status pages SSR initial thread replies into the DOM without a TweetDetail XHR.
        // Extract rendered peer reply cards from the DOM so page-1 human replies are always captured.
        const domReplies = await page
          .evaluate((focalAuthor: string) => {
            const out: Array<{
              id: string;
              handle: string;
              text: string;
              likes: number;
              replies: number;
              followedByAuthor: boolean;
            }> = [];
            const links = Array.from(document.querySelectorAll('a[href*="/status/"]'));
            const seen = new Set<string>();
            const ordered: Array<{ id: string; handle: string; rawText: string }> = [];

            for (const a of links) {
              const href = a.getAttribute('href') || '';
              const m = href.match(/^\/([A-Za-z0-9_]{1,30})\/status\/(\d{10,25})(?:$|[/?#])/);
              if (!m) continue;
              const handle = m[1]!;
              const id = m[2]!;
              if (seen.has(id)) continue;
              const container =
                a.closest('article, [role="article"], li, div[tabindex]') ||
                a.parentElement?.parentElement?.parentElement;
              const rawText = (container?.textContent || '').replace(/\s+/g, ' ').trim();
              if (!rawText || rawText.length < 15) continue;
              seen.add(id);
              ordered.push({ id, handle, rawText });
            }

            for (let i = 0; i < ordered.length; i++) {
              const cur = ordered[i]!;
              const next = ordered[i + 1];
              const followedByAuthor = Boolean(
                next && next.handle.toLowerCase() === focalAuthor.toLowerCase(),
              );
              // Strip leading "Display Name @handle 13h " header and trailing counters (" 1 2")
              let body = cur.rawText;
              const handleMarker = '@' + cur.handle;
              const hIdx = body.toLowerCase().indexOf(handleMarker.toLowerCase());
              if (hIdx !== -1) {
                body = body.slice(hIdx + handleMarker.length).trim();
                body = body.replace(/^(?:·\s*)?(?:\d+\s*[smhd]|(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\s+\d+(?:,\s*\d{4})?)\s+/i, '');
              }
              body = body.replace(/^Replying to\s+(?:@[A-Za-z0-9_]+\s*(?:and\s+)?)+/i, '').trim();

              let likes = 0;
              let replies = 0;
              const trailingNums = body.match(/(?:\s+(\d+(?:\.\d+)?[KkMm]?)){1,4}\s*$/);
              if (trailingNums) {
                const nums = trailingNums[0]
                  .trim()
                  .split(/\s+/)
                  .map((n) => {
                    const low = n.toLowerCase();
                    if (low.endsWith('k')) return Math.round(parseFloat(low) * 1000);
                    if (low.endsWith('m')) return Math.round(parseFloat(low) * 1_000_000);
                    return parseInt(low, 10) || 0;
                  });
                if (nums.length >= 2) {
                  replies = nums[0] ?? 0;
                  likes = nums[nums.length - 1] ?? 0;
                } else if (nums.length === 1) {
                  likes = nums[0] ?? 0;
                }
                body = body.slice(0, body.length - trailingNums[0].length).trim();
              }
              if (body.length < 4) continue;
              out.push({ id: cur.id, handle: cur.handle, text: body, likes, replies, followedByAuthor });
            }
            return out;
          }, cleanAuthor)
          .catch(() => []);

        for (const d of domReplies) {
          if (!collected.has(d.id)) {
            collected.set(d.id, {
              id: d.id,
              url: `https://x.com/${d.handle}/status/${d.id}`,
              text: d.text,
              createdAt: '',
              createdAtMs: 0,
              authorHandle: d.handle,
              authorName: d.handle,
              authorFollowers: 0,
              likes: d.likes,
              replies: d.replies,
              reposts: 0,
              quotes: 0,
              bookmarks: 0,
              views: 0,
              isReply: d.id !== cleanPostId,
              isRetweet: false,
              isQuote: false,
              quotedText: null,
              quotedAuthor: null,
              inReplyToHandle: d.id !== cleanPostId ? cleanAuthor : null,
              inReplyToId: d.id !== cleanPostId ? cleanPostId : null,
            });
          }
          // If the very next card in DOM is the focal author, link synthetic author reply-back signal
          if (d.followedByAuthor && d.id !== cleanPostId && d.handle.toLowerCase() !== cleanAuthor.toLowerCase()) {
            const synthId = `author_reply_to_${d.id}`;
            if (!collected.has(synthId)) {
              collected.set(synthId, {
                id: synthId,
                url: targetUrl,
                text: '',
                createdAt: '',
                createdAtMs: 0,
                authorHandle: cleanAuthor,
                authorName: cleanAuthor,
                authorFollowers: 0,
                likes: 0,
                replies: 0,
                reposts: 0,
                quotes: 0,
                bookmarks: 0,
                views: 0,
                isReply: true,
                isRetweet: false,
                isQuote: false,
                quotedText: null,
                quotedAuthor: null,
                inReplyToHandle: d.handle,
                inReplyToId: d.id,
              });
            }
          }
        }

        const ownHandles = params.store.listAccounts().map((a) => a.handle);
        const analysis = analyzeThreadPeerReplies({
          rawTweets: [...collected.values()],
          focalPostId: cleanPostId,
          focalAuthorHandle: cleanAuthor,
          focalPostText: params.focalPostText,
          ownHandles,
          maxTopPeers: 5,
        });

        const record = params.store.upsertThreadPeerReplies({
          sourcePostId: cleanPostId,
          postUrl: targetUrl,
          authorHandle: cleanAuthor,
          scannedCount: analysis.scannedCount,
          peerReplies: analysis.peerReplies,
          vibeSummary: analysis.vibeSummary,
        });

        console.error(
          `[x-growth-browser] thread scan @${cleanAuthor}/${cleanPostId}: raw=${collected.size} candidates=${analysis.scannedCount} topHuman=${analysis.peerReplies.length}`,
        );
        return { ok: true, cached: false, record };
      } finally {
        await browser.close();
      }
    });
  } catch (err) {
    return {
      ok: false,
      cached: false,
      record: null,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

// =========================================================================
// Safety-Locked Browser Post Liking (Strictly Disabled by Default)
// =========================================================================

export interface BrowserLikeSafetyStatus {
  envEnabled: boolean;
  dbEnabled: boolean;
  notificationsPaused: boolean;
  fullyEnabled: boolean;
  lockedReason: string | null;
  maxLikesPerHour: number;
  maxLikesPerDay: number;
  likesLastHour: number;
  likesLast24h: number;
  recentLikes: BrowserLikeRecord[];
}

export function isBrowserLikeEnvEnabled(): boolean {
  return process.env.X_BROWSER_LIKE_ENABLED?.trim() === '1';
}

export function getBrowserLikeSafetyStatus(
  store: GrowthStore,
  accountHandle = 'samywalters',
  now = new Date(),
): BrowserLikeSafetyStatus {
  const clean = cleanXHandle(accountHandle) || 'samywalters';
  const envEnabled = isBrowserLikeEnvEnabled();
  const dbEnabled = store.isBrowserLikeSettingEnabled();
  const notificationsPaused = store.isNotificationsPaused();
  const maxLikesPerHour = Math.max(1, Number(process.env.X_MAX_LIKES_PER_HOUR ?? 3) || 3);
  const maxLikesPerDay = Math.max(1, Number(process.env.X_MAX_LIKES_PER_DAY ?? 15) || 15);
  const likesLastHour = store.countBrowserLikesSince(clean, new Date(now.getTime() - 3_600_000).toISOString());
  const likesLast24h = store.countBrowserLikesSince(clean, new Date(now.getTime() - 86_400_000).toISOString());

  let lockedReason: string | null = null;
  if (!envEnabled) {
    lockedReason = 'Disabled by default (Safety Lock: X_BROWSER_LIKE_ENABLED=0).';
  } else if (!dbEnabled) {
    lockedReason = 'Disabled in workspace settings (browser_like_enabled=0).';
  } else if (notificationsPaused) {
    lockedReason = 'Paused via global /pause kill switch.';
  }

  return {
    envEnabled,
    dbEnabled,
    notificationsPaused,
    fullyEnabled: envEnabled && dbEnabled && !notificationsPaused,
    lockedReason,
    maxLikesPerHour,
    maxLikesPerDay,
    likesLastHour,
    likesLast24h,
    recentLikes: store.listBrowserLikes({ accountHandle: clean, limit: 15 }),
  };
}

/**
 * Likes a single X post via VM Chromium when BOTH env (`X_BROWSER_LIKE_ENABLED=1`)
 * and DB setting (`browser_like_enabled=1`) are explicitly enabled.
 * Strictly disabled by default; enforces hourly/daily caps, cooldowns, deduplication,
 * never clicks Unlike, and trips circuit breaker on 429/login redirect/challenge.
 */
export async function likePostViaBrowser(params: {
  store: GrowthStore;
  accountHandle: string;
  tweetId: string;
  postUrl: string;
  conversationId?: string | null;
  now?: Date;
}): Promise<{
  ok: boolean;
  disabled?: boolean;
  status: BrowserLikeRecord['status'];
  message: string;
  record?: BrowserLikeRecord;
}> {
  const cleanAccount = cleanXHandle(params.accountHandle) || 'samywalters';
  const cleanTweetId = params.tweetId.trim();
  const now = params.now ?? new Date();
  const safety = getBrowserLikeSafetyStatus(params.store, cleanAccount, now);

  if (!safety.fullyEnabled) {
    return {
      ok: false,
      disabled: true,
      status: 'disabled_blocked',
      message: safety.lockedReason ?? 'Browser liking is disabled by default (Safety Lock).',
    };
  }

  // Deduplication: only skip automatically if we previously performed a verified 'liked' click
  const existing = params.store.getBrowserLike(cleanAccount, cleanTweetId);
  if (existing && existing.status === 'liked') {
    return {
      ok: true,
      status: 'already_liked',
      message: `Post ${cleanTweetId} was already liked by @${cleanAccount}.`,
      record: existing,
    };
  }

  // Rate limits
  if (safety.likesLastHour >= safety.maxLikesPerHour) {
    const rec = params.store.recordBrowserLike({
      accountHandle: cleanAccount,
      conversationId: params.conversationId,
      tweetId: cleanTweetId,
      postUrl: params.postUrl,
      status: 'rate_limited',
      error: `Hourly like cap reached (${safety.likesLastHour}/${safety.maxLikesPerHour})`,
    });
    return { ok: false, status: 'rate_limited', message: rec.error!, record: rec };
  }
  if (safety.likesLast24h >= safety.maxLikesPerDay) {
    const rec = params.store.recordBrowserLike({
      accountHandle: cleanAccount,
      conversationId: params.conversationId,
      tweetId: cleanTweetId,
      postUrl: params.postUrl,
      status: 'rate_limited',
      error: `Daily like cap reached (${safety.likesLast24h}/${safety.maxLikesPerDay})`,
    });
    return { ok: false, status: 'rate_limited', message: rec.error!, record: rec };
  }

  // Cooldown spacing (minimum 60s between browser likes)
  const sinceLastMs = now.getTime() - LAST_BROWSER_LIKE_MS;
  if (LAST_BROWSER_LIKE_MS > 0 && sinceLastMs < 60_000) {
    const waitSec = Math.ceil((60_000 - sinceLastMs) / 1000);
    return {
      ok: false,
      status: 'rate_limited',
      message: `Cooldown active: wait ${waitSec}s before next browser like.`,
    };
  }

  const resolved = resolveStrictAccountBrowserSession(params.store, cleanAccount);
  if ('error' in resolved) {
    const rec = params.store.recordBrowserLike({
      accountHandle: cleanAccount,
      conversationId: params.conversationId,
      tweetId: cleanTweetId,
      postUrl: params.postUrl,
      status: 'failed',
      error: resolved.error,
    });
    return { ok: false, status: 'failed', message: rec.error!, record: rec };
  }

  return withBrowserLock(async () => {
    const { browser, context } = await launchXBrowserContext(resolved.session.cookies);
    try {
      const page = await context.newPage();
      let favoriteConfirmed = false;
      let rateLimitHit = false;
      let graphqlError: string | null = null;

      page.on('response', async (res) => {
        const u = res.url();
        if (/FavoriteTweet/i.test(u)) {
          const postData = res.request().postData() ?? '';
          if (postData && !postData.includes(cleanTweetId)) return;
          const bodyText = await res.text().catch(() => '');
          const parsed = parseFavoriteTweetGraphqlResult(res.status(), bodyText);
          if (parsed.ok) favoriteConfirmed = true;
          if (parsed.rateLimited) rateLimitHit = true;
          if (!parsed.ok && parsed.error) graphqlError = parsed.error;
        }
      });

      await page.goto(params.postUrl, { waitUntil: 'domcontentloaded', timeout: 25_000 });
      await page.waitForTimeout(1_000);

      if (/\/i\/flow\/login|\/login|account\/access|arkose|challenge/i.test(page.url())) {
        params.store.setBrowserLikeSettingEnabled(false);
        const rec = params.store.recordBrowserLike({
          accountHandle: cleanAccount,
          conversationId: params.conversationId,
          tweetId: cleanTweetId,
          postUrl: params.postUrl,
          status: 'failed',
          error: 'Circuit breaker tripped: X redirected to login/verification. Browser liking auto-disabled.',
        });
        return { ok: false, status: 'failed', message: rec.error!, record: rec };
      }

      const focal = await locateFocalArticleOnPage(page, cleanTweetId);
      if (!focal) {
        const rec = params.store.recordBrowserLike({
          accountHandle: cleanAccount,
          conversationId: params.conversationId,
          tweetId: cleanTweetId,
          postUrl: params.postUrl,
          status: 'failed',
          error: `Could not locate focal tweet ${cleanTweetId} on X status page.`,
        });
        return { ok: false, status: 'failed', message: rec.error!, record: rec };
      }

      await focal.scrollIntoViewIfNeeded().catch(() => {});

      const isFocalAlreadyLiked = async () =>
        focal.evaluate((el) => {
          if (el.querySelector('button[data-testid="unlike"]')) return true;
          const btns = [...el.querySelectorAll('button')];
          return btns.some((b) => /\b(Liked|Unlike)\b/i.test(b.getAttribute('aria-label') || ''));
        });

      if (await isFocalAlreadyLiked()) {
        const rec = params.store.recordBrowserLike({
          accountHandle: cleanAccount,
          conversationId: params.conversationId,
          tweetId: cleanTweetId,
          postUrl: params.postUrl,
          status: 'already_liked',
        });
        return {
          ok: true,
          status: 'already_liked',
          message: `Focal post ${cleanTweetId} was already liked on X.`,
          record: rec,
        };
      }

      let likeBtn = focal.locator('button[data-testid="like"]').first();
      if ((await likeBtn.count()) === 0) {
        likeBtn = focal
          .locator('button[aria-label*="Like" i]:not([aria-label*="Liked" i]):not([aria-label*="Unlike" i])')
          .first();
      }
      if ((await likeBtn.count()) === 0) {
        const rec = params.store.recordBrowserLike({
          accountHandle: cleanAccount,
          conversationId: params.conversationId,
          tweetId: cleanTweetId,
          postUrl: params.postUrl,
          status: 'failed',
          error: `Could not locate Like button on focal tweet ${cleanTweetId}.`,
        });
        return { ok: false, status: 'failed', message: rec.error!, record: rec };
      }

      await likeBtn.hover();
      await page.waitForTimeout(350 + Math.floor(Math.random() * 400));
      await likeBtn.click();

      let flippedToLiked = false;
      for (let i = 0; i < 20; i += 1) {
        flippedToLiked = await isFocalAlreadyLiked();
        if (rateLimitHit || graphqlError || (favoriteConfirmed && flippedToLiked)) break;
        await page.waitForTimeout(250);
      }

      if (rateLimitHit) {
        params.store.setBrowserLikeSettingEnabled(false);
        const rec = params.store.recordBrowserLike({
          accountHandle: cleanAccount,
          conversationId: params.conversationId,
          tweetId: cleanTweetId,
          postUrl: params.postUrl,
          status: 'failed',
          error: `Circuit breaker tripped: X rate-limited/blocked FavoriteTweet (${graphqlError ?? '403/429'}). Browser liking auto-disabled.`,
        });
        return { ok: false, status: 'failed', message: rec.error!, record: rec };
      }

      if (graphqlError || (!favoriteConfirmed && !flippedToLiked)) {
        const rec = params.store.recordBrowserLike({
          accountHandle: cleanAccount,
          conversationId: params.conversationId,
          tweetId: cleanTweetId,
          postUrl: params.postUrl,
          status: 'failed',
          error: graphqlError
            ? `FavoriteTweet failed: ${graphqlError}`
            : `Clicked Like on ${cleanTweetId}, but neither FavoriteTweet 200 nor focal Liked state was confirmed.`,
        });
        return { ok: false, status: 'failed', message: rec.error!, record: rec };
      }

      LAST_BROWSER_LIKE_MS = Date.now();
      const rec = params.store.recordBrowserLike({
        accountHandle: cleanAccount,
        conversationId: params.conversationId,
        tweetId: cleanTweetId,
        postUrl: params.postUrl,
        status: 'liked',
      });
      return { ok: true, status: 'liked', message: `Liked post ${cleanTweetId} via VM browser.`, record: rec };
    } finally {
      await browser.close();
    }
  });
}

export interface BrowserReplySafetyStatus {
  envEnabled: boolean;
  dbEnabled: boolean;
  notificationsPaused: boolean;
  fullyEnabled: boolean;
  lockedReason: string | null;
  maxRepliesPerHour: number;
  maxRepliesPerDay: number;
  cooldownSec: number;
  repliesLastHour: number;
  repliesLast24h: number;
  recentReplies: BrowserReplyRecord[];
}

export function isBrowserReplyEnvEnabled(): boolean {
  return process.env.X_BROWSER_REPLY_ENABLED?.trim() === '1';
}

export function getBrowserReplySafetyStatus(
  store: GrowthStore,
  accountHandle = 'samywalters',
  now = new Date(),
): BrowserReplySafetyStatus {
  const clean = cleanXHandle(accountHandle) || 'samywalters';
  const envEnabled = isBrowserReplyEnvEnabled();
  const dbEnabled = store.isBrowserReplySettingEnabled();
  const notificationsPaused = store.isNotificationsPaused();
  const maxRepliesPerHour = Math.max(1, Number(process.env.X_MAX_BROWSER_REPLIES_PER_HOUR ?? 3) || 3);
  const maxRepliesPerDay = Math.max(1, Number(process.env.X_MAX_BROWSER_REPLIES_PER_DAY ?? 12) || 12);
  const cooldownSec = Math.max(30, Number(process.env.X_BROWSER_REPLY_MIN_COOLDOWN_SEC ?? 120) || 120);
  const repliesLastHour = store.countBrowserRepliesSince(clean, new Date(now.getTime() - 3_600_000).toISOString());
  const repliesLast24h = store.countBrowserRepliesSince(clean, new Date(now.getTime() - 86_400_000).toISOString());

  let lockedReason: string | null = null;
  if (!envEnabled) {
    lockedReason = 'Disabled by default (Safety Lock: X_BROWSER_REPLY_ENABLED=0).';
  } else if (!dbEnabled) {
    lockedReason = 'Disabled in workspace settings (browser_reply_enabled=0).';
  } else if (notificationsPaused) {
    lockedReason = 'Paused via global /pause kill switch.';
  }

  return {
    envEnabled,
    dbEnabled,
    notificationsPaused,
    fullyEnabled: envEnabled && dbEnabled && !notificationsPaused,
    lockedReason,
    maxRepliesPerHour,
    maxRepliesPerDay,
    cooldownSec,
    repliesLastHour,
    repliesLast24h,
    recentReplies: store.listBrowserReplies({ accountHandle: clean, limit: 15 }),
  };
}

/**
 * Posts a reply to an X status via VM Chromium when BOTH env (`X_BROWSER_REPLY_ENABLED=1`)
 * and DB setting (`browser_reply_enabled=1`) are explicitly enabled.
 * Enforces hourly/daily caps, minimum cooldown, deduplication, and trips circuit breaker
 * on 429/403/login redirect/challenge.
 */
export async function replyPostViaBrowser(params: {
  store: GrowthStore;
  accountHandle: string;
  tweetId: string;
  postUrl: string;
  text: string;
  conversationId?: string | null;
  now?: Date;
}): Promise<{
  ok: boolean;
  disabled?: boolean;
  status: BrowserReplyRecord['status'];
  replyTweetId?: string | null;
  message: string;
  record?: BrowserReplyRecord;
}> {
  const cleanAccount = cleanXHandle(params.accountHandle) || 'samywalters';
  const cleanTweetId = params.tweetId.trim();
  const replyText = params.text.trim();
  const now = params.now ?? new Date();
  const safety = getBrowserReplySafetyStatus(params.store, cleanAccount, now);

  if (!safety.fullyEnabled) {
    return {
      ok: false,
      disabled: true,
      status: 'disabled_blocked',
      message: safety.lockedReason ?? 'Browser replying is disabled by default (Safety Lock).',
    };
  }

  if (!replyText) {
    return {
      ok: false,
      status: 'failed',
      message: 'Reply text cannot be empty.',
    };
  }

  const existing = params.store.getBrowserReply(cleanAccount, cleanTweetId);
  if (existing && (existing.status === 'replied' || existing.status === 'already_replied')) {
    return {
      ok: true,
      status: 'already_replied',
      replyTweetId: existing.replyTweetId,
      message: `Post ${cleanTweetId} was already replied to by @${cleanAccount} via VM browser.`,
      record: existing,
    };
  }

  if (safety.repliesLastHour >= safety.maxRepliesPerHour) {
    const rec = params.store.recordBrowserReply({
      accountHandle: cleanAccount,
      conversationId: params.conversationId,
      tweetId: cleanTweetId,
      postUrl: params.postUrl,
      replyText,
      status: 'rate_limited',
      error: `Hourly browser reply cap reached (${safety.repliesLastHour}/${safety.maxRepliesPerHour})`,
    });
    return { ok: false, status: 'rate_limited', message: rec.error!, record: rec };
  }

  if (safety.repliesLast24h >= safety.maxRepliesPerDay) {
    const rec = params.store.recordBrowserReply({
      accountHandle: cleanAccount,
      conversationId: params.conversationId,
      tweetId: cleanTweetId,
      postUrl: params.postUrl,
      replyText,
      status: 'rate_limited',
      error: `Daily browser reply cap reached (${safety.repliesLast24h}/${safety.maxRepliesPerDay})`,
    });
    return { ok: false, status: 'rate_limited', message: rec.error!, record: rec };
  }

  const cooldownMs = safety.cooldownSec * 1000;
  const sinceLastMs = now.getTime() - LAST_BROWSER_REPLY_MS;
  if (LAST_BROWSER_REPLY_MS > 0 && sinceLastMs < cooldownMs) {
    const waitSec = Math.ceil((cooldownMs - sinceLastMs) / 1000);
    return {
      ok: false,
      status: 'rate_limited',
      message: `Cooldown active: wait ${waitSec}s before next browser reply.`,
    };
  }

  const resolved = resolveStrictAccountBrowserSession(params.store, cleanAccount);
  if ('error' in resolved) {
    const rec = params.store.recordBrowserReply({
      accountHandle: cleanAccount,
      conversationId: params.conversationId,
      tweetId: cleanTweetId,
      postUrl: params.postUrl,
      replyText,
      status: 'failed',
      error: resolved.error,
    });
    return { ok: false, status: 'failed', message: rec.error!, record: rec };
  }

  return withBrowserLock(async () => {
    const { browser, context } = await launchXBrowserContext(resolved.session.cookies);
    try {
      const page = await context.newPage();
      let createTweetConfirmed = false;
      let createdTweetId: string | null = null;
      let rateLimitHit = false;
      let graphqlError: string | null = null;
      let wrongTargetTweet = false;

      page.on('response', async (res) => {
        const u = res.url();
        if (/CreateTweet/i.test(u)) {
          const postData = res.request().postData() ?? '';
          if (postData.includes('in_reply_to_tweet_id') && !postData.includes(cleanTweetId)) {
            wrongTargetTweet = true;
            return;
          }
          const bodyText = await res.text().catch(() => '');
          const parsed = parseCreateTweetGraphqlResult(res.status(), bodyText);
          if (parsed.ok) {
            createTweetConfirmed = true;
            createdTweetId = parsed.replyTweetId;
          }
          if (parsed.rateLimited) rateLimitHit = true;
          if (!parsed.ok && parsed.error) graphqlError = parsed.error;
        }
      });

      await page.goto(params.postUrl, { waitUntil: 'domcontentloaded', timeout: 25_000 });
      await page.waitForTimeout(1_000);

      if (/\/i\/flow\/login|\/login|account\/access|arkose|challenge/i.test(page.url())) {
        params.store.setBrowserReplySettingEnabled(false);
        const rec = params.store.recordBrowserReply({
          accountHandle: cleanAccount,
          conversationId: params.conversationId,
          tweetId: cleanTweetId,
          postUrl: params.postUrl,
          replyText,
          status: 'failed',
          error: 'Circuit breaker tripped: X redirected to login/challenge. Browser replying auto-disabled.',
        });
        return { ok: false, status: 'failed', message: rec.error!, record: rec };
      }

      const focal = await locateFocalArticleOnPage(page, cleanTweetId);
      if (!focal) {
        const rec = params.store.recordBrowserReply({
          accountHandle: cleanAccount,
          conversationId: params.conversationId,
          tweetId: cleanTweetId,
          postUrl: params.postUrl,
          replyText,
          status: 'failed',
          error: `Could not locate focal tweet ${cleanTweetId} on X status page.`,
        });
        return { ok: false, status: 'failed', message: rec.error!, record: rec };
      }

      await focal.scrollIntoViewIfNeeded().catch(() => {});

      const replyBtnOnFocal = focal
        .locator('button[data-testid="reply"], button[aria-label*="Reply" i]')
        .first();
      if ((await replyBtnOnFocal.count()) > 0) {
        const ariaDisabled = await replyBtnOnFocal.getAttribute('aria-disabled');
        if (ariaDisabled === 'true' || (await replyBtnOnFocal.isDisabled())) {
          const rec = params.store.recordBrowserReply({
            accountHandle: cleanAccount,
            conversationId: params.conversationId,
            tweetId: cleanTweetId,
            postUrl: params.postUrl,
            replyText,
            status: 'failed',
            error: 'Replies are disabled or restricted on this post.',
          });
          return { ok: false, status: 'failed', message: rec.error!, record: rec };
        }
      }

      const composerSelector =
        'textarea[aria-label*="Post your reply" i], textarea[placeholder*="Post your reply" i], [data-testid="tweetTextarea_0"], [role="textbox"][contenteditable="true"]';
      let composer = page.locator(composerSelector).first();
      if ((await composer.count()) === 0 && (await replyBtnOnFocal.count()) > 0) {
        await replyBtnOnFocal.click();
        await page.locator(composerSelector).first().waitFor({ state: 'visible', timeout: 8_000 }).catch(() => null);
      }
      if ((await page.locator(composerSelector).count()) === 0) {
        const inlineHint = page.getByText('Post your reply', { exact: true }).first();
        if ((await inlineHint.count()) > 0) {
          await inlineHint.click().catch(() => {});
          await page.locator(composerSelector).first().waitFor({ state: 'visible', timeout: 5_000 }).catch(() => null);
        }
      }
      const openDialog = page.locator('[role="dialog"]').first();
      composer =
        (await openDialog.count()) > 0
          ? openDialog.locator(composerSelector).first()
          : page.locator(composerSelector).first();

      if ((await composer.count()) === 0) {
        const rec = params.store.recordBrowserReply({
          accountHandle: cleanAccount,
          conversationId: params.conversationId,
          tweetId: cleanTweetId,
          postUrl: params.postUrl,
          replyText,
          status: 'failed',
          error: 'Could not locate reply composer on X status page.',
        });
        return { ok: false, status: 'failed', message: rec.error!, record: rec };
      }

      await composer.scrollIntoViewIfNeeded().catch(() => {});
      await composer.click();
      await page.waitForTimeout(300 + Math.floor(Math.random() * 350));

      const tagName = await composer.evaluate((el) => el.tagName.toUpperCase());
      if (tagName === 'TEXTAREA') {
        await page.keyboard.type(replyText, { delay: 18 });
        const typedVal = (await composer.inputValue().catch(() => '')).trim();
        if (typedVal !== replyText) {
          await composer.fill(replyText);
        }
      } else {
        await page.keyboard.insertText(replyText);
        const inner = (await composer.innerText().catch(() => '')).trim();
        if (inner.length < Math.min(replyText.length, 5)) {
          await page.keyboard.type(replyText, { delay: 18 });
        }
      }
      await page.waitForTimeout(450 + Math.floor(Math.random() * 400));

      const dialog = page.locator('[role="dialog"]').first();
      const scope = (await dialog.count()) > 0 ? dialog : page;
      const resolveSendBtn = async () => {
        const testidBtn = scope
          .locator('button[data-testid="tweetButton"], button[data-testid="tweetButtonInline"]')
          .first();
        if ((await testidBtn.count()) > 0) return testidBtn;
        const replyBtns = scope.locator('button').filter({ hasText: /^Reply$/ });
        const cnt = await replyBtns.count();
        for (let idx = cnt - 1; idx >= 0; idx -= 1) {
          const cand = replyBtns.nth(idx);
          if (!(await cand.isDisabled().catch(() => true))) return cand;
        }
        return replyBtns.last();
      };

      let sendBtn = await resolveSendBtn();
      for (let w = 0; w < 12; w += 1) {
        if ((await sendBtn.count()) > 0 && !(await sendBtn.isDisabled().catch(() => true))) break;
        await page.waitForTimeout(250);
        sendBtn = await resolveSendBtn();
      }

      if ((await sendBtn.count()) === 0 || (await sendBtn.isDisabled())) {
        const rec = params.store.recordBrowserReply({
          accountHandle: cleanAccount,
          conversationId: params.conversationId,
          tweetId: cleanTweetId,
          postUrl: params.postUrl,
          replyText,
          status: 'failed',
          error: 'Reply submit button missing or disabled.',
        });
        return { ok: false, status: 'failed', message: rec.error!, record: rec };
      }

      await sendBtn.click();
      for (let i = 0; i < 25; i += 1) {
        if (createTweetConfirmed || rateLimitHit || Boolean(graphqlError) || wrongTargetTweet) break;
        await page.waitForTimeout(400);
      }

      if (rateLimitHit) {
        params.store.setBrowserReplySettingEnabled(false);
        const rec = params.store.recordBrowserReply({
          accountHandle: cleanAccount,
          conversationId: params.conversationId,
          tweetId: cleanTweetId,
          postUrl: params.postUrl,
          replyText,
          status: 'failed',
          error: `Circuit breaker tripped: X rate-limited/blocked CreateTweet (${graphqlError ?? '403/429'}). Browser replying auto-disabled.`,
        });
        return { ok: false, status: 'failed', message: rec.error!, record: rec };
      }

      if (wrongTargetTweet) {
        const rec = params.store.recordBrowserReply({
          accountHandle: cleanAccount,
          conversationId: params.conversationId,
          tweetId: cleanTweetId,
          postUrl: params.postUrl,
          replyText,
          status: 'failed',
          error: `CreateTweet targeted wrong tweet ID instead of ${cleanTweetId}.`,
        });
        return { ok: false, status: 'failed', message: rec.error!, record: rec };
      }

      if (graphqlError || !createTweetConfirmed) {
        const rec = params.store.recordBrowserReply({
          accountHandle: cleanAccount,
          conversationId: params.conversationId,
          tweetId: cleanTweetId,
          postUrl: params.postUrl,
          replyText,
          status: 'failed',
          error: graphqlError
            ? `CreateTweet failed: ${graphqlError}`
            : 'Clicked Reply, but CreateTweet 200 with rest_id was not confirmed within 10s.',
        });
        return { ok: false, status: 'failed', message: rec.error!, record: rec };
      }

      LAST_BROWSER_REPLY_MS = Date.now();
      const rec = params.store.recordBrowserReply({
        accountHandle: cleanAccount,
        conversationId: params.conversationId,
        tweetId: cleanTweetId,
        postUrl: params.postUrl,
        replyText,
        replyTweetId: createdTweetId,
        status: 'replied',
      });
      return {
        ok: true,
        status: 'replied',
        replyTweetId: createdTweetId,
        message: `Replied to ${cleanTweetId} via VM browser${createdTweetId ? ` (tweet ${createdTweetId})` : ''}.`,
        record: rec,
      };
    } finally {
      await browser.close();
    }
  });
}

/**
 * Posts a Quote Tweet via VM Chromium (`/compose/post`) using exact-account cookies,
 * appending the quoted post URL if not already present in `text`.
 * Shares `browser_reply_enabled` safety lock, hourly/daily caps, cooldown, and circuit breaker.
 */
export async function quotePostViaBrowser(params: {
  store: GrowthStore;
  accountHandle: string;
  tweetId: string;
  postUrl: string;
  text: string;
  conversationId?: string | null;
  now?: Date;
}): Promise<{
  ok: boolean;
  disabled?: boolean;
  status: BrowserReplyRecord['status'];
  replyTweetId?: string | null;
  message: string;
  record?: BrowserReplyRecord;
}> {
  const cleanAccount = cleanXHandle(params.accountHandle) || 'samywalters';
  const cleanTweetId = params.tweetId.trim();
  const quoteKey = `quote:${cleanTweetId}`;
  const rawText = params.text.trim();
  const cleanPostUrl = params.postUrl.trim();
  const now = params.now ?? new Date();
  const safety = getBrowserReplySafetyStatus(params.store, cleanAccount, now);

  if (!safety.fullyEnabled) {
    return {
      ok: false,
      disabled: true,
      status: 'disabled_blocked',
      message: safety.lockedReason ?? 'Browser quoting/replying is disabled by default (Safety Lock).',
    };
  }

  if (!rawText || !cleanPostUrl) {
    return {
      ok: false,
      status: 'failed',
      message: 'Quote text and postUrl are required.',
    };
  }

  const existing = params.store.getBrowserReply(cleanAccount, quoteKey);
  if (existing && (existing.status === 'replied' || existing.status === 'already_replied')) {
    return {
      ok: true,
      status: 'already_replied',
      replyTweetId: existing.replyTweetId,
      message: `Post ${cleanTweetId} was already quoted by @${cleanAccount} via VM browser.`,
      record: existing,
    };
  }

  if (safety.repliesLastHour >= safety.maxRepliesPerHour) {
    const rec = params.store.recordBrowserReply({
      accountHandle: cleanAccount,
      conversationId: params.conversationId,
      tweetId: quoteKey,
      postUrl: cleanPostUrl,
      replyText: rawText,
      status: 'rate_limited',
      error: `Hourly browser reply/quote cap reached (${safety.repliesLastHour}/${safety.maxRepliesPerHour})`,
    });
    return { ok: false, status: 'rate_limited', message: rec.error!, record: rec };
  }

  if (safety.repliesLast24h >= safety.maxRepliesPerDay) {
    const rec = params.store.recordBrowserReply({
      accountHandle: cleanAccount,
      conversationId: params.conversationId,
      tweetId: quoteKey,
      postUrl: cleanPostUrl,
      replyText: rawText,
      status: 'rate_limited',
      error: `Daily browser reply/quote cap reached (${safety.repliesLast24h}/${safety.maxRepliesPerDay})`,
    });
    return { ok: false, status: 'rate_limited', message: rec.error!, record: rec };
  }

  const cooldownMs = safety.cooldownSec * 1000;
  const sinceLastMs = now.getTime() - LAST_BROWSER_REPLY_MS;
  if (LAST_BROWSER_REPLY_MS > 0 && sinceLastMs < cooldownMs) {
    const waitSec = Math.ceil((cooldownMs - sinceLastMs) / 1000);
    return {
      ok: false,
      status: 'rate_limited',
      message: `Cooldown active: wait ${waitSec}s before next browser post/reply.`,
    };
  }

  const resolved = resolveStrictAccountBrowserSession(params.store, cleanAccount);
  if ('error' in resolved) {
    const rec = params.store.recordBrowserReply({
      accountHandle: cleanAccount,
      conversationId: params.conversationId,
      tweetId: quoteKey,
      postUrl: cleanPostUrl,
      replyText: rawText,
      status: 'failed',
      error: resolved.error,
    });
    return { ok: false, status: 'failed', message: rec.error!, record: rec };
  }

  const fullText = rawText.includes(cleanPostUrl) ? rawText : `${rawText}\n\n${cleanPostUrl}`;

  return withBrowserLock(async () => {
    const { browser, context } = await launchXBrowserContext(resolved.session.cookies);
    try {
      const page = await context.newPage();
      let createTweetConfirmed = false;
      let createdTweetId: string | null = null;
      let rateLimitHit = false;
      let graphqlError: string | null = null;

      page.on('response', async (res) => {
        const u = res.url();
        if (/CreateTweet/i.test(u)) {
          const bodyText = await res.text().catch(() => '');
          const parsed = parseCreateTweetGraphqlResult(res.status(), bodyText);
          if (parsed.ok) {
            createTweetConfirmed = true;
            createdTweetId = parsed.replyTweetId;
          }
          if (parsed.rateLimited) rateLimitHit = true;
          if (!parsed.ok && parsed.error) graphqlError = parsed.error;
        }
      });

      await page.goto('https://x.com/compose/post', { waitUntil: 'domcontentloaded', timeout: 25_000 });
      await page.waitForTimeout(1_000);

      if (/\/i\/flow\/login|\/login|account\/access|arkose|challenge/i.test(page.url())) {
        params.store.setBrowserReplySettingEnabled(false);
        const rec = params.store.recordBrowserReply({
          accountHandle: cleanAccount,
          conversationId: params.conversationId,
          tweetId: quoteKey,
          postUrl: cleanPostUrl,
          replyText: fullText,
          status: 'failed',
          error: 'Circuit breaker tripped: X redirected to login/challenge. Browser replying auto-disabled.',
        });
        return { ok: false, status: 'failed', message: rec.error!, record: rec };
      }

      const dialog = page.locator('[role="dialog"]').first();
      await dialog.waitFor({ state: 'visible', timeout: 12_000 }).catch(() => null);
      const scope = (await dialog.count()) > 0 ? dialog : page;

      const composerSelector =
        'textarea[aria-label*="What\'s happening" i], textarea[placeholder*="What\'s happening" i], [data-testid="tweetTextarea_0"], [role="textbox"][contenteditable="true"]';
      const composer = scope.locator(composerSelector).first();
      await composer.waitFor({ state: 'visible', timeout: 12_000 }).catch(() => null);

      if ((await composer.count()) === 0) {
        const rec = params.store.recordBrowserReply({
          accountHandle: cleanAccount,
          conversationId: params.conversationId,
          tweetId: quoteKey,
          postUrl: cleanPostUrl,
          replyText: fullText,
          status: 'failed',
          error: 'Could not locate composer on X /compose/post.',
        });
        return { ok: false, status: 'failed', message: rec.error!, record: rec };
      }

      await composer.click();
      await page.waitForTimeout(300 + Math.floor(Math.random() * 350));

      const tagName = await composer.evaluate((el) => el.tagName.toUpperCase());
      if (tagName === 'TEXTAREA') {
        await page.keyboard.type(fullText, { delay: 18 });
        const typedVal = (await composer.inputValue().catch(() => '')).trim();
        if (typedVal !== fullText.trim()) {
          await composer.fill(fullText);
        }
      } else {
        await page.keyboard.insertText(fullText);
        const inner = (await composer.innerText().catch(() => '')).trim();
        if (inner.length < Math.min(fullText.length, 5)) {
          await page.keyboard.type(fullText, { delay: 18 });
        }
      }
      await page.waitForTimeout(500 + Math.floor(Math.random() * 400));

      const resolvePostBtn = async () => {
        const testidBtn = scope
          .locator('button[data-testid="tweetButton"], button[data-testid="tweetButtonInline"]')
          .first();
        if ((await testidBtn.count()) > 0) return testidBtn;
        const postBtns = scope.locator('button').filter({ hasText: /^Post$/ });
        const cnt = await postBtns.count();
        for (let idx = cnt - 1; idx >= 0; idx -= 1) {
          const cand = postBtns.nth(idx);
          if (!(await cand.isDisabled().catch(() => true))) return cand;
        }
        return postBtns.last();
      };

      let sendBtn = await resolvePostBtn();
      for (let w = 0; w < 12; w += 1) {
        if ((await sendBtn.count()) > 0 && !(await sendBtn.isDisabled().catch(() => true))) break;
        await page.waitForTimeout(250);
        sendBtn = await resolvePostBtn();
      }

      if ((await sendBtn.count()) === 0 || (await sendBtn.isDisabled())) {
        const rec = params.store.recordBrowserReply({
          accountHandle: cleanAccount,
          conversationId: params.conversationId,
          tweetId: quoteKey,
          postUrl: cleanPostUrl,
          replyText: fullText,
          status: 'failed',
          error: 'Quote tweet Post button missing or disabled.',
        });
        return { ok: false, status: 'failed', message: rec.error!, record: rec };
      }

      await sendBtn.click();
      for (let i = 0; i < 25; i += 1) {
        if (createTweetConfirmed || rateLimitHit || Boolean(graphqlError)) break;
        await page.waitForTimeout(400);
      }

      if (rateLimitHit) {
        params.store.setBrowserReplySettingEnabled(false);
        const rec = params.store.recordBrowserReply({
          accountHandle: cleanAccount,
          conversationId: params.conversationId,
          tweetId: quoteKey,
          postUrl: cleanPostUrl,
          replyText: fullText,
          status: 'failed',
          error: `Circuit breaker tripped: X rate-limited/blocked CreateTweet (${graphqlError ?? '403/429'}). Browser replying auto-disabled.`,
        });
        return { ok: false, status: 'failed', message: rec.error!, record: rec };
      }

      if (graphqlError || !createTweetConfirmed) {
        const rec = params.store.recordBrowserReply({
          accountHandle: cleanAccount,
          conversationId: params.conversationId,
          tweetId: quoteKey,
          postUrl: cleanPostUrl,
          replyText: fullText,
          status: 'failed',
          error: graphqlError
            ? `CreateTweet failed: ${graphqlError}`
            : 'Clicked Post, but CreateTweet 200 with rest_id was not confirmed within 10s.',
        });
        return { ok: false, status: 'failed', message: rec.error!, record: rec };
      }

      LAST_BROWSER_REPLY_MS = Date.now();
      const rec = params.store.recordBrowserReply({
        accountHandle: cleanAccount,
        conversationId: params.conversationId,
        tweetId: quoteKey,
        postUrl: cleanPostUrl,
        replyText: fullText,
        replyTweetId: createdTweetId,
        status: 'replied',
      });
      return {
        ok: true,
        status: 'replied',
        replyTweetId: createdTweetId,
        message: `Quoted ${cleanTweetId} via VM browser${createdTweetId ? ` (tweet ${createdTweetId})` : ''}.`,
        record: rec,
      };
    } finally {
      await browser.close();
    }
  });
}

/**
 * Publishes an original X post via VM Chromium (`/compose/post`) using exact-account cookies.
 * Supports optional public media URLs (up to 4 images/videos downloaded to temp files and attached
 * to the composer file input). Shares the `browser_reply_enabled` safety lock, hourly/daily caps,
 * cooldown, deduplication, and circuit breaker.
 */
export async function publishPostViaBrowser(params: {
  store: GrowthStore;
  accountHandle: string;
  text: string;
  dedupKey?: string | null;
  mediaUrls?: string[];
  now?: Date;
}): Promise<{
  ok: boolean;
  disabled?: boolean;
  status: BrowserReplyRecord['status'];
  postId?: string | null;
  postUrl?: string | null;
  message: string;
  record?: BrowserReplyRecord;
}> {
  const cleanAccount = cleanXHandle(params.accountHandle) || 'samywalters';
  const rawText = params.text.trim();
  const now = params.now ?? new Date();
  const safety = getBrowserReplySafetyStatus(params.store, cleanAccount, now);

  if (!safety.fullyEnabled) {
    return {
      ok: false,
      disabled: true,
      status: 'disabled_blocked',
      message: safety.lockedReason ?? 'Browser posting is disabled by default (Safety Lock).',
    };
  }

  if (!rawText) {
    return {
      ok: false,
      status: 'failed',
      message: 'Post text is required.',
    };
  }

  const hash = crypto.createHash('sha256').update(rawText).digest('hex').slice(0, 16);
  const postKey = `post:${(params.dedupKey ?? '').trim() || hash}`;

  const existing = params.store.getBrowserReply(cleanAccount, postKey);
  if (existing && (existing.status === 'replied' || existing.status === 'already_replied')) {
    return {
      ok: true,
      status: 'already_replied',
      postId: existing.replyTweetId,
      postUrl: existing.replyTweetId ? `https://x.com/${cleanAccount}/status/${existing.replyTweetId}` : null,
      message: `Post (${postKey}) was already published by @${cleanAccount} via VM browser.`,
      record: existing,
    };
  }

  if (safety.repliesLastHour >= safety.maxRepliesPerHour) {
    const rec = params.store.recordBrowserReply({
      accountHandle: cleanAccount,
      tweetId: postKey,
      postUrl: `https://x.com/${cleanAccount}`,
      replyText: rawText,
      status: 'rate_limited',
      error: `Hourly browser post/reply cap reached (${safety.repliesLastHour}/${safety.maxRepliesPerHour})`,
    });
    return { ok: false, status: 'rate_limited', message: rec.error!, record: rec };
  }

  if (safety.repliesLast24h >= safety.maxRepliesPerDay) {
    const rec = params.store.recordBrowserReply({
      accountHandle: cleanAccount,
      tweetId: postKey,
      postUrl: `https://x.com/${cleanAccount}`,
      replyText: rawText,
      status: 'rate_limited',
      error: `Daily browser post/reply cap reached (${safety.repliesLast24h}/${safety.maxRepliesPerDay})`,
    });
    return { ok: false, status: 'rate_limited', message: rec.error!, record: rec };
  }

  const cooldownMs = safety.cooldownSec * 1000;
  const sinceLastMs = now.getTime() - LAST_BROWSER_REPLY_MS;
  if (LAST_BROWSER_REPLY_MS > 0 && sinceLastMs < cooldownMs) {
    const waitSec = Math.ceil((cooldownMs - sinceLastMs) / 1000);
    return {
      ok: false,
      status: 'rate_limited',
      message: `Cooldown active: wait ${waitSec}s before next browser post/reply.`,
    };
  }

  const resolved = resolveStrictAccountBrowserSession(params.store, cleanAccount);
  if ('error' in resolved) {
    const rec = params.store.recordBrowserReply({
      accountHandle: cleanAccount,
      tweetId: postKey,
      postUrl: `https://x.com/${cleanAccount}`,
      replyText: rawText,
      status: 'failed',
      error: resolved.error,
    });
    return { ok: false, status: 'failed', message: rec.error!, record: rec };
  }

  const tempMediaFiles: string[] = [];
  const rawMediaUrls = (params.mediaUrls ?? []).map((u) => u.trim()).filter(Boolean).slice(0, 4);
  for (let i = 0; i < rawMediaUrls.length; i += 1) {
    const rawUrl = rawMediaUrls[i]!;
    if (/^https?:\/\//i.test(rawUrl)) {
      try {
        const safeUrl = assertSafePublicUrl(rawUrl);
        const resp = await fetch(safeUrl.toString(), { signal: AbortSignal.timeout(20_000) });
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
        const buf = Buffer.from(await resp.arrayBuffer());
        const ct = (resp.headers.get('content-type') || '').toLowerCase();
        const ext = ct.includes('png')
          ? '.png'
          : ct.includes('webp')
            ? '.webp'
            : ct.includes('gif')
              ? '.gif'
              : ct.includes('mp4')
                ? '.mp4'
                : '.jpg';
        const tmpPath = path.join(os.tmpdir(), `xgrowth-media-${Date.now()}-${i}${ext}`);
        fs.writeFileSync(tmpPath, buf);
        tempMediaFiles.push(tmpPath);
      } catch (err) {
        for (const f of tempMediaFiles) {
          try { fs.unlinkSync(f); } catch { /* ignore */ }
        }
        const msg = `Failed to download media URL for browser post: ${err instanceof Error ? err.message : String(err)}`;
        const rec = params.store.recordBrowserReply({
          accountHandle: cleanAccount,
          tweetId: postKey,
          postUrl: `https://x.com/${cleanAccount}`,
          replyText: rawText,
          status: 'failed',
          error: msg,
        });
        return { ok: false, status: 'failed', message: msg, record: rec };
      }
    } else if (fs.existsSync(rawUrl)) {
      tempMediaFiles.push(rawUrl);
    }
  }

  try {
    return await withBrowserLock(async () => {
      const { browser, context } = await launchXBrowserContext(resolved.session.cookies);
      try {
        const page = await context.newPage();
        let createTweetConfirmed = false;
        let createdTweetId: string | null = null;
        let rateLimitHit = false;
        let graphqlError: string | null = null;

        page.on('response', async (res) => {
          const u = res.url();
          if (/CreateTweet/i.test(u)) {
            const bodyText = await res.text().catch(() => '');
            const parsed = parseCreateTweetGraphqlResult(res.status(), bodyText);
            if (parsed.ok) {
              createTweetConfirmed = true;
              createdTweetId = parsed.replyTweetId;
            }
            if (parsed.rateLimited) rateLimitHit = true;
            if (!parsed.ok && parsed.error) graphqlError = parsed.error;
          }
        });

        await page.goto('https://x.com/compose/post', { waitUntil: 'domcontentloaded', timeout: 25_000 });
        await page.waitForTimeout(1_000);

        if (/\/i\/flow\/login|\/login|account\/access|arkose|challenge/i.test(page.url())) {
          params.store.setBrowserReplySettingEnabled(false);
          const rec = params.store.recordBrowserReply({
            accountHandle: cleanAccount,
            tweetId: postKey,
            postUrl: `https://x.com/${cleanAccount}`,
            replyText: rawText,
            status: 'failed',
            error: 'Circuit breaker tripped: X redirected to login/challenge. Browser posting auto-disabled.',
          });
          return { ok: false, status: 'failed', message: rec.error!, record: rec };
        }

        const dialog = page.locator('[role="dialog"]').first();
        await dialog.waitFor({ state: 'visible', timeout: 12_000 }).catch(() => null);
        const scope = (await dialog.count()) > 0 ? dialog : page;

        const composerSelector =
          'textarea[aria-label*="What\'s happening" i], textarea[placeholder*="What\'s happening" i], [data-testid="tweetTextarea_0"], [role="textbox"][contenteditable="true"]';
        const composer = scope.locator(composerSelector).first();
        await composer.waitFor({ state: 'visible', timeout: 12_000 }).catch(() => null);

        if ((await composer.count()) === 0) {
          const rec = params.store.recordBrowserReply({
            accountHandle: cleanAccount,
            tweetId: postKey,
            postUrl: `https://x.com/${cleanAccount}`,
            replyText: rawText,
            status: 'failed',
            error: 'Could not locate composer on X /compose/post.',
          });
          return { ok: false, status: 'failed', message: rec.error!, record: rec };
        }

        if (tempMediaFiles.length > 0) {
          const fileInput = scope.locator('input[type="file"]').first();
          if ((await fileInput.count()) > 0) {
            await fileInput.setInputFiles(tempMediaFiles);
            await page.waitForTimeout(2_000);
          }
        }

        await composer.click();
        await page.waitForTimeout(300 + Math.floor(Math.random() * 350));

        const tagName = await composer.evaluate((el) => el.tagName.toUpperCase());
        if (tagName === 'TEXTAREA') {
          await page.keyboard.type(rawText, { delay: 18 });
          const typedVal = (await composer.inputValue().catch(() => '')).trim();
          if (typedVal !== rawText.trim()) {
            await composer.fill(rawText);
          }
        } else {
          await page.keyboard.insertText(rawText);
          const inner = (await composer.innerText().catch(() => '')).trim();
          if (inner.length < Math.min(rawText.length, 5)) {
            await page.keyboard.type(rawText, { delay: 18 });
          }
        }
        await page.waitForTimeout(500 + Math.floor(Math.random() * 400));

        const resolvePostBtn = async () => {
          const testidBtn = scope
            .locator('button[data-testid="tweetButton"], button[data-testid="tweetButtonInline"]')
            .first();
          if ((await testidBtn.count()) > 0) return testidBtn;
          const postBtns = scope.locator('button').filter({ hasText: /^Post$/ });
          const cnt = await postBtns.count();
          for (let idx = cnt - 1; idx >= 0; idx -= 1) {
            const cand = postBtns.nth(idx);
            if (!(await cand.isDisabled().catch(() => true))) return cand;
          }
          return postBtns.last();
        };

        let sendBtn = await resolvePostBtn();
        for (let w = 0; w < 12; w += 1) {
          if ((await sendBtn.count()) > 0 && !(await sendBtn.isDisabled().catch(() => true))) break;
          await page.waitForTimeout(250);
          sendBtn = await resolvePostBtn();
        }

        if ((await sendBtn.count()) === 0 || (await sendBtn.isDisabled())) {
          const rec = params.store.recordBrowserReply({
            accountHandle: cleanAccount,
            tweetId: postKey,
            postUrl: `https://x.com/${cleanAccount}`,
            replyText: rawText,
            status: 'failed',
            error: 'X Post button missing or disabled.',
          });
          return { ok: false, status: 'failed', message: rec.error!, record: rec };
        }

        await sendBtn.click();
        for (let i = 0; i < 25; i += 1) {
          if (createTweetConfirmed || rateLimitHit || Boolean(graphqlError)) break;
          await page.waitForTimeout(400);
        }

        if (rateLimitHit) {
          params.store.setBrowserReplySettingEnabled(false);
          const rec = params.store.recordBrowserReply({
            accountHandle: cleanAccount,
            tweetId: postKey,
            postUrl: `https://x.com/${cleanAccount}`,
            replyText: rawText,
            status: 'failed',
            error: `Circuit breaker tripped: X rate-limited/blocked CreateTweet (${graphqlError ?? '403/429'}). Browser posting auto-disabled.`,
          });
          return { ok: false, status: 'failed', message: rec.error!, record: rec };
        }

        if (graphqlError || !createTweetConfirmed) {
          const rec = params.store.recordBrowserReply({
            accountHandle: cleanAccount,
            tweetId: postKey,
            postUrl: `https://x.com/${cleanAccount}`,
            replyText: rawText,
            status: 'failed',
            error: graphqlError
              ? `CreateTweet failed: ${graphqlError}`
              : 'Clicked Post, but CreateTweet 200 with rest_id was not confirmed within 10s.',
          });
          return { ok: false, status: 'failed', message: rec.error!, record: rec };
        }

        LAST_BROWSER_REPLY_MS = Date.now();
        const postUrl = createdTweetId ? `https://x.com/${cleanAccount}/status/${createdTweetId}` : `https://x.com/${cleanAccount}`;
        const rec = params.store.recordBrowserReply({
          accountHandle: cleanAccount,
          tweetId: postKey,
          postUrl,
          replyText: rawText,
          replyTweetId: createdTweetId,
          status: 'replied',
        });
        return {
          ok: true,
          status: 'replied',
          postId: createdTweetId,
          postUrl,
          message: `Published post via VM browser${createdTweetId ? ` (tweet ${createdTweetId})` : ''}.`,
          record: rec,
        };
      } finally {
        await browser.close();
      }
    });
  } finally {
    for (const f of tempMediaFiles) {
      if (f.startsWith(os.tmpdir())) {
        try { fs.unlinkSync(f); } catch { /* ignore */ }
      }
    }
  }
}

export interface ExtractedXProfile {
  handle: string;
  displayName: string;
  bio: string;
  websiteUrl: string | null;
  bioLinks: string[];
  location: string | null;
  followers: number;
  followingCount: number;
  verified: boolean;
  joinedAt: string | null;
  pinnedPostId: string | null;
  pinnedPostText?: string | null;
  pinnedPostUrl?: string | null;
}

function parseCompactCount(raw: string): number {
  const m = raw.replace(/,/g, '').trim().match(/^(\d+(?:\.\d+)?)\s*([KMB])?$/i);
  if (!m) return 0;
  const num = Number(m[1]);
  if (!Number.isFinite(num)) return 0;
  const suffix = (m[2] ?? '').toUpperCase();
  if (suffix === 'K') return Math.round(num * 1_000);
  if (suffix === 'M') return Math.round(num * 1_000_000);
  if (suffix === 'B') return Math.round(num * 1_000_000_000);
  return Math.round(num);
}

/**
 * Pure parser for X's 2026 SSR profile DOM text & links (when X renders the profile
 * directly in HTML without firing UserByScreenName or setting data-testid attributes).
 */
export function parseSsrProfileFromDomText(
  bodyText: string,
  links: Array<{ text: string; href: string }>,
  fallbackHandle: string,
): ExtractedXProfile | null {
  const cleanHandle = cleanXHandle(fallbackHandle).toLowerCase();
  const lines = bodyText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  // Locate the profile header occurrence of @<handle> (followed shortly by Following/Followers or Joined)
  let handleIdx = -1;
  for (let i = 0; i < lines.length; i++) {
    if (lines[i]!.toLowerCase() !== `@${cleanHandle}`) continue;
    const windowText = lines.slice(i + 1, i + 12).join('\n');
    if (/\b(?:Following|Followers|Joined\s+[A-Z][a-z]+\s+\d{4})\b/.test(windowText)) {
      handleIdx = i;
      break;
    }
  }
  if (handleIdx === -1) return null;

  const displayName =
    handleIdx > 0 && !/posts$/i.test(lines[handleIdx - 1]!)
      ? lines[handleIdx - 1]!
      : '';

  // Scan the header block after @<handle> until the tabs ("Posts" / "Replies" / "Message" / "Follow")
  const stopPattern = /^(?:Posts|Replies|Highlights|Articles|Media|Likes|Message|Follow|Following|Followed by\b|Subscribe|More)$/i;
  let followers = 0;
  let followingCount = 0;
  let joinedAt: string | null = null;
  let websiteUrl: string | null = null;
  const headerLines: string[] = [];

  for (let i = handleIdx + 1; i < Math.min(lines.length, handleIdx + 18); i++) {
    const line = lines[i]!;
    const folg = line.match(/^([\d.,]+\s*[KMB]?)\s+Following$/i);
    if (folg) {
      followingCount = parseCompactCount(folg[1]!);
      continue;
    }
    const folw = line.match(/^([\d.,]+\s*[KMB]?)\s+Followers?$/i);
    if (folw) {
      followers = parseCompactCount(folw[1]!);
      continue;
    }
    const joined = line.match(/^Joined\s+([A-Z][a-z]+\s+\d{4})$/);
    if (joined) {
      joinedAt = joined[1]!;
      continue;
    }
    if (/^Born\s+/i.test(line)) continue;
    if (stopPattern.test(line)) break;
    headerLines.push(line);
  }

  // Collect external t.co link display texts so we can tell bio links from the profile website link
  const tcoLinkTexts = new Set(
    links
      .filter((l) => /^https?:\/\/t\.co\//i.test(l.href) && l.text)
      .map((l) => l.text.trim()),
  );

  const isBareDomainLine = (s: string) =>
    /^(?:https?:\/\/)?[a-z0-9-]+(?:\.[a-z0-9-]+)+(?:\/\S*)?$/i.test(s) && !s.includes(' ');

  const remainingTextLines: string[] = [];
  for (const line of headerLines) {
    if (!websiteUrl && (isBareDomainLine(line) || tcoLinkTexts.has(line))) {
      websiteUrl = normalizePublicWebsiteUrl(line);
    } else {
      remainingTextLines.push(line);
    }
  }

  let bio = '';
  let location: string | null = null;
  if (remainingTextLines.length === 1) {
    bio = remainingTextLines[0]!;
  } else if (remainingTextLines.length >= 2) {
    // Last short line before Joined/website is typically Location (e.g. "east bay & the internet")
    const last = remainingTextLines[remainingTextLines.length - 1]!;
    if (last.length <= 55 && !last.includes('@') && !/[.!?]$/.test(last)) {
      location = last;
      bio = remainingTextLines.slice(0, -1).join(' ');
    } else {
      bio = remainingTextLines.join(' ');
    }
  }

  // Extract bio links (either explicit URLs or t.co link display texts present inside bio)
  const bioLinksSet = new Set<string>(extractExternalUrlsFromTweet(bio));
  for (const txt of tcoLinkTexts) {
    if (bio.includes(txt) && isBareDomainLine(txt)) {
      const norm = normalizePublicWebsiteUrl(txt);
      if (norm && norm !== websiteUrl) bioLinksSet.add(norm);
    }
  }

  // Detect Pinned post in the timeline section below the header
  let pinnedPostId: string | null = null;
  let pinnedPostText: string | null = null;
  let pinnedPostUrl: string | null = null;
  const pinnedIdx = lines.findIndex((l, idx) => idx > handleIdx && /^Pinned$/i.test(l));
  if (pinnedIdx !== -1 && pinnedIdx < handleIdx + 40) {
    // Collect lines after author's @handle + timestamp until next post/metric block
    const postLines: string[] = [];
    for (let j = pinnedIdx + 1; j < Math.min(lines.length, pinnedIdx + 16); j++) {
      const l = lines[j]!;
      if (l.toLowerCase() === `@${cleanHandle}` || l === displayName) continue;
      if (/^(?:\d+[smhd]|[A-Z][a-z]{2}\s+\d{1,2}(?:,\s*\d{4})?)$/.test(l)) continue;
      if (/^\d+(?:\.\d+)?[KMB]?$/.test(l) && postLines.length > 0) break;
      if (l.startsWith('@') && postLines.length > 0) break;
      postLines.push(l);
    }
    if (postLines.length > 0) {
      pinnedPostText = postLines.join(' ').slice(0, 500);
      const firstStatusLink = links.find(
        (l) => new RegExp(`^/${cleanHandle}/status/(\\d+)$`, 'i').test(l.href),
      );
      if (firstStatusLink) {
        const m = firstStatusLink.href.match(/\/status\/(\d+)/);
        if (m?.[1]) {
          pinnedPostId = m[1];
          pinnedPostUrl = `https://x.com/${cleanHandle}/status/${m[1]}`;
        }
      }
    }
  }

  return {
    handle: cleanHandle,
    displayName,
    bio,
    websiteUrl,
    bioLinks: [...bioLinksSet].slice(0, 6),
    location,
    followers,
    followingCount,
    verified: false,
    joinedAt,
    pinnedPostId,
    pinnedPostText,
    pinnedPostUrl,
  };
}

/**
 * Pure parser for X's `UserByScreenName` GraphQL response (supports both legacy & 2026 schemas).
 */
export function extractUserProfileFromGraphQlPayload(
  payload: unknown,
  fallbackHandle: string,
): ExtractedXProfile | null {
  const root = payload as Record<string, unknown> | null;
  const data = root?.data as Record<string, unknown> | undefined;
  const userObj = (data?.user ?? data?.user_result_by_screen_name) as Record<string, unknown> | undefined;
  const result = (userObj?.result ?? userObj) as Record<string, unknown> | undefined;
  if (!result || typeof result !== 'object') return null;

  const legacy = (result.legacy ?? {}) as Record<string, unknown>;
  const core = (result.core ?? {}) as Record<string, unknown>;
  const profileBio = (result.profile_bio ?? {}) as Record<string, unknown>;
  const locObj = (result.location ?? {}) as Record<string, unknown>;
  const relCounts = (result.relationship_counts ?? {}) as Record<string, unknown>;
  const entities = (legacy.entities ?? {}) as Record<string, unknown>;

  const handle = cleanXHandle(
    String(core.screen_name ?? legacy.screen_name ?? fallbackHandle),
  ).toLowerCase();
  const displayName = String(core.name ?? legacy.name ?? '').trim();
  const bio = String(legacy.description ?? profileBio.description ?? '').trim();

  const urlEntities = ((entities.url as Record<string, unknown> | undefined)?.urls ?? []) as Array<
    Record<string, unknown>
  >;
  const descEntities = ((entities.description as Record<string, unknown> | undefined)?.urls ?? []) as Array<
    Record<string, unknown>
  >;

  const websiteCandidate =
    String(urlEntities[0]?.expanded_url ?? urlEntities[0]?.display_url ?? legacy.url ?? '').trim();
  const websiteUrl =
    websiteCandidate && !/^https?:\/\/t\.co\//i.test(websiteCandidate)
      ? normalizePublicWebsiteUrl(websiteCandidate)
      : null;

  const bioLinksSet = new Set<string>();
  for (const ent of descEntities) {
    const exp = String(ent.expanded_url ?? ent.display_url ?? '').trim();
    if (exp && !/^https?:\/\/t\.co\//i.test(exp)) {
      const norm = normalizePublicWebsiteUrl(exp);
      if (norm) bioLinksSet.add(norm);
    }
  }
  for (const raw of extractExternalUrlsFromTweet(bio)) {
    if (!/^https?:\/\/t\.co\//i.test(raw)) bioLinksSet.add(raw);
  }

  const locationRaw =
    typeof legacy.location === 'string'
      ? legacy.location
      : typeof locObj.location === 'string'
        ? locObj.location
        : '';
  const location = locationRaw.trim() || null;

  const followers =
    Number(legacy.followers_count ?? relCounts.followers ?? result.followers_count ?? 0) || 0;
  const followingCount =
    Number(legacy.friends_count ?? relCounts.following ?? result.friends_count ?? 0) || 0;
  const verified = Boolean(result.is_blue_verified ?? legacy.verified);
  const joinedAt = String(core.created_at ?? legacy.created_at ?? '').trim() || null;

  const pinnedArr = Array.isArray(legacy.pinned_tweet_ids_str)
    ? legacy.pinned_tweet_ids_str
    : [];
  const pinnedPostId = pinnedArr[0] ? String(pinnedArr[0]).trim() : null;

  if (!displayName && !bio && followers === 0 && !websiteUrl && !pinnedPostId) {
    return null;
  }

  return {
    handle: handle || cleanXHandle(fallbackHandle).toLowerCase(),
    displayName,
    bio,
    websiteUrl,
    bioLinks: [...bioLinksSet].slice(0, 6),
    location,
    followers,
    followingCount,
    verified,
    joinedAt,
    pinnedPostId,
  };
}

/**
 * Enriches an X author's CRM record using our VM Chromium browser:
 * - Captures bio, expanded website link, bio links, location, follower/following counts, and pinned post
 * - Performs 1 SSRF-safe fetch of the author's primary bio/website link and classifies its relationship
 * - Caches for 7 days (unless forceRefresh=true) so repeated replies are instant
 */
export async function enrichAuthorProfileViaBrowser(params: {
  store: GrowthStore;
  authorHandle: string;
  sessionHandle?: string;
  forceRefresh?: boolean;
  maxAgeHours?: number;
  fetchImpl?: typeof fetch;
}): Promise<{
  ok: boolean;
  cached: boolean;
  person: PersonRecord | null;
  error?: string;
}> {
  const cleanHandle = cleanXHandle(params.authorHandle).toLowerCase();
  if (!cleanHandle) {
    return { ok: false, cached: false, person: null, error: 'Invalid author handle.' };
  }

  const existing = params.store.getPerson(cleanHandle);
  const maxAgeMs = (params.maxAgeHours ?? 168) * 3_600_000; // 7 days default
  if (
    !params.forceRefresh &&
    existing?.profileFetchedAt &&
    Date.now() - Date.parse(existing.profileFetchedAt) < maxAgeMs
  ) {
    return { ok: true, cached: true, person: existing };
  }

  const resolved = resolveAuthenticatedBrowserSession(params.store, params.sessionHandle ?? 'samywalters');
  if (!resolved) {
    return {
      ok: false,
      cached: false,
      person: existing,
      error: 'No verified VM X browser session configured.',
    };
  }

  const profileUrl = `https://x.com/${cleanHandle}`;

  const scraped = await withBrowserLock(async () => {
    const { chromium } = await import('playwright-core');
    const browser = await chromium.launch({
      executablePath: resolveChromiumExecutablePath() ?? undefined,
      headless: true,
      args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage', '--disable-gpu'],
    });

    let extractedProfile: ExtractedXProfile | null = null;
    const capturedTweets = new Map<string, XTweet>();
    const pendingParses: Promise<void>[] = [];

    try {
      const context = await browser.newContext({
        userAgent:
          'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        viewport: { width: 1280, height: 900 },
        locale: 'en-US',
      });
      await context.addCookies(resolved.session.cookies);
      const page = await context.newPage();

      page.on('response', (res) => {
        const url = res.url();
        if (!url.includes('/graphql/')) return;
        const isUserOp = /\/UserByScreenName(?:\?|$)/i.test(url);
        const isTimelineOp =
          /\/(UserTweets|UserOriginalsTimeline|UserTweetsAndReplies|UserRepliesTimeline)(?:\?|$)/i.test(url);
        if (!isUserOp && !isTimelineOp) return;
        if (res.status() !== 200) return;

        const p = Promise.race([
          res.json(),
          new Promise<null>((resolve) => setTimeout(() => resolve(null), 6_000)),
        ])
          .then((json) => {
            if (!json) return;
            if (isUserOp) {
              const prof = extractUserProfileFromGraphQlPayload(json, cleanHandle);
              if (prof) extractedProfile = prof;
            }
            if (isTimelineOp) {
              for (const tw of extractTweetsFromGraphQlPayload(json)) {
                capturedTweets.set(tw.id, tw);
              }
            }
          })
          .catch(() => {});
        pendingParses.push(p);
      });

      await page.goto(profileUrl, { waitUntil: 'domcontentloaded', timeout: 30_000 });
      await page.waitForTimeout(3_500);
      await Promise.race([
        Promise.allSettled(pendingParses),
        new Promise<void>((resolve) => setTimeout(resolve, 5_000)),
      ]);

      // SSR DOM extraction (primary on X 2026 SSR profiles where UserByScreenName is not fired)
      // Note: avoid inner named functions inside page.evaluate so tsx/esbuild keepNames never emits __name()
      const domData = await page
        .evaluate(() => {
          const bio = (document.querySelector('[data-testid="UserDescription"]')?.textContent ?? '')
            .replace(/\s+/g, ' ')
            .trim();
          const location = (document.querySelector('[data-testid="UserLocation"]')?.textContent ?? '')
            .replace(/\s+/g, ' ')
            .trim();
          const nameRaw = (document.querySelector('[data-testid="UserName"]')?.textContent ?? '')
            .replace(/\s+/g, ' ')
            .trim();
          const displayName = nameRaw.split('@')[0]?.trim() || '';

          const urlEl = document.querySelector('[data-testid="UserUrl"]') as HTMLAnchorElement | null;
          const urlText = (urlEl?.textContent ?? '').trim();
          const urlHref = urlEl?.getAttribute('href') ?? '';

          let pinnedText = '';
          let pinnedHref = '';
          const articles = Array.from(document.querySelectorAll('article'));
          for (const art of articles.slice(0, 3)) {
            const ctx = (art.querySelector('[data-testid="socialContext"]')?.textContent ?? '').toLowerCase();
            if (ctx.includes('pinned')) {
              pinnedText = (art.querySelector('[data-testid="tweetText"]')?.textContent ?? '')
                .replace(/\s+/g, ' ')
                .trim();
              const link = art.querySelector('a[href*="/status/"]') as HTMLAnchorElement | null;
              pinnedHref = link?.getAttribute('href') ?? '';
              break;
            }
          }

          const bodyText = (document.body?.innerText || '').slice(0, 6000);
          const links: Array<{ text: string; href: string }> = [];
          const anchors = document.querySelectorAll('a[href]');
          for (let i = 0; i < anchors.length && links.length < 40; i++) {
            const a = anchors[i] as HTMLAnchorElement;
            const href = a.getAttribute('href') || '';
            if (href && (href.includes('t.co') || href.includes('/status/'))) {
              links.push({
                text: (a.textContent || '').trim().slice(0, 120),
                href,
              });
            }
          }

          return { displayName, bio, location, urlText, urlHref, pinnedText, pinnedHref, bodyText, links };
        })
        .catch(() => null);

      return { extractedProfile, capturedTweets, domData };
    } finally {
      await browser.close();
    }
  });

  const gql = scraped.extractedProfile as ExtractedXProfile | null;
  const dom = scraped.domData;
  const ssr = dom?.bodyText ? parseSsrProfileFromDomText(dom.bodyText, dom.links ?? [], cleanHandle) : null;

  const displayName = gql?.displayName || ssr?.displayName || dom?.displayName || existing?.displayName || '';
  const bio = gql?.bio || ssr?.bio || dom?.bio || existing?.bio || '';
  const location = gql?.location || ssr?.location || dom?.location || existing?.location || null;

  let websiteUrl = gql?.websiteUrl ?? ssr?.websiteUrl ?? null;
  if (!websiteUrl && dom?.urlText && !dom.urlText.startsWith('http://t.co') && !dom.urlText.startsWith('https://t.co')) {
    websiteUrl = normalizePublicWebsiteUrl(dom.urlText);
  }

  const bioLinks = Array.from(
    new Set([...(gql?.bioLinks ?? []), ...(ssr?.bioLinks ?? []), ...extractExternalUrlsFromTweet(bio)]),
  ).filter((u) => !/^https?:\/\/t\.co\//i.test(u));

  // Resolve pinned post text + URL from GraphQL captured tweets, SSR DOM, or article fallback
  let pinnedPostId = gql?.pinnedPostId ?? ssr?.pinnedPostId ?? null;
  let pinnedPostText: string | null = ssr?.pinnedPostText ?? null;
  let pinnedPostUrl: string | null = ssr?.pinnedPostUrl ?? null;

  if (pinnedPostId && !pinnedPostText) {
    const matched = scraped.capturedTweets.get(pinnedPostId);
    if (matched) {
      pinnedPostText = matched.text.slice(0, 500);
      pinnedPostUrl = matched.url;
    } else {
      pinnedPostUrl = `https://x.com/${cleanHandle}/status/${pinnedPostId}`;
    }
  }
  if (!pinnedPostText && dom?.pinnedText) {
    pinnedPostText = dom.pinnedText.slice(0, 500);
    if (dom.pinnedHref) {
      const m = dom.pinnedHref.match(/\/status\/(\d+)/);
      if (m?.[1]) pinnedPostId = pinnedPostId ?? m[1];
      pinnedPostUrl = dom.pinnedHref.startsWith('http')
        ? dom.pinnedHref
        : `https://x.com${dom.pinnedHref}`;
    }
  }

  // Perform 1 fetch of the primary external link (profile website or first bio link) + classify relationship
  const primaryLink = websiteUrl || bioLinks[0] || null;
  let linkIntel = existing?.linkIntel ?? null;
  if (primaryLink && (params.forceRefresh || !linkIntel || linkIntel.url !== primaryLink)) {
    linkIntel = await fetchAndClassifyAuthorLink({
      url: primaryLink,
      authorHandle: cleanHandle,
      authorDisplayName: displayName,
      authorBio: bio,
      fetchImpl: params.fetchImpl,
    });
  }

  const saved = params.store.upsertPerson({
    handle: cleanHandle,
    displayName: displayName || undefined,
    followers: gql?.followers || ssr?.followers,
    followingCount: gql?.followingCount || ssr?.followingCount,
    verified: gql?.verified,
    bio,
    websiteUrl: websiteUrl ?? existing?.websiteUrl ?? null,
    bioLinks: bioLinks.length > 0 ? bioLinks : existing?.bioLinks,
    location,
    joinedAt: gql?.joinedAt ?? ssr?.joinedAt ?? existing?.joinedAt ?? null,
    pinnedPostId: pinnedPostId ?? existing?.pinnedPostId ?? null,
    pinnedPostText: pinnedPostText ?? existing?.pinnedPostText ?? null,
    pinnedPostUrl: pinnedPostUrl ?? existing?.pinnedPostUrl ?? null,
    profileFetchedAt: new Date().toISOString(),
    linkIntel,
  });

  // Keep GBrain Social Knowledge Graph in sync asynchronously (non-blocking)
  if (process.env.GBRAIN_ENABLED !== '0') {
    void syncSinglePersonToGbrain(params.store, saved).catch(() => {});
  }

  return { ok: true, cached: false, person: saved };
}

/**
 * Reads the authenticated VM account's own X Bookmarks (`/i/bookmarks`) or Home/Following
 * timeline (`/home`) via VM Chromium GraphQL interception (`Bookmarks`, `HomeLatestTimeline`,
 * `HomeTimeline`). Returns normalized `XTweet[]` sorted newest-first.
 */
export async function fetchBookmarksOrHomeViaBrowser(params: {
  store: GrowthStore;
  accountHandle?: string;
  feed?: 'bookmarks' | 'home';
  maxItems?: number;
  maxScrollSteps?: number;
}): Promise<{
  ok: boolean;
  feed: 'bookmarks' | 'home';
  accountHandle: string;
  tweets: XTweet[];
  error?: string;
}> {
  const feed: 'bookmarks' | 'home' = params.feed === 'home' ? 'home' : 'bookmarks';
  const maxItems = Math.min(60, Math.max(1, params.maxItems ?? 20));
  const maxScrollSteps = Math.min(6, Math.max(1, params.maxScrollSteps ?? 3));
  const resolved = resolveAuthenticatedBrowserSession(params.store, params.accountHandle);
  if (!resolved) {
    return {
      ok: false,
      feed,
      accountHandle: cleanXHandle(params.accountHandle ?? 'samywalters') || 'samywalters',
      tweets: [],
      error: 'No authenticated VM X browser session configured.',
    };
  }

  const targetUrl = feed === 'bookmarks' ? 'https://x.com/i/bookmarks' : 'https://x.com/home';
  const gqlPattern =
    feed === 'bookmarks'
      ? /\/graphql\/[^?]*?Bookmarks/i
      : /\/graphql\/[^?]*?(?:HomeLatestTimeline|HomeTimeline)/i;

  try {
    return await withBrowserLock(async () => {
      const { browser, context } = await launchXBrowserContext(resolved.session.cookies);
      const collected = new Map<string, XTweet>();
      const pending: Array<Promise<void>> = [];

      try {
        const page = await context.newPage();
        page.on('response', (res) => {
          const url = res.url();
          if (!gqlPattern.test(url) || res.status() !== 200) return;
          const job = Promise.race([
            res.json(),
            new Promise<null>((resolve) => setTimeout(() => resolve(null), 6_000)),
          ])
            .then((json: unknown) => {
              if (!json) return;
              for (const t of extractTweetsFromGraphQlPayload(json)) {
                collected.set(t.id, t);
              }
            })
            .catch(() => {});
          pending.push(job);
        });

        await page.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: 25_000 });
        await page.waitForTimeout(2_600);

        if (/\/i\/flow\/login|\/login/i.test(page.url())) {
          return {
            ok: false,
            feed,
            accountHandle: resolved.sessionOwnerHandle,
            tweets: [],
            error: `X redirected to login while loading ${feed}. Refresh auth_token/ct0 cookies.`,
          };
        }

        const drain = () =>
          pending.length > 0
            ? Promise.race([
                Promise.allSettled(pending.splice(0, pending.length)),
                new Promise<void>((r) => setTimeout(r, 6_000)),
              ])
            : Promise.resolve();

        await drain();
        for (let step = 0; step < maxScrollSteps && collected.size < maxItems; step += 1) {
          await page.evaluate(() => window.scrollBy(0, 1600));
          await page.waitForTimeout(1_400);
          await drain();
        }

        const tweets = [...collected.values()]
          .sort((a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0))
          .slice(0, maxItems);

        return {
          ok: true,
          feed,
          accountHandle: resolved.sessionOwnerHandle,
          tweets,
        };
      } finally {
        await browser.close();
      }
    });
  } catch (err) {
    return {
      ok: false,
      feed,
      accountHandle: resolved.sessionOwnerHandle,
      tweets: [],
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

/**
 * Publishes a multi-tweet thread via VM Chromium: posts tweet 1 with `publishPostViaBrowser`,
 * then chains each subsequent tweet as a self-reply via `replyPostViaBrowser` to the previous
 * tweet's `rest_id`. Respects all VM safety locks, caps, and per-account cookie isolation.
 */
export async function publishThreadViaBrowser(params: {
  store: GrowthStore;
  accountHandle: string;
  tweets: Array<{ text: string; mediaUrls?: string[] }>;
  dedupKey?: string | null;
  delayBetweenTweetsMs?: number;
  now?: Date;
  publishPostFn?: typeof publishPostViaBrowser;
  replyPostFn?: typeof replyPostViaBrowser;
}): Promise<{
  ok: boolean;
  publishedCount: number;
  totalCount: number;
  posts: Array<{ index: number; postId: string | null; postUrl: string | null; text: string }>;
  error?: string;
}> {
  const cleanAccount = cleanXHandle(params.accountHandle) || 'samywalters';
  const items = params.tweets
    .map((t) => ({ text: t.text.trim(), mediaUrls: t.mediaUrls }))
    .filter((t) => t.text.length > 0)
    .slice(0, 8);

  if (items.length === 0) {
    return { ok: false, publishedCount: 0, totalCount: 0, posts: [], error: 'At least one non-empty tweet is required.' };
  }

  const doPublish = params.publishPostFn ?? publishPostViaBrowser;
  const doReply = params.replyPostFn ?? replyPostViaBrowser;
  const baseKey = (params.dedupKey ?? '').trim() || crypto.createHash('sha256').update(items.map((i) => i.text).join('\n')).digest('hex').slice(0, 12);
  const delayMs = Math.max(0, Math.min(30_000, params.delayBetweenTweetsMs ?? 4_000));
  const posts: Array<{ index: number; postId: string | null; postUrl: string | null; text: string }> = [];

  // Tweet 1: original post
  const first = await doPublish({
    store: params.store,
    accountHandle: cleanAccount,
    text: items[0]!.text,
    dedupKey: `thread:${baseKey}:0`,
    mediaUrls: items[0]!.mediaUrls,
    now: params.now,
  });
  if (!first.ok) {
    return {
      ok: false,
      publishedCount: 0,
      totalCount: items.length,
      posts,
      error: `Thread tweet 1/${items.length} failed: ${first.message}`,
    };
  }

  let prevId = first.postId ?? null;
  let prevUrl = first.postUrl ?? (prevId ? `https://x.com/${cleanAccount}/status/${prevId}` : null);
  posts.push({ index: 0, postId: prevId, postUrl: prevUrl, text: items[0]!.text });

  for (let i = 1; i < items.length; i += 1) {
    if (!prevId || !prevUrl) {
      return {
        ok: false,
        publishedCount: posts.length,
        totalCount: items.length,
        posts,
        error: `Cannot chain tweet ${i + 1}/${items.length}: previous tweet did not return a rest_id.`,
      };
    }
    if (delayMs > 0) {
      await new Promise((r) => setTimeout(r, delayMs));
    }
    const nextRes = await doReply({
      store: params.store,
      accountHandle: cleanAccount,
      tweetId: prevId,
      postUrl: prevUrl,
      text: items[i]!.text,
      now: params.now ? new Date(params.now.getTime() + i * 180_000) : new Date(),
    });
    if (!nextRes.ok) {
      return {
        ok: false,
        publishedCount: posts.length,
        totalCount: items.length,
        posts,
        error: `Thread tweet ${i + 1}/${items.length} failed: ${nextRes.message}`,
      };
    }
    prevId = nextRes.replyTweetId ?? null;
    prevUrl = prevId ? `https://x.com/${cleanAccount}/status/${prevId}` : null;
    posts.push({ index: i, postId: prevId, postUrl: prevUrl, text: items[i]!.text });
  }

  return {
    ok: true,
    publishedCount: posts.length,
    totalCount: items.length,
    posts,
  };
}

// =============================================================================
// Social Mission Verification (`verifyEngagementViaBrowser`)
// =============================================================================

export interface VerifyEngagementResult {
  ok: boolean;
  userHandle: string;
  targetHandle: string;
  pinnedPostId: string | null;
  pinnedPostUrl: string | null;
  following: boolean | null;
  reposted: boolean | null;
  liked: boolean | null;
  likeCheckAvailable: boolean;
  sharePostId?: string | null;
  sharePostVerified?: boolean | null;
  sharePostAuthor?: string | null;
  sharePostReason?: string | null;
  checkedAt: string;
  error?: string;
}

interface ExtractedTweetSummary {
  id: string;
  text: string;
  authorScreenName: string;
  expandedUrls: string[];
  isRetweet: boolean;
  isReply: boolean;
  createdAt: string | null;
}

function parseTweetIdFromRef(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (/^\d{1,24}$/.test(trimmed)) return trimmed;
  const m = trimmed.match(/(?:x|twitter)\.com\/(?:[^/]+\/status|i\/web\/status|i\/status)\/(\d{1,24})/i);
  return m?.[1] ?? null;
}

function extractTweetSummaryFromGraphQl(payload: unknown, tweetId: string): ExtractedTweetSummary | null {
  const stack: unknown[] = [payload];
  while (stack.length > 0) {
    const cur = stack.pop();
    if (!cur || typeof cur !== 'object') continue;
    if (Array.isArray(cur)) {
      for (const item of cur) stack.push(item);
      continue;
    }
    const rec = cur as Record<string, unknown>;
    const legacy = rec.legacy && typeof rec.legacy === 'object' ? (rec.legacy as Record<string, unknown>) : null;
    const id = String(rec.rest_id ?? legacy?.id_str ?? '').trim();
    if (id === tweetId && legacy) {
      const core = rec.core && typeof rec.core === 'object' ? (rec.core as Record<string, unknown>) : null;
      const userResults = core?.user_results && typeof core.user_results === 'object' ? (core.user_results as Record<string, unknown>) : null;
      const userResult = userResults?.result && typeof userResults.result === 'object' ? (userResults.result as Record<string, unknown>) : null;
      const userLegacy = userResult?.legacy && typeof userResult.legacy === 'object' ? (userResult.legacy as Record<string, unknown>) : null;
      const userCore = userResult?.core && typeof userResult.core === 'object' ? (userResult.core as Record<string, unknown>) : null;
      const screenName = String(userCore?.screen_name ?? userLegacy?.screen_name ?? '').trim();

      const noteTweet = rec.note_tweet && typeof rec.note_tweet === 'object' ? (rec.note_tweet as Record<string, unknown>) : null;
      const noteResults = noteTweet?.note_tweet_results && typeof noteTweet.note_tweet_results === 'object' ? (noteTweet.note_tweet_results as Record<string, unknown>) : null;
      const noteResult = noteResults?.result && typeof noteResults.result === 'object' ? (noteResults.result as Record<string, unknown>) : null;
      const noteText = typeof noteResult?.text === 'string' ? noteResult.text : '';
      const fullText = noteText || String(legacy.full_text ?? legacy.text ?? '');

      const expandedUrls: string[] = [];
      const pushEntityUrls = (entitiesObj: unknown) => {
        if (!entitiesObj || typeof entitiesObj !== 'object') return;
        const urls = (entitiesObj as Record<string, unknown>).urls;
        if (!Array.isArray(urls)) return;
        for (const u of urls) {
          if (u && typeof u === 'object') {
            const expanded = (u as Record<string, unknown>).expanded_url;
            if (typeof expanded === 'string' && expanded.trim()) expandedUrls.push(expanded.trim());
          }
        }
      };
      pushEntityUrls(legacy.entities);
      pushEntityUrls(noteResult?.entity_set);

      return {
        id,
        text: fullText,
        authorScreenName: screenName,
        expandedUrls,
        isRetweet: Boolean(legacy.retweeted_status_result || legacy.retweeted_status_id_str || /^RT @/i.test(fullText)),
        isReply: Boolean(legacy.in_reply_to_status_id_str || legacy.in_reply_to_user_id_str),
        createdAt: typeof legacy.created_at === 'string' ? legacy.created_at : null,
      };
    }
    for (const val of Object.values(rec)) {
      if (val && typeof val === 'object') stack.push(val);
    }
  }
  return null;
}

const PINNED_POST_CACHE = new Map<string, { postId: string; expiresAt: number }>();
const PINNED_POST_TTL_MS = 10 * 60_000;

function extractScreenNamesFromGraphQl(payload: unknown): Set<string> {
  const names = new Set<string>();
  const stack: unknown[] = [payload];
  while (stack.length > 0) {
    const node = stack.pop();
    if (!node || typeof node !== 'object') continue;
    if (Array.isArray(node)) {
      for (const item of node) stack.push(item);
      continue;
    }
    const rec = node as Record<string, unknown>;
    const legacy = rec.legacy && typeof rec.legacy === 'object' ? (rec.legacy as Record<string, unknown>) : null;
    if (legacy && typeof legacy.screen_name === 'string') {
      const clean = cleanXHandle(legacy.screen_name);
      if (clean) names.add(clean);
    }
    if (rec.core && typeof rec.core === 'object') {
      const core = rec.core as Record<string, unknown>;
      if (typeof core.screen_name === 'string') {
        const clean = cleanXHandle(core.screen_name);
        if (clean) names.add(clean);
      }
    }
    for (const val of Object.values(rec)) {
      if (val && typeof val === 'object') stack.push(val);
    }
  }
  return names;
}

function extractUserLegacyFromGraphQl(
  payload: unknown,
  expectedHandle: string,
): { followedBy: boolean | null; pinnedTweetId: string | null } {
  const target = cleanXHandle(expectedHandle);
  const stack: unknown[] = [payload];
  while (stack.length > 0) {
    const node = stack.pop();
    if (!node || typeof node !== 'object') continue;
    if (Array.isArray(node)) {
      for (const item of node) stack.push(item);
      continue;
    }
    const rec = node as Record<string, unknown>;
    const legacy = rec.legacy && typeof rec.legacy === 'object' ? (rec.legacy as Record<string, unknown>) : null;
    const core = rec.core && typeof rec.core === 'object' ? (rec.core as Record<string, unknown>) : null;
    const screenName =
      (legacy && typeof legacy.screen_name === 'string' && cleanXHandle(legacy.screen_name)) ||
      (core && typeof core.screen_name === 'string' && cleanXHandle(core.screen_name)) ||
      '';
    if (legacy && screenName === target) {
      const followedBy = typeof legacy.followed_by === 'boolean' ? legacy.followed_by : null;
      const pinnedIds = Array.isArray(legacy.pinned_tweet_ids_str) ? legacy.pinned_tweet_ids_str : [];
      const pinnedTweetId = typeof pinnedIds[0] === 'string' && /^\d{1,24}$/.test(pinnedIds[0]) ? pinnedIds[0] : null;
      return { followedBy, pinnedTweetId };
    }
    for (const val of Object.values(rec)) {
      if (val && typeof val === 'object') stack.push(val);
    }
  }
  return { followedBy: null, pinnedTweetId: null };
}

function payloadContainsRetweetOf(payload: unknown, postId: string): boolean {
  const stack: unknown[] = [payload];
  while (stack.length > 0) {
    const node = stack.pop();
    if (!node || typeof node !== 'object') continue;
    if (Array.isArray(node)) {
      for (const item of node) stack.push(item);
      continue;
    }
    const rec = node as Record<string, unknown>;
    const rtResult =
      rec.retweeted_status_result && typeof rec.retweeted_status_result === 'object'
        ? (rec.retweeted_status_result as Record<string, unknown>)
        : null;
    const nested =
      rtResult?.result && typeof rtResult.result === 'object'
        ? (rtResult.result as Record<string, unknown>)
        : null;
    if (nested && String(nested.rest_id ?? '') === postId) return true;
    const legacy = rec.legacy && typeof rec.legacy === 'object' ? (rec.legacy as Record<string, unknown>) : null;
    if (legacy && String(legacy.retweeted_status_id_str ?? '') === postId) return true;
    for (const val of Object.values(rec)) {
      if (val && typeof val === 'object') stack.push(val);
    }
  }
  return false;
}

/**
 * Verifies whether `userHandle` follows `targetHandle` and reposted (and liked,
 * when the target account's own browser session is available) `targetHandle`'s
 * pinned tweet (or an explicit `postId`). Uses authenticated VM Chromium GraphQL
 * interception inside the shared browser lock.
 */
export async function verifyEngagementViaBrowser(params: {
  store: GrowthStore;
  userHandle: string;
  targetHandle?: string;
  postId?: string | null;
  checkFollow?: boolean;
  checkRepost?: boolean;
  sharePostUrl?: string | null;
  requiredSubstring?: string | null;
  sessionHandle?: string;
}): Promise<VerifyEngagementResult> {
  const checkedAt = new Date().toISOString();
  const userHandle = cleanXHandle(params.userHandle);
  const targetHandle = cleanXHandle(params.targetHandle ?? 'setova_xyz') || 'setova_xyz';
  const checkFollow = params.checkFollow !== false;
  const checkRepost = params.checkRepost !== false;
  const sharePostId = parseTweetIdFromRef(params.sharePostUrl);
  const requiredNeedle = (params.requiredSubstring?.trim() || 'setova').toLowerCase();

  if (!userHandle) {
    return {
      ok: false,
      userHandle: '',
      targetHandle,
      pinnedPostId: null,
      pinnedPostUrl: null,
      following: null,
      reposted: null,
      liked: null,
      likeCheckAvailable: false,
      checkedAt,
      error: 'Valid userHandle is required.',
    };
  }

  // Prefer the target account's own session (unlocks `followed_by` + `/likes`),
  // falling back to any configured session (e.g. `samywalters`).
  const preferredSession =
    resolveAuthenticatedBrowserSession(params.store, params.sessionHandle ?? targetHandle) ??
    resolveAuthenticatedBrowserSession(params.store, 'samywalters');

  if (!preferredSession) {
    return {
      ok: false,
      userHandle,
      targetHandle,
      pinnedPostId: null,
      pinnedPostUrl: null,
      following: null,
      reposted: null,
      liked: null,
      likeCheckAvailable: false,
      checkedAt,
      error: 'No authenticated VM X browser session configured.',
    };
  }

  const isTargetSession = cleanXHandle(preferredSession.sessionOwnerHandle) === targetHandle;
  const explicitPostId =
    params.postId && /^\d{1,24}$/.test(params.postId.trim()) ? params.postId.trim() : null;
  let pinnedPostId = explicitPostId;

  try {
    return await withBrowserLock(async () => {
      const { browser, context } = await launchXBrowserContext(preferredSession.session.cookies);
      let following: boolean | null = checkFollow ? false : null;
      let reposted: boolean | null = checkRepost ? false : null;
      let liked: boolean | null = null;
      const likeCheckAvailable = checkRepost && isTargetSession;

      const collectJson = (
        page: Awaited<ReturnType<typeof context.newPage>>,
        pattern: RegExp,
        onPayload: (json: unknown) => void,
      ) => {
        const pending: Array<Promise<void>> = [];
        const handler = (res: { url: () => string; status: () => number; json: () => Promise<unknown> }) => {
          if (!pattern.test(res.url()) || res.status() !== 200) return;
          const job = Promise.race([
            res.json(),
            new Promise<null>((resolve) => setTimeout(() => resolve(null), 6_000)),
          ])
            .then((json) => {
              if (json) onPayload(json);
            })
            .catch(() => {});
          pending.push(job);
        };
        page.on('response', handler);
        const drain = async () => {
          if (pending.length === 0) return;
          await Promise.race([
            Promise.allSettled(pending.splice(0, pending.length)),
            new Promise<void>((r) => setTimeout(r, 6_000)),
          ]);
        };
        return { drain, stop: () => page.off('response', handler) };
      };

      try {
        const page = await context.newPage();

        // 1. Resolve pinned post ID when needed and not explicitly provided.
        if (checkRepost && !pinnedPostId) {
          const cached = PINNED_POST_CACHE.get(targetHandle);
          if (cached && cached.expiresAt > Date.now()) {
            pinnedPostId = cached.postId;
          } else {
            const listener = collectJson(page, /\/graphql\/[^?]*?(?:UserByScreenName|UserTweets)/i, (json) => {
              const info = extractUserLegacyFromGraphQl(json, targetHandle);
              if (info.pinnedTweetId && !pinnedPostId) {
                pinnedPostId = info.pinnedTweetId;
              }
            });
            await page.goto(`https://x.com/${targetHandle}`, {
              waitUntil: 'domcontentloaded',
              timeout: 25_000,
            });
            await page.waitForTimeout(2_600);
            await listener.drain();
            listener.stop();
            if (/\/i\/flow\/login|\/login/i.test(page.url())) {
              return {
                ok: false,
                userHandle,
                targetHandle,
                pinnedPostId: null,
                pinnedPostUrl: null,
                following: null,
                reposted: null,
                liked: null,
                likeCheckAvailable: false,
                checkedAt,
                error: 'VM X browser session redirected to login. Refresh auth_token/ct0 cookies.',
              };
            }
            if (pinnedPostId) {
              PINNED_POST_CACHE.set(targetHandle, {
                postId: pinnedPostId,
                expiresAt: Date.now() + PINNED_POST_TTL_MS,
              });
            }
          }
        }

        // 2. Follow verification.
        if (checkFollow) {
          if (isTargetSession) {
            let followedByDirect: boolean | null = null;
            const listener = collectJson(page, /\/graphql\/[^?]*?UserByScreenName/i, (json) => {
              const info = extractUserLegacyFromGraphQl(json, userHandle);
              if (info.followedBy !== null) followedByDirect = info.followedBy;
            });
            await page.goto(`https://x.com/${userHandle}`, {
              waitUntil: 'domcontentloaded',
              timeout: 25_000,
            });
            await page.waitForTimeout(2_400);
            await listener.drain();
            listener.stop();
            if (followedByDirect !== null) {
              following = followedByDirect;
            }
          }

          if (!following) {
            const seenFollowing = new Set<string>();
            const listener = collectJson(page, /\/graphql\/[^?]*?Following/i, (json) => {
              for (const n of extractScreenNamesFromGraphQl(json)) seenFollowing.add(n);
            });
            await page.goto(`https://x.com/${userHandle}/following`, {
              waitUntil: 'domcontentloaded',
              timeout: 25_000,
            });
            await page.waitForTimeout(2_600);
            await listener.drain();
            for (let step = 0; step < 4 && !seenFollowing.has(targetHandle); step += 1) {
              await page.evaluate(() => window.scrollBy(0, 1400));
              await page.waitForTimeout(1_200);
              await listener.drain();
            }
            listener.stop();
            if (seenFollowing.has(targetHandle)) {
              following = true;
            }
          }

          if (!following) {
            const seenFollowers = new Set<string>();
            const listener = collectJson(page, /\/graphql\/[^?]*?Followers/i, (json) => {
              for (const n of extractScreenNamesFromGraphQl(json)) seenFollowers.add(n);
            });
            await page.goto(`https://x.com/${targetHandle}/followers`, {
              waitUntil: 'domcontentloaded',
              timeout: 25_000,
            });
            await page.waitForTimeout(2_400);
            await listener.drain();
            for (let step = 0; step < 2 && !seenFollowers.has(userHandle); step += 1) {
              await page.evaluate(() => window.scrollBy(0, 1400));
              await page.waitForTimeout(1_200);
              await listener.drain();
            }
            listener.stop();
            if (seenFollowers.has(userHandle)) {
              following = true;
            }
          }
        }

        // 3. Repost (and Like when target session available) verification.
        if (checkRepost && pinnedPostId) {
          const retweeters = new Set<string>();
          const rtListener = collectJson(page, /\/graphql\/[^?]*?Retweeters/i, (json) => {
            for (const n of extractScreenNamesFromGraphQl(json)) retweeters.add(n);
          });
          await page.goto(`https://x.com/${targetHandle}/status/${pinnedPostId}/retweets`, {
            waitUntil: 'domcontentloaded',
            timeout: 25_000,
          });
          await page.waitForTimeout(2_600);
          await rtListener.drain();
          for (let step = 0; step < 3 && !retweeters.has(userHandle); step += 1) {
            await page.evaluate(() => window.scrollBy(0, 1400));
            await page.waitForTimeout(1_200);
            await rtListener.drain();
          }
          rtListener.stop();
          if (retweeters.has(userHandle)) {
            reposted = true;
          }

          // Fallback: check the user's own timeline for a retweet of pinnedPostId.
          if (!reposted) {
            let foundOnTimeline = false;
            const tlListener = collectJson(page, /\/graphql\/[^?]*?UserTweets/i, (json) => {
              if (payloadContainsRetweetOf(json, pinnedPostId!)) foundOnTimeline = true;
            });
            await page.goto(`https://x.com/${userHandle}`, {
              waitUntil: 'domcontentloaded',
              timeout: 25_000,
            });
            await page.waitForTimeout(2_400);
            await tlListener.drain();
            for (let step = 0; step < 2 && !foundOnTimeline; step += 1) {
              await page.evaluate(() => window.scrollBy(0, 1400));
              await page.waitForTimeout(1_200);
              await tlListener.drain();
            }
            tlListener.stop();
            if (foundOnTimeline) reposted = true;
          }

          if (likeCheckAvailable) {
            const likers = new Set<string>();
            const likeListener = collectJson(page, /\/graphql\/[^?]*?Favoriters/i, (json) => {
              for (const n of extractScreenNamesFromGraphQl(json)) likers.add(n);
            });
            await page.goto(`https://x.com/${targetHandle}/status/${pinnedPostId}/likes`, {
              waitUntil: 'domcontentloaded',
              timeout: 25_000,
            });
            await page.waitForTimeout(2_400);
            await likeListener.drain();
            for (let step = 0; step < 2 && !likers.has(userHandle); step += 1) {
              await page.evaluate(() => window.scrollBy(0, 1400));
              await page.waitForTimeout(1_200);
              await likeListener.drain();
            }
            likeListener.stop();
            liked = likers.has(userHandle);
          }
        }

        let sharePostVerified: boolean | null = null;
        let sharePostAuthor: string | null = null;
        let sharePostReason: string | null = null;

        // 4. Share post verification (original post by userHandle mentioning Setova / exact card slug).
        if (params.sharePostUrl) {
          if (!sharePostId) {
            sharePostVerified = false;
            sharePostReason = 'Enter a valid public X post URL (https://x.com/you/status/...).';
          } else {
            let summary: ExtractedTweetSummary | null = null;
            const detailListener = collectJson(page, /\/graphql\/[^?]*?(?:TweetDetail|TweetResultByRestId)/i, (json) => {
              if (!summary) {
                summary = extractTweetSummaryFromGraphQl(json, sharePostId);
              }
            });
            await page.goto(`https://x.com/i/status/${sharePostId}`, {
              waitUntil: 'domcontentloaded',
              timeout: 25_000,
            });
            await page.waitForTimeout(3_000);
            await detailListener.drain();
            detailListener.stop();

            if (!summary) {
              sharePostVerified = false;
              sharePostReason = 'Could not load that post on X. Make sure it is public and try again.';
            } else {
              const found = summary as ExtractedTweetSummary;
              sharePostAuthor = found.authorScreenName || null;
              const matchesAuthor =
                found.authorScreenName.toLowerCase() === userHandle.toLowerCase();
              const haystackText = found.text.toLowerCase();
              const haystackUrls = found.expandedUrls.map((u) => u.toLowerCase());
              const hasRequired =
                haystackText.includes(requiredNeedle) ||
                haystackUrls.some((u) => u.includes(requiredNeedle));

              if (!matchesAuthor) {
                sharePostVerified = false;
                sharePostReason = `That post belongs to @${found.authorScreenName || 'another account'}, not @${userHandle}.`;
              } else if (found.isRetweet) {
                sharePostVerified = false;
                sharePostReason = 'Post an original tweet or quote post rather than a plain repost.';
              } else if (found.isReply) {
                sharePostVerified = false;
                sharePostReason = 'Use an original top-level post rather than a reply.';
              } else if (!hasRequired) {
                sharePostVerified = false;
                sharePostReason =
                  requiredNeedle === 'setova'
                    ? 'Mention @setova_xyz or include your Setova link in the post.'
                    : 'Include your exact achievement share link in the post.';
              } else {
                sharePostVerified = true;
              }
            }
          }
        }

        const pinnedPostUrl = pinnedPostId ? `https://x.com/${targetHandle}/status/${pinnedPostId}` : null;
        return {
          ok: true,
          userHandle,
          targetHandle,
          pinnedPostId,
          pinnedPostUrl,
          following,
          reposted,
          liked,
          likeCheckAvailable,
          ...(params.sharePostUrl ? { sharePostId, sharePostVerified, sharePostAuthor, sharePostReason } : {}),
          checkedAt,
        };
      } finally {
        await browser.close();
      }
    });
  } catch (err) {
    return {
      ok: false,
      userHandle,
      targetHandle,
      pinnedPostId,
      pinnedPostUrl: pinnedPostId ? `https://x.com/${targetHandle}/status/${pinnedPostId}` : null,
      following: null,
      reposted: null,
      liked: null,
      likeCheckAvailable: false,
      checkedAt,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}
