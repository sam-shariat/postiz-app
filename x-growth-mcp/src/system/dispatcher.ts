import crypto from 'node:crypto';
import { cleanXHandle } from '../apify.js';
import type {
  DispatchActionType,
  DispatchQueueRecord,
  GrowthStore,
} from './db.js';
import {
  getBrowserLikeSafetyStatus,
  getBrowserReplySafetyStatus,
  likePostViaBrowser,
  quotePostViaBrowser,
  replyPostViaBrowser,
  resolveStrictAccountBrowserSession,
} from './browser-harvester.js';
import type { PostizClient } from './postiz.js';

export interface DispatchSafetyConfig {
  minJitterMinutes: number;
  maxJitterMinutes: number;
  activeHoursStart: number; // local hour 0..23 (default 10)
  activeHoursEnd: number;   // local hour 0..23 (default 2)
  timezoneOffsetMinutes: number; // default +210 (Asia/Tehran UTC+03:30)
  maxRepliesPerHour: number;
  maxRepliesPerDay: number;
  minSpacingMinutes?: number; // minimum gap between queued items (default 8)
  activeSessionsPerDay?: number; // active 1h windows spread across waking hours (default 5)
}

export const DEFAULT_DISPATCH_SAFETY: DispatchSafetyConfig = {
  minJitterMinutes: 2,
  maxJitterMinutes: 10,
  activeHoursStart: 10,
  activeHoursEnd: 2, // 10 AM -> 2 AM next day
  timezoneOffsetMinutes: 210, // Asia/Tehran (+03:30)
  maxRepliesPerHour: 4,
  maxRepliesPerDay: 20,
  minSpacingMinutes: 8,
  activeSessionsPerDay: 5,
};

export const DISPATCH_SAFETY_SETTING_KEY = 'dispatch_safety_config_v1';

export function loadDispatchSafetyFromEnv(): DispatchSafetyConfig {
  const num = (v: string | undefined, fallback: number) => {
    if (v === undefined || v.trim() === '') return fallback;
    const n = Number(v);
    return Number.isFinite(n) ? n : fallback;
  };
  return {
    minJitterMinutes: Math.max(1, num(process.env.X_DISPATCH_MIN_JITTER_MIN, DEFAULT_DISPATCH_SAFETY.minJitterMinutes)),
    maxJitterMinutes: Math.max(2, num(process.env.X_DISPATCH_MAX_JITTER_MIN, DEFAULT_DISPATCH_SAFETY.maxJitterMinutes)),
    activeHoursStart: Math.min(23, Math.max(0, Math.floor(num(process.env.X_ACTIVE_HOURS_START, DEFAULT_DISPATCH_SAFETY.activeHoursStart)))),
    activeHoursEnd: Math.min(23, Math.max(0, Math.floor(num(process.env.X_ACTIVE_HOURS_END, DEFAULT_DISPATCH_SAFETY.activeHoursEnd)))),
    timezoneOffsetMinutes: num(process.env.X_ACTIVE_TZ_OFFSET_MINUTES, DEFAULT_DISPATCH_SAFETY.timezoneOffsetMinutes),
    maxRepliesPerHour: Math.max(1, num(process.env.X_MAX_REPLIES_PER_HOUR, DEFAULT_DISPATCH_SAFETY.maxRepliesPerHour)),
    maxRepliesPerDay: Math.max(1, num(process.env.X_MAX_REPLIES_PER_DAY, DEFAULT_DISPATCH_SAFETY.maxRepliesPerDay)),
    minSpacingMinutes: Math.min(120, Math.max(0, Math.floor(num(process.env.X_MIN_SPACING_MINUTES, DEFAULT_DISPATCH_SAFETY.minSpacingMinutes ?? 8)))),
    activeSessionsPerDay: Math.min(12, Math.max(0, Math.floor(num(process.env.X_ACTIVE_SESSIONS_PER_DAY, DEFAULT_DISPATCH_SAFETY.activeSessionsPerDay ?? 5)))),
  };
}

export function loadDispatchSafety(store?: GrowthStore | null): DispatchSafetyConfig {
  const base = loadDispatchSafetyFromEnv();
  if (!store) return base;
  const raw = store.getSetting(DISPATCH_SAFETY_SETTING_KEY);
  if (!raw) return base;
  try {
    const parsed = JSON.parse(raw) as Partial<DispatchSafetyConfig>;
    return {
      minJitterMinutes: typeof parsed.minJitterMinutes === 'number' && parsed.minJitterMinutes >= 1 ? parsed.minJitterMinutes : base.minJitterMinutes,
      maxJitterMinutes: typeof parsed.maxJitterMinutes === 'number' && parsed.maxJitterMinutes >= 1 ? parsed.maxJitterMinutes : base.maxJitterMinutes,
      activeHoursStart: typeof parsed.activeHoursStart === 'number' ? Math.min(23, Math.max(0, Math.floor(parsed.activeHoursStart))) : base.activeHoursStart,
      activeHoursEnd: typeof parsed.activeHoursEnd === 'number' ? Math.min(23, Math.max(0, Math.floor(parsed.activeHoursEnd))) : base.activeHoursEnd,
      timezoneOffsetMinutes: typeof parsed.timezoneOffsetMinutes === 'number' && Number.isFinite(parsed.timezoneOffsetMinutes) ? parsed.timezoneOffsetMinutes : base.timezoneOffsetMinutes,
      maxRepliesPerHour: typeof parsed.maxRepliesPerHour === 'number' && parsed.maxRepliesPerHour >= 1 ? Math.floor(parsed.maxRepliesPerHour) : base.maxRepliesPerHour,
      maxRepliesPerDay: typeof parsed.maxRepliesPerDay === 'number' && parsed.maxRepliesPerDay >= 1 ? Math.floor(parsed.maxRepliesPerDay) : base.maxRepliesPerDay,
      minSpacingMinutes: typeof parsed.minSpacingMinutes === 'number' ? Math.min(120, Math.max(0, Math.floor(parsed.minSpacingMinutes))) : base.minSpacingMinutes,
      activeSessionsPerDay: typeof parsed.activeSessionsPerDay === 'number' ? Math.min(12, Math.max(0, Math.floor(parsed.activeSessionsPerDay))) : base.activeSessionsPerDay,
    };
  } catch {
    return base;
  }
}

export function saveDispatchSafety(
  store: GrowthStore,
  patch: Partial<DispatchSafetyConfig>,
): DispatchSafetyConfig {
  const current = loadDispatchSafety(store);
  const next: DispatchSafetyConfig = {
    minJitterMinutes: patch.minJitterMinutes !== undefined ? Math.max(1, Math.floor(patch.minJitterMinutes)) : current.minJitterMinutes,
    maxJitterMinutes: patch.maxJitterMinutes !== undefined ? Math.max(1, Math.floor(patch.maxJitterMinutes)) : current.maxJitterMinutes,
    activeHoursStart: patch.activeHoursStart !== undefined ? Math.min(23, Math.max(0, Math.floor(patch.activeHoursStart))) : current.activeHoursStart,
    activeHoursEnd: patch.activeHoursEnd !== undefined ? Math.min(23, Math.max(0, Math.floor(patch.activeHoursEnd))) : current.activeHoursEnd,
    timezoneOffsetMinutes: patch.timezoneOffsetMinutes !== undefined && Number.isFinite(patch.timezoneOffsetMinutes) ? Math.floor(patch.timezoneOffsetMinutes) : current.timezoneOffsetMinutes,
    maxRepliesPerHour: patch.maxRepliesPerHour !== undefined ? Math.max(1, Math.floor(patch.maxRepliesPerHour)) : current.maxRepliesPerHour,
    maxRepliesPerDay: patch.maxRepliesPerDay !== undefined ? Math.max(1, Math.floor(patch.maxRepliesPerDay)) : current.maxRepliesPerDay,
    minSpacingMinutes: patch.minSpacingMinutes !== undefined ? Math.min(120, Math.max(0, Math.floor(patch.minSpacingMinutes))) : (current.minSpacingMinutes ?? 8),
    activeSessionsPerDay: patch.activeSessionsPerDay !== undefined ? Math.min(12, Math.max(0, Math.floor(patch.activeSessionsPerDay))) : (current.activeSessionsPerDay ?? 5),
  };
  if (next.maxJitterMinutes < next.minJitterMinutes) {
    next.maxJitterMinutes = next.minJitterMinutes;
  }
  store.setSetting(DISPATCH_SAFETY_SETTING_KEY, JSON.stringify(next));
  return next;
}

/**
 * Checks if `localHour` (0..23) falls inside [startHour, endHour).
 * Supports both same-day windows (e.g. 10..23) and overnight windows (e.g. 10..2 = 10 AM to 2 AM next day).
 */
export function isHourInAwakeWindow(localHour: number, startHour: number, endHour: number): boolean {
  if (startHour === endHour) return true;
  if (startHour < endHour) {
    return localHour >= startHour && localHour < endHour;
  }
  // Overnight wrap-around (e.g., 10 AM -> 2 AM next day)
  return localHour >= startHour || localHour < endHour;
}

export const AUTO_DISPATCH_SETTING_KEY = 'auto_dispatch_enabled';

/**
 * Resolves whether Auto-Pilot (automatic sending of human-approved queue items) is ON.
 * Defaults to OFF (Copilot mode). In-app SQLite toggle overrides env when explicitly set.
 */
export function isAutoDispatchEnabled(store?: GrowthStore | null): boolean {
  if (store) {
    const stored = store.getSetting(AUTO_DISPATCH_SETTING_KEY);
    if (stored === '1') return true;
    if (stored === '0') return false;
  }
  return process.env.X_AUTO_DISPATCH_APPROVED === '1';
}

export function setAutoDispatchEnabled(store: GrowthStore, enabled: boolean): boolean {
  store.setSetting(AUTO_DISPATCH_SETTING_KEY, enabled ? '1' : '0');
  return enabled;
}

/**
 * Computes a human-cadence send timestamp:
 * - Never fires instantly (always adds random 2–10 min jitter to avoid X sub-30s bot filters)
 * - Never fires during sleep hours (defers to next activeHoursStart + jitter)
 */
export function computeHumanSendTime(
  now: Date,
  config: DispatchSafetyConfig = DEFAULT_DISPATCH_SAFETY,
  randomFn: () => number = Math.random,
): Date {
  const span = Math.max(0, config.maxJitterMinutes - config.minJitterMinutes);
  const jitterMin = config.minJitterMinutes + randomFn() * span;
  const candidateMs = now.getTime() + Math.round(jitterMin * 60_000);

  // Convert candidate UTC ms into configured local timezone wall-clock
  const offsetMs = config.timezoneOffsetMinutes * 60_000;
  const local = new Date(candidateMs + offsetMs);
  const localHour = local.getUTCHours();

  if (isHourInAwakeWindow(localHour, config.activeHoursStart, config.activeHoursEnd)) {
    return new Date(candidateMs);
  }

  // Defer to the next awake window start + random jitter
  const nextLocal = new Date(local.getTime());
  if (config.activeHoursStart < config.activeHoursEnd && localHour >= config.activeHoursEnd) {
    nextLocal.setUTCDate(nextLocal.getUTCDate() + 1);
  }
  nextLocal.setUTCHours(config.activeHoursStart, 0, 0, 0);
  const awakeUtcMs = nextLocal.getTime() - offsetMs + Math.round(jitterMin * 60_000);
  return new Date(awakeUtcMs);
}

/**
 * Computes hour offsets (from activeHoursStart) for N spaced active sessions across a waking day.
 */
export function computeActiveSessionOffsets(
  startHour: number,
  endHour: number,
  activeSessionsPerDay = 5,
): number[] {
  const spanHours =
    startHour === endHour
      ? 24
      : startHour < endHour
        ? endHour - startHour
        : 24 - startHour + endHour;
  if (spanHours <= 0 || activeSessionsPerDay <= 0) return [];
  const sessions = Math.max(1, Math.min(spanHours, Math.floor(activeSessionsPerDay)));
  if (sessions === 1) return [0];
  const out: number[] = [];
  for (let i = 0; i < sessions; i += 1) {
    out.push(Math.round((i * (spanHours - 1)) / (sessions - 1)));
  }
  return Array.from(new Set(out)).sort((a, b) => a - b);
}

export function computeActiveSessionHours(
  startHour: number,
  endHour: number,
  activeSessionsPerDay = 5,
): number[] {
  return computeActiveSessionOffsets(startHour, endHour, activeSessionsPerDay).map(
    (off) => (startHour + off) % 24,
  );
}

/**
 * Schedules the next queued reply at least `minSpacingMinutes` (+8m default) after the latest
 * queued item, and distributes items across `activeSessionsPerDay` (4-5 active hours/day) so
 * actions never collide at the same timestamp or run continuously like a bot.
 */
export function computeNextQueuedSendTime(params: {
  now: Date;
  existingQueuedIsoTimes: string[];
  config?: DispatchSafetyConfig;
  randomFn?: () => number;
}): Date {
  const config = params.config ?? DEFAULT_DISPATCH_SAFETY;
  const randomFn = params.randomFn ?? Math.random;
  const minSpacingMin = config.minSpacingMinutes ?? DEFAULT_DISPATCH_SAFETY.minSpacingMinutes ?? 8;
  const sessionsCount = config.activeSessionsPerDay ?? DEFAULT_DISPATCH_SAFETY.activeSessionsPerDay ?? 5;

  if (minSpacingMin === 0 && sessionsCount === 0) {
    return computeHumanSendTime(params.now, config, randomFn);
  }

  const existingMs = params.existingQueuedIsoTimes
    .map((iso) => Date.parse(iso))
    .filter((ms) => Number.isFinite(ms))
    .sort((a, b) => a - b);
  const latestExistingMs = existingMs.length > 0 ? existingMs[existingMs.length - 1]! : 0;

  const span = Math.max(0, config.maxJitterMinutes - config.minJitterMinutes);
  const jitterMin = config.minJitterMinutes + randomFn() * span;
  const spacingExtraMin = Math.round(randomFn() * 4);
  const spacingMs = (minSpacingMin + spacingExtraMin) * 60_000;
  const minAllowedMs = Math.max(
    params.now.getTime() + Math.round(jitterMin * 60_000),
    latestExistingMs > 0 ? latestExistingMs + spacingMs : 0,
  );

  if (sessionsCount <= 0) {
    const snapped = computeHumanSendTime(new Date(minAllowedMs), { ...config, minJitterMinutes: 1, maxJitterMinutes: 2 }, randomFn);
    return snapped.getTime() >= minAllowedMs ? snapped : new Date(minAllowedMs);
  }

  const offsets = computeActiveSessionOffsets(config.activeHoursStart, config.activeHoursEnd, sessionsCount);
  const maxPerSession = Math.max(
    1,
    Math.min(config.maxRepliesPerHour, Math.ceil(config.maxRepliesPerDay / sessionsCount)),
  );

  const offsetMs = config.timezoneOffsetMinutes * 60_000;
  const localNow = new Date(params.now.getTime() + offsetMs);
  const day0Local = new Date(localNow.getTime());
  if (config.activeHoursStart > config.activeHoursEnd && localNow.getUTCHours() < config.activeHoursStart) {
    day0Local.setUTCDate(day0Local.getUTCDate() - 1);
  }
  day0Local.setUTCHours(config.activeHoursStart, 0, 0, 0);
  const day0StartUtcMs = day0Local.getTime() - offsetMs;

  for (let dayIdx = 0; dayIdx < 14; dayIdx += 1) {
    const dayStartMs = day0StartUtcMs + dayIdx * 86_400_000;
    for (const off of offsets) {
      const sessionStartMs = dayStartMs + off * 3_600_000;
      const sessionEndMs = sessionStartMs + 3_600_000;
      if (sessionEndMs - 120_000 <= minAllowedMs) continue;

      const inSession = existingMs.filter((t) => t >= sessionStartMs && t < sessionEndMs);
      if (inSession.length >= maxPerSession) continue;

      const cand =
        inSession.length === 0
          ? Math.max(minAllowedMs, sessionStartMs + Math.round(jitterMin * 60_000))
          : Math.max(minAllowedMs, inSession[inSession.length - 1]! + spacingMs);
      if (cand < sessionEndMs) {
        return new Date(cand);
      }
    }
  }

  const fallback = computeHumanSendTime(new Date(minAllowedMs), { ...config, minJitterMinutes: 1, maxJitterMinutes: 2 }, randomFn);
  return fallback.getTime() >= minAllowedMs ? fallback : new Date(minAllowedMs);
}

export interface DirectReplySender {
  sendReply: (params: {
    accountHandle: string;
    targetPostId: string;
    targetPostUrl?: string;
    conversationId?: string | null;
    text: string;
  }) => Promise<{ postId: string }>;
}

export const X_OAUTH_TOKENS_SETTING_KEY = 'x_oauth_tokens_v1';

export interface XOAuthTokenRecord {
  handle: string;
  xUserId: string | null;
  username: string | null;
  accessToken: string;
  refreshToken: string | null;
  expiresAtMs: number;
  scope: string;
  connectedAt: string;
  updatedAt: string;
}

export interface XOAuthAccountStatus {
  handle: string;
  connected: boolean;
  source: 'oauth' | 'env' | 'none';
  hasRefreshToken: boolean;
  username: string | null;
  expiresAt: string | null;
  connectedAt: string | null;
}

interface PendingXOAuthPkce {
  accountHandle: string;
  codeVerifier: string;
  callbackUrl: string;
  createdAtMs: number;
}

const PENDING_X_OAUTH_PKCE = new Map<string, PendingXOAuthPkce>();

export function isXOAuthAppConfigured(): boolean {
  return Boolean(process.env.X_CLIENT_ID?.trim() && process.env.X_CLIENT_SECRET?.trim());
}

export function getStoredXOAuthTokens(store: GrowthStore): Record<string, XOAuthTokenRecord> {
  const raw = store.getSetting(X_OAUTH_TOKENS_SETTING_KEY);
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, XOAuthTokenRecord>) : {};
  } catch {
    return {};
  }
}

export function saveStoredXOAuthToken(
  store: GrowthStore,
  handle: string,
  record: XOAuthTokenRecord,
): void {
  const clean = cleanXHandle(handle).toLowerCase();
  const map = getStoredXOAuthTokens(store);
  map[clean] = { ...record, handle: clean };
  store.setSetting(X_OAUTH_TOKENS_SETTING_KEY, JSON.stringify(map));
}

export function removeStoredXOAuthToken(store: GrowthStore, handle: string): boolean {
  const clean = cleanXHandle(handle).toLowerCase();
  const map = getStoredXOAuthTokens(store);
  if (!map[clean]) return false;
  delete map[clean];
  store.setSetting(X_OAUTH_TOKENS_SETTING_KEY, JSON.stringify(map));
  return true;
}

export function listXOAuthAccountStatuses(store: GrowthStore): XOAuthAccountStatus[] {
  const stored = getStoredXOAuthTokens(store);
  return store.listAccounts().map((acct) => {
    const clean = cleanXHandle(acct.handle).toLowerCase();
    const rec = stored[clean];
    const envKey = `X_USER_ACCESS_TOKEN_${clean.toUpperCase()}`;
    const hasEnv = Boolean(process.env[envKey]?.trim());
    if (rec?.accessToken) {
      return {
        handle: `@${clean}`,
        connected: true,
        source: 'oauth',
        hasRefreshToken: Boolean(rec.refreshToken),
        username: rec.username ?? clean,
        expiresAt: rec.expiresAtMs ? new Date(rec.expiresAtMs).toISOString() : null,
        connectedAt: rec.connectedAt ?? null,
      };
    }
    if (hasEnv) {
      return {
        handle: `@${clean}`,
        connected: true,
        source: 'env',
        hasRefreshToken: false,
        username: clean,
        expiresAt: null,
        connectedAt: null,
      };
    }
    return {
      handle: `@${clean}`,
      connected: false,
      source: 'none',
      hasRefreshToken: false,
      username: null,
      expiresAt: null,
      connectedAt: null,
    };
  });
}

function base64UrlSha256(input: string): string {
  return crypto.createHash('sha256').update(input).digest('base64url');
}

function buildXBasicAuthHeader(): string {
  const clientId = process.env.X_CLIENT_ID?.trim() ?? '';
  const clientSecret = process.env.X_CLIENT_SECRET?.trim() ?? '';
  if (!clientId || !clientSecret) {
    throw new Error('X_CLIENT_ID and X_CLIENT_SECRET must be set to connect X OAuth 2.0.');
  }
  return `Basic ${Buffer.from(`${clientId}:${clientSecret}`, 'utf8').toString('base64')}`;
}

/**
 * Starts a 1-click X OAuth 2.0 PKCE authorization flow with `offline.access`
 * so the returned token refreshes automatically without ever re-clicking.
 */
export function buildXOAuthAuthorizeUrl(params: {
  accountHandle: string;
  callbackUrl: string;
}): { authorizeUrl: string; state: string } {
  const clientId = process.env.X_CLIENT_ID?.trim();
  if (!clientId || !process.env.X_CLIENT_SECRET?.trim()) {
    throw new Error('X_CLIENT_ID and X_CLIENT_SECRET are not configured on this server.');
  }
  const cleanHandle = cleanXHandle(params.accountHandle).toLowerCase() || 'samywalters';
  const state = crypto.randomBytes(18).toString('hex');
  const codeVerifier = crypto.randomBytes(48).toString('base64url');
  const codeChallenge = base64UrlSha256(codeVerifier);

  // Prune expired states (>15m)
  const cutoff = Date.now() - 15 * 60_000;
  for (const [k, v] of PENDING_X_OAUTH_PKCE.entries()) {
    if (v.createdAtMs < cutoff) PENDING_X_OAUTH_PKCE.delete(k);
  }
  PENDING_X_OAUTH_PKCE.set(state, {
    accountHandle: cleanHandle,
    codeVerifier,
    callbackUrl: params.callbackUrl,
    createdAtMs: Date.now(),
  });

  const authUrl = new URL('https://twitter.com/i/oauth2/authorize');
  authUrl.searchParams.set('response_type', 'code');
  authUrl.searchParams.set('client_id', clientId);
  authUrl.searchParams.set('redirect_uri', params.callbackUrl);
  authUrl.searchParams.set('scope', 'tweet.read tweet.write users.read offline.access');
  authUrl.searchParams.set('state', state);
  authUrl.searchParams.set('code_challenge', codeChallenge);
  authUrl.searchParams.set('code_challenge_method', 'S256');

  return { authorizeUrl: authUrl.toString(), state };
}

export async function completeXOAuthCallback(params: {
  store: GrowthStore;
  code: string;
  state: string;
  fetchImpl?: typeof fetch;
}): Promise<XOAuthTokenRecord> {
  const pending = PENDING_X_OAUTH_PKCE.get(params.state);
  if (!pending) {
    throw new Error('OAuth session expired or invalid state. Please click Connect again.');
  }
  PENDING_X_OAUTH_PKCE.delete(params.state);

  const fetchFn = params.fetchImpl ?? fetch;
  const clientId = process.env.X_CLIENT_ID?.trim() ?? '';
  const form = new URLSearchParams({
    code: params.code,
    grant_type: 'authorization_code',
    client_id: clientId,
    redirect_uri: pending.callbackUrl,
    code_verifier: pending.codeVerifier,
  });

  const tokenRes = await fetchFn('https://api.x.com/2/oauth2/token', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Authorization: buildXBasicAuthHeader(),
    },
    body: form.toString(),
    signal: AbortSignal.timeout(20_000),
  });
  const tokenText = await tokenRes.text().catch(() => '');
  if (!tokenRes.ok) {
    throw new Error(`X OAuth token exchange failed (${tokenRes.status}): ${tokenText.slice(0, 260)}`);
  }
  const tokenJson = JSON.parse(tokenText) as {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    scope?: string;
  };
  if (!tokenJson.access_token) {
    throw new Error('X OAuth token exchange did not return an access_token.');
  }

  let xUserId: string | null = null;
  let username: string | null = null;
  try {
    const meRes = await fetchFn('https://api.x.com/2/users/me', {
      headers: { Authorization: `Bearer ${tokenJson.access_token}` },
      signal: AbortSignal.timeout(10_000),
    });
    if (meRes.ok) {
      const meJson = (await meRes.json()) as { data?: { id?: string; username?: string } };
      xUserId = meJson.data?.id ?? null;
      username = meJson.data?.username ?? null;
    }
  } catch {
    // Non-fatal if /2/users/me fails transiently
  }

  const now = new Date();
  const expiresInSec = Number(tokenJson.expires_in) || 7200;
  const targetHandle = cleanXHandle(username || pending.accountHandle).toLowerCase() || pending.accountHandle;
  const record: XOAuthTokenRecord = {
    handle: targetHandle,
    xUserId,
    username: username ?? targetHandle,
    accessToken: tokenJson.access_token,
    refreshToken: tokenJson.refresh_token ?? null,
    expiresAtMs: now.getTime() + expiresInSec * 1_000,
    scope: tokenJson.scope ?? 'tweet.read tweet.write users.read offline.access',
    connectedAt: now.toISOString(),
    updatedAt: now.toISOString(),
  };
  saveStoredXOAuthToken(params.store, targetHandle, record);
  return record;
}

export async function refreshXOAuthTokenIfNeeded(params: {
  store: GrowthStore;
  accountHandle: string;
  forceRefresh?: boolean;
  fetchImpl?: typeof fetch;
}): Promise<string | null> {
  const clean = cleanXHandle(params.accountHandle).toLowerCase();
  const map = getStoredXOAuthTokens(params.store);
  const rec = map[clean];
  if (!rec?.accessToken) return null;

  const needsRefresh = params.forceRefresh || rec.expiresAtMs - Date.now() < 120_000;
  if (!needsRefresh) return rec.accessToken;
  if (!rec.refreshToken) return rec.accessToken;

  const fetchFn = params.fetchImpl ?? fetch;
  const clientId = process.env.X_CLIENT_ID?.trim() ?? '';
  if (!clientId || !process.env.X_CLIENT_SECRET?.trim()) {
    return rec.accessToken;
  }

  const form = new URLSearchParams({
    refresh_token: rec.refreshToken,
    grant_type: 'refresh_token',
    client_id: clientId,
  });
  const res = await fetchFn('https://api.x.com/2/oauth2/token', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Authorization: buildXBasicAuthHeader(),
    },
    body: form.toString(),
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) {
    if (rec.expiresAtMs > Date.now()) return rec.accessToken;
    const errText = await res.text().catch(() => '');
    throw new Error(`X OAuth token refresh failed (${res.status}): ${errText.slice(0, 220)}`);
  }
  const data = (await res.json()) as {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    scope?: string;
  };
  if (!data.access_token) return rec.accessToken;

  const updated: XOAuthTokenRecord = {
    ...rec,
    accessToken: data.access_token,
    refreshToken: data.refresh_token ?? rec.refreshToken,
    expiresAtMs: Date.now() + (Number(data.expires_in) || 7200) * 1_000,
    scope: data.scope ?? rec.scope,
    updatedAt: new Date().toISOString(),
  };
  saveStoredXOAuthToken(params.store, clean, updated);
  return updated.accessToken;
}

/**
 * Resolves an official X API v2 OAuth 2.0 user Bearer token from:
 * 1. Stored 1-click OAuth 2.0 PKCE token in SQLite (with automatic `refresh_token` rotation), OR
 * 2. Env fallback `X_USER_ACCESS_TOKEN_SAMYWALTERS` / `X_USER_ACCESS_TOKEN_SETOVA_XYZ`
 */
export function createEnvDirectReplySender(
  fetchImpl: typeof fetch = fetch,
  store?: GrowthStore,
): DirectReplySender | null {
  return {
    sendReply: async ({ accountHandle, targetPostId, targetPostUrl, conversationId, text }) => {
      const clean = cleanXHandle(accountHandle).toLowerCase();
      const envKey = `X_USER_ACCESS_TOKEN_${clean.toUpperCase()}`;

      const tryBrowserFallback = async (reason: string): Promise<{ postId: string } | null> => {
        if (!store) return null;
        const safety = getBrowserReplySafetyStatus(store, clean);
        if (!safety.fullyEnabled) return null;
        const postUrl = targetPostUrl?.trim() || `https://x.com/i/web/status/${targetPostId}`;
        const browserRes = await replyPostViaBrowser({
          store,
          accountHandle: clean,
          tweetId: targetPostId,
          postUrl,
          text,
          conversationId,
        });
        if (browserRes.ok) {
          return { postId: browserRes.replyTweetId || `browser:${targetPostId}` };
        }
        throw new Error(`Browser reply fallback failed (${reason}): ${browserRes.message}`);
      };

      let token = store
        ? await refreshXOAuthTokenIfNeeded({ store, accountHandle: clean, fetchImpl }).catch(() => null)
        : null;
      let usedStoredOAuth = Boolean(token);
      if (!token) {
        token = process.env[envKey]?.trim() ?? null;
        usedStoredOAuth = false;
      }
      if (!token) {
        const fb = await tryBrowserFallback(`MISSING_DIRECT_REPLY_TOKEN:${envKey}`);
        if (fb) return fb;
        throw new Error(`MISSING_DIRECT_REPLY_TOKEN:${envKey}`);
      }

      const postTweet = async (bearer: string) =>
        fetchImpl('https://api.x.com/2/tweets', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${bearer}`,
            'Content-Type': 'application/json',
          },
          signal: AbortSignal.timeout(20_000),
          body: JSON.stringify({
            text,
            reply: { in_reply_to_tweet_id: targetPostId },
          }),
        });

      let res = await postTweet(token);
      if (res.status === 401 && store && usedStoredOAuth) {
        const refreshed = await refreshXOAuthTokenIfNeeded({
          store,
          accountHandle: clean,
          forceRefresh: true,
          fetchImpl,
        }).catch(() => null);
        if (refreshed) {
          res = await postTweet(refreshed);
        }
      }

      const bodyText = await res.text().catch(() => '');
      if (!res.ok) {
        if (
          res.status === 403 &&
          /not-authorized-for-resource|mentioned or are the author/i.test(bodyText)
        ) {
          const fb = await tryBrowserFallback('X_API_403_OUTBOUND');
          if (fb) return fb;
        }
        throw new Error(`X API v2 reply failed (${res.status}): ${bodyText.slice(0, 260)}`);
      }
      const parsed = (bodyText.trim() ? JSON.parse(bodyText) : {}) as { data?: { id?: string } };
      return { postId: String(parsed.data?.id ?? 'sent') };
    },
  };
}

/**
 * Enqueues a human-approved reply or quote-tweet into the persistent jittered dispatch queue.
 */
export function approveAndQueueDispatch(params: {
  store: GrowthStore;
  conversationId: string;
  optionIndex?: number;
  customText?: string;
  actionType?: DispatchActionType;
  approvedBy: 'telegram' | 'mcp';
  safety?: DispatchSafetyConfig;
  now?: Date;
  randomFn?: () => number;
}): DispatchQueueRecord {
  const conv = params.store.getConversation(params.conversationId);
  if (!conv) {
    throw new Error(`Conversation not found: ${params.conversationId}`);
  }
  const alts = conv.suggestion?.alternativeSuggestions ?? [];
  const idx = params.optionIndex ?? 0;
  const chosenText = (
    params.customText?.trim() ||
    (idx === 0 ? conv.suggestion?.suggestedText : alts[idx]?.text) ||
    alts[0]?.text ||
    ''
  ).trim();
  if (!chosenText) {
    throw new Error('No suggested or custom reply text available to approve.');
  }

  const actionType: DispatchActionType =
    params.actionType ?? (conv.recommendedAction === 'quote_tweet' ? 'quote_tweet' : 'reply');
  const now = params.now ?? new Date();
  const safety = params.safety ?? loadDispatchSafety(params.store);
  const existingQueued = params.store.listDispatchQueue({ status: 'queued', limit: 200 });
  const scheduledSendAt = computeNextQueuedSendTime({
    now,
    existingQueuedIsoTimes: existingQueued.map((q) => q.scheduledSendAt),
    config: safety,
    randomFn: params.randomFn,
  }).toISOString();

  return params.store.enqueueDispatch({
    conversationId: conv.id,
    socialAccountId: conv.socialAccountId,
    actionType,
    targetPostId: conv.sourcePostId,
    targetPostUrl: conv.originalPostUrl,
    replyText: chosenText,
    approvedBy: params.approvedBy,
    approvedAt: now.toISOString(),
    scheduledSendAt,
  });
}

/**
 * Processes due human-approved items in `dispatch_queue`, strictly enforcing:
 * 1. Global kill switch (`/pause` halts all sending immediately)
 * 2. Awake-hours window (defers out-of-window items)
 * 3. Per-account hourly & daily velocity caps (defers cleanly if reached)
 * 4. Official-API-only writes (Postiz `/public/v1/posts` for quote-tweets; official X API v2 OAuth 2.0 for replies)
 */
export async function processDueDispatches(params: {
  store: GrowthStore;
  getPostizClient: () => PostizClient | null;
  directReplySender?: DirectReplySender | null;
  safety?: DispatchSafetyConfig;
  now?: Date;
  randomFn?: () => number;
  ignoreAwakeWindow?: boolean;
  preLikeLeadSeconds?: number;
  preLikeFn?: typeof likePostViaBrowser;
  quotePostFn?: typeof quotePostViaBrowser;
}): Promise<{
  paused: boolean;
  checked: number;
  preLiked: Array<{ id: string; tweetId: string; status: string }>;
  sent: DispatchQueueRecord[];
  deferred: Array<{ id: string; reason: string }>;
  manualFallback: Array<{ id: string; reason: string }>;
  failed: Array<{ id: string; error: string }>;
}> {
  if (params.store.isNotificationsPaused()) {
    return { paused: true, checked: 0, preLiked: [], sent: [], deferred: [], manualFallback: [], failed: [] };
  }

  const now = params.now ?? new Date();
  const safety = params.safety ?? loadDispatchSafety(params.store);
  const due = params.store.listDispatchQueue({
    status: 'queued',
    dueBeforeIso: now.toISOString(),
    limit: 10,
  });

  const preLiked: Array<{ id: string; tweetId: string; status: string }> = [];
  const sent: DispatchQueueRecord[] = [];
  const deferred: Array<{ id: string; reason: string }> = [];
  const manualFallback: Array<{ id: string; reason: string }> = [];
  const failed: Array<{ id: string; error: string }> = [];

  const offsetMs = safety.timezoneOffsetMinutes * 60_000;
  const localHour = new Date(now.getTime() + offsetMs).getUTCHours();
  const inAwakeWindow = isHourInAwakeWindow(localHour, safety.activeHoursStart, safety.activeHoursEnd);

  // Best-effort pre-reply Auto-Like (~1 min before scheduledSendAt); never blocks reply delivery
  const leadSec = Math.max(0, params.preLikeLeadSeconds ?? (Number(process.env.X_PRE_LIKE_LEAD_SECONDS ?? 75) || 75));
  if (params.ignoreAwakeWindow || inAwakeWindow) {
    const preLikeHorizonIso = new Date(now.getTime() + leadSec * 1_000).toISOString();
    const upcomingForLike = params.store.listDispatchQueue({
      status: 'queued',
      dueBeforeIso: preLikeHorizonIso,
      limit: 10,
    });
    const doPreLike = params.preLikeFn ?? likePostViaBrowser;
    for (const item of upcomingForLike) {
      if (item.actionType !== 'reply') continue;
      const cleanAcct = cleanXHandle(item.accountHandle).toLowerCase();
      if (!cleanAcct) continue;
      if (params.store.getBrowserLike(cleanAcct, item.targetPostId)) continue;
      const likeSafety = getBrowserLikeSafetyStatus(params.store, cleanAcct, now);
      if (!likeSafety.fullyEnabled) continue;
      try {
        const resLike = await doPreLike({
          store: params.store,
          accountHandle: cleanAcct,
          tweetId: item.targetPostId,
          postUrl: item.targetPostUrl,
          conversationId: item.conversationId,
          now,
        });
        preLiked.push({ id: item.id, tweetId: item.targetPostId, status: resLike.status });
      } catch (err) {
        console.error(
          `[x-growth-dispatcher] pre-like error for ${item.targetPostId}:`,
          err instanceof Error ? err.message : String(err),
        );
      }
    }
  }

  const oneHourAgoIso = new Date(now.getTime() - 3_600_000).toISOString();
  const oneDayAgoIso = new Date(now.getTime() - 86_400_000).toISOString();

  for (const item of due) {
    if (!params.ignoreAwakeWindow && !inAwakeWindow) {
      const nextTime = computeHumanSendTime(now, safety, params.randomFn).toISOString();
      params.store.updateDispatchItem(item.id, { scheduledSendAt: nextTime });
      deferred.push({ id: item.id, reason: `Outside awake hours (${safety.activeHoursStart}:00-${safety.activeHoursEnd}:00); deferred to ${nextTime}` });
      continue;
    }

    const hourCount = params.store.countSentDispatchesSince(item.socialAccountId, oneHourAgoIso);
    if (hourCount >= safety.maxRepliesPerHour) {
      const nextTime = new Date(now.getTime() + 20 * 60_000).toISOString();
      params.store.updateDispatchItem(item.id, { scheduledSendAt: nextTime });
      deferred.push({ id: item.id, reason: `Hourly cap (${safety.maxRepliesPerHour}/h) reached; deferred 20m` });
      continue;
    }

    const dayCount = params.store.countSentDispatchesSince(item.socialAccountId, oneDayAgoIso);
    if (dayCount >= safety.maxRepliesPerDay) {
      const nextDay = new Date(now.getTime() + 12 * 3_600_000);
      const nextTime = computeHumanSendTime(nextDay, safety, params.randomFn).toISOString();
      params.store.updateDispatchItem(item.id, { scheduledSendAt: nextTime });
      deferred.push({ id: item.id, reason: `Daily cap (${safety.maxRepliesPerDay}/day) reached; deferred to ${nextTime}` });
      continue;
    }

    params.store.updateDispatchItem(item.id, { status: 'sending' });

    try {
      let sentPostId = '';

      if (item.actionType === 'quote_tweet') {
        const brSafety = getBrowserReplySafetyStatus(params.store, item.accountHandle, now);
        const brSession = resolveStrictAccountBrowserSession(params.store, item.accountHandle);
        if (brSafety.fullyEnabled && !('error' in brSession)) {
          const doQuote = params.quotePostFn ?? quotePostViaBrowser;
          const qRes = await doQuote({
            store: params.store,
            accountHandle: item.accountHandle,
            tweetId: item.targetPostId,
            postUrl: item.targetPostUrl,
            text: item.replyText,
            conversationId: item.conversationId,
            now,
          });
          if (!qRes.ok) {
            throw new Error(`Browser quote failed: ${qRes.message}`);
          }
          sentPostId = qRes.replyTweetId || `browser:quote:${item.targetPostId}`;
        } else {
          const postiz = params.getPostizClient();
          const acct = params.store.getAccountById(item.socialAccountId);
          if (!postiz || !acct?.connectedIntegrationId) {
            params.store.updateDispatchItem(item.id, {
              status: 'needs_manual_post',
              lastError: 'Postiz client or connectedIntegrationId not configured; post manually.',
            });
            manualFallback.push({ id: item.id, reason: 'Postiz integration not linked' });
            continue;
          }
          const quoteBody = `${item.replyText}\n\n${item.targetPostUrl}`;
          const res = await postiz.createXPost({
            integrationId: acct.connectedIntegrationId,
            content: quoteBody,
            type: 'now',
            dateIso: now.toISOString(),
          });
          sentPostId = res.postId || 'postiz_quote_sent';
        }
      } else {
        const sender = params.directReplySender ?? createEnvDirectReplySender(fetch, params.store);
        if (!sender) {
          params.store.updateDispatchItem(item.id, {
            status: 'needs_manual_post',
            lastError: 'No direct official X reply sender configured; post manually via Telegram Copy.',
          });
          manualFallback.push({ id: item.id, reason: 'No direct X reply token' });
          continue;
        }
        const res = await sender.sendReply({
          accountHandle: item.accountHandle,
          targetPostId: item.targetPostId,
          targetPostUrl: item.targetPostUrl,
          conversationId: item.conversationId,
          text: item.replyText,
        });
        sentPostId = res.postId;
      }

      const updated = params.store.updateDispatchItem(item.id, {
        status: 'sent',
        sentAt: now.toISOString(),
        sentPostId,
        lastError: null,
      })!;

      // Mark parent conversation published (also updates CRM cooldown + conversation_turns!)
      params.store.updateConversationStatus(item.conversationId, 'published', {
        editedSuggestionText: item.replyText,
      });

      sent.push(updated);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.startsWith('MISSING_DIRECT_REPLY_TOKEN:')) {
        const envVar = msg.split(':')[1] ?? 'X_USER_ACCESS_TOKEN_<HANDLE>';
        const reason = `${envVar} not set — copy & post manually via Telegram (never uses unofficial scraping).`;
        params.store.updateDispatchItem(item.id, {
          status: 'needs_manual_post',
          lastError: reason,
        });
        manualFallback.push({ id: item.id, reason });
      } else {
        params.store.updateDispatchItem(item.id, {
          status: 'failed',
          lastError: msg.slice(0, 400),
        });
        failed.push({ id: item.id, error: msg });
      }
    }
  }

  return { paused: false, checked: due.length, preLiked, sent, deferred, manualFallback, failed };
}
