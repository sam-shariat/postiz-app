import crypto from 'node:crypto';
import type http from 'node:http';
import { cleanXHandle } from '../apify.js';
import { auditXDraft } from '../mcp/audit.js';
import { MCP_SERVER_VERSION, type XGrowthMcpDeps } from '../mcp/server.js';
import { buildAnalyticsReport } from './analytics.js';
import {
  addCampaignPost,
  createCustomCampaign,
  createThirtyDayCampaign,
  scheduleApprovedPostsInPostiz,
  syncPostizIntegrations,
  updateAndAuditCampaignPost,
} from './campaign.js';
import type {
  AccountCorpusRole,
  AccountPostType,
  CampaignPostStatus,
  ContentPillar,
  ConversationStatus,
  DispatchActionType,
  FeedbackSourceType,
  SkipReasonCode,
  WarmthTier,
} from './db.js';
import {
  attemptXBrowserCredentialLogin,
  enrichAuthorProfileViaBrowser,
  fetchThreadPeerRepliesViaBrowser,
  getBrowserLikeSafetyStatus,
  getBrowserReplySafetyStatus,
  getXBrowserSessionStatus,
  likePostViaBrowser,
  publishPostViaBrowser,
  replyPostViaBrowser,
  resolveStrictAccountBrowserSession,
  saveXBrowserSession,
  verifyXBrowserSession,
} from './browser-harvester.js';
import {
  buildSemanticVoiceCloningRagBlock,
  buildVoiceCloningRagBlock,
  computeAccountVoiceDna,
  findRelevantHistoricalPosts,
  ingestAccountCorpus,
  ingestAccountCorpusFromBrowser,
  normalizeInspirationMix,
  resolveVoiceStyleSettings,
  type BackfillMode,
} from './corpus.js';
import { syncWorkspaceVectorsFromSqlite } from './vectors.js';
import {
  getGbrainStatus,
  getLastGbrainSync,
  queryGbrainMemory,
  resolveGbrainConfig,
  syncStoreToGbrain,
  upsertGbrainDoc,
  type GbrainStatusSnapshot,
} from './gbrain.js';
import { resolveVertexConfig } from './vertex.js';
import {
  buildAutonomyReadinessReport,
  hasRegenerationSteering,
  REGENERATE_PRESETS,
  SKIP_REASON_LABELS,
  VALID_SKIP_REASON_CODES,
  type RegenerationSteeringInput,
} from './learning.js';
import {
  approveAndQueueDispatch,
  buildXOAuthAuthorizeUrl,
  completeXOAuthCallback,
  computeActiveSessionHours,
  createEnvDirectReplySender,
  isAutoDispatchEnabled,
  isXOAuthAppConfigured,
  listXOAuthAccountStatuses,
  loadDispatchSafety,
  processDueDispatches,
  removeStoredXOAuthToken,
  saveDispatchSafety,
  setAutoDispatchEnabled,
} from './dispatcher.js';
import {
  buildReplyGenerationPrompt,
  DEFAULT_OUTBOUND_TOPICS,
  discoverOutboundOpportunities,
  extractPostArgument,
  generateThreeReplyOptions,
  purgeNonAllowedLanguageConversations,
} from './engagement.js';
import {
  buildGitHubPostPrompt,
  generateBuildInPublicPost,
  parseGitHubRepoInput,
  pollAllGitHubRepos,
  resolveGitHubToken,
  resolveGitHubWebhookSecret,
} from './github.js';
import {
  applyWatchlistOptimization,
  buildClosedLoopOptimizationReport,
  collectPublishedMetricsTick,
  recordFeedbackOutcome,
} from './optimizer.js';
import {
  buildPlaybookPostPrompt,
  generatePlaybookPostOptions,
  syncPlaybookWatchlistToAccounts,
} from './playbooks.js';
import { analyzeReplyStyleCorpus, DEFAULT_HARVEST_REPLY_QUERY, harvestGoodXReplies } from './reply-patterns.js';
import { runInboundSchedulerTick, type SchedulerTelemetrySnapshot, type WorkflowJobName } from './scheduler.js';
import { buildWeeklySelfTuningDigest, LAST_WEEKLY_DIGEST_AT_KEY, sendWeeklySelfTuningDigest } from './digest.js';
import {
  resolveXUserAccessToken,
  syncWatchlistFromEngagements,
  syncWatchlistFromLikes,
} from './watchlist-sync.js';

export const DASHBOARD_COOKIE_NAME = 'xgrowth_dash_session';

export interface BrowserHarvestJobState {
  jobId: string;
  handle: string;
  status: 'running' | 'done' | 'error';
  stage: string;
  currentUrl: string;
  scrollStep: number;
  maxSteps: number;
  maxPosts: number;
  capturedCount: number;
  graphqlResponsesCaptured: number;
  skippedRetweetsCount: number;
  insertedCount: number;
  updatedCount: number;
  originalsCount: number;
  repliesCount: number;
  quotesCount: number;
  vectorsIndexedCount: number;
  startedAt: string;
  finishedAt: string | null;
  error: string | null;
  logs: string[];
}

let LATEST_BROWSER_HARVEST_JOB: BrowserHarvestJobState | null = null;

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
  store.archiveExpiredOutboundConversations(24, now);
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
    limit: 150,
  });
  const people = store.listPeople({ limit: 150 }).map((p) => ({
    ...p,
    inCooldown: Boolean(p.cooldownUntil && Date.parse(p.cooldownUntil) > nowMs),
  }));
  const dispatchItems = store.listDispatchQueue({ limit: 80 });
  const safety = loadDispatchSafety(store);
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
  const promptConfig = store.getCustomPromptConfig();
  const rankingWeights = store.getRankingWeights();
  const outboundTopics = store.getOutboundTopics() ?? [...DEFAULT_OUTBOUND_TOPICS];
  const replyExamples = store.listReplyStyleExamples(40);
  const replyCorpusAnalysis = analyzeReplyStyleCorpus(replyExamples);

  const sampleTweet = {
    authorHandle: 'web3_ai_builder',
    text: 'We moved our AI agent from 18 MCP tools down to 4 typed endpoints and task success jumped from 61% to 92%. Less tool surface beats bigger prompts.',
  };
  const sampleArg = extractPostArgument(sampleTweet.text);
  const livePromptPreviews: Record<string, string> = {};
  for (const acct of accounts) {
    livePromptPreviews[`@${acct.handle}`] = buildReplyGenerationPrompt({
      tweet: sampleTweet,
      account: acct,
      arg: sampleArg,
      store,
    });
  }

  const githubRepos = store.listGitHubRepos(false);
  const githubEvents = store.listGitHubPushEvents(40);
  const playbooks = store.listPlaybooks(false);
  const mcpPublicBase = (process.env.X_GROWTH_PUBLIC_URL || 'https://xgrowth.ai-cdn.xyz').replace(/\/+$/, '');

  const primaryAccount = accounts[0]!;
  const liveGitHubPromptPreview = buildGitHubPostPrompt({
    repo: {
      fullName: 'sam-shariat/basetree-app',
      projectName: 'BaseTree',
      projectUrl: 'https://basetree.app',
      branch: 'main',
    },
    push: {
      repoFullName: 'sam-shariat/basetree-app',
      branch: 'main',
      headSha: 'a1b2c3d',
      compareUrl: null,
      commitCount: 2,
      filesChanged: 5,
      additions: 240,
      deletions: 35,
      commitMessages: ['feat: add Base ENS profile resolution and 1-tap smart wallet login'],
      changedFiles: ['src/ens.ts', 'src/profile.tsx', 'src/wallet.ts'],
    },
    account: primaryAccount,
    store,
  });

  const livePlaybookPromptPreview = playbooks[0]
    ? buildPlaybookPostPrompt({
        playbook: playbooks[0],
        account: primaryAccount,
        store,
      })
    : '';

  const xUserTokensConfigured: Record<string, boolean> = {};
  for (const a of accounts) {
    xUserTokensConfigured[a.handle] = Boolean(resolveXUserAccessToken(store, a.handle));
  }

  const learning = buildAutonomyReadinessReport(store);
  const corpusCounts = store.countAccountPostsByHandle();
  const voiceDnaByHandle: Record<string, ReturnType<typeof computeAccountVoiceDna>> = {};
  for (const c of corpusCounts) {
    const clean = cleanXHandle(c.handle);
    const posts = store.listAccountPosts({ accountHandle: clean, limit: 400 });
    voiceDnaByHandle[c.handle] = computeAccountVoiceDna(clean, posts);
  }
  const recentCorpusPosts = store.listAccountPosts({ limit: 80 });

  return {
    ok: true,
    server: {
      version: MCP_SERVER_VERSION,
      tools: 33,
      generatedAt: now.toISOString(),
      notificationsPaused: store.isNotificationsPaused(),
      autoDispatchEnabled: isAutoDispatchEnabled(store),
      postizUrl: postizPublicUrl,
      postizConfigured: Boolean(deps.getPostizClient?.()),
      telegramConfigured: Boolean(deps.getTelegramBot?.()),
      schedulerEnabled: process.env.X_GROWTH_AUTO_SCHEDULER === '1',
      inboundIntervalMinutes: Number(process.env.INBOUND_SCAN_INTERVAL_MINUTES ?? 15) || 15,
      outboundIntervalHours: Number(process.env.OUTBOUND_DISCOVER_INTERVAL_HOURS ?? 2) || 2,
      openRouterConfigured: Boolean(process.env.OPENROUTER_API_KEY?.trim()),
      geminiConfigured: Boolean(deps.getGeminiApiKey?.()?.trim()),
      vertexEnabled: resolveVertexConfig().enabled,
      vertexProjectId: resolveVertexConfig().projectId || null,
      vertexEmbeddingModel: resolveVertexConfig().embeddingModel,
      vectorDbConfigured: Boolean(deps.vectorStore),
      draftModel:
        resolveVertexConfig().enabled && process.env.VERTEX_PRIMARY === '1'
          ? `vertex/${resolveVertexConfig().draftModel}`
          : process.env.OPENROUTER_DRAFT_MODEL?.trim() ||
            (resolveVertexConfig().enabled
              ? `vertex/${resolveVertexConfig().draftModel}`
              : process.env.OPENROUTER_API_KEY?.trim()
                ? 'anthropic/claude-3.5-sonnet'
                : 'gemini-2.5-flash'),
      classifyModel:
        resolveVertexConfig().enabled && process.env.VERTEX_PRIMARY === '1'
          ? `vertex/${resolveVertexConfig().fastModel}`
          : process.env.OPENROUTER_CLASSIFY_MODEL?.trim() || 'gemini-2.5-flash',
    },
    vectorDb: {
      configured: Boolean(deps.vectorStore),
      connected: false,
      totalVectors: 0,
      byKind: {},
      lastError: null as string | null,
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
      voiceProfile: {
        ...a.voiceProfile,
        inspirationMix: normalizeInspirationMix(a.handle, a.voiceProfile.inspirationMix),
        styleSettings: resolveVoiceStyleSettings(a.accountType, a.voiceProfile.styleSettings),
      },
      lastAnalyzedAt: a.voiceProfile.lastAnalyzedAt ?? null,
    })),
    browserSessions: accounts.map((a) => getXBrowserSessionStatus(store, a.handle)),
    browserHarvestJob: LATEST_BROWSER_HARVEST_JOB,
    cursors,
    notifications,
    inbound,
    outbound,
    campaigns,
    campaignPosts,
    people,
    dispatch: {
      enabled: isAutoDispatchEnabled(store),
      safety,
      activeSessionHours: computeActiveSessionHours(
        safety.activeHoursStart,
        safety.activeHoursEnd,
        safety.activeSessionsPerDay ?? 5,
      ),
      items: dispatchItems,
      usageByAccount,
      xOAuth: {
        appConfigured: isXOAuthAppConfigured(),
        callbackUrl: `${(process.env.X_GROWTH_PUBLIC_URL || process.env.X_GROWTH_DASHBOARD_URL || 'https://xgrowth.ai-cdn.xyz').replace(/\/+$/, '')}/api/dashboard/oauth/x/callback`,
        accounts: listXOAuthAccountStatuses(store),
      },
    },
    optimizer,
    feedback,
    config: {
      promptConfig,
      rankingWeights,
      outboundTopics,
      defaultHarvestQuery: DEFAULT_HARVEST_REPLY_QUERY,
      replyPatterns: {
        analysis: replyCorpusAnalysis,
        examples: replyExamples,
      },
      livePromptPreviews,
      liveGitHubPromptPreview,
      livePlaybookPromptPreview,
      xUserTokensConfigured,
    },
    playbooks,
    github: {
      webhookUrl: `${mcpPublicBase}/webhooks/github`,
      tokenConfigured: Boolean(resolveGitHubToken(store)),
      webhookSecretConfigured: Boolean(resolveGitHubWebhookSecret(store)),
      repos: githubRepos,
      events: githubEvents,
    },
    learning: {
      ...learning,
      reasonLabels: SKIP_REASON_LABELS,
      regeneratePresets: REGENERATE_PRESETS,
    },
    corpus: {
      countsByHandle: corpusCounts,
      voiceDnaByHandle,
      recentPosts: recentCorpusPosts,
    },
    weeklyDigest: buildWeeklySelfTuningDigest(store),
    scheduler: null as SchedulerTelemetrySnapshot | null,
    gbrain: {
      enabled: resolveGbrainConfig().enabled,
      available: false,
      initialized: false,
      backend: 'unavailable',
      homeDir: resolveGbrainConfig().homeDir,
      embeddingModel: resolveGbrainConfig().embeddingModel,
      pageCount: null,
      linkCount: null,
      lastSync: getLastGbrainSync(store),
      error: null,
    } as GbrainStatusSnapshot,
    threadPeerRepliesByPostId: store.listThreadPeerRepliesMap(
      [...inbound, ...outbound].map((c) => c.sourcePostId),
    ),
    browserLikeSafety: getBrowserLikeSafetyStatus(store, 'samywalters', now),
    browserReplySafety: getBrowserReplySafetyStatus(store, 'samywalters', now),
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

function parseSteeringFromBody(body: Record<string, unknown>): RegenerationSteeringInput | null {
  const presets = Array.isArray(body.presets)
    ? body.presets.map((p) => String(p).trim()).filter(Boolean).slice(0, 8)
    : [];
  const customNote =
    typeof body.customNote === 'string' ? body.customNote.trim().slice(0, 500) : '';
  const steering: RegenerationSteeringInput = {
    presets,
    customNote: customNote || undefined,
  };
  return hasRegenerationSteering(steering) ? steering : null;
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

  // OAuth 2.0 callback from X (validated via cryptographic one-time PKCE `state`)
  if (pathname === '/api/dashboard/oauth/x/callback' && method === 'GET') {
    const store = deps.store;
    if (!store) {
      res.writeHead(503, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('GrowthStore unavailable.');
      return true;
    }
    const errParam = parsedUrl.searchParams.get('error')?.trim();
    const errDesc = parsedUrl.searchParams.get('error_description')?.trim();
    const code = parsedUrl.searchParams.get('code')?.trim() ?? '';
    const state = parsedUrl.searchParams.get('state')?.trim() ?? '';
    if (errParam) {
      res.writeHead(302, {
        Location: `/dashboard?oauth_error=${encodeURIComponent(errDesc || errParam)}`,
      });
      res.end();
      return true;
    }
    if (!code || !state) {
      res.writeHead(302, {
        Location: `/dashboard?oauth_error=${encodeURIComponent('Missing OAuth code or state.')}`,
      });
      res.end();
      return true;
    }
    try {
      const rec = await completeXOAuthCallback({ store, code, state });
      res.writeHead(302, {
        Location: `/dashboard?oauth=connected&handle=${encodeURIComponent(rec.handle)}`,
      });
      res.end();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      res.writeHead(302, {
        Location: `/dashboard?oauth_error=${encodeURIComponent(msg.slice(0, 220))}`,
      });
      res.end();
    }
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
      const payload = buildDashboardStatePayload(deps);
      if (deps.vectorStore) {
        payload.vectorDb = await deps.vectorStore.getStatus();
      }
      payload.gbrain = await getGbrainStatus(store);
      const scheduler = deps.getScheduler?.() ?? null;
      if (scheduler?.getTelemetry) {
        try {
          payload.scheduler = await scheduler.getTelemetry();
        } catch {
          // Keep null telemetry cleanly if Redis is transiently reconnecting
        }
      } else {
        payload.scheduler = {
          mode: 'interval',
          workspaceId: 'default',
          redisConfigured: Boolean(process.env.REDIS_URL?.trim()),
          redisConnected: false,
          queueName: 'xgrowth-workflows',
          dlqName: 'xgrowth-dlq',
          autoDispatchEnabled: isAutoDispatchEnabled(store),
          weeklyDigestCron: process.env.WEEKLY_TUNING_CRON?.trim() || '0 9 * * 0',
          lastWeeklyDigestAt: store.getSetting(LAST_WEEKLY_DIGEST_AT_KEY),
          counts: { waiting: 0, active: 0, delayed: 0, completed: 0, failed: 0, dlq: 0 },
          repeatableJobs: [],
          recentRuns: [],
          dlqJobs: [],
        };
      }
      sendJson(res, 200, payload);
      return true;
    }

    if (pathname === '/api/dashboard/scheduler/telemetry' && method === 'GET') {
      const scheduler = deps.getScheduler?.() ?? null;
      const telemetry = scheduler?.getTelemetry ? await scheduler.getTelemetry() : null;
      const weeklyDigest = buildWeeklySelfTuningDigest(store);
      sendJson(res, 200, { ok: true, telemetry, weeklyDigest });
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

    if (pathname === '/api/dashboard/browser/ingest-status' && method === 'GET') {
      sendJson(res, 200, { ok: true, job: LATEST_BROWSER_HARVEST_JOB });
      return true;
    }

    if (pathname === '/api/dashboard/browser/like-status' && method === 'GET') {
      const handle = parsedUrl.searchParams.get('handle')?.trim() || 'samywalters';
      sendJson(res, 200, { ok: true, safety: getBrowserLikeSafetyStatus(store, handle, deps.now?.() ?? new Date()) });
      return true;
    }

    if (pathname === '/api/dashboard/corpus/posts' && method === 'GET') {
      const accountHandle = parsedUrl.searchParams.get('handle')?.trim() || undefined;
      const rawType = parsedUrl.searchParams.get('postType')?.trim() || undefined;
      const postType =
        rawType === 'original' || rawType === 'reply' || rawType === 'quote' || rawType === 'thread_part'
          ? (rawType as AccountPostType)
          : undefined;
      const search = parsedUrl.searchParams.get('q')?.trim() || undefined;
      const orderBy = parsedUrl.searchParams.get('orderBy') === 'phoenix' ? 'phoenix' : 'recent';
      const limit = Math.min(300, Math.max(1, Number(parsedUrl.searchParams.get('limit')) || 100));
      const posts = store.listAccountPosts({
        accountHandle,
        postType,
        search,
        orderBy,
        limit,
      });
      sendJson(res, 200, { ok: true, posts });
      return true;
    }

    if (pathname === '/api/dashboard/oauth/x/start' && method === 'GET') {
      const handle = cleanXHandle(parsedUrl.searchParams.get('handle') ?? 'samywalters') || 'samywalters';
      const proto = String(req.headers['x-forwarded-proto'] ?? '').split(',')[0]?.trim() || 'https';
      const host = String(req.headers['x-forwarded-host'] ?? req.headers.host ?? '').trim();
      const base =
        process.env.X_GROWTH_PUBLIC_URL?.trim().replace(/\/+$/, '') ||
        (host ? `${proto}://${host}` : 'https://xgrowth.ai-cdn.xyz');
      const callbackUrl = `${base}/api/dashboard/oauth/x/callback`;
      const { authorizeUrl } = buildXOAuthAuthorizeUrl({ accountHandle: handle, callbackUrl });
      res.writeHead(302, { Location: authorizeUrl });
      res.end();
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

    if (pathname === '/api/dashboard/oauth/x/disconnect' && method === 'POST') {
      const handle = cleanXHandle(String(body.handle ?? '')).toLowerCase();
      if (!handle) {
        sendJson(res, 400, { ok: false, error: 'handle is required.' });
        return true;
      }
      const removed = removeStoredXOAuthToken(store, handle);
      sendJson(res, 200, { ok: true, removed, accounts: listXOAuthAccountStatuses(store) });
      return true;
    }

    if (pathname === '/api/dashboard/actions/process-dispatch') {
      const result = await processDueDispatches({
        store,
        getPostizClient: deps.getPostizClient ?? (() => null),
        directReplySender: createEnvDirectReplySender(fetch, store),
        now: deps.now?.() ?? new Date(),
        ignoreAwakeWindow: true,
      });
      sendJson(res, 200, { ok: true, ...result });
      return true;
    }

    if (pathname === '/api/dashboard/actions/retry-dispatch') {
      const id = String(body.id ?? '').trim();
      const sendNow = body.sendNow !== false;
      if (!id) {
        sendJson(res, 400, { ok: false, error: 'id is required.' });
        return true;
      }
      const now = deps.now?.() ?? new Date();
      const item = store.updateDispatchItem(id, {
        status: 'queued',
        scheduledSendAt: now.toISOString(),
        lastError: null,
      });
      if (!item) {
        sendJson(res, 404, { ok: false, error: 'Dispatch item not found.' });
        return true;
      }
      if (sendNow) {
        const result = await processDueDispatches({
          store,
          getPostizClient: deps.getPostizClient ?? (() => null),
          directReplySender: createEnvDirectReplySender(fetch, store),
          now,
          ignoreAwakeWindow: true,
        });
        sendJson(res, 200, { ok: true, item, ...result });
        return true;
      }
      sendJson(res, 200, { ok: true, item });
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
      const rawReason = typeof body.skipReasonCode === 'string' ? body.skipReasonCode.trim() : '';
      const skipReasonCode: SkipReasonCode | undefined =
        rawReason && VALID_SKIP_REASON_CODES.has(rawReason as SkipReasonCode)
          ? (rawReason as SkipReasonCode)
          : status === 'skipped' && typeof body.skipNote === 'string' && body.skipNote.trim()
            ? 'other'
            : undefined;
      const skipNote =
        typeof body.skipNote === 'string' && body.skipNote.trim()
          ? body.skipNote.trim()
          : undefined;

      const updated = store.updateConversationStatus(id, status, {
        remindAt,
        editedSuggestionText,
        skipReasonCode,
        skipNote,
      });
      if (!updated) {
        sendJson(res, 404, { ok: false, error: 'Conversation not found.' });
        return true;
      }
      if (status === 'published' || status === 'copied') {
        const existingPerson = store.getPerson(updated.authorHandle);
        if (!existingPerson?.profileFetchedAt) {
          const acct = store.getAccountById(updated.socialAccountId);
          void enrichAuthorProfileViaBrowser({
            store,
            authorHandle: updated.authorHandle,
            sessionHandle: acct?.handle ?? 'samywalters',
          }).catch(() => {});
        }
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
      const convForEnrich = store.getConversation(conversationId);
      if (convForEnrich && !store.getPerson(convForEnrich.authorHandle)?.profileFetchedAt) {
        const acct = store.getAccountById(convForEnrich.socialAccountId);
        void enrichAuthorProfileViaBrowser({
          store,
          authorHandle: convForEnrich.authorHandle,
          sessionHandle: acct?.handle ?? 'samywalters',
        }).catch(() => {});
      }
      sendJson(res, 200, { ok: true, dispatchItem: item });
      return true;
    }

    if (pathname === '/api/dashboard/crm/enrich-profile') {
      const handle = cleanXHandle(String(body.handle ?? '')).toLowerCase();
      if (!handle) {
        sendJson(res, 400, { ok: false, error: 'handle is required.' });
        return true;
      }
      const resEnrich = await enrichAuthorProfileViaBrowser({
        store,
        authorHandle: handle,
        sessionHandle: typeof body.sessionHandle === 'string' ? body.sessionHandle : 'samywalters',
        forceRefresh: body.forceRefresh === true,
      });
      if (!resEnrich.ok || !resEnrich.person) {
        sendJson(res, 400, { ok: false, error: resEnrich.error ?? 'Failed to enrich profile.' });
        return true;
      }
      sendJson(res, 200, { ok: true, cached: resEnrich.cached, person: resEnrich.person });
      return true;
    }

    if (pathname === '/api/dashboard/conversations/regenerate') {
      const conversationId = String(body.conversationId ?? '').trim();
      if (!conversationId) {
        sendJson(res, 400, { ok: false, error: 'conversationId is required.' });
        return true;
      }
      const conv = store.getConversation(conversationId);
      if (!conv) {
        sendJson(res, 404, { ok: false, error: 'Conversation not found.' });
        return true;
      }
      const account = store.getAccountById(conv.socialAccountId);
      if (!account) {
        sendJson(res, 404, { ok: false, error: 'Social account not found.' });
        return true;
      }
      let person = store.getPerson(conv.authorHandle);
      if (
        body.enrichProfile === true ||
        body.scanThread === true ||
        (!person?.profileFetchedAt && body.skipAutoEnrich !== true)
      ) {
        const enriched = await enrichAuthorProfileViaBrowser({
          store,
          authorHandle: conv.authorHandle,
          sessionHandle: account.handle,
          forceRefresh: body.forceProfileRefresh === true,
        }).catch(() => ({ ok: false, cached: false, person }));
        if (enriched.person) person = enriched.person;
      }
      const turns = store.listConversationTurns({ conversationId: conv.id, limit: 10 });
      let threadPeerReplies = store.getThreadPeerReplies(conv.sourcePostId, 24);
      if (body.scanThread === true || body.forceRescan === true) {
        const scan = await fetchThreadPeerRepliesViaBrowser({
          store,
          postUrl: conv.originalPostUrl,
          postId: conv.sourcePostId,
          authorHandle: conv.authorHandle,
          focalPostText: conv.originalPostText,
          sessionHandle: account.handle,
          forceRescan: body.forceRescan === true,
        });
        if (scan.record) threadPeerReplies = scan.record;
      }
      const steering = parseSteeringFromBody(body);
      const options = await generateThreeReplyOptions({
        tweet: {
          id: conv.sourcePostId,
          url: conv.originalPostUrl,
          text: conv.originalPostText,
          authorHandle: conv.authorHandle,
          authorName: conv.authorHandle,
          authorFollowers: conv.authorFollowers,
          likes: 0,
          reposts: 0,
          replies: 0,
          quotes: 0,
          bookmarks: 0,
          views: 0,
          createdAt: conv.discoveredAt,
          createdAtMs: Date.parse(conv.discoveredAt) || Date.now(),
          isReply: conv.conversationType === 'inbound_reply',
          isRetweet: false,
          isQuote: false,
          quotedText: null,
          quotedAuthor: null,
        },
        account,
        topic: conv.topic ?? 'Web3 & AI',
        parentPostText: conv.parentPostText,
        inboundCategory: conv.inboundCategory,
        threadHistory: turns,
        person,
        threadPeerReplies,
        store,
        steering,
        generatedSource: 'dashboard',
        geminiApiKey: deps.getGeminiApiKey?.() ?? '',
        geminiJson: deps.geminiJson,
      });
      const steerRecorded = steering
        ? store.recordRegenerationSteer({
            socialAccountId: account.id,
            surface: 'reply',
            targetId: conv.id,
            presets: steering.presets,
            customNote: steering.customNote,
            targetSnippet: `@${conv.authorHandle}: ${conv.originalPostText}`,
          })
        : null;
      const sug = store.upsertReplySuggestion({
        conversationId: conv.id,
        socialAccountId: account.id,
        suggestedText: options[0]?.text ?? '',
        alternativeSuggestions: options,
        generatedByModel: options[0]?.generatedByModel ?? null,
        generatedSource: 'dashboard',
        status: 'pending',
      });
      sendJson(res, 200, { ok: true, suggestion: sug, threadPeerReplies, steerRecorded });
      return true;
    }

    if (pathname === '/api/dashboard/browser/like-post') {
      const conversationId = typeof body.conversationId === 'string' ? body.conversationId.trim() : '';
      let accountHandle = cleanXHandle(String(body.accountHandle ?? 'samywalters')) || 'samywalters';
      let tweetId = typeof body.tweetId === 'string' ? body.tweetId.trim() : '';
      let postUrl = typeof body.postUrl === 'string' ? body.postUrl.trim() : '';
      if (conversationId) {
        const conv = store.getConversation(conversationId);
        if (conv) {
          const acct = store.getAccountById(conv.socialAccountId);
          if (acct) accountHandle = acct.handle;
          tweetId = tweetId || conv.sourcePostId;
          postUrl = postUrl || conv.originalPostUrl;
        }
      }
      if (!tweetId || !postUrl) {
        sendJson(res, 400, { ok: false, error: 'conversationId or tweetId + postUrl required.' });
        return true;
      }
      const resLike = await likePostViaBrowser({
        store,
        accountHandle,
        tweetId,
        postUrl,
        conversationId: conversationId || null,
        now: deps.now?.() ?? new Date(),
      });
      sendJson(res, resLike.disabled ? 403 : resLike.ok ? 200 : 429, resLike);
      return true;
    }

    if (pathname === '/api/dashboard/actions/browser-reply-toggle') {
      const enabled = Boolean(body.enabled);
      store.setBrowserReplySettingEnabled(enabled);
      sendJson(res, 200, {
        ok: true,
        browserReplySafety: getBrowserReplySafetyStatus(store, 'samywalters', deps.now?.() ?? new Date()),
      });
      return true;
    }

    if (pathname === '/api/dashboard/actions/browser-like-toggle') {
      const enabled = Boolean(body.enabled);
      store.setBrowserLikeSettingEnabled(enabled);
      sendJson(res, 200, {
        ok: true,
        browserLikeSafety: getBrowserLikeSafetyStatus(store, 'samywalters', deps.now?.() ?? new Date()),
      });
      return true;
    }

    if (pathname === '/api/dashboard/actions/browser-reply') {
      const accountHandle = cleanXHandle(String(body.accountHandle ?? 'samywalters')) || 'samywalters';
      const conversationId = typeof body.conversationId === 'string' ? body.conversationId.trim() : '';
      let tweetId = typeof body.tweetId === 'string' ? body.tweetId.trim() : '';
      let postUrl = typeof body.postUrl === 'string' ? body.postUrl.trim() : '';
      const text = typeof body.text === 'string' ? body.text.trim() : '';
      if (conversationId && (!tweetId || !postUrl)) {
        const conv = store.getConversation(conversationId);
        if (conv) {
          tweetId = tweetId || conv.sourcePostId;
          postUrl = postUrl || conv.originalPostUrl;
        }
      }
      if (!tweetId || !postUrl || !text) {
        sendJson(res, 400, { ok: false, error: 'tweetId, postUrl, and text are required.' });
        return true;
      }
      const resReply = await replyPostViaBrowser({
        store,
        accountHandle,
        tweetId,
        postUrl,
        text,
        conversationId: conversationId || null,
        now: deps.now?.() ?? new Date(),
      });
      sendJson(res, resReply.disabled ? 403 : resReply.ok ? 200 : 429, resReply);
      return true;
    }

    if (pathname === '/api/dashboard/campaigns/create') {
      const mode = String(body.mode ?? 'setova_30day').trim();
      const name = typeof body.name === 'string' && body.name.trim() ? body.name.trim() : undefined;
      const startDate =
        typeof body.startDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.startDate.trim())
          ? body.startDate.trim()
          : undefined;
      const projectName = typeof body.projectName === 'string' && body.projectName.trim() ? body.projectName.trim() : null;
      const projectUrl = typeof body.projectUrl === 'string' && body.projectUrl.trim() ? body.projectUrl.trim() : null;
      const description = typeof body.description === 'string' && body.description.trim() ? body.description.trim() : null;
      const handle = typeof body.handle === 'string' && body.handle.trim() ? body.handle.trim() : 'samywalters';
      const durationDays = Number(body.durationDays) || undefined;

      const result =
        mode === 'setova_30day'
          ? createThirtyDayCampaign(store, { name, startDate })
          : createCustomCampaign(store, {
              name: name || `${projectName || 'Custom'} Campaign`,
              projectName,
              projectUrl,
              description,
              startDate,
              durationDays,
              handle,
              seedLaunchBlueprint: mode === 'project_launch_7day',
            });
      sendJson(res, 200, { ok: true, campaign: result.campaign, postsCount: result.posts.length });
      return true;
    }

    if (pathname === '/api/dashboard/campaigns/delete') {
      const campaignId = String(body.campaignId ?? '').trim();
      if (!campaignId) {
        sendJson(res, 400, { ok: false, error: 'campaignId is required.' });
        return true;
      }
      const deleted = store.deleteCampaign(campaignId);
      sendJson(res, 200, { ok: true, deleted });
      return true;
    }

    if (pathname === '/api/dashboard/config/update-prompts') {
      const promptPatch: Record<string, unknown> = {};
      if (typeof body.replyExtraRules === 'string') promptPatch.replyExtraRules = body.replyExtraRules;
      if (typeof body.postExtraRules === 'string') promptPatch.postExtraRules = body.postExtraRules;
      if (typeof body.includeProductFactsOnPersonal === 'boolean') {
        promptPatch.includeProductFactsOnPersonal = body.includeProductFactsOnPersonal;
      }
      if (typeof body.maxReplyChars === 'number' && Number.isFinite(body.maxReplyChars)) {
        promptPatch.maxReplyChars = Math.min(240, Math.max(80, Math.round(body.maxReplyChars)));
      }
      if (Array.isArray(body.allowedLanguages)) {
        promptPatch.allowedLanguages = body.allowedLanguages.map((l) => String(l).trim().toLowerCase()).filter(Boolean);
      } else if (typeof body.allowedLanguages === 'string') {
        promptPatch.allowedLanguages = body.allowedLanguages.split(/[,\s]+/).map((l) => l.trim().toLowerCase()).filter(Boolean);
      }
      if (typeof body.customReplyPromptOverride === 'string') {
        promptPatch.customReplyPromptOverride = body.customReplyPromptOverride;
      }
      if (typeof body.customGitHubPromptOverride === 'string') {
        promptPatch.customGitHubPromptOverride = body.customGitHubPromptOverride;
      }
      if (typeof body.customPlaybookPromptOverride === 'string') {
        promptPatch.customPlaybookPromptOverride = body.customPlaybookPromptOverride;
      }
      if (body.replyMix && typeof body.replyMix === 'object') {
        const rm = body.replyMix as Record<string, unknown>;
        const mixPatch: Record<string, unknown> = {};
        if (typeof rm.shortAdmirationPct === 'number' && Number.isFinite(rm.shortAdmirationPct)) {
          mixPatch.shortAdmirationPct = rm.shortAdmirationPct;
        }
        if (typeof rm.selfBuildPct === 'number' && Number.isFinite(rm.selfBuildPct)) {
          mixPatch.selfBuildPct = rm.selfBuildPct;
        }
        if (typeof rm.whatImBuilding === 'string') {
          mixPatch.whatImBuilding = rm.whatImBuilding;
        }
        if (Object.keys(mixPatch).length > 0) {
          promptPatch.replyMix = mixPatch;
        }
      }
      const promptConfig = store.setCustomPromptConfig(promptPatch);

      let outboundTopics = store.getOutboundTopics() ?? [...DEFAULT_OUTBOUND_TOPICS];
      if (Array.isArray(body.outboundTopics)) {
        outboundTopics = store.setOutboundTopics(body.outboundTopics.map((t) => String(t)));
      } else if (typeof body.outboundTopics === 'string') {
        outboundTopics = store.setOutboundTopics(body.outboundTopics.split(/[,\n]+/));
      }

      let rankingWeights = store.getRankingWeights();
      if (body.rankingWeights && typeof body.rankingWeights === 'object') {
        const rw = body.rankingWeights as Record<string, unknown>;
        rankingWeights = store.setRankingWeights({
          ...(typeof rw.topicRelevance === 'number' ? { topicRelevance: rw.topicRelevance } : {}),
          ...(typeof rw.conversationPotential === 'number' ? { conversationPotential: rw.conversationPotential } : {}),
          ...(typeof rw.freshness === 'number' ? { freshness: rw.freshness } : {}),
          ...(typeof rw.audienceRelevance === 'number' ? { audienceRelevance: rw.audienceRelevance } : {}),
          ...(typeof rw.engagementPotential === 'number' ? { engagementPotential: rw.engagementPotential } : {}),
        });
      }

      sendJson(res, 200, { ok: true, promptConfig, outboundTopics, rankingWeights });
      return true;
    }

    if (pathname === '/api/dashboard/config/update-voice') {
      const handle = cleanXHandle(String(body.handle ?? ''));
      if (!handle) {
        sendJson(res, 400, { ok: false, error: 'handle is required.' });
        return true;
      }
      const acct = store.getAccountByHandle(handle);
      if (!acct) {
        sendJson(res, 404, { ok: false, error: `Account not found: @${handle}` });
        return true;
      }
      const toLines = (v: unknown): string[] | undefined => {
        if (Array.isArray(v)) return v.map((s) => String(s).trim()).filter(Boolean);
        if (typeof v === 'string') return v.split(/\n+/).map((s) => s.trim()).filter(Boolean);
        return undefined;
      };
      const rawMix = Array.isArray(body.inspirationMix)
        ? normalizeInspirationMix(
            acct.handle,
            body.inspirationMix.map((entry) => {
              const e = (entry && typeof entry === 'object' ? entry : {}) as Record<string, unknown>;
              return {
                handle: String(e.handle ?? ''),
                weightPct: Number(e.weightPct ?? e.weight_pct ?? 0),
                note: typeof e.note === 'string' ? e.note : undefined,
              };
            }),
          )
        : undefined;
      const rawStyle =
        body.styleSettings && typeof body.styleSettings === 'object'
          ? resolveVoiceStyleSettings(acct.accountType, {
              ...resolveVoiceStyleSettings(acct.accountType, acct.voiceProfile.styleSettings),
              ...(body.styleSettings as Record<string, unknown>),
            })
          : undefined;
      const rawLen =
        body.typicalLengthChars && typeof body.typicalLengthChars === 'object'
          ? {
              min: Math.max(20, Math.min(240, Number((body.typicalLengthChars as Record<string, unknown>).min) || 60)),
              max: Math.max(60, Math.min(280, Number((body.typicalLengthChars as Record<string, unknown>).max) || 260)),
            }
          : undefined;
      const updated = store.upsertAccount({
        handle: acct.handle,
        ...(typeof body.displayName === 'string' && body.displayName.trim() ? { displayName: body.displayName.trim() } : {}),
        voiceProfile: {
          ...(typeof body.role === 'string' ? { role: body.role.trim() } : {}),
          ...(typeof body.audienceProfile === 'string' ? { audienceProfile: body.audienceProfile.trim() } : {}),
          ...(toLines(body.tone) !== undefined ? { tone: toLines(body.tone)! } : {}),
          ...(toLines(body.preferredTopics) !== undefined ? { preferredTopics: toLines(body.preferredTopics)! } : {}),
          ...(toLines(body.topicsToAvoid) !== undefined ? { topicsToAvoid: toLines(body.topicsToAvoid)! } : {}),
          ...(toLines(body.vocabularyRules) !== undefined ? { vocabularyRules: toLines(body.vocabularyRules)! } : {}),
          ...(body.productKnowledge !== undefined ? { productKnowledge: toLines(body.productKnowledge) ?? [] } : {}),
          ...(toLines(body.engagementGoals) !== undefined ? { engagementGoals: toLines(body.engagementGoals)! } : {}),
          ...(rawLen ? { typicalLengthChars: rawLen } : {}),
          ...(rawMix ? { inspirationMix: rawMix } : {}),
          ...(rawStyle ? { styleSettings: rawStyle } : {}),
        },
      });
      sendJson(res, 200, { ok: true, account: updated });
      return true;
    }

    if (pathname === '/api/dashboard/config/harvest-replies') {
      if (!deps.provider) {
        sendJson(res, 400, { ok: false, error: 'X data provider is not configured.' });
        return true;
      }
      const query = typeof body.query === 'string' && body.query.trim() ? body.query.trim() : undefined;
      const minLikes = Number(body.minLikes) || 15;
      const result = await harvestGoodXReplies({
        store,
        provider: deps.provider,
        query,
        minLikes,
        maxItems: 30,
      });
      sendJson(res, 200, { ok: true, ...result });
      return true;
    }

    if (pathname === '/api/dashboard/config/add-reply-example') {
      const replyText = String(body.replyText ?? '').trim();
      if (replyText.length < 10) {
        sendJson(res, 400, { ok: false, error: 'replyText must be at least 10 characters.' });
        return true;
      }
      const rec = store.upsertReplyStyleExample({
        authorHandle: String(body.authorHandle ?? 'curated_builder'),
        targetContext: String(body.targetContext ?? ''),
        replyText,
        likes: Number(body.likes) || 0,
        replies: Number(body.replies) || 0,
        patternTag: String(body.patternTag ?? 'x_native'),
        source: 'manual',
      });
      sendJson(res, 200, { ok: true, example: rec });
      return true;
    }

    if (pathname === '/api/dashboard/config/delete-reply-example') {
      const id = String(body.id ?? '').trim();
      if (!id) {
        sendJson(res, 400, { ok: false, error: 'id is required.' });
        return true;
      }
      const deleted = store.deleteReplyStyleExample(id);
      sendJson(res, 200, { ok: true, deleted });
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
      const postiz = deps.getPostizClient?.() ?? null;
      const mode: 'draft' | 'schedule' | 'browser_now' | 'browser_schedule' =
        body.mode === 'browser_now'
          ? 'browser_now'
          : body.mode === 'browser_schedule'
            ? 'browser_schedule'
            : body.mode === 'schedule'
              ? 'schedule'
              : 'draft';
      if (!postiz && mode === 'draft') {
        sendJson(res, 400, { ok: false, error: 'POSTIZ_API_KEY is not configured.' });
        return true;
      }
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

    if (pathname === '/api/dashboard/dispatch/delete') {
      const id = String(body.id ?? '').trim();
      if (!id) {
        sendJson(res, 400, { ok: false, error: 'Dispatch item id is required.' });
        return true;
      }
      const existing = store.getDispatchItem(id);
      if (!existing) {
        sendJson(res, 404, { ok: false, error: 'Dispatch item not found.' });
        return true;
      }
      if (existing.status === 'sent') {
        sendJson(res, 400, { ok: false, error: 'Cannot delete an already-sent item.' });
        return true;
      }
      const deleted = store.deleteDispatchItem(id);
      sendJson(res, 200, { ok: true, deleted, id });
      return true;
    }

    if (pathname === '/api/dashboard/dispatch/update-time') {
      const id = String(body.id ?? '').trim();
      if (!id) {
        sendJson(res, 400, { ok: false, error: 'Dispatch item id is required.' });
        return true;
      }
      let nextIso = '';
      if (typeof body.minutesFromNow === 'number' && Number.isFinite(body.minutesFromNow)) {
        const mins = Math.max(0, Math.min(10080, body.minutesFromNow));
        nextIso = new Date((deps.now?.() ?? new Date()).getTime() + Math.round(mins * 60_000)).toISOString();
      } else if (typeof body.scheduledSendAt === 'string' && body.scheduledSendAt.trim()) {
        const parsedMs = Date.parse(body.scheduledSendAt.trim());
        if (!Number.isFinite(parsedMs)) {
          sendJson(res, 400, { ok: false, error: 'Invalid scheduledSendAt timestamp.' });
          return true;
        }
        nextIso = new Date(parsedMs).toISOString();
      } else {
        sendJson(res, 400, { ok: false, error: 'Provide scheduledSendAt or minutesFromNow.' });
        return true;
      }

      const patch: { scheduledSendAt: string; replyText?: string } = { scheduledSendAt: nextIso };
      if (typeof body.replyText === 'string' && body.replyText.trim()) {
        patch.replyText = body.replyText.trim();
      }
      const updated = store.updateDispatchItem(id, patch);
      if (!updated) {
        sendJson(res, 404, { ok: false, error: 'Dispatch item not found.' });
        return true;
      }
      sendJson(res, 200, { ok: true, dispatchItem: updated });
      return true;
    }

    if (pathname === '/api/dashboard/dispatch/update-text') {
      const id = String(body.id ?? '').trim();
      const replyText = String(body.replyText ?? '').trim();
      if (!id || !replyText) {
        sendJson(res, 400, { ok: false, error: 'id and non-empty replyText are required.' });
        return true;
      }
      const existing = store.getDispatchItem(id);
      if (!existing) {
        sendJson(res, 404, { ok: false, error: 'Dispatch item not found.' });
        return true;
      }
      if (existing.status === 'sent') {
        sendJson(res, 400, { ok: false, error: 'Cannot edit reply text on an already-sent item.' });
        return true;
      }
      const updated = store.updateDispatchItem(id, { replyText });
      sendJson(res, 200, { ok: true, dispatchItem: updated });
      return true;
    }

    if (pathname === '/api/dashboard/dispatch/save-safety') {
      const numOrUndef = (v: unknown) => {
        if (v === undefined || v === null || v === '') return undefined;
        const n = Number(v);
        return Number.isFinite(n) ? n : undefined;
      };
      const safety = saveDispatchSafety(store, {
        activeHoursStart: numOrUndef(body.activeHoursStart),
        activeHoursEnd: numOrUndef(body.activeHoursEnd),
        timezoneOffsetMinutes: numOrUndef(body.timezoneOffsetMinutes),
        minJitterMinutes: numOrUndef(body.minJitterMinutes),
        maxJitterMinutes: numOrUndef(body.maxJitterMinutes),
        maxRepliesPerHour: numOrUndef(body.maxRepliesPerHour),
        maxRepliesPerDay: numOrUndef(body.maxRepliesPerDay),
        minSpacingMinutes: numOrUndef(body.minSpacingMinutes),
        activeSessionsPerDay: numOrUndef(body.activeSessionsPerDay),
      });
      sendJson(res, 200, { ok: true, safety });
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

    if (pathname === '/api/dashboard/optimizer/collect-metrics') {
      if (!deps.provider) {
        sendJson(res, 400, { ok: false, error: 'X data provider is not configured.' });
        return true;
      }
      const metricsRes = await collectPublishedMetricsTick({
        store,
        provider: deps.provider,
        now: deps.now?.() ?? new Date(),
      });
      sendJson(res, 200, { ok: true, ...metricsRes });
      return true;
    }

    if (pathname === '/api/dashboard/vectors/sync') {
      if (!deps.vectorStore) {
        sendJson(res, 400, { ok: false, error: 'PgVector database is not configured.' });
        return true;
      }
      const syncRes = await syncWorkspaceVectorsFromSqlite({
        store,
        vectorStore: deps.vectorStore,
      });
      sendJson(res, 200, { ok: true, ...syncRes });
      return true;
    }

    if (pathname === '/api/dashboard/github/save-settings') {
      if (typeof body.githubToken === 'string') {
        store.setSetting('github_token', body.githubToken.trim());
      }
      if (typeof body.webhookSecret === 'string') {
        store.setSetting('github_webhook_secret', body.webhookSecret.trim());
      }
      sendJson(res, 200, {
        ok: true,
        tokenConfigured: Boolean(resolveGitHubToken(store)),
        webhookSecretConfigured: Boolean(resolveGitHubWebhookSecret(store)),
      });
      return true;
    }

    if (pathname === '/api/dashboard/github/connect-repo') {
      const rawRepo = String(body.repo ?? '').trim();
      const { owner, repo } = parseGitHubRepoInput(rawRepo);
      const saved = store.upsertGitHubRepo({
        owner,
        repo,
        branch: typeof body.branch === 'string' && body.branch.trim() ? body.branch.trim() : 'main',
        projectName: typeof body.projectName === 'string' && body.projectName.trim() ? body.projectName.trim() : repo,
        projectUrl: typeof body.projectUrl === 'string' && body.projectUrl.trim() ? body.projectUrl.trim() : null,
        accountHandle: typeof body.accountHandle === 'string' && body.accountHandle.trim() ? body.accountHandle.trim() : 'samywalters',
        campaignId: typeof body.campaignId === 'string' && body.campaignId.trim() ? body.campaignId.trim() : null,
        minFilesChanged: Number(body.minFilesChanged) || 3,
        minLinesChanged: Number(body.minLinesChanged) || 80,
        minCommits: Number(body.minCommits) || 1,
        autoPushPostizDraft: Boolean(body.autoPushPostizDraft),
        enabled: body.enabled !== false,
      });
      sendJson(res, 200, { ok: true, repo: saved });
      return true;
    }

    if (pathname === '/api/dashboard/github/toggle-repo') {
      const id = String(body.id ?? '').trim();
      const existing = store.getGitHubRepoById(id);
      if (!existing) {
        sendJson(res, 404, { ok: false, error: 'GitHub repo not found.' });
        return true;
      }
      const updated = store.upsertGitHubRepo({
        owner: existing.owner,
        repo: existing.repo,
        enabled: Boolean(body.enabled),
      });
      sendJson(res, 200, { ok: true, repo: updated });
      return true;
    }

    if (pathname === '/api/dashboard/github/remove-repo') {
      const id = String(body.id ?? '').trim();
      if (!id) {
        sendJson(res, 400, { ok: false, error: 'id is required.' });
        return true;
      }
      const deleted = store.deleteGitHubRepo(id);
      sendJson(res, 200, { ok: true, deleted });
      return true;
    }

    if (pathname === '/api/dashboard/github/scan-now') {
      const repoId = typeof body.repoId === 'string' && body.repoId.trim() ? body.repoId.trim() : undefined;
      const result = await pollAllGitHubRepos({
        store,
        repoId,
        getPostizClient: deps.getPostizClient,
        getTelegramBot: deps.getTelegramBot,
        getGeminiApiKey: deps.getGeminiApiKey,
        geminiJson: deps.geminiJson,
      });
      sendJson(res, 200, { ok: true, ...result });
      return true;
    }

    if (pathname === '/api/dashboard/github/generate-post') {
      const eventId = String(body.eventId ?? '').trim();
      const ev = store.getGitHubPushEvent(eventId);
      if (!ev) {
        sendJson(res, 404, { ok: false, error: 'GitHub push event not found.' });
        return true;
      }
      const repo =
        (ev.repoId ? store.getGitHubRepoById(ev.repoId) : null) ??
        store.getGitHubRepoByFullName(ev.repoFullName) ?? {
          fullName: ev.repoFullName,
          projectName: ev.repoFullName.split('/')[1] ?? ev.repoFullName,
          projectUrl: null,
          branch: ev.branch,
        };
      const account =
        store.getAccountByHandle(ev.accountHandle) ?? store.listAccounts()[0]!;
      const steering = parseSteeringFromBody(body);
      const draft = await generateBuildInPublicPost({
        repo,
        push: {
          repoFullName: ev.repoFullName,
          branch: ev.branch,
          headSha: ev.headSha,
          compareUrl: ev.compareUrl,
          commitCount: ev.commitCount,
          filesChanged: ev.filesChanged,
          additions: ev.additions,
          deletions: ev.deletions,
          commitMessages: ev.commitMessages,
          changedFiles: ev.changedFiles,
        },
        account,
        store,
        steering,
        geminiApiKey: deps.getGeminiApiKey?.() ?? '',
        geminiJson: deps.geminiJson,
      });
      const steerRecorded = steering
        ? store.recordRegenerationSteer({
            socialAccountId: account.id,
            surface: 'github',
            targetId: ev.id,
            presets: steering.presets,
            customNote: steering.customNote,
            targetSnippet: `${repo.projectName}: ${ev.commitMessages[0] ?? ev.branch}`,
          })
        : null;
      const updated = store.updateGitHubPushEvent(ev.id, {
        generatedPostText: draft.text,
        isMajor: true,
        status: 'draft_ready',
      });
      sendJson(res, 200, { ok: true, event: updated, auditStatus: draft.auditStatus, steerRecorded });
      return true;
    }

    if (pathname === '/api/dashboard/github/update-event') {
      const eventId = String(body.eventId ?? '').trim();
      const ev = store.getGitHubPushEvent(eventId);
      if (!ev) {
        sendJson(res, 404, { ok: false, error: 'GitHub push event not found.' });
        return true;
      }
      const text = typeof body.generatedPostText === 'string' ? body.generatedPostText.trim() : ev.generatedPostText;
      const sendMode: 'draft' | 'schedule' | 'browser_now' | null =
        body.sendToPostiz === 'browser_now'
          ? 'browser_now'
          : body.sendToPostiz === 'schedule'
            ? 'schedule'
            : body.sendToPostiz === 'draft'
              ? 'draft'
              : null;

      if (sendMode) {
        if (!text) {
          sendJson(res, 400, { ok: false, error: 'Post text is empty.' });
          return true;
        }
        const audit = auditXDraft(text, 'standard');
        if (audit.status === 'FAIL') {
          sendJson(res, 400, { ok: false, error: `Post failed audit: ${audit.blockers.join('; ')}` });
          return true;
        }
        const postiz = deps.getPostizClient?.() ?? null;
        const acct = store.getAccountByHandle(ev.accountHandle);

        const tryVmPublish = async () => {
          const bRes = await publishPostViaBrowser({
            store,
            accountHandle: ev.accountHandle,
            text,
            dedupKey: `github:${ev.id}`,
          });
          if (!bRes.ok) {
            sendJson(res, 400, { ok: false, error: bRes.message });
            return true;
          }
          const marker = `browser:${bRes.postId || ev.id}`;
          const updated = store.updateGitHubPushEvent(ev.id, {
            generatedPostText: text,
            postizPostId: marker,
            status: 'posted',
          });
          sendJson(res, 200, { ok: true, event: updated, postizPostId: marker, via: 'vm_browser' });
          return true;
        };

        if (sendMode === 'browser_now') {
          return tryVmPublish();
        }

        const brSafety = getBrowserReplySafetyStatus(store, ev.accountHandle);
        const brSess = resolveStrictAccountBrowserSession(store, ev.accountHandle);
        const canFallbackVm = sendMode === 'schedule' && brSafety.fullyEnabled && !('error' in brSess);

        if (!postiz || !acct?.connectedIntegrationId) {
          if (canFallbackVm) return tryVmPublish();
          sendJson(res, 400, { ok: false, error: `Postiz integration not linked for @${ev.accountHandle}.` });
          return true;
        }
        try {
          const dateIso =
            (typeof body.scheduledAt === 'string' && body.scheduledAt.trim()) ||
            (sendMode === 'schedule'
              ? ((await postiz.findNextSlot(acct.connectedIntegrationId)) ?? new Date(Date.now() + 3_600_000).toISOString())
              : new Date(Date.now() + 86_400_000).toISOString());
          const created = await postiz.createXPost({
            integrationId: acct.connectedIntegrationId,
            content: text,
            type: sendMode,
            dateIso,
          });
          const updated = store.updateGitHubPushEvent(ev.id, {
            generatedPostText: text,
            postizPostId: created.postId || 'created',
            status: sendMode === 'schedule' ? 'scheduled' : 'draft_ready',
          });
          sendJson(res, 200, { ok: true, event: updated, postizPostId: created.postId, via: 'postiz' });
          return true;
        } catch (err) {
          if (canFallbackVm) return tryVmPublish();
          throw err;
        }
      }

      const status =
        body.status === 'draft_ready' ||
        body.status === 'scheduled' ||
        body.status === 'posted' ||
        body.status === 'ignored' ||
        body.status === 'skipped'
          ? body.status
          : ev.status;
      const updated = store.updateGitHubPushEvent(ev.id, {
        generatedPostText: text,
        status,
      });
      sendJson(res, 200, { ok: true, event: updated });
      return true;
    }

    if (pathname === '/api/dashboard/config/save-x-token') {
      const handle = cleanXHandle(String(body.handle ?? '')).toLowerCase();
      const token = typeof body.token === 'string' ? body.token.trim() : '';
      if (!handle) {
        sendJson(res, 400, { ok: false, error: 'handle is required.' });
        return true;
      }
      store.setSetting(`x_user_token_${handle}`, token);
      sendJson(res, 200, { ok: true, handle: `@${handle}`, configured: Boolean(token) });
      return true;
    }

    if (pathname === '/api/dashboard/watchlist/sync-likes') {
      const handle = cleanXHandle(String(body.handle ?? 'samywalters'));
      const minThreshold = Math.max(1, Number(body.minLikes ?? body.minThreshold) || 2);
      const mode = body.mode === 'x_api_likes' ? 'x_api_likes' : 'apify_engagements';
      if (mode === 'x_api_likes') {
        const resLikes = await syncWatchlistFromLikes({
          store,
          handle,
          minLikes: minThreshold,
        });
        sendJson(res, 200, { ok: true, ...resLikes });
        return true;
      }
      if (!deps.provider) {
        sendJson(res, 400, { ok: false, error: 'Apify provider is not configured.' });
        return true;
      }
      const resEng = await syncWatchlistFromEngagements({
        store,
        provider: deps.provider,
        handle,
        minInteractions: minThreshold,
      });
      sendJson(res, 200, { ok: true, ...resEng });
      return true;
    }

    if (pathname === '/api/dashboard/playbooks/upsert') {
      const name = String(body.name ?? '').trim();
      if (!name) {
        sendJson(res, 400, { ok: false, error: 'Playbook name is required.' });
        return true;
      }
      const splitList = (v: unknown, sep: RegExp): string[] | undefined => {
        if (Array.isArray(v)) return v.map((s) => String(s).trim()).filter(Boolean);
        if (typeof v === 'string') return v.split(sep).map((s) => s.trim()).filter(Boolean);
        return undefined;
      };
      const pb = store.upsertPlaybook({
        id: typeof body.id === 'string' && body.id.trim() ? body.id.trim() : undefined,
        slug: typeof body.slug === 'string' && body.slug.trim() ? body.slug.trim() : undefined,
        name,
        enabled: body.enabled !== false,
        description: typeof body.description === 'string' ? body.description : undefined,
        targetAccounts: splitList(body.targetAccounts, /[,\n]+/),
        mentionHandles: splitList(body.mentionHandles, /[,\n]+/),
        tagsKeywords: splitList(body.tagsKeywords, /[,\n]+/),
        communityWatchlist: splitList(body.communityWatchlist, /[,\n]+/),
        contentAngles: splitList(body.contentAngles, /\n+/),
        promptRules: typeof body.promptRules === 'string' ? body.promptRules : undefined,
        maxMentionsPerPost: typeof body.maxMentionsPerPost === 'number' ? body.maxMentionsPerPost : undefined,
        includeInReplies: typeof body.includeInReplies === 'boolean' ? body.includeInReplies : undefined,
        includeInGithub: typeof body.includeInGithub === 'boolean' ? body.includeInGithub : undefined,
      });
      sendJson(res, 200, { ok: true, playbook: pb });
      return true;
    }

    if (pathname === '/api/dashboard/playbooks/delete') {
      const id = String(body.id ?? '').trim();
      if (!id) {
        sendJson(res, 400, { ok: false, error: 'Playbook id is required.' });
        return true;
      }
      const deleted = store.deletePlaybook(id);
      sendJson(res, 200, { ok: true, deleted });
      return true;
    }

    if (pathname === '/api/dashboard/playbooks/sync-watchlist') {
      const id = String(body.id ?? '').trim();
      const result = syncPlaybookWatchlistToAccounts(store, id);
      sendJson(res, 200, { ok: true, ...result });
      return true;
    }

    if (pathname === '/api/dashboard/playbooks/generate-post') {
      const id = String(body.id ?? '').trim();
      const pb = store.getPlaybookById(id) ?? store.getPlaybookBySlug(id);
      if (!pb) {
        sendJson(res, 404, { ok: false, error: 'Playbook not found.' });
        return true;
      }
      const handle = cleanXHandle(String(body.handle ?? pb.targetAccounts[0] ?? 'samywalters'));
      const account = store.getAccountByHandle(handle) ?? store.listAccounts()[0]!;
      const topic = typeof body.topic === 'string' ? body.topic.trim() : undefined;
      const steering = parseSteeringFromBody(body);
      const options = await generatePlaybookPostOptions({
        store,
        playbook: pb,
        account,
        topic,
        steering,
        geminiApiKey: deps.getGeminiApiKey?.() ?? '',
        geminiJson: deps.geminiJson,
      });
      const steerRecorded = steering
        ? store.recordRegenerationSteer({
            socialAccountId: account.id,
            surface: 'playbook',
            targetId: pb.id,
            presets: steering.presets,
            customNote: steering.customNote,
            targetSnippet: `${pb.name}: ${topic || pb.contentAngles[0] || ''}`,
          })
        : null;
      sendJson(res, 200, {
        ok: true,
        playbook: pb.name,
        account: `@${account.handle}`,
        options,
        steerRecorded,
      });
      return true;
    }

    if (pathname === '/api/dashboard/playbooks/push-post') {
      const handle = cleanXHandle(String(body.handle ?? 'samywalters'));
      const text = String(body.text ?? '').trim();
      const mode: 'draft' | 'schedule' | 'campaign' | 'browser_now' =
        body.mode === 'browser_now'
          ? 'browser_now'
          : body.mode === 'schedule'
            ? 'schedule'
            : body.mode === 'campaign'
              ? 'campaign'
              : 'draft';
      if (!text) {
        sendJson(res, 400, { ok: false, error: 'Post text is required.' });
        return true;
      }
      const audit = auditXDraft(text, 'standard');
      if (audit.status === 'FAIL') {
        sendJson(res, 400, { ok: false, error: `Post failed audit: ${audit.blockers.join('; ')}` });
        return true;
      }
      if (mode === 'campaign') {
        const added = addCampaignPost(store, {
          campaignId: typeof body.campaignId === 'string' && body.campaignId.trim() ? body.campaignId.trim() : undefined,
          handle,
          title: String(body.title ?? 'Playbook post').trim() || 'Playbook post',
          content: text,
          contentPillar: 'founder_update',
          status: 'draft',
        });
        sendJson(res, 200, { ok: true, campaignPost: added.post });
        return true;
      }

      const tryPlaybookVmPublish = async () => {
        const bRes = await publishPostViaBrowser({
          store,
          accountHandle: handle,
          text,
        });
        if (!bRes.ok) {
          sendJson(res, 400, { ok: false, error: bRes.message });
          return true;
        }
        sendJson(res, 200, {
          ok: true,
          postizPostId: `browser:${bRes.postId || 'sent'}`,
          postUrl: bRes.postUrl ?? null,
          mode: 'browser_now',
          via: 'vm_browser',
        });
        return true;
      };

      if (mode === 'browser_now') {
        return tryPlaybookVmPublish();
      }

      const postiz = deps.getPostizClient?.() ?? null;
      const acct = store.getAccountByHandle(handle);
      const brSafety = getBrowserReplySafetyStatus(store, handle);
      const brSess = resolveStrictAccountBrowserSession(store, handle);
      const canFallbackVm = mode === 'schedule' && brSafety.fullyEnabled && !('error' in brSess);

      if (!postiz || !acct?.connectedIntegrationId) {
        if (canFallbackVm) return tryPlaybookVmPublish();
        sendJson(res, 400, { ok: false, error: `Postiz integration not linked for @${handle}.` });
        return true;
      }
      try {
        const dateIso =
          mode === 'schedule'
            ? ((await postiz.findNextSlot(acct.connectedIntegrationId)) ?? new Date(Date.now() + 3_600_000).toISOString())
            : new Date(Date.now() + 86_400_000).toISOString();
        const created = await postiz.createXPost({
          integrationId: acct.connectedIntegrationId,
          content: text,
          type: mode,
          dateIso,
        });
        sendJson(res, 200, { ok: true, postizPostId: created.postId, mode, via: 'postiz' });
        return true;
      } catch (err) {
        if (canFallbackVm) return tryPlaybookVmPublish();
        throw err;
      }
    }

    if (pathname === '/api/dashboard/learning/unmute-author') {
      const handle = cleanXHandle(String(body.handle ?? ''));
      if (!handle) {
        sendJson(res, 400, { ok: false, error: 'handle is required.' });
        return true;
      }
      const sig = store.setAuthorMuted(handle, false);
      sendJson(res, 200, { ok: true, authorSignal: sig });
      return true;
    }

    if (pathname === '/api/dashboard/corpus/ingest') {
      if (!deps.provider) {
        sendJson(res, 400, { ok: false, error: 'X data provider is not configured.' });
        return true;
      }
      const handle = cleanXHandle(String(body.handle ?? ''));
      if (!handle) {
        sendJson(res, 400, { ok: false, error: 'Valid handle is required.' });
        return true;
      }
      const corpusRole: AccountCorpusRole = body.corpusRole === 'reference' ? 'reference' : 'own';
      const maxPosts = Math.min(500, Math.max(15, Number(body.maxPosts) || 100));
      const backfillMode: BackfillMode =
        body.backfillMode === 'latest' || body.backfillMode === 'older' ? body.backfillMode : 'deep';
      const includeReplies = body.includeReplies !== false;
      const resIngest = await ingestAccountCorpus({
        store,
        provider: deps.provider,
        vectorStore: deps.vectorStore,
        handle,
        corpusRole,
        backfillMode,
        maxPosts,
        includeReplies,
      });
      sendJson(res, 200, { ok: true, ...resIngest });
      return true;
    }

    if (pathname === '/api/dashboard/browser/save-session') {
      const handle = cleanXHandle(String(body.handle ?? 'samywalters'));
      const status = saveXBrowserSession(store, handle, {
        authToken: typeof body.authToken === 'string' ? body.authToken : undefined,
        ct0: typeof body.ct0 === 'string' ? body.ct0 : undefined,
        cookiesJson: typeof body.cookiesJson === 'string' || Array.isArray(body.cookiesJson) ? body.cookiesJson : undefined,
      });
      sendJson(res, 200, { ok: true, status });
      return true;
    }

    if (pathname === '/api/dashboard/browser/verify-session') {
      const handle = cleanXHandle(String(body.handle ?? 'samywalters'));
      const verified = await verifyXBrowserSession(store, handle);
      sendJson(res, verified.ok ? 200 : 400, verified.ok ? verified : { ...verified, error: verified.message });
      return true;
    }

    if (pathname === '/api/dashboard/browser/login') {
      const handle = cleanXHandle(String(body.handle ?? 'samywalters'));
      const username = String(body.username ?? handle).trim();
      const password = String(body.password ?? '');
      if (!password) {
        sendJson(res, 400, { ok: false, error: 'password is required.' });
        return true;
      }
      const loginRes = await attemptXBrowserCredentialLogin({
        store,
        handle,
        username,
        password,
        emailOrPhone: typeof body.emailOrPhone === 'string' ? body.emailOrPhone : undefined,
      });
      sendJson(res, 200, loginRes);
      return true;
    }

    if (pathname === '/api/dashboard/outbound/purge-non-english') {
      const result = purgeNonAllowedLanguageConversations(store);
      sendJson(res, 200, { ok: true, ...result });
      return true;
    }

    if (pathname === '/api/dashboard/browser/ingest-corpus') {
      const handle = cleanXHandle(String(body.handle ?? 'samywalters'));
      if (!handle) {
        sendJson(res, 400, { ok: false, error: 'Valid handle is required.' });
        return true;
      }
      const maxPosts = Math.min(1000, Math.max(20, Number(body.maxPosts) || 500));
      const includeReplies = body.includeReplies !== false;
      const corpusRole: AccountCorpusRole = body.corpusRole === 'reference' ? 'reference' : 'own';
      const waitSync = body.wait === true;

      if (LATEST_BROWSER_HARVEST_JOB && LATEST_BROWSER_HARVEST_JOB.status === 'running') {
        sendJson(res, 200, { ok: true, alreadyRunning: true, job: LATEST_BROWSER_HARVEST_JOB });
        return true;
      }

      const job: BrowserHarvestJobState = {
        jobId: `brjob_${Date.now()}`,
        handle: `@${handle}`,
        status: 'running',
        stage: 'opening_profile',
        currentUrl: `https://x.com/${handle}`,
        scrollStep: 0,
        maxSteps: 80,
        maxPosts,
        capturedCount: 0,
        graphqlResponsesCaptured: 0,
        skippedRetweetsCount: 0,
        insertedCount: 0,
        updatedCount: 0,
        originalsCount: 0,
        repliesCount: 0,
        quotesCount: 0,
        vectorsIndexedCount: 0,
        startedAt: new Date().toISOString(),
        finishedAt: null,
        error: null,
        logs: [`[${new Date().toISOString().slice(11, 19)}] Starting VM Chromium harvest for @${handle} (target ${maxPosts})...`],
      };
      LATEST_BROWSER_HARVEST_JOB = job;

      const appendLog = (msg: string) => {
        job.logs.push(`[${new Date().toISOString().slice(11, 19)}] ${msg}`);
        if (job.logs.length > 25) job.logs.shift();
      };

      const runPromise = ingestAccountCorpusFromBrowser({
        store,
        handle,
        corpusRole,
        maxPosts,
        includeReplies,
        vectorStore: deps.vectorStore,
        onProgress: (p) => {
          job.stage = p.stage;
          job.currentUrl = p.currentUrl;
          job.scrollStep = p.scrollStep;
          job.maxSteps = p.maxSteps;
          job.capturedCount = p.capturedCount;
          job.graphqlResponsesCaptured = p.graphqlResponsesCaptured;
          job.skippedRetweetsCount = p.skippedRetweetsCount;
          appendLog(p.message);
        },
      })
        .then((result) => {
          job.status = 'done';
          job.stage = 'done';
          job.capturedCount = result.fetchedCount;
          job.graphqlResponsesCaptured = result.graphqlResponsesCaptured;
          job.skippedRetweetsCount = result.skippedRetweetsCount;
          job.insertedCount = result.insertedCount;
          job.updatedCount = result.updatedCount;
          job.originalsCount = result.originalsCount;
          job.repliesCount = result.repliesCount;
          job.quotesCount = result.quotesCount;
          job.vectorsIndexedCount = result.vectorsIndexedCount;
          job.finishedAt = new Date().toISOString();
          appendLog(
            `Complete: +${result.insertedCount} new (${result.updatedCount} refreshed) · ${result.originalsCount} orig / ${result.repliesCount} replies · ${result.vectorsIndexedCount} vectors indexed.`,
          );
          return result;
        })
        .catch((err) => {
          const msg = err instanceof Error ? err.message : String(err);
          job.status = 'error';
          job.stage = 'error';
          job.error = msg;
          job.finishedAt = new Date().toISOString();
          appendLog(`Error: ${msg}`);
          throw err;
        });

      if (!waitSync) {
        void runPromise.catch(() => {});
        sendJson(res, 200, { ok: true, started: true, job });
        return true;
      }

      const result = await runPromise;
      sendJson(res, 200, { ok: true, ...result, job });
      return true;
    }

    if (pathname === '/api/dashboard/voices/preview-rag') {
      const handle = cleanXHandle(String(body.handle ?? 'samywalters'));
      const queryText = String(body.queryText ?? 'smart wallets agents base portfolio automation').trim();
      const mode = body.mode === 'post' ? 'post' : 'reply';
      const sem = await buildSemanticVoiceCloningRagBlock({
        store,
        vectorStore: deps.vectorStore,
        accountHandle: handle,
        queryText,
        mode,
      });
      sendJson(res, 200, { ok: true, handle: `@${handle}`, ...sem });
      return true;
    }

    if (pathname === '/api/dashboard/corpus/check-overlap') {
      const handle = cleanXHandle(String(body.handle ?? 'samywalters'));
      const text = String(body.text ?? '').trim();
      if (!text) {
        sendJson(res, 400, { ok: false, error: 'text is required.' });
        return true;
      }
      const match = findRelevantHistoricalPosts(store, handle, text, {
        postType: 'any',
        limit: 5,
      });
      sendJson(res, 200, { ok: true, ...match });
      return true;
    }

    if (pathname === '/api/dashboard/gbrain/sync') {
      const result = await syncStoreToGbrain(store, {
        maxPeople: Number(body.maxPeople) || 25,
        maxPosts: Number(body.maxPosts) || 15,
      });
      const status = await getGbrainStatus(store);
      sendJson(res, 200, { ok: result.ok, result, status, error: result.error });
      return true;
    }

    if (pathname === '/api/dashboard/gbrain/query') {
      const question = String(body.question ?? '').trim();
      if (!question) {
        sendJson(res, 400, { ok: false, error: 'question is required.' });
        return true;
      }
      const limit = Number(body.limit) || 5;
      const result = await queryGbrainMemory(question, { limit });
      sendJson(res, 200, { ok: result.ok, question, hits: result.hits, error: result.error });
      return true;
    }

    if (pathname === '/api/dashboard/gbrain/upsert-doc') {
      const slug = String(body.slug ?? '').trim();
      const title = String(body.title ?? '').trim() || slug;
      const content = String(body.content ?? '').trim();
      const project = typeof body.project === 'string' ? body.project.trim() : undefined;
      const tags = Array.isArray(body.tags)
        ? body.tags.map((t) => String(t).trim()).filter(Boolean)
        : typeof body.tags === 'string'
          ? body.tags.split(/[,\s]+/).map((t) => t.trim()).filter(Boolean)
          : undefined;
      if (!slug || !content) {
        sendJson(res, 400, { ok: false, error: 'slug and content are required.' });
        return true;
      }
      const result = await upsertGbrainDoc({
        slug,
        title,
        content,
        project,
        tags,
        embed: body.embed !== false,
      });
      const status = await getGbrainStatus(store);
      sendJson(res, result.ok ? 200 : 400, { ok: result.ok, result, status, error: result.error });
      return true;
    }

    if (pathname === '/api/dashboard/dispatch/toggle-autopilot') {
      const enabled = body.enabled === true;
      setAutoDispatchEnabled(store, enabled);
      const scheduler = deps.getScheduler?.() ?? null;
      if (scheduler?.setAutoDispatchEnabled) {
        await scheduler.setAutoDispatchEnabled(enabled);
      }
      sendJson(res, 200, { ok: true, enabled });
      return true;
    }

    if (pathname === '/api/dashboard/scheduler/run') {
      const jobName = String(body.jobName ?? '').trim() as WorkflowJobName;
      const VALID_JOBS = new Set<WorkflowJobName>([
        'inbound_scan',
        'outbound_discover',
        'github_poll',
        'metrics_and_vectors',
        'dispatch_tick',
        'weekly_tuning_digest',
      ]);
      if (!VALID_JOBS.has(jobName)) {
        sendJson(res, 400, { ok: false, error: 'Valid jobName is required.' });
        return true;
      }
      if (jobName === 'dispatch_tick' && !isAutoDispatchEnabled(store)) {
        sendJson(res, 403, { ok: false, error: 'Auto-Dispatch is disabled (Copilot-only guard).' });
        return true;
      }
      const scheduler = deps.getScheduler?.() ?? null;
      if (!scheduler?.runJobNow) {
        sendJson(res, 400, { ok: false, error: 'Background scheduler is not running in this server instance.' });
        return true;
      }
      const accountHandle =
        typeof body.accountHandle === 'string' && body.accountHandle.trim()
          ? cleanXHandle(body.accountHandle)
          : undefined;
      const result = await scheduler.runJobNow(jobName, {
        accountHandle,
        extra: typeof body.sendTelegram === 'boolean' ? { sendTelegram: body.sendTelegram } : undefined,
      });
      sendJson(res, 200, { ...result });
      return true;
    }

    if (pathname === '/api/dashboard/scheduler/dlq/retry') {
      const dlqJobId = String(body.dlqJobId ?? '').trim();
      if (!dlqJobId) {
        sendJson(res, 400, { ok: false, error: 'dlqJobId is required.' });
        return true;
      }
      const scheduler = deps.getScheduler?.() ?? null;
      if (!scheduler?.retryDlqJob) {
        sendJson(res, 400, { ok: false, error: 'DLQ retry requires active BullMQ scheduler.' });
        return true;
      }
      const result = await scheduler.retryDlqJob(dlqJobId);
      sendJson(res, result.ok ? 200 : 404, result);
      return true;
    }

    if (pathname === '/api/dashboard/scheduler/dlq/clear') {
      const scheduler = deps.getScheduler?.() ?? null;
      if (!scheduler?.clearDlq) {
        sendJson(res, 400, { ok: false, error: 'DLQ clear requires active BullMQ scheduler.' });
        return true;
      }
      const cleared = await scheduler.clearDlq();
      sendJson(res, 200, { ok: true, cleared });
      return true;
    }

    if (pathname === '/api/dashboard/scheduler/digest') {
      const sendTelegram = body.sendTelegram === true;
      const handle = typeof body.handle === 'string' && body.handle.trim() ? cleanXHandle(body.handle) : undefined;
      const windowDays = typeof body.windowDays === 'number' ? body.windowDays : 7;
      if (sendTelegram) {
        const resDigest = await sendWeeklySelfTuningDigest({
          store,
          bot: deps.getTelegramBot?.() ?? null,
          sendTelegram: true,
          handle,
          windowDays,
          now: deps.now?.() ?? new Date(),
        });
        sendJson(res, 200, { ok: true, ...resDigest });
        return true;
      }
      const digest = buildWeeklySelfTuningDigest(store, {
        handle,
        windowDays,
        now: deps.now?.() ?? new Date(),
      });
      sendJson(res, 200, { ok: true, digest, telegramSent: false });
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
