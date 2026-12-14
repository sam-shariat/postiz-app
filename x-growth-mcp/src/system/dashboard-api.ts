import crypto from 'node:crypto';
import type http from 'node:http';
import { cleanXHandle } from '../apify.js';
import { auditXDraft } from '../mcp/audit.js';
import { MCP_SERVER_VERSION, type XGrowthMcpDeps } from '../mcp/server.js';
import { buildAnalyticsReport } from './analytics.js';
import {
  addCampaignPost,
  createThirtyDayCampaign,
  scheduleApprovedPostsInPostiz,
  syncPostizIntegrations,
  updateAndAuditCampaignPost,
} from './campaign.js';
import type {
  CampaignPostStatus,
  ContentPillar,
  ConversationStatus,
  DispatchActionType,
  FeedbackSourceType,
  WarmthTier,
} from './db.js';
import {
  approveAndQueueDispatch,
  createEnvDirectReplySender,
  isAutoDispatchEnabled,
  loadDispatchSafetyFromEnv,
  processDueDispatches,
} from './dispatcher.js';
import { discoverOutboundOpportunities } from './engagement.js';
import {
  applyWatchlistOptimization,
  buildClosedLoopOptimizationReport,
  recordFeedbackOutcome,
} from './optimizer.js';
import { runInboundSchedulerTick } from './scheduler.js';

export const DASHBOARD_COOKIE_NAME = 'xgrowth_dash_session';

const VALID_CONV_STATUSES = new Set<ConversationStatus>([
  'new',
  'saved',
  'copied',
  'published',
  'skipped',
  'remind_later',
]);

const VALID_POST_STATUSES = new Set<CampaignPostStatus>([
  'idea',
  'draft',
  'needs_review',
  'approved',
  'scheduled',
  'published',
  'failed',
  'archived',
]);

const VALID_PILLARS = new Set<ContentPillar>([
  'defi_education',
  'product_demo',
  'opinion_contrarian',
  'market_commentary',
  'founder_update',
  'christmas',
]);

const VALID_WARMTH = new Set<WarmthTier>([
  'stranger',
  'engaged',
  'warm',
  'mutual',
  'advocate',
  'vip',
]);

const VALID_FEEDBACK_SOURCES = new Set<FeedbackSourceType>([
  'campaign_post',
  'outbound_reply',
  'inbound_reply',
]);

export function constantTimeEquals(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function computeDashboardSessionToken(apiKey: string): string {
  return crypto
    .createHmac('sha256', apiKey)
    .update('setova-xgrowth-dashboard-session-v1')
    .digest('hex');
}

export function parseCookieHeader(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k) out[k] = decodeURIComponent(v);
  }
  return out;
}

export function buildSessionCookieHeader(req: http.IncomingMessage, apiKey: string): string {
  const token = computeDashboardSessionToken(apiKey);
  const proto = String(req.headers['x-forwarded-proto'] ?? '').toLowerCase();
  const isHttps = proto.includes('https');
  const parts = [
    `${DASHBOARD_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    'Max-Age=2592000', // 30 days
  ];
  if (isHttps) parts.push('Secure');
  return parts.join('; ');
}

export function buildClearCookieHeader(req: http.IncomingMessage): string {
  const proto = String(req.headers['x-forwarded-proto'] ?? '').toLowerCase();
  const isHttps = proto.includes('https');
  const parts = [
    `${DASHBOARD_COOKIE_NAME}=`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    'Max-Age=0',
  ];
  if (isHttps) parts.push('Secure');
  return parts.join('; ');
}

export function isDashboardRequestAuthorized(
  req: http.IncomingMessage,
  parsedUrl: URL,
  configuredApiKey: string,
  allowUnauth: boolean,
): { authorized: boolean; viaQueryKey: boolean } {
  if (allowUnauth) return { authorized: true, viaQueryKey: false };
  if (!configuredApiKey) return { authorized: false, viaQueryKey: false };

  const authHeader = req.headers.authorization ?? '';
  const bearerToken = authHeader.match(/^Bearer\s+(.+)$/i)?.[1]?.trim() ?? '';
  if (bearerToken && constantTimeEquals(bearerToken, configuredApiKey)) {
    return { authorized: true, viaQueryKey: false };
  }

  const cookies = parseCookieHeader(req.headers.cookie);
  const cookieToken = cookies[DASHBOARD_COOKIE_NAME] ?? '';
  const expectedCookie = computeDashboardSessionToken(configuredApiKey);
  if (cookieToken && constantTimeEquals(cookieToken, expectedCookie)) {
    return { authorized: true, viaQueryKey: false };
  }

  const queryKey = parsedUrl.searchParams.get('key')?.trim() ?? '';
  if (queryKey && constantTimeEquals(queryKey, configuredApiKey)) {
    return { authorized: true, viaQueryKey: true };
  }

  return { authorized: false, viaQueryKey: false };
}

export function buildDashboardStatePayload(deps: XGrowthMcpDeps) {
  const store = deps.store!;
  const now = deps.now?.() ?? new Date();
  const nowMs = now.getTime();
  const report = buildAnalyticsReport(store);
  const accounts = store.listAccounts();
  const campaigns = store.listCampaigns();
  const campaignPosts = store.listCampaignPosts();
  const inbound = store.listConversations({
    conversationType: ['inbound_reply', 'inbound_mention'],
    limit: 80,
  });
  const outbound = store.listConversations({
    conversationType: 'outbound',
    limit: 100,
  });
  const people = store.listPeople({ limit: 150 }).map((p) => ({
    ...p,
    inCooldown: Boolean(p.cooldownUntil && Date.parse(p.cooldownUntil) > nowMs),
  }));
  const dispatchItems = store.listDispatchQueue({ limit: 80 });
  const safety = loadDispatchSafetyFromEnv();
  const oneHourAgoIso = new Date(nowMs - 3_600_000).toISOString();
  const oneDayAgoIso = new Date(nowMs - 86_400_000).toISOString();
  const usageByAccount: Record<string, { lastHour: number; lastDay: number }> = {};
  for (const a of accounts) {
    usageByAccount[`@${a.handle}`] = {
      lastHour: store.countSentDispatchesSince(a.id, oneHourAgoIso),
      lastDay: store.countSentDispatchesSince(a.id, oneDayAgoIso),
    };
  }
  const optimizer = buildClosedLoopOptimizationReport(store);
  const feedback = store.listPerformanceFeedback({ limit: 30 });
  const cursors = store.listCursors();
  const notifications = store.listRecentNotifications(25);

  const postizPublicUrl = (process.env.POSTIZ_PUBLIC_URL || 'https://postiz.ai-cdn.xyz').trim();

  return {
    ok: true,
    server: {
      version: MCP_SERVER_VERSION,
      tools: 28,
      generatedAt: now.toISOString(),
      notificationsPaused: store.isNotificationsPaused(),
      autoDispatchEnabled: isAutoDispatchEnabled(),
      postizUrl: postizPublicUrl,
      postizConfigured: Boolean(deps.getPostizClient?.()),
      telegramConfigured: Boolean(deps.getTelegramBot?.()),
      schedulerEnabled: process.env.X_GROWTH_AUTO_SCHEDULER === '1',
      inboundIntervalMinutes: Number(process.env.INBOUND_SCAN_INTERVAL_MINUTES ?? 30) || 30,
      outboundIntervalHours: Number(process.env.OUTBOUND_DISCOVER_INTERVAL_HOURS ?? 6) || 6,
    },
    report,
    accounts: accounts.map((a) => ({
      id: a.id,
      handle: `@${a.handle}`,
      rawHandle: a.handle,
      accountType: a.accountType,
      displayName: a.displayName,
      connectedIntegrationId: a.connectedIntegrationId,
      watchlist: a.watchlist,
      voiceRole: a.voiceProfile.role,
      preferredTopics: a.voiceProfile.preferredTopics,
      lastAnalyzedAt: a.voiceProfile.lastAnalyzedAt ?? null,
    })),
    cursors,
    notifications,
    inbound,
    outbound,
    campaigns,
    campaignPosts,
    people,
    dispatch: {
      enabled: isAutoDispatchEnabled(),
      safety,
      items: dispatchItems,
      usageByAccount,
    },
    optimizer,
    feedback,
  };
}

function sendJson(res: http.ServerResponse, status: number, payload: unknown, extraHeaders?: Record<string, string>): void {
  if (res.headersSent) return;
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...(extraHeaders ?? {}),
  });
  res.end(JSON.stringify(payload));
}

function asObj(val: unknown): Record<string, unknown> {
  return val && typeof val === 'object' && !Array.isArray(val) ? (val as Record<string, unknown>) : {};
}

export async function handleDashboardApiRequest(params: {
  req: http.IncomingMessage;
  res: http.ServerResponse;
  parsedUrl: URL;
  method: string;
  deps: XGrowthMcpDeps;
  configuredApiKey: string;
  allowUnauth: boolean;
  readBody: () => Promise<unknown>;
}): Promise<boolean> {
  const { req, res, parsedUrl, method, deps, configuredApiKey, allowUnauth, readBody } = params;
  const pathname = parsedUrl.pathname;

  if (!pathname.startsWith('/api/dashboard')) {
    return false;
  }

  // Public login / logout routes
  if (pathname === '/api/dashboard/login' && method === 'POST') {
    let body: Record<string, unknown>;
    try {
      body = asObj(await readBody());
    } catch {
      sendJson(res, 400, { ok: false, error: 'Invalid JSON body.' });
      return true;
    }
    if (allowUnauth) {
      sendJson(res, 200, { ok: true });
      return true;
    }
    const submitted = typeof body.apiKey === 'string' ? body.apiKey.trim() : '';
    if (!configuredApiKey || !submitted || !constantTimeEquals(submitted, configuredApiKey)) {
      sendJson(res, 401, { ok: false, error: 'Invalid API key.' });
      return true;
    }
    sendJson(
      res,
      200,
      { ok: true },
      { 'Set-Cookie': buildSessionCookieHeader(req, configuredApiKey) },
    );
    return true;
  }

  if (pathname === '/api/dashboard/logout' && method === 'POST') {
    sendJson(res, 200, { ok: true }, { 'Set-Cookie': buildClearCookieHeader(req) });
    return true;
  }

  // Fail-closed auth check for all other /api/dashboard/* routes
  const auth = isDashboardRequestAuthorized(req, parsedUrl, configuredApiKey, allowUnauth);
  if (!auth.authorized) {
    sendJson(res, 401, { ok: false, error: 'Unauthorized. Sign in at /dashboard.' });
    return true;
  }

  const store = deps.store;
  if (!store) {
    sendJson(res, 503, { ok: false, error: 'GrowthStore is not initialized.' });
    return true;
  }

  try {
    if (pathname === '/api/dashboard/state' && method === 'GET') {
      sendJson(res, 200, buildDashboardStatePayload(deps));
      return true;
    }

    if (pathname === '/api/dashboard/conversations/thread' && method === 'GET') {
      const conversationId = parsedUrl.searchParams.get('conversationId')?.trim() || undefined;
      const handle = parsedUrl.searchParams.get('handle')?.trim() || undefined;
      const turns = store.listConversationTurns({
        conversationId,
        authorHandle: !conversationId && handle ? handle : undefined,
        limit: 40,
      });
      const person = handle ? store.getPerson(handle) : null;
      sendJson(res, 200, { ok: true, turns, person });
      return true;
    }

    if (method !== 'POST') {
      sendJson(res, 405, { ok: false, error: 'Method not allowed.' });
      return true;
    }

    const body = asObj(await readBody());

    if (pathname === '/api/dashboard/actions/pause') {
      const paused = Boolean(body.paused);
      store.setNotificationsPaused(paused);
      sendJson(res, 200, { ok: true, notificationsPaused: paused });
      return true;
    }

    if (pathname === '/api/dashboard/actions/sync-postiz') {
      const postiz = deps.getPostizClient?.();
      if (!postiz) {
        sendJson(res, 400, { ok: false, error: 'POSTIZ_API_KEY is not configured.' });
        return true;
      }
      const result = await syncPostizIntegrations(store, postiz);
      sendJson(res, 200, { ok: true, ...result });
      return true;
    }

    if (pathname === '/api/dashboard/actions/scan-inbound') {
      if (!deps.provider) {
        sendJson(res, 400, { ok: false, error: 'X data provider is not configured.' });
        return true;
      }
      const result = await runInboundSchedulerTick({
        store,
        provider: deps.provider,
        getPostizClient: deps.getPostizClient,
        getTelegramBot: deps.getTelegramBot ?? (() => null),
        getGeminiApiKey: deps.getGeminiApiKey ?? (() => ''),
        geminiJson: deps.geminiJson,
        now: deps.now,
      });
      sendJson(res, 200, { ok: true, ...result });
      return true;
    }

    if (pathname === '/api/dashboard/actions/discover-outbound') {
      if (!deps.provider) {
        sendJson(res, 400, { ok: false, error: 'X data provider is not configured.' });
        return true;
      }
      const handle = typeof body.handle === 'string' && body.handle.trim() ? body.handle.trim() : 'samywalters';
      const targetAddCount = Math.min(20, Math.max(1, Number(body.targetAddCount) || 6));
      const geminiKey = deps.getGeminiApiKey?.() ?? '';
      const resDiscover = await discoverOutboundOpportunities({
        store,
        provider: deps.provider,
        accountHandle: handle,
        targetAddCount,
        useGemini: Boolean(geminiKey.trim()),
        geminiApiKey: geminiKey,
        geminiJson: deps.geminiJson,
        now: deps.now?.() ?? new Date(),
      });
      let alertsSent = 0;
      const bot = deps.getTelegramBot?.();
      if (bot && !store.isNotificationsPaused()) {
        for (const item of resDiscover.added.filter((i) => i.relevanceScore >= 72).slice(0, 2)) {
          const sent = await bot.sendConversationAlert(item, 'outbound_opportunity');
          if (sent.sent) alertsSent += 1;
        }
      }
      sendJson(res, 200, {
        ok: true,
        insertedCount: resDiscover.insertedCount,
        queueTotalPending: resDiscover.queueTotalPending,
        alertsSent,
      });
      return true;
    }

    if (pathname === '/api/dashboard/actions/process-dispatch') {
      const result = await processDueDispatches({
        store,
        getPostizClient: deps.getPostizClient ?? (() => null),
        directReplySender: createEnvDirectReplySender(),
        now: deps.now?.() ?? new Date(),
      });
      sendJson(res, 200, { ok: true, ...result });
      return true;
    }

    if (pathname === '/api/dashboard/conversations/update') {
      const id = String(body.id ?? '').trim();
      const status = String(body.status ?? '').trim() as ConversationStatus;
      if (!id || !VALID_CONV_STATUSES.has(status)) {
        sendJson(res, 400, { ok: false, error: 'Valid conversation id and status are required.' });
        return true;
      }
      const editedSuggestionText =
        typeof body.editedSuggestionText === 'string' && body.editedSuggestionText.trim()
          ? body.editedSuggestionText.trim()
          : undefined;
      const remindHours = Number(body.remindHours);
      const remindAt =
        status === 'remind_later'
          ? new Date(Date.now() + (Number.isFinite(remindHours) && remindHours > 0 ? remindHours : 4) * 3_600_000).toISOString()
          : undefined;
      const updated = store.updateConversationStatus(id, status, {
        remindAt,
        editedSuggestionText,
      });
      if (!updated) {
        sendJson(res, 404, { ok: false, error: 'Conversation not found.' });
        return true;
      }
      sendJson(res, 200, { ok: true, conversation: updated });
      return true;
    }

    if (pathname === '/api/dashboard/conversations/queue-dispatch') {
      const conversationId = String(body.conversationId ?? '').trim();
      if (!conversationId) {
        sendJson(res, 400, { ok: false, error: 'conversationId is required.' });
        return true;
      }
      const optionIndex = typeof body.optionIndex === 'number' ? body.optionIndex : undefined;
      const customText = typeof body.customText === 'string' ? body.customText.trim() : undefined;
      const actionType: DispatchActionType | undefined =
        body.actionType === 'quote_tweet' || body.actionType === 'reply' ? body.actionType : undefined;
      const item = approveAndQueueDispatch({
        store,
        conversationId,
        optionIndex,
        customText,
        actionType,
        approvedBy: 'mcp',
        now: deps.now?.() ?? new Date(),
      });
      sendJson(res, 200, { ok: true, dispatchItem: item });
      return true;
    }

    if (pathname === '/api/dashboard/campaigns/create') {
      const name = typeof body.name === 'string' && body.name.trim() ? body.name.trim() : undefined;
      const startDate =
        typeof body.startDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.startDate.trim())
          ? body.startDate.trim()
          : undefined;
      const result = createThirtyDayCampaign(store, { name, startDate });
      sendJson(res, 200, { ok: true, campaign: result.campaign, postsCount: result.posts.length });
      return true;
    }

    if (pathname === '/api/dashboard/campaigns/add-post') {
      const handle = String(body.handle ?? '').trim();
      const title = String(body.title ?? '').trim();
      const content = String(body.content ?? '').trim();
      if (!handle || !title || !content) {
        sendJson(res, 400, { ok: false, error: 'handle, title, and content are required.' });
        return true;
      }
      const campaignId = typeof body.campaignId === 'string' && body.campaignId.trim() ? body.campaignId.trim() : undefined;
      const rawPillar = String(body.contentPillar ?? '').trim() as ContentPillar;
      const contentPillar = VALID_PILLARS.has(rawPillar) ? rawPillar : undefined;
      const rawStatus = String(body.status ?? 'draft').trim() as CampaignPostStatus;
      const status = VALID_POST_STATUSES.has(rawStatus) ? rawStatus : 'draft';
      const scheduledAt =
        typeof body.scheduledAt === 'string' && body.scheduledAt.trim() ? body.scheduledAt.trim() : null;
      const dayNumber = Number(body.dayNumber);
      const result = addCampaignPost(store, {
        campaignId,
        handle,
        title,
        content,
        contentPillar,
        dayNumber: Number.isFinite(dayNumber) && dayNumber > 0 ? Math.floor(dayNumber) : undefined,
        scheduledAt,
        status,
      });
      sendJson(res, 200, { ok: true, post: result.post, audit: result.audit });
      return true;
    }

    if (pathname === '/api/dashboard/campaigns/update-post') {
      const postId = String(body.postId ?? '').trim();
      if (!postId) {
        sendJson(res, 400, { ok: false, error: 'postId is required.' });
        return true;
      }
      const rawStatus = typeof body.status === 'string' ? (body.status.trim() as CampaignPostStatus) : undefined;
      if (rawStatus && !VALID_POST_STATUSES.has(rawStatus)) {
        sendJson(res, 400, { ok: false, error: `Invalid post status: ${rawStatus}` });
        return true;
      }
      const result = updateAndAuditCampaignPost(store, postId, {
        ...(typeof body.title === 'string' ? { title: body.title.trim() } : {}),
        ...(typeof body.content === 'string' ? { content: body.content } : {}),
        ...(rawStatus ? { status: rawStatus } : {}),
        ...(body.scheduledAt !== undefined
          ? { scheduledAt: typeof body.scheduledAt === 'string' && body.scheduledAt.trim() ? body.scheduledAt.trim() : null }
          : {}),
      });
      sendJson(res, 200, { ok: true, post: result.post, audit: result.audit });
      return true;
    }

    if (pathname === '/api/dashboard/campaigns/schedule-postiz') {
      const postiz = deps.getPostizClient?.();
      if (!postiz) {
        sendJson(res, 400, { ok: false, error: 'POSTIZ_API_KEY is not configured.' });
        return true;
      }
      const mode = body.mode === 'schedule' ? 'schedule' : 'draft';
      const postIds = Array.isArray(body.postIds)
        ? body.postIds.map((v) => String(v).trim()).filter(Boolean)
        : undefined;
      const campaignId = typeof body.campaignId === 'string' && body.campaignId.trim() ? body.campaignId.trim() : undefined;
      const result = await scheduleApprovedPostsInPostiz(store, postiz, {
        campaignId,
        postIds,
        mode,
      });
      sendJson(res, 200, { ok: true, ...result });
      return true;
    }

    if (pathname === '/api/dashboard/audit-draft') {
      const text = String(body.text ?? '');
      const audit = auditXDraft(text, 'standard');
      sendJson(res, 200, { ok: true, audit });
      return true;
    }

    if (pathname === '/api/dashboard/crm/upsert') {
      const handle = cleanXHandle(String(body.handle ?? ''));
      if (!handle) {
        sendJson(res, 400, { ok: false, error: 'Valid handle is required.' });
        return true;
      }
      const rawTier = typeof body.warmthTier === 'string' ? (body.warmthTier.trim() as WarmthTier) : undefined;
      if (rawTier && !VALID_WARMTH.has(rawTier)) {
        sendJson(res, 400, { ok: false, error: `Invalid warmthTier: ${rawTier}` });
        return true;
      }
      const topics = Array.isArray(body.topics)
        ? body.topics.map((t) => String(t).trim()).filter(Boolean)
        : typeof body.topics === 'string'
          ? body.topics.split(',').map((t) => t.trim()).filter(Boolean)
          : undefined;
      const person = store.upsertPerson({
        handle,
        ...(typeof body.displayName === 'string' ? { displayName: body.displayName.trim() } : {}),
        ...(typeof body.isMutual === 'boolean' ? { isMutual: body.isMutual } : {}),
        ...(rawTier ? { warmthTier: rawTier } : {}),
        ...(typeof body.notes === 'string' ? { notes: body.notes } : {}),
        ...(topics ? { topics } : {}),
        ...(body.clearCooldown === true ? { cooldownUntil: null } : {}),
      });
      sendJson(res, 200, { ok: true, person });
      return true;
    }

    if (pathname === '/api/dashboard/crm/watchlist') {
      const accountHandle = cleanXHandle(String(body.accountHandle ?? 'samywalters'));
      const targetHandle = cleanXHandle(String(body.targetHandle ?? ''));
      const action = body.action === 'remove' ? 'remove' : 'add';
      if (!targetHandle) {
        sendJson(res, 400, { ok: false, error: 'targetHandle is required.' });
        return true;
      }
      const acct = store.getAccountByHandle(accountHandle);
      if (!acct) {
        sendJson(res, 404, { ok: false, error: `Account not found: @${accountHandle}` });
        return true;
      }
      const lower = targetHandle.toLowerCase();
      const nextList =
        action === 'remove'
          ? acct.watchlist.filter((h) => cleanXHandle(h).toLowerCase() !== lower)
          : Array.from(new Set([...acct.watchlist, targetHandle]));
      const updated = store.upsertAccount({ handle: acct.handle, watchlist: nextList });
      sendJson(res, 200, { ok: true, handle: `@${updated.handle}`, watchlist: updated.watchlist });
      return true;
    }

    if (pathname === '/api/dashboard/dispatch/cancel') {
      const id = typeof body.id === 'string' && body.id.trim() ? body.id.trim() : undefined;
      const cancelled = store.cancelQueuedDispatches(id);
      sendJson(res, 200, { ok: true, cancelled });
      return true;
    }

    if (pathname === '/api/dashboard/optimizer/record-outcome') {
      const handle = cleanXHandle(String(body.handle ?? ''));
      const sourceType = String(body.sourceType ?? 'campaign_post').trim() as FeedbackSourceType;
      const sourceId = String(body.sourceId ?? '').trim();
      if (!handle || !sourceId || !VALID_FEEDBACK_SOURCES.has(sourceType)) {
        sendJson(res, 400, { ok: false, error: 'Valid handle, sourceType, and sourceId are required.' });
        return true;
      }
      const rec = recordFeedbackOutcome(store, {
        handle,
        sourceType,
        sourceId,
        postId: typeof body.postId === 'string' && body.postId.trim() ? body.postId.trim() : null,
        hookCode: typeof body.hookCode === 'string' && body.hookCode.trim() ? body.hookCode.trim() : null,
        contentPillar: typeof body.contentPillar === 'string' && body.contentPillar.trim() ? body.contentPillar.trim() : null,
        targetAuthorHandle:
          typeof body.targetAuthorHandle === 'string' && body.targetAuthorHandle.trim()
            ? body.targetAuthorHandle.trim()
            : null,
        authorRepliedBack: Boolean(body.authorRepliedBack),
        bookmarks: Number(body.bookmarks) || 0,
        replies: Number(body.replies) || 0,
        quotes: Number(body.quotes) || 0,
        impressions: Number(body.impressions) || 0,
        profileClicks: Number(body.profileClicks) || 0,
        now: deps.now?.() ?? new Date(),
      });
      sendJson(res, 200, { ok: true, record: rec });
      return true;
    }

    if (pathname === '/api/dashboard/optimizer/apply-watchlist') {
      const handle = cleanXHandle(String(body.handle ?? 'samywalters'));
      const dryRun = Boolean(body.dryRun);
      const resOpt = applyWatchlistOptimization(store, handle, { dryRun });
      sendJson(res, 200, { ok: true, ...resOpt });
      return true;
    }

    sendJson(res, 404, { ok: false, error: `Unknown dashboard endpoint: ${pathname}` });
    return true;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    sendJson(res, 500, { ok: false, error: msg });
    return true;
  }
}
