import fs from 'node:fs';
import { cleanXHandle, type XTweet } from '../apify.js';
import type { GrowthStore } from './db.js';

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

  const { browser, context } = await launchXBrowserContext(session.cookies);
  try {
    const page = await context.newPage();
    await page.goto('https://x.com/home', { waitUntil: 'domcontentloaded', timeout: 25_000 });
    await page.waitForTimeout(2_500);
    const currentUrl = page.url();
    const isLoginGate = /\/i\/flow\/login|\/login/i.test(currentUrl);
    const hasComposeOrTimeline = await page
      .locator('[data-testid="primaryColumn"], [data-testid="SideNav_NewTweet_Button"]')
      .count()
      .then((n) => n > 0)
      .catch(() => false);

    const authenticated = !isLoginGate && hasComposeOrTimeline;
    session.verifiedUsername = authenticated ? clean : null;
    session.lastError = authenticated ? null : `Redirected or blocked at ${currentUrl}`;
    session.updatedAt = new Date().toISOString();
    store.setSetting(`${SESSION_KEY_PREFIX}${clean.toLowerCase()}`, JSON.stringify(session));

    return {
      ok: authenticated,
      authenticated,
      currentUrl,
      message: authenticated
        ? `Authenticated browser session verified for @${clean}.`
        : `Session cookies expired or challenged at ${currentUrl}. Refresh auth_token & ct0.`,
      status: getXBrowserSessionStatus(store, clean),
    };
  } finally {
    await browser.close();
  }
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
}
