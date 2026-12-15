import type { callGeminiJson } from '../draft.js';
import type { GrowthStore } from './db.js';
import { isAutoDispatchEnabled, processDueDispatches, type DirectReplySender } from './dispatcher.js';
import { discoverOutboundOpportunities, scanInboundInteractions } from './engagement.js';
import { pollAllGitHubRepos } from './github.js';
import { collectPublishedMetricsTick } from './optimizer.js';
import type { PostizClient } from './postiz.js';
import type { XDataProvider } from './provider.js';
import type { GrowthTelegramBot } from './telegram-bot.js';
import { syncWorkspaceVectorsFromSqlite, type PgVectorStore } from './vectors.js';
import { resolveVertexConfig } from './vertex.js';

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
}

export interface GrowthSchedulerHandle {
  stop: () => void;
  runInboundNow: () => Promise<{ scanned: boolean; alertsSent: number; actionable: number; filteredOut: number }>;
  runOutboundNow: () => Promise<{ scanned: boolean; alertsSent: number; added: number; queueTotalPending: number }>;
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
  const maxOpen = options?.maxOpenQueue ?? 80;
  const currentOpen = deps.store.listConversations({
    conversationType: 'outbound',
    status: ['new', 'saved', 'remind_later'],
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
    now: deps.now?.() ?? new Date(),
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

/**
 * Starts lightweight in-container background intervals replacing Trigger.dev crons.
 * Strictly human-in-the-loop: prepares suggestions and alerts Telegram for manual approval,
 * never auto-publishes replies. Respects `/pause` and `/resume`.
 */
export function startGrowthScheduler(
  deps: GrowthSchedulerDeps,
  config: GrowthSchedulerConfig,
): GrowthSchedulerHandle {
  const timers: NodeJS.Timeout[] = [];
  let inboundRunning = false;
  let outboundRunning = false;

  const runInboundNow = async () => {
    if (inboundRunning) {
      return { scanned: false, alertsSent: 0, actionable: 0, filteredOut: 0 };
    }
    inboundRunning = true;
    try {
      const r = await runInboundSchedulerTick(deps);
      console.error(
        `[x-growth-scheduler] inbound tick: actionable=${r.actionable} filteredOut=${r.filteredOut} telegramAlerts=${r.alertsSent}`,
      );
      return r;
    } catch (err) {
      console.error(
        '[x-growth-scheduler] inbound tick error:',
        err instanceof Error ? err.message : String(err),
      );
      return { scanned: false, alertsSent: 0, actionable: 0, filteredOut: 0 };
    } finally {
      inboundRunning = false;
    }
  };

  const runOutboundNow = async () => {
    if (outboundRunning) {
      return { scanned: false, alertsSent: 0, added: 0, queueTotalPending: 0 };
    }
    outboundRunning = true;
    try {
      const r = await runOutboundSchedulerTick(deps, {
        accountHandle: config.outboundAccountHandle,
        maxOpenQueue: config.outboundMaxOpenQueue,
        targetAddCount: config.outboundTargetAddCount,
      });
      console.error(
        `[x-growth-scheduler] outbound tick: scanned=${r.scanned} added=${r.added} openQueue=${r.queueTotalPending} telegramAlerts=${r.alertsSent}`,
      );
      return r;
    } catch (err) {
      console.error(
        '[x-growth-scheduler] outbound tick error:',
        err instanceof Error ? err.message : String(err),
      );
      return { scanned: false, alertsSent: 0, added: 0, queueTotalPending: 0 };
    } finally {
      outboundRunning = false;
    }
  };

  if (config.inboundIntervalMinutes > 0) {
    const ms = Math.max(5, config.inboundIntervalMinutes) * 60_000;
    const t = setInterval(() => {
      void runInboundNow();
      // Lightweight GitHub repo check alongside inbound monitor (no-op if no repos connected)
      if (deps.store.listGitHubRepos(true).length > 0) {
        void pollAllGitHubRepos({
          store: deps.store,
          getPostizClient: deps.getPostizClient,
          getTelegramBot: deps.getTelegramBot,
          getGeminiApiKey: deps.getGeminiApiKey,
          geminiJson: deps.geminiJson,
        })
          .then((r) => {
            if (r.newPushes > 0 || r.generatedPosts > 0) {
              console.error(
                `[x-growth-github] polled ${r.checkedRepos} repo(s): newPushes=${r.newPushes} generatedPosts=${r.generatedPosts}`,
              );
            }
          })
          .catch((err) => {
            console.error('[x-growth-github] poll error:', err instanceof Error ? err.message : String(err));
          });
      }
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
      void runOutboundNow();
    }, ms);
    t.unref();
    timers.push(t);
    console.error(
      `[x-growth-scheduler] outbound discovery scheduled every ${Math.max(1, config.outboundIntervalHours)}h`,
    );
  }

  const dispatchSec = config.dispatchIntervalSeconds ?? (isAutoDispatchEnabled() ? 60 : 0);
  if (dispatchSec > 0) {
    let dispatchRunning = false;
    const t = setInterval(() => {
      if (dispatchRunning) return;
      dispatchRunning = true;
      void processDueDispatches({
        store: deps.store,
        getPostizClient: deps.getPostizClient ?? (() => null),
        directReplySender: deps.directReplySender,
        now: deps.now?.() ?? new Date(),
      })
        .then((r) => {
          if (r.sent.length > 0 || r.failed.length > 0 || r.manualFallback.length > 0) {
            console.error(
              `[x-growth-dispatcher] sent=${r.sent.length} deferred=${r.deferred.length} manual=${r.manualFallback.length} failed=${r.failed.length}`,
            );
          }
        })
        .catch((err) => {
          console.error('[x-growth-dispatcher] tick error:', err instanceof Error ? err.message : String(err));
        })
        .finally(() => {
          dispatchRunning = false;
        });
    }, Math.max(15, dispatchSec) * 1_000);
    t.unref();
    timers.push(t);
    console.error(`[x-growth-dispatcher] approved dispatch queue polling every ${Math.max(15, dispatchSec)}s`);
  }

  const metricsHours = config.metricsIntervalHours ?? (Number(process.env.METRICS_COLLECT_INTERVAL_HOURS ?? 6) || 6);
  if (metricsHours > 0) {
    let metricsRunning = false;
    const runMetricsAndVectors = async () => {
      if (metricsRunning) return;
      metricsRunning = true;
      try {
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
        if (mr.postsRefreshed > 0 || mr.feedbackRecorded > 0 || vecSynced > 0) {
          console.error(
            `[x-growth-metrics] refreshed=${mr.postsRefreshed} feedback=${mr.feedbackRecorded} vectorsSynced=${vecSynced}`,
          );
        }
      } catch (err) {
        console.error('[x-growth-metrics] tick error:', err instanceof Error ? err.message : String(err));
      } finally {
        metricsRunning = false;
      }
    };
    const mt = setInterval(() => {
      void runMetricsAndVectors();
    }, Math.max(1, metricsHours) * 3_600_000);
    mt.unref();
    timers.push(mt);
    console.error(`[x-growth-metrics] 48h Phoenix collector + vector sync scheduled every ${Math.max(1, metricsHours)}h`);
  }

  return {
    stop: () => {
      for (const t of timers) clearInterval(t);
      timers.length = 0;
    },
    runInboundNow,
    runOutboundNow,
  };
}
