import type { callGeminiJson } from '../draft.js';
import {
  DLQ_QUEUE_NAME,
  WORKFLOW_QUEUE_NAME,
  startBullMqEngine,
  type BullMqEngineHandle,
  type SchedulerRunRecord,
  type SchedulerTelemetrySnapshot,
  type WorkflowJobName,
  type WorkflowJobPayload,
} from './bullmq-scheduler.js';
import type { GrowthStore } from './db.js';
import { LAST_WEEKLY_DIGEST_AT_KEY, sendWeeklySelfTuningDigest } from './digest.js';
import { processDueBrowserCampaignPosts } from './campaign.js';
import { isAutoDispatchEnabled, processDueDispatches, type DirectReplySender } from './dispatcher.js';
import { discoverOutboundOpportunities, scanInboundInteractions } from './engagement.js';
import { pollAllGitHubRepos } from './github.js';
import { collectPublishedMetricsTick } from './optimizer.js';
import type { PostizClient } from './postiz.js';
import type { XDataProvider } from './provider.js';
import type { GrowthTelegramBot } from './telegram-bot.js';
import { syncStoreToGbrain } from './gbrain.js';
import { syncWorkspaceVectorsFromSqlite, type PgVectorStore } from './vectors.js';
import { resolveVertexConfig } from './vertex.js';

export type { SchedulerRunRecord, SchedulerTelemetrySnapshot, WorkflowJobName } from './bullmq-scheduler.js';

const RECENT_RUNS_SETTING_KEY = 'scheduler_recent_runs';

export interface GrowthSchedulerDeps {
  store: GrowthStore;
  provider: XDataProvider;
  getPostizClient?: () => PostizClient | null;
  getTelegramBot: () => GrowthTelegramBot | null;
  getGeminiApiKey: () => string;
  vectorStore?: PgVectorStore | null;
  directReplySender?: DirectReplySender | null;
  geminiJson?: typeof callGeminiJson;
  now?: () => Date;
}

export interface GrowthSchedulerConfig {
  inboundIntervalMinutes: number;
  outboundIntervalHours: number;
  metricsIntervalHours?: number;
  dispatchIntervalSeconds?: number;
  outboundAccountHandle?: string;
  outboundMaxOpenQueue?: number;
  outboundTargetAddCount?: number;
  redisUrl?: string;
  workspaceId?: string;
  weeklyDigestCron?: string;
}

export interface GrowthSchedulerHandle {
  mode: 'bullmq' | 'interval';
  stop: () => Promise<void> | void;
  runInboundNow: () => Promise<{ scanned: boolean; alertsSent: number; actionable: number; filteredOut: number }>;
  runOutboundNow: () => Promise<{ scanned: boolean; alertsSent: number; added: number; queueTotalPending: number }>;
  runJobNow?: (
    jobName: WorkflowJobName,
    extra?: { accountHandle?: string; extra?: Record<string, unknown> },
  ) => Promise<{ ok: boolean; jobId: string; queued: boolean; mode: 'bullmq' | 'interval'; summary?: string }>;
  setAutoDispatchEnabled?: (enabled: boolean) => Promise<void> | void;
  getTelemetry?: () => Promise<SchedulerTelemetrySnapshot>;
  retryDlqJob?: (dlqJobId: string) => Promise<{ ok: boolean; requeuedJobId?: string; error?: string }>;
  clearDlq?: () => Promise<number>;
}

export async function runInboundSchedulerTick(
  deps: GrowthSchedulerDeps,
): Promise<{ scanned: boolean; alertsSent: number; actionable: number; filteredOut: number }> {
  const res = await scanInboundInteractions({
    store: deps.store,
    provider: deps.provider,
    useGemini: Boolean(deps.getGeminiApiKey().trim()),
    geminiApiKey: deps.getGeminiApiKey(),
    geminiJson: deps.geminiJson,
    now: deps.now?.() ?? new Date(),
  });

  let alertsSent = 0;
  const bot = deps.getTelegramBot();
  if (bot && !deps.store.isNotificationsPaused()) {
    for (const item of res.items.filter((i) => i.priority === 'high' && i.status !== 'skipped')) {
      const sent = await bot.sendConversationAlert(item, 'inbound_alert');
      if (sent.sent) alertsSent += 1;
    }
  }

  return {
    scanned: true,
    alertsSent,
    actionable: res.actionableCount,
    filteredOut: res.filteredOutCount,
  };
}

export async function runOutboundSchedulerTick(
  deps: GrowthSchedulerDeps,
  options?: { accountHandle?: string; maxOpenQueue?: number; targetAddCount?: number },
): Promise<{ scanned: boolean; alertsSent: number; added: number; queueTotalPending: number }> {
  const now = deps.now?.() ?? new Date();
  deps.store.archiveExpiredOutboundConversations(24, now);
  const maxOpen = options?.maxOpenQueue ?? 80;
  const currentOpen = deps.store.listConversations({
    conversationType: 'outbound',
    status: ['new', 'saved', 'remind_later'],
    excludeArchived: true,
    limit: 200,
  }).length;

  if (currentOpen >= maxOpen) {
    return { scanned: false, alertsSent: 0, added: 0, queueTotalPending: currentOpen };
  }

  const res = await discoverOutboundOpportunities({
    store: deps.store,
    provider: deps.provider,
    accountHandle: options?.accountHandle ?? 'samywalters',
    targetAddCount: options?.targetAddCount ?? 8,
    useGemini: Boolean(deps.getGeminiApiKey().trim()),
    geminiApiKey: deps.getGeminiApiKey(),
    geminiJson: deps.geminiJson,
    now,
  });

  let alertsSent = 0;
  const bot = deps.getTelegramBot();
  if (bot && !deps.store.isNotificationsPaused()) {
    // Only push top 2 high-signal opportunities per run so Telegram stays low-noise
    for (const item of res.added.filter((i) => i.relevanceScore >= 72).slice(0, 2)) {
      const sent = await bot.sendConversationAlert(item, 'outbound_opportunity');
      if (sent.sent) alertsSent += 1;
    }
  }

  return {
    scanned: true,
    alertsSent,
    added: res.insertedCount,
    queueTotalPending: res.queueTotalPending,
  };
}

function loadRecentRuns(store: GrowthStore): SchedulerRunRecord[] {
  const raw = store.getSetting(RECENT_RUNS_SETTING_KEY);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as SchedulerRunRecord[]).slice(0, 25) : [];
  } catch {
    return [];
  }
}

function persistRecentRun(store: GrowthStore, runs: SchedulerRunRecord[], next: SchedulerRunRecord): void {
  runs.unshift(next);
  if (runs.length > 25) runs.length = 25;
  try {
    store.setSetting(RECENT_RUNS_SETTING_KEY, JSON.stringify(runs.slice(0, 15)));
  } catch {
    // Non-fatal persistence safeguard
  }
}

export async function executeWorkflowJob(
  deps: GrowthSchedulerDeps,
  config: GrowthSchedulerConfig,
  jobName: WorkflowJobName,
  payload?: Partial<WorkflowJobPayload>,
): Promise<{ summary: string; data: unknown }> {
  if (jobName === 'inbound_scan') {
    const r = await runInboundSchedulerTick(deps);
    const summary = `actionable=${r.actionable} filteredOut=${r.filteredOut} alerts=${r.alertsSent}`;
    console.error(`[x-growth-scheduler] inbound_scan: ${summary}`);
    return { summary, data: r };
  }

  if (jobName === 'outbound_discover') {
    const r = await runOutboundSchedulerTick(deps, {
      accountHandle: payload?.accountHandle ?? config.outboundAccountHandle,
      maxOpenQueue: config.outboundMaxOpenQueue,
      targetAddCount: config.outboundTargetAddCount,
    });
    const summary = `scanned=${r.scanned} added=${r.added} open=${r.queueTotalPending} alerts=${r.alertsSent}`;
    console.error(`[x-growth-scheduler] outbound_discover: ${summary}`);
    return { summary, data: r };
  }

  if (jobName === 'github_poll') {
    if (deps.store.listGitHubRepos(true).length === 0) {
      return { summary: 'no enabled repos', data: { checkedRepos: 0, newPushes: 0, generatedPosts: 0 } };
    }
    const r = await pollAllGitHubRepos({
      store: deps.store,
      getPostizClient: deps.getPostizClient,
      getTelegramBot: deps.getTelegramBot,
      getGeminiApiKey: deps.getGeminiApiKey,
      geminiJson: deps.geminiJson,
    });
    const summary = `repos=${r.checkedRepos} newPushes=${r.newPushes} drafts=${r.generatedPosts}`;
    if (r.newPushes > 0 || r.generatedPosts > 0) {
      console.error(`[x-growth-github] ${summary}`);
    }
    return { summary, data: r };
  }

  if (jobName === 'metrics_and_vectors') {
    const mr = await collectPublishedMetricsTick({
      store: deps.store,
      provider: deps.provider,
      now: deps.now?.() ?? new Date(),
    });
    let vecSynced = 0;
    if (deps.vectorStore && resolveVertexConfig().enabled) {
      const vr = await syncWorkspaceVectorsFromSqlite({
        store: deps.store,
        vectorStore: deps.vectorStore,
      });
      vecSynced = vr.syncedPosts + vr.syncedSkips;
    }
    let gbrainSynced = 0;
    if (process.env.GBRAIN_ENABLED !== '0') {
      const gb = await syncStoreToGbrain(deps.store).catch(() => null);
      if (gb?.ok) {
        gbrainSynced = gb.peopleSynced + gb.projectsSynced + gb.postsSynced + gb.steeringPagesSynced;
      }
    }
    const summary = `refreshed=${mr.postsRefreshed} feedback=${mr.feedbackRecorded} vectors=${vecSynced} gbrain=${gbrainSynced}`;
    if (mr.postsRefreshed > 0 || mr.feedbackRecorded > 0 || vecSynced > 0 || gbrainSynced > 0) {
      console.error(`[x-growth-metrics] ${summary}`);
    }
    return { summary, data: { ...mr, vecSynced, gbrainSynced } };
  }

  if (jobName === 'dispatch_tick') {
    // Strictly enforced Copilot boundary: never auto-publish if Auto-Dispatch is disabled
    if (!isAutoDispatchEnabled(deps.store)) {
      return { summary: 'skipped (Copilot-only: Auto-Pilot is OFF)', data: { skipped: 'copilot_only' } };
    }
    const tickNow = deps.now?.() ?? new Date();
    const r = await processDueDispatches({
      store: deps.store,
      getPostizClient: deps.getPostizClient ?? (() => null),
      directReplySender: deps.directReplySender,
      now: tickNow,
    });
    const bp = await processDueBrowserCampaignPosts({
      store: deps.store,
      now: tickNow,
    });
    const summary = `sent=${r.sent.length} deferred=${r.deferred.length} manual=${r.manualFallback.length} failed=${r.failed.length} browserPosts=${bp.published.length}`;
    if (r.sent.length > 0 || r.failed.length > 0 || r.manualFallback.length > 0 || bp.published.length > 0 || bp.failed.length > 0) {
      console.error(`[x-growth-dispatcher] ${summary}`);
    }
    return { summary, data: { ...r, browserPosts: bp } };
  }

  if (jobName === 'weekly_tuning_digest') {
    const sendTelegram =
      typeof payload?.extra?.sendTelegram === 'boolean' ? payload.extra.sendTelegram : true;
    const res = await sendWeeklySelfTuningDigest({
      store: deps.store,
      bot: deps.getTelegramBot(),
      sendTelegram,
      handle: payload?.accountHandle,
      now: deps.now?.() ?? new Date(),
    });
    const summary = `decisions=${res.digest.activity.decisionsInWindow} approval=${res.digest.autonomy.approvalRatePct}% telegram=${res.telegramSent ? 'sent' : (res.skippedReason ?? 'no')}`;
    console.error(`[x-growth-digest] ${summary}`);
    return { summary, data: { telegramSent: res.telegramSent, messageId: res.messageId, generatedAt: res.digest.generatedAt } };
  }

  throw new Error(`Unknown workflow job: ${String(jobName)}`);
}

/**
 * Starts lightweight in-container background intervals (used when REDIS_URL is absent or as fallback).
 * Strictly human-in-the-loop by default; exposes the same telemetry & runJobNow surface as BullMQ.
 */
export function startGrowthScheduler(
  deps: GrowthSchedulerDeps,
  config: GrowthSchedulerConfig,
): GrowthSchedulerHandle {
  const timers: NodeJS.Timeout[] = [];
  const runs = loadRecentRuns(deps.store);
  const workspaceId = config.workspaceId?.trim() || 'default';
  const weeklyDigestCron = config.weeklyDigestCron?.trim() || process.env.WEEKLY_TUNING_CRON?.trim() || '0 9 * * 0';
  const runningJobs = new Set<WorkflowJobName>();

  const runTracked = async (
    jobName: WorkflowJobName,
    triggeredBy: 'interval' | 'manual',
    extra?: { accountHandle?: string; extra?: Record<string, unknown> },
  ) => {
    if (runningJobs.has(jobName)) {
      return { ok: false, skipped: true, summary: `${jobName} already running`, data: null };
    }
    runningJobs.add(jobName);
    const startedAt = new Date();
    try {
      const res = await executeWorkflowJob(deps, config, jobName, {
        workspaceId,
        accountHandle: extra?.accountHandle,
        triggeredBy: triggeredBy === 'manual' ? 'manual' : 'scheduler',
        extra: extra?.extra,
      });
      const finishedAt = new Date();
      persistRecentRun(deps.store, runs, {
        jobName,
        jobId: `interval_${jobName}_${startedAt.getTime()}`,
        triggeredBy,
        status: 'completed',
        startedAt: startedAt.toISOString(),
        finishedAt: finishedAt.toISOString(),
        durationMs: finishedAt.getTime() - startedAt.getTime(),
        summary: res.summary,
      });
      return { ok: true, skipped: false, summary: res.summary, data: res.data };
    } catch (err) {
      const finishedAt = new Date();
      const msg = err instanceof Error ? err.message : String(err);
      persistRecentRun(deps.store, runs, {
        jobName,
        jobId: `interval_${jobName}_${startedAt.getTime()}`,
        triggeredBy,
        status: 'failed',
        startedAt: startedAt.toISOString(),
        finishedAt: finishedAt.toISOString(),
        durationMs: finishedAt.getTime() - startedAt.getTime(),
        summary: msg,
      });
      console.error(`[x-growth-scheduler] ${jobName} error:`, msg);
      return { ok: false, skipped: false, summary: msg, data: null };
    } finally {
      runningJobs.delete(jobName);
    }
  };

  const runInboundNow = async () => {
    const r = await runTracked('inbound_scan', 'manual');
    const data = r.data as { scanned?: boolean; alertsSent?: number; actionable?: number; filteredOut?: number } | null;
    return {
      scanned: Boolean(data?.scanned),
      alertsSent: data?.alertsSent ?? 0,
      actionable: data?.actionable ?? 0,
      filteredOut: data?.filteredOut ?? 0,
    };
  };

  const runOutboundNow = async () => {
    const r = await runTracked('outbound_discover', 'manual');
    const data = r.data as { scanned?: boolean; alertsSent?: number; added?: number; queueTotalPending?: number } | null;
    return {
      scanned: Boolean(data?.scanned),
      alertsSent: data?.alertsSent ?? 0,
      added: data?.added ?? 0,
      queueTotalPending: data?.queueTotalPending ?? 0,
    };
  };

  if (config.inboundIntervalMinutes > 0) {
    const ms = Math.max(5, config.inboundIntervalMinutes) * 60_000;
    const t = setInterval(() => {
      void runTracked('inbound_scan', 'interval');
      void runTracked('github_poll', 'interval');
    }, ms);
    t.unref();
    timers.push(t);
    console.error(
      `[x-growth-scheduler] inbound monitor (+ GitHub repo poll) scheduled every ${Math.max(5, config.inboundIntervalMinutes)}m`,
    );
  }

  if (config.outboundIntervalHours > 0) {
    const ms = Math.max(1, config.outboundIntervalHours) * 3_600_000;
    const t = setInterval(() => {
      void runTracked('outbound_discover', 'interval');
    }, ms);
    t.unref();
    timers.push(t);
    console.error(
      `[x-growth-scheduler] outbound discovery scheduled every ${Math.max(1, config.outboundIntervalHours)}h`,
    );
  }

  let dispatchTimer: NodeJS.Timeout | null = null;
  const syncIntervalDispatchTimer = (enabled: boolean) => {
    if (dispatchTimer) {
      clearInterval(dispatchTimer);
      dispatchTimer = null;
    }
    const sec = Math.max(15, config.dispatchIntervalSeconds ?? 60);
    if (enabled) {
      dispatchTimer = setInterval(() => {
        void runTracked('dispatch_tick', 'interval');
      }, sec * 1_000);
      dispatchTimer.unref();
      console.error(`[x-growth-dispatcher] approved dispatch queue polling every ${sec}s`);
    }
  };
  if (isAutoDispatchEnabled(deps.store)) {
    syncIntervalDispatchTimer(true);
  }

  const metricsHours = config.metricsIntervalHours ?? (Number(process.env.METRICS_COLLECT_INTERVAL_HOURS ?? 6) || 6);
  if (metricsHours > 0) {
    const mt = setInterval(() => {
      void runTracked('metrics_and_vectors', 'interval');
    }, Math.max(1, metricsHours) * 3_600_000);
    mt.unref();
    timers.push(mt);
    console.error(`[x-growth-metrics] 48h Phoenix collector + vector sync scheduled every ${Math.max(1, metricsHours)}h`);
  }

  return {
    mode: 'interval',
    stop: () => {
      for (const t of timers) clearInterval(t);
      timers.length = 0;
      if (dispatchTimer) {
        clearInterval(dispatchTimer);
        dispatchTimer = null;
      }
    },
    setAutoDispatchEnabled: (enabled: boolean) => {
      syncIntervalDispatchTimer(enabled);
    },
    runInboundNow,
    runOutboundNow,
    runJobNow: async (jobName, extra) => {
      const r = await runTracked(jobName, 'manual', extra);
      return {
        ok: r.ok,
        jobId: `interval_${jobName}_${Date.now()}`,
        queued: false,
        mode: 'interval',
        summary: r.summary,
      };
    },
    getTelemetry: async () => ({
      mode: 'interval',
      workspaceId,
      redisConfigured: Boolean((config.redisUrl ?? process.env.REDIS_URL)?.trim()),
      redisConnected: false,
      queueName: WORKFLOW_QUEUE_NAME,
      dlqName: DLQ_QUEUE_NAME,
      autoDispatchEnabled: isAutoDispatchEnabled(deps.store),
      weeklyDigestCron,
      lastWeeklyDigestAt: deps.store.getSetting(LAST_WEEKLY_DIGEST_AT_KEY),
      counts: {
        waiting: 0,
        active: runningJobs.size,
        delayed: 0,
        completed: runs.filter((r) => r.status === 'completed').length,
        failed: runs.filter((r) => r.status === 'failed').length,
        dlq: 0,
      },
      repeatableJobs: [
        ...(config.inboundIntervalMinutes > 0
          ? [
              {
                key: 'inbound_scan',
                name: 'inbound_scan',
                pattern: null,
                everyMs: Math.max(5, config.inboundIntervalMinutes) * 60_000,
                nextRunAt: null,
              },
              {
                key: 'github_poll',
                name: 'github_poll',
                pattern: null,
                everyMs: Math.max(5, config.inboundIntervalMinutes) * 60_000,
                nextRunAt: null,
              },
            ]
          : []),
        ...(config.outboundIntervalHours > 0
          ? [
              {
                key: 'outbound_discover',
                name: 'outbound_discover',
                pattern: null,
                everyMs: Math.max(1, config.outboundIntervalHours) * 3_600_000,
                nextRunAt: null,
              },
            ]
          : []),
        ...(metricsHours > 0
          ? [
              {
                key: 'metrics_and_vectors',
                name: 'metrics_and_vectors',
                pattern: null,
                everyMs: Math.max(1, metricsHours) * 3_600_000,
                nextRunAt: null,
              },
            ]
          : []),
      ],
      recentRuns: [...runs],
      dlqJobs: [],
    }),
    retryDlqJob: async () => ({ ok: false, error: 'DLQ requires Redis/BullMQ mode.' }),
    clearDlq: async () => 0,
  };
}

/**
 * Starts the Phase 4 Redis-backed BullMQ workflow scheduler when REDIS_URL is configured
 * and reachable, or falls back transparently to in-process intervals.
 * Preserves Level 1 Copilot mode (X_AUTO_DISPATCH_APPROVED must stay explicit before auto-dispatch).
 */
export async function startGrowthSchedulerWithRedis(
  deps: GrowthSchedulerDeps,
  config: GrowthSchedulerConfig,
): Promise<GrowthSchedulerHandle> {
  const redisUrl = (config.redisUrl ?? process.env.REDIS_URL)?.trim() ?? '';
  const workspaceId = config.workspaceId?.trim() || 'default';
  const metricsHours = config.metricsIntervalHours ?? (Number(process.env.METRICS_COLLECT_INTERVAL_HOURS ?? 6) || 6);
  const autoDispatch = isAutoDispatchEnabled(deps.store);
  const dispatchSec = config.dispatchIntervalSeconds ?? 60;
  const weeklyDigestCron = config.weeklyDigestCron?.trim() || process.env.WEEKLY_TUNING_CRON?.trim() || '0 9 * * 0';

  if (!redisUrl) {
    console.error('[x-growth-scheduler] REDIS_URL not set; running in-process interval scheduler.');
    return startGrowthScheduler(deps, config);
  }

  const runs = loadRecentRuns(deps.store);
  let engine: BullMqEngineHandle | null = null;
  try {
    engine = await startBullMqEngine(
      {
        redisUrl,
        workspaceId,
        inboundIntervalMinutes: config.inboundIntervalMinutes,
        outboundIntervalHours: config.outboundIntervalHours,
        metricsIntervalHours: metricsHours,
        dispatchIntervalSeconds: dispatchSec,
        autoDispatchEnabled: autoDispatch,
        weeklyDigestCron,
        outboundAccountHandle: config.outboundAccountHandle ?? 'samywalters',
      },
      {
        executeJob: (jobName, payload) => executeWorkflowJob(deps, config, jobName, payload),
        getLastWeeklyDigestAt: () => deps.store.getSetting(LAST_WEEKLY_DIGEST_AT_KEY),
        getRecentRuns: () => [...runs],
        isAutoDispatchEnabled: () => isAutoDispatchEnabled(deps.store),
        onRecordRun: (run) => persistRecentRun(deps.store, runs, run),
        onPermanentFailure: async (entry) => {
          const bot = deps.getTelegramBot();
          if (!bot || deps.store.isNotificationsPaused()) return;
          await bot.sendMessage(
            `<b>Workflow Dead-Letter Alert</b>\n` +
              `• Job: <code>${entry.jobName}</code> (${entry.attemptsMade} tries failed)\n` +
              `• Reason: ${entry.failedReason.slice(0, 200)}\n` +
              `Open Learning &amp; Autonomy → BullMQ Queues to retry.`,
          );
        },
      },
    );

    return {
      mode: 'bullmq',
      stop: async () => {
        await engine?.stop();
      },
      runInboundNow: async () => {
        const res = await executeWorkflowJob(deps, config, 'inbound_scan', { triggeredBy: 'manual', workspaceId });
        return res.data as { scanned: boolean; alertsSent: number; actionable: number; filteredOut: number };
      },
      runOutboundNow: async () => {
        const res = await executeWorkflowJob(deps, config, 'outbound_discover', { triggeredBy: 'manual', workspaceId });
        return res.data as { scanned: boolean; alertsSent: number; added: number; queueTotalPending: number };
      },
      runJobNow: async (jobName, extra) => {
        const res = await engine!.enqueueNow(jobName, {
          accountHandle: extra?.accountHandle,
          triggeredBy: 'manual',
          extra: extra?.extra,
        });
        return { ...res, mode: 'bullmq' };
      },
      setAutoDispatchEnabled: (enabled) => engine!.setAutoDispatchEnabled(enabled),
      getTelemetry: () => engine!.getTelemetry(),
      retryDlqJob: (dlqJobId) => engine!.retryDlqJob(dlqJobId),
      clearDlq: () => engine!.clearDlq(),
    };
  } catch (err) {
    console.error(
      `[x-growth-bullmq] failed to connect to Redis (${err instanceof Error ? err.message : String(err)}); falling back to interval scheduler.`,
    );
    return startGrowthScheduler(deps, config);
  }
}
