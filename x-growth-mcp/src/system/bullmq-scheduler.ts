import { Queue, Worker, type ConnectionOptions, type Job } from 'bullmq';
import { Redis as IORedis } from 'ioredis';

export type WorkflowJobName =
  | 'inbound_scan'
  | 'outbound_discover'
  | 'github_poll'
  | 'metrics_and_vectors'
  | 'dispatch_tick'
  | 'weekly_tuning_digest';

export const WORKFLOW_QUEUE_NAME = 'xgrowth-workflows';
export const DLQ_QUEUE_NAME = 'xgrowth-dlq';

export interface WorkflowJobPayload {
  workspaceId: string;
  accountHandle?: string;
  triggeredBy: 'scheduler' | 'manual' | 'dlq_retry';
  enqueuedAt: string;
  extra?: Record<string, unknown>;
}

export interface DlqJobPayload {
  originalQueue: string;
  originalJobId: string;
  jobName: WorkflowJobName;
  payload: WorkflowJobPayload;
  failedReason: string;
  attemptsMade: number;
  failedAt: string;
}

export interface SchedulerRunRecord {
  jobName: WorkflowJobName;
  jobId: string;
  triggeredBy: 'scheduler' | 'manual' | 'dlq_retry' | 'interval';
  status: 'completed' | 'failed';
  startedAt: string;
  finishedAt: string;
  durationMs: number;
  summary: string;
}

export interface SchedulerTelemetrySnapshot {
  mode: 'bullmq' | 'interval';
  workspaceId: string;
  redisConfigured: boolean;
  redisConnected: boolean;
  queueName: string;
  dlqName: string;
  autoDispatchEnabled: boolean;
  weeklyDigestCron: string;
  lastWeeklyDigestAt: string | null;
  counts: {
    waiting: number;
    active: number;
    delayed: number;
    completed: number;
    failed: number;
    dlq: number;
  };
  repeatableJobs: Array<{
    key: string;
    name: string;
    pattern: string | null;
    everyMs: number | null;
    nextRunAt: string | null;
  }>;
  recentRuns: SchedulerRunRecord[];
  dlqJobs: Array<{
    id: string;
    jobName: string;
    failedReason: string;
    attemptsMade: number;
    failedAt: string;
    payload: WorkflowJobPayload;
  }>;
}

export interface ParsedRedisOptions {
  host: string;
  port: number;
  username?: string;
  password?: string;
  db?: number;
  maxRetriesPerRequest: null;
  enableReadyCheck: false;
  connectTimeout: number;
  tls?: Record<string, unknown>;
  retryStrategy: (times: number) => number;
}

export function parseRedisConnectionOptions(redisUrl: string): ParsedRedisOptions {
  const url = new URL(redisUrl.trim());
  const port = Number(url.port || (url.protocol === 'rediss:' ? 6380 : 6379));
  const dbPath = url.pathname.replace(/^\//, '').trim();
  const db = dbPath && /^\d+$/.test(dbPath) ? Number(dbPath) : undefined;
  const opts: ParsedRedisOptions = {
    host: url.hostname || '127.0.0.1',
    port: Number.isFinite(port) && port > 0 ? port : 6379,
    maxRetriesPerRequest: null,
    enableReadyCheck: false,
    connectTimeout: 5_000,
    retryStrategy: (times: number) => Math.min(times * 500, 10_000),
  };
  if (url.username) opts.username = decodeURIComponent(url.username);
  if (url.password) opts.password = decodeURIComponent(url.password);
  if (db !== undefined) opts.db = db;
  if (url.protocol === 'rediss:') opts.tls = {};
  return opts;
}

export interface BullMqEngineConfig {
  redisUrl: string;
  workspaceId: string;
  inboundIntervalMinutes: number;
  outboundIntervalHours: number;
  metricsIntervalHours: number;
  dispatchIntervalSeconds: number;
  autoDispatchEnabled: boolean;
  weeklyDigestCron: string;
  outboundAccountHandle: string;
}

export interface BullMqEngineCallbacks {
  executeJob: (jobName: WorkflowJobName, payload: WorkflowJobPayload) => Promise<{ summary: string; data: unknown }>;
  getLastWeeklyDigestAt: () => string | null;
  getRecentRuns: () => SchedulerRunRecord[];
  isAutoDispatchEnabled?: () => boolean;
  onRecordRun: (run: SchedulerRunRecord) => void;
  onPermanentFailure?: (entry: DlqJobPayload) => Promise<void> | void;
}

export interface BullMqEngineHandle {
  stop: () => Promise<void>;
  enqueueNow: (
    jobName: WorkflowJobName,
    extra?: { accountHandle?: string; triggeredBy?: 'manual' | 'dlq_retry'; extra?: Record<string, unknown> },
  ) => Promise<{ ok: boolean; jobId: string; queued: boolean }>;
  setAutoDispatchEnabled: (enabled: boolean) => Promise<void>;
  getTelemetry: () => Promise<SchedulerTelemetrySnapshot>;
  retryDlqJob: (dlqJobId: string) => Promise<{ ok: boolean; requeuedJobId?: string; error?: string }>;
  clearDlq: () => Promise<number>;
}

async function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function startBullMqEngine(
  config: BullMqEngineConfig,
  callbacks: BullMqEngineCallbacks,
): Promise<BullMqEngineHandle> {
  const redisOpts = parseRedisConnectionOptions(config.redisUrl);
  const queueClient = new IORedis({ ...redisOpts, lazyConnect: true });
  queueClient.on('error', (err) => {
    console.error('[x-growth-bullmq] redis queue client error:', err.message);
  });

  try {
    await withTimeout(queueClient.connect(), 5_000, 'Redis connect');
    await withTimeout(queueClient.ping(), 3_000, 'Redis PING');
  } catch (err) {
    queueClient.disconnect();
    throw err;
  }

  const workerClient = new IORedis({ ...redisOpts, lazyConnect: true });
  workerClient.on('error', (err) => {
    console.error('[x-growth-bullmq] redis worker client error:', err.message);
  });
  try {
    await withTimeout(workerClient.connect(), 5_000, 'Redis worker connect');
  } catch (err) {
    queueClient.disconnect();
    workerClient.disconnect();
    throw err;
  }

  const queueConnection = queueClient as unknown as ConnectionOptions;
  const workerConnection = workerClient as unknown as ConnectionOptions;

  const queue = new Queue<WorkflowJobPayload, unknown, WorkflowJobName>(WORKFLOW_QUEUE_NAME, {
    connection: queueConnection,
    defaultJobOptions: {
      attempts: 3,
      backoff: { type: 'exponential', delay: 15_000 },
      removeOnComplete: { age: 7 * 86_400, count: 200 },
      removeOnFail: { age: 14 * 86_400, count: 100 },
    },
  });
  queue.on('error', (err) => {
    console.error('[x-growth-bullmq] queue error:', err.message);
  });

  const dlq = new Queue<DlqJobPayload, unknown, string>(DLQ_QUEUE_NAME, {
    connection: queueConnection,
    defaultJobOptions: {
      removeOnComplete: false,
      removeOnFail: false,
    },
  });
  dlq.on('error', (err) => {
    console.error('[x-growth-bullmq] dlq error:', err.message);
  });

  const worker = new Worker<WorkflowJobPayload, unknown, WorkflowJobName>(
    WORKFLOW_QUEUE_NAME,
    async (job: Job<WorkflowJobPayload, unknown, WorkflowJobName>) => {
      const startedAt = new Date();
      const jobName = job.name;
      try {
        const result = await callbacks.executeJob(jobName, job.data);
        const finishedAt = new Date();
        callbacks.onRecordRun({
          jobName,
          jobId: String(job.id ?? ''),
          triggeredBy: job.data?.triggeredBy ?? 'scheduler',
          status: 'completed',
          startedAt: startedAt.toISOString(),
          finishedAt: finishedAt.toISOString(),
          durationMs: finishedAt.getTime() - startedAt.getTime(),
          summary: result.summary,
        });
        return result.data;
      } catch (err) {
        const finishedAt = new Date();
        const msg = err instanceof Error ? err.message : String(err);
        callbacks.onRecordRun({
          jobName,
          jobId: String(job.id ?? ''),
          triggeredBy: job.data?.triggeredBy ?? 'scheduler',
          status: 'failed',
          startedAt: startedAt.toISOString(),
          finishedAt: finishedAt.toISOString(),
          durationMs: finishedAt.getTime() - startedAt.getTime(),
          summary: msg,
        });
        throw err;
      }
    },
    {
      connection: workerConnection,
      concurrency: 2,
    },
  );
  worker.on('error', (err) => {
    console.error('[x-growth-bullmq] worker error:', err.message);
  });

  worker.on('failed', async (job, err) => {
    if (!job) return;
    const maxAttempts = job.opts.attempts ?? 1;
    if (job.attemptsMade < maxAttempts) return;

    const dlqEntry: DlqJobPayload = {
      originalQueue: WORKFLOW_QUEUE_NAME,
      originalJobId: String(job.id ?? ''),
      jobName: job.name,
      payload: job.data,
      failedReason: err?.message ?? 'Unknown error',
      attemptsMade: job.attemptsMade,
      failedAt: new Date().toISOString(),
    };
    try {
      await dlq.add(`dlq:${job.name}`, dlqEntry, {
        jobId: `dlq_${job.name}_${String(job.id ?? Date.now()).replace(/[^a-zA-Z0-9_-]/g, '_')}`,
      });
    } catch (dlqErr) {
      console.error('[x-growth-bullmq] failed pushing to DLQ:', dlqErr instanceof Error ? dlqErr.message : String(dlqErr));
    }
    try {
      await callbacks.onPermanentFailure?.(dlqEntry);
    } catch {
      // Never throw from Telegram alert hook
    }
  });

  const makePayload = (extra?: Partial<WorkflowJobPayload>): WorkflowJobPayload => ({
    workspaceId: config.workspaceId,
    accountHandle: extra?.accountHandle ?? config.outboundAccountHandle,
    triggeredBy: extra?.triggeredBy ?? 'scheduler',
    enqueuedAt: new Date().toISOString(),
    extra: extra?.extra,
  });

  if (config.inboundIntervalMinutes > 0) {
    const every = Math.max(5, config.inboundIntervalMinutes) * 60_000;
    await queue.upsertJobScheduler(
      'inbound_scan',
      { every },
      { name: 'inbound_scan', data: makePayload() },
    );
    await queue.upsertJobScheduler(
      'github_poll',
      { every },
      { name: 'github_poll', data: makePayload() },
    );
  } else {
    await queue.removeJobScheduler('inbound_scan').catch(() => {});
    await queue.removeJobScheduler('github_poll').catch(() => {});
  }

  if (config.outboundIntervalHours > 0) {
    const every = Math.max(1, config.outboundIntervalHours) * 3_600_000;
    await queue.upsertJobScheduler(
      'outbound_discover',
      { every },
      { name: 'outbound_discover', data: makePayload({ accountHandle: config.outboundAccountHandle }) },
    );
  } else {
    await queue.removeJobScheduler('outbound_discover').catch(() => {});
  }

  if (config.metricsIntervalHours > 0) {
    const every = Math.max(1, config.metricsIntervalHours) * 3_600_000;
    await queue.upsertJobScheduler(
      'metrics_and_vectors',
      { every },
      { name: 'metrics_and_vectors', data: makePayload() },
    );
  } else {
    await queue.removeJobScheduler('metrics_and_vectors').catch(() => {});
  }

  // Weekly Self-Tuning Digest cron (default: Sundays 09:00 UTC)
  if (config.weeklyDigestCron.trim()) {
    await queue.upsertJobScheduler(
      'weekly_tuning_digest',
      { pattern: config.weeklyDigestCron.trim() },
      { name: 'weekly_tuning_digest', data: makePayload() },
    );
  }

  // Strictly Copilot-guarded: never keep an active dispatch_tick unless Auto-Dispatch is explicitly enabled
  if (config.autoDispatchEnabled && config.dispatchIntervalSeconds > 0) {
    const every = Math.max(15, config.dispatchIntervalSeconds) * 1_000;
    await queue.upsertJobScheduler(
      'dispatch_tick',
      { every },
      { name: 'dispatch_tick', data: makePayload() },
    );
  } else {
    await queue.removeJobScheduler('dispatch_tick').catch(() => {});
  }

  console.error(
    `[x-growth-bullmq] Redis queues active (${WORKFLOW_QUEUE_NAME} + ${DLQ_QUEUE_NAME}, autoDispatch=${config.autoDispatchEnabled ? 'ON' : 'OFF (Copilot)'}, weeklyCron="${config.weeklyDigestCron}")`,
  );

  return {
    stop: async () => {
      await Promise.allSettled([worker.close(), queue.close(), dlq.close(), queueClient.quit(), workerClient.quit()]);
    },
    enqueueNow: async (jobName, extra) => {
      const payload = makePayload({
        accountHandle: extra?.accountHandle,
        triggeredBy: extra?.triggeredBy ?? 'manual',
        extra: extra?.extra,
      });
      const job = await queue.add(jobName, payload, {
        priority: 1,
        jobId: `manual_${jobName}_${Date.now()}`,
      });
      return { ok: true, jobId: String(job.id ?? ''), queued: true };
    },
    setAutoDispatchEnabled: async (enabled: boolean) => {
      if (enabled) {
        const every = Math.max(15, config.dispatchIntervalSeconds || 60) * 1_000;
        await queue.upsertJobScheduler(
          'dispatch_tick',
          { every },
          { name: 'dispatch_tick', data: makePayload() },
        );
      } else {
        await queue.removeJobScheduler('dispatch_tick').catch(() => {});
      }
      console.error(`[x-growth-bullmq] Auto-Pilot switched ${enabled ? 'ON' : 'OFF (Copilot)'}`);
    },
    getTelemetry: async () => {
      let redisConnected = false;
      try {
        redisConnected = (await withTimeout(queueClient.ping(), 2_000, 'Redis ping')) === 'PONG';
      } catch {
        redisConnected = false;
      }

      const [counts, dlqCounts, schedulers, dlqRaw] = await Promise.all([
        queue.getJobCounts('waiting', 'active', 'delayed', 'completed', 'failed'),
        dlq.getJobCounts('waiting', 'delayed', 'completed', 'failed'),
        queue.getJobSchedulers(0, 50, true),
        dlq.getJobs(['waiting', 'delayed', 'failed', 'completed'], 0, 24, true),
      ]);

      return {
        mode: 'bullmq',
        workspaceId: config.workspaceId,
        redisConfigured: true,
        redisConnected,
        queueName: WORKFLOW_QUEUE_NAME,
        dlqName: DLQ_QUEUE_NAME,
        autoDispatchEnabled: callbacks.isAutoDispatchEnabled ? callbacks.isAutoDispatchEnabled() : config.autoDispatchEnabled,
        weeklyDigestCron: config.weeklyDigestCron,
        lastWeeklyDigestAt: callbacks.getLastWeeklyDigestAt(),
        counts: {
          waiting: counts.waiting ?? 0,
          active: counts.active ?? 0,
          delayed: counts.delayed ?? 0,
          completed: counts.completed ?? 0,
          failed: counts.failed ?? 0,
          dlq: (dlqCounts.waiting ?? 0) + (dlqCounts.delayed ?? 0) + (dlqCounts.failed ?? 0),
        },
        repeatableJobs: schedulers.map((s) => ({
          key: String(s.key ?? s.name ?? ''),
          name: String(s.name ?? s.key ?? ''),
          pattern: s.pattern ?? null,
          everyMs: typeof s.every === 'number' ? s.every : null,
          nextRunAt: typeof s.next === 'number' && s.next > 0 ? new Date(s.next).toISOString() : null,
        })),
        recentRuns: callbacks.getRecentRuns().slice(0, 20),
        dlqJobs: dlqRaw.map((j) => ({
          id: String(j.id ?? ''),
          jobName: j.data?.jobName ?? j.name,
          failedReason: j.data?.failedReason ?? 'Unknown failure',
          attemptsMade: j.data?.attemptsMade ?? 0,
          failedAt: j.data?.failedAt ?? '',
          payload: j.data?.payload ?? {
            workspaceId: config.workspaceId,
            triggeredBy: 'scheduler',
            enqueuedAt: '',
          },
        })),
      };
    },
    retryDlqJob: async (dlqJobId) => {
      const job = await dlq.getJob(dlqJobId);
      if (!job) return { ok: false, error: `DLQ job not found: ${dlqJobId}` };
      const data = job.data;
      const requeued = await queue.add(
        data.jobName,
        {
          ...data.payload,
          triggeredBy: 'dlq_retry',
          enqueuedAt: new Date().toISOString(),
        },
        { priority: 1, jobId: `retry_${data.jobName}_${Date.now()}` },
      );
      await job.remove();
      return { ok: true, requeuedJobId: String(requeued.id ?? '') };
    },
    clearDlq: async () => {
      const jobs = await dlq.getJobs(['waiting', 'delayed', 'completed', 'failed'], 0, 200, true);
      let removed = 0;
      for (const j of jobs) {
        try {
          await j.remove();
          removed += 1;
        } catch {
          // ignore
        }
      }
      return removed;
    },
  };
}
