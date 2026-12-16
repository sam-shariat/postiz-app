import { cleanXHandle } from '../apify.js';
import type {
  DispatchActionType,
  DispatchQueueRecord,
  GrowthStore,
} from './db.js';
import type { PostizClient } from './postiz.js';

export interface DispatchSafetyConfig {
  minJitterMinutes: number;
  maxJitterMinutes: number;
  activeHoursStart: number; // local hour 0..23 (default 10)
  activeHoursEnd: number;   // local hour 0..23 (default 23)
  timezoneOffsetMinutes: number; // default +210 (Asia/Tehran UTC+03:30)
  maxRepliesPerHour: number;
  maxRepliesPerDay: number;
}

export const DEFAULT_DISPATCH_SAFETY: DispatchSafetyConfig = {
  minJitterMinutes: 2,
  maxJitterMinutes: 10,
  activeHoursStart: 10,
  activeHoursEnd: 23,
  timezoneOffsetMinutes: 210, // Asia/Tehran (+03:30)
  maxRepliesPerHour: 4,
  maxRepliesPerDay: 20,
};

export function loadDispatchSafetyFromEnv(): DispatchSafetyConfig {
  const num = (v: string | undefined, fallback: number) => {
    const n = Number(v);
    return Number.isFinite(n) ? n : fallback;
  };
  return {
    minJitterMinutes: Math.max(1, num(process.env.X_DISPATCH_MIN_JITTER_MIN, DEFAULT_DISPATCH_SAFETY.minJitterMinutes)),
    maxJitterMinutes: Math.max(2, num(process.env.X_DISPATCH_MAX_JITTER_MIN, DEFAULT_DISPATCH_SAFETY.maxJitterMinutes)),
    activeHoursStart: Math.min(23, Math.max(0, num(process.env.X_ACTIVE_HOURS_START, DEFAULT_DISPATCH_SAFETY.activeHoursStart))),
    activeHoursEnd: Math.min(23, Math.max(1, num(process.env.X_ACTIVE_HOURS_END, DEFAULT_DISPATCH_SAFETY.activeHoursEnd))),
    timezoneOffsetMinutes: num(process.env.X_ACTIVE_TZ_OFFSET_MINUTES, DEFAULT_DISPATCH_SAFETY.timezoneOffsetMinutes),
    maxRepliesPerHour: Math.max(1, num(process.env.X_MAX_REPLIES_PER_HOUR, DEFAULT_DISPATCH_SAFETY.maxRepliesPerHour)),
    maxRepliesPerDay: Math.max(1, num(process.env.X_MAX_REPLIES_PER_DAY, DEFAULT_DISPATCH_SAFETY.maxRepliesPerDay)),
  };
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

  if (localHour >= config.activeHoursStart && localHour < config.activeHoursEnd) {
    return new Date(candidateMs);
  }

  // Defer to the next awake window start + random jitter
  const nextLocal = new Date(local.getTime());
  if (localHour >= config.activeHoursEnd) {
    nextLocal.setUTCDate(nextLocal.getUTCDate() + 1);
  }
  nextLocal.setUTCHours(config.activeHoursStart, 0, 0, 0);
  const awakeUtcMs = nextLocal.getTime() - offsetMs + Math.round(jitterMin * 60_000);
  return new Date(awakeUtcMs);
}

export interface DirectReplySender {
  sendReply: (params: {
    accountHandle: string;
    targetPostId: string;
    text: string;
  }) => Promise<{ postId: string }>;
}

/**
 * Resolves an optional official X API v2 OAuth 2.0 user Bearer token from env:
 * `X_USER_ACCESS_TOKEN_SAMYWALTERS` / `X_USER_ACCESS_TOKEN_SETOVA_XYZ`
 */
export function createEnvDirectReplySender(fetchImpl: typeof fetch = fetch): DirectReplySender | null {
  return {
    sendReply: async ({ accountHandle, targetPostId, text }) => {
      const envKey = `X_USER_ACCESS_TOKEN_${cleanXHandle(accountHandle).toUpperCase()}`;
      const token = process.env[envKey]?.trim();
      if (!token) {
        throw new Error(`MISSING_DIRECT_REPLY_TOKEN:${envKey}`);
      }
      const res = await fetchImpl('https://api.x.com/2/tweets', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        signal: AbortSignal.timeout(20_000),
        body: JSON.stringify({
          text,
          reply: { in_reply_to_tweet_id: targetPostId },
        }),
      });
      const bodyText = await res.text().catch(() => '');
      if (!res.ok) {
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
  const safety = params.safety ?? loadDispatchSafetyFromEnv();
  const scheduledSendAt = computeHumanSendTime(now, safety, params.randomFn).toISOString();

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
}): Promise<{
  paused: boolean;
  checked: number;
  sent: DispatchQueueRecord[];
  deferred: Array<{ id: string; reason: string }>;
  manualFallback: Array<{ id: string; reason: string }>;
  failed: Array<{ id: string; error: string }>;
}> {
  if (params.store.isNotificationsPaused()) {
    return { paused: true, checked: 0, sent: [], deferred: [], manualFallback: [], failed: [] };
  }

  const now = params.now ?? new Date();
  const safety = params.safety ?? loadDispatchSafetyFromEnv();
  const due = params.store.listDispatchQueue({
    status: 'queued',
    dueBeforeIso: now.toISOString(),
    limit: 10,
  });

  const sent: DispatchQueueRecord[] = [];
  const deferred: Array<{ id: string; reason: string }> = [];
  const manualFallback: Array<{ id: string; reason: string }> = [];
  const failed: Array<{ id: string; error: string }> = [];

  const offsetMs = safety.timezoneOffsetMinutes * 60_000;
  const localHour = new Date(now.getTime() + offsetMs).getUTCHours();
  const inAwakeWindow = localHour >= safety.activeHoursStart && localHour < safety.activeHoursEnd;

  const oneHourAgoIso = new Date(now.getTime() - 3_600_000).toISOString();
  const oneDayAgoIso = new Date(now.getTime() - 86_400_000).toISOString();

  for (const item of due) {
    if (!inAwakeWindow) {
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
      } else {
        const sender = params.directReplySender ?? createEnvDirectReplySender();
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

  return { paused: false, checked: due.length, sent, deferred, manualFallback, failed };
}
