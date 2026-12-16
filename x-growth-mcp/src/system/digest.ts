import { cleanXHandle } from '../apify.js';
import { escapeHtml } from '../telegram.js';
import type { GrowthStore, SkipReasonCode } from './db.js';
import { isAutoDispatchEnabled } from './dispatcher.js';
import { buildAutonomyReadinessReport, SKIP_REASON_LABELS } from './learning.js';
import { buildClosedLoopOptimizationReport, type RankedDimension, type WatchlistOptimizationReport } from './optimizer.js';
import type { GrowthTelegramBot } from './telegram-bot.js';

export const LAST_WEEKLY_DIGEST_AT_KEY = 'last_weekly_digest_at';
export const LAST_WEEKLY_DIGEST_JSON_KEY = 'last_weekly_digest_json';

export interface WeeklySelfTuningDigest {
  generatedAt: string;
  windowDays: number;
  sinceIso: string;
  accountFilter: string | null;
  autonomy: {
    level: 1 | 2 | 3;
    label: string;
    totalDecisions: number;
    approvalRatePct: number;
    zeroEditRatePct: number;
    avgEditDistancePct: number;
    mutedAuthorsCount: number;
    autoDispatchEnabled: boolean;
    nextMilestoneHint: string;
  };
  activity: {
    decisionsInWindow: number;
    approvedOrPublishedInWindow: number;
    skippedInWindow: number;
    editedInWindow: number;
    openOutboundCount: number;
    openInboundCount: number;
    corpusTotalPosts: number;
  };
  topSkipReasons: Array<{ reasonCode: SkipReasonCode; label: string; count: number }>;
  recentSkipNotes: Array<{
    accountHandle: string;
    reasonLabel: string;
    note: string;
    targetSnippet: string;
  }>;
  learnedEditPatterns: Array<{
    accountHandle: string;
    distancePct: number;
    aiSnippet: string;
    humanSnippet: string;
  }>;
  phoenix: {
    totalSamples: number;
    overallReplyBackRatePct: number;
    topHooks: RankedDimension[];
    topPillars: RankedDimension[];
    watchlist: WatchlistOptimizationReport;
    recommendations: string[];
  };
  summaryMarkdown: string;
}

export function buildWeeklySelfTuningDigest(
  store: GrowthStore,
  options?: { handle?: string; windowDays?: number; now?: Date },
): WeeklySelfTuningDigest {
  const now = options?.now ?? new Date();
  const windowDays = Math.max(1, Math.min(90, options?.windowDays ?? 7));
  const sinceMs = now.getTime() - windowDays * 86_400_000;
  const sinceIso = new Date(sinceMs).toISOString();

  const acct = options?.handle ? store.getAccountByHandle(cleanXHandle(options.handle)) : null;
  const autonomyRep = buildAutonomyReadinessReport(store, acct?.handle);
  const phoenixRep = buildClosedLoopOptimizationReport(store, acct ? { handle: acct.handle } : undefined);

  const accountHandleById = new Map(store.listAccounts().map((a) => [a.id, `@${a.handle}`]));
  const events = store.listPreferenceEvents({
    socialAccountId: acct?.id,
    limit: 400,
  });

  const inWindow = events.filter((e) => {
    const t = Date.parse(e.createdAt);
    return Number.isFinite(t) ? t >= sinceMs : true;
  });

  const skipsInWindow = inWindow.filter((e) => e.eventType === 'skip');
  const editsInWindow = inWindow.filter((e) => e.eventType === 'edit');
  const approvesInWindow = inWindow.filter((e) => e.eventType === 'approve' || e.eventType === 'publish');

  const skipCounts = new Map<SkipReasonCode, number>();
  for (const s of skipsInWindow) {
    const code = s.skipReasonCode ?? 'other';
    skipCounts.set(code, (skipCounts.get(code) ?? 0) + 1);
  }
  const topSkipReasons = [...skipCounts.entries()]
    .map(([reasonCode, count]) => ({
      reasonCode,
      label: SKIP_REASON_LABELS[reasonCode] ?? reasonCode,
      count,
    }))
    .sort((a, b) => b.count - a.count);

  const recentSkipNotes = (skipsInWindow.length > 0 ? skipsInWindow : autonomyRep.recentSkips)
    .filter((s) => Boolean(s.skipNote?.trim()))
    .slice(0, 5)
    .map((s) => ({
      accountHandle: accountHandleById.get(s.socialAccountId) ?? '@unknown',
      reasonLabel: SKIP_REASON_LABELS[s.skipReasonCode ?? 'other'] ?? (s.skipReasonCode ?? 'Other'),
      note: (s.skipNote ?? '').replace(/\s+/g, ' ').trim().slice(0, 140),
      targetSnippet: (s.targetPostText ?? '').replace(/\s+/g, ' ').trim().slice(0, 100),
    }));

  const learnedEditPatterns = (editsInWindow.length > 0 ? editsInWindow : autonomyRep.recentEdits)
    .filter((e) => Boolean(e.originalAiText?.trim()) && Boolean(e.finalHumanText?.trim()))
    .slice(0, 4)
    .map((e) => ({
      accountHandle: accountHandleById.get(e.socialAccountId) ?? '@unknown',
      distancePct: Math.round(e.editDistancePct * 10) / 10,
      aiSnippet: (e.originalAiText ?? '').replace(/\s+/g, ' ').trim().slice(0, 120),
      humanSnippet: (e.finalHumanText ?? '').replace(/\s+/g, ' ').trim().slice(0, 120),
    }));

  const openOutboundCount = store.listConversations({
    conversationType: 'outbound',
    status: ['new', 'saved', 'remind_later'],
    limit: 200,
  }).length;
  const openInboundCount = store.listConversations({
    conversationType: ['inbound_reply', 'inbound_mention'],
    status: ['new', 'saved', 'remind_later'],
    limit: 200,
  }).length;
  const corpusTotalPosts = store
    .countAccountPostsByHandle()
    .filter((c) => c.corpusRole === 'own')
    .reduce((sum, c) => sum + c.total, 0);

  const autoDispatch = isAutoDispatchEnabled(store);

  const mdLines: string[] = [
    `## Weekly Self-Tuning Digest (${windowDays}d)${acct ? ` — @${acct.handle}` : ''}`,
    `- **Copilot Gate:** ${autonomyRep.autonomyLabel} · Auto-Pilot: **${autoDispatch ? 'ENABLED' : 'OFF (Copilot Only)'}**`,
    `- **${windowDays}d Decisions:** ${approvesInWindow.length} approved/published · ${skipsInWindow.length} skipped · ${editsInWindow.length} edited (rolling approval ${autonomyRep.approvalRatePct}%, zero-edit ${autonomyRep.zeroEditRatePct}%)`,
    `- **Live Workspace:** ${corpusTotalPosts} stored own posts/replies · ${openOutboundCount} outbound open · ${openInboundCount} inbound pending · ${autonomyRep.mutedAuthorsCount} muted authors`,
  ];

  if (topSkipReasons.length > 0) {
    mdLines.push(
      '',
      '### Top Skip Drivers',
      ...topSkipReasons.slice(0, 4).map((r) => `- **${r.label}** (${r.count})`),
    );
  }
  if (recentSkipNotes.length > 0) {
    mdLines.push(
      '',
      '### Recent Skip Notes Fed Into Ranker',
      ...recentSkipNotes.map((n) => `- ${n.accountHandle} [${n.reasonLabel}]: "${n.note}"`),
    );
  }
  if (learnedEditPatterns.length > 0) {
    mdLines.push(
      '',
      '### Recent AI → Human Voice Corrections',
      ...learnedEditPatterns.map((e) => `- ${e.accountHandle} (${e.distancePct}% diff): "${e.aiSnippet}" → "${e.humanSnippet}"`),
    );
  }
  if (phoenixRep.topHooks.length > 0 || phoenixRep.topPillars.length > 0) {
    mdLines.push(
      '',
      `### Phoenix 48h Winners (${phoenixRep.totalSamples} samples · ${phoenixRep.overallReplyBackRatePct}% reply-back)`,
      ...phoenixRep.topHooks.slice(0, 3).map((h) => `- Hook \`${h.key}\`: avg **${h.avgPhoenixScore}** (${h.totalBookmarks} bm · ${h.totalReplies} rep)`),
      ...phoenixRep.topPillars.slice(0, 3).map((p) => `- Pillar **${p.key}**: avg **${p.avgPhoenixScore}** (${p.samples} posts)`),
    );
  }
  if (phoenixRep.recommendations.length > 0) {
    mdLines.push('', '### Next-Week Adjustments', ...phoenixRep.recommendations.map((r) => `- ${r}`));
  }

  return {
    generatedAt: now.toISOString(),
    windowDays,
    sinceIso,
    accountFilter: acct ? `@${acct.handle}` : null,
    autonomy: {
      level: autonomyRep.autonomyLevel,
      label: autonomyRep.autonomyLabel,
      totalDecisions: autonomyRep.totalDecisions,
      approvalRatePct: autonomyRep.approvalRatePct,
      zeroEditRatePct: autonomyRep.zeroEditRatePct,
      avgEditDistancePct: autonomyRep.avgEditDistancePct,
      mutedAuthorsCount: autonomyRep.mutedAuthorsCount,
      autoDispatchEnabled: autoDispatch,
      nextMilestoneHint: autonomyRep.nextMilestoneHint,
    },
    activity: {
      decisionsInWindow: approvesInWindow.length + skipsInWindow.length,
      approvedOrPublishedInWindow: approvesInWindow.length,
      skippedInWindow: skipsInWindow.length,
      editedInWindow: editsInWindow.length,
      openOutboundCount,
      openInboundCount,
      corpusTotalPosts,
    },
    topSkipReasons,
    recentSkipNotes,
    learnedEditPatterns,
    phoenix: {
      totalSamples: phoenixRep.totalSamples,
      overallReplyBackRatePct: phoenixRep.overallReplyBackRatePct,
      topHooks: phoenixRep.topHooks,
      topPillars: phoenixRep.topPillars,
      watchlist: phoenixRep.watchlist,
      recommendations: phoenixRep.recommendations,
    },
    summaryMarkdown: mdLines.join('\n'),
  };
}

export function formatWeeklyDigestTelegramHtml(digest: WeeklySelfTuningDigest): string {
  const lines: string[] = [
    `<b>Weekly Self-Tuning Digest (${digest.windowDays}d)</b>${digest.accountFilter ? ` · ${escapeHtml(digest.accountFilter)}` : ''}`,
    `• Mode: <b>${digest.autonomy.autoDispatchEnabled ? 'Auto-Dispatch ON' : 'Copilot Only (Human Review)'}</b> · Level ${digest.autonomy.level}/3`,
    `• ${digest.windowDays}d flow: <b>${digest.activity.approvedOrPublishedInWindow}</b> approved · <b>${digest.activity.skippedInWindow}</b> skipped · <b>${digest.activity.editedInWindow}</b> edited`,
    `• Rolling quality: <b>${digest.autonomy.approvalRatePct}%</b> approval · <b>${digest.autonomy.zeroEditRatePct}%</b> zero-edit`,
    `• Stored corpus: <b>${digest.activity.corpusTotalPosts}</b> own posts · ${digest.activity.openOutboundCount} outbound open`,
  ];

  if (digest.topSkipReasons.length > 0) {
    lines.push(
      '',
      '<b>Top Skip Drivers:</b>',
      ...digest.topSkipReasons.slice(0, 4).map((r) => `• ${escapeHtml(r.label)}: <b>${r.count}</b>`),
    );
  }

  if (digest.recentSkipNotes.length > 0) {
    lines.push(
      '',
      '<b>Skip Notes Tuning Your Ranker:</b>',
      ...digest.recentSkipNotes.slice(0, 3).map(
        (n) => `• ${escapeHtml(n.accountHandle)} (<i>${escapeHtml(n.reasonLabel)}</i>): "${escapeHtml(n.note)}"`,
      ),
    );
  }

  if (digest.learnedEditPatterns.length > 0) {
    lines.push(
      '',
      '<b>AI → Human Style Shifts:</b>',
      ...digest.learnedEditPatterns.slice(0, 2).map(
        (e) => `• ${escapeHtml(e.accountHandle)}: <s>${escapeHtml(e.aiSnippet.slice(0, 75))}</s> → <b>${escapeHtml(e.humanSnippet.slice(0, 75))}</b>`,
      ),
    );
  }

  if (digest.phoenix.topHooks.length > 0) {
    lines.push(
      '',
      `<b>48h Phoenix Winners (${digest.phoenix.totalSamples} samples):</b>`,
      ...digest.phoenix.topHooks.slice(0, 3).map(
        (h) => `• <code>${escapeHtml(h.key)}</code> — avg <b>${h.avgPhoenixScore}</b> (${h.totalBookmarks} bm · ${h.totalReplies} rep)`,
      ),
    );
  }

  if (digest.phoenix.recommendations.length > 0) {
    lines.push(
      '',
      '<b>Recommendations:</b>',
      ...digest.phoenix.recommendations.slice(0, 4).map((r) => `• ${escapeHtml(r)}`),
    );
  }

  return lines.join('\n');
}

export async function sendWeeklySelfTuningDigest(params: {
  store: GrowthStore;
  bot: GrowthTelegramBot | null;
  sendTelegram?: boolean;
  handle?: string;
  windowDays?: number;
  now?: Date;
}): Promise<{ digest: WeeklySelfTuningDigest; telegramSent: boolean; messageId: number | null; skippedReason?: string }> {
  const digest = buildWeeklySelfTuningDigest(params.store, {
    handle: params.handle,
    windowDays: params.windowDays,
    now: params.now,
  });

  params.store.setSetting(LAST_WEEKLY_DIGEST_AT_KEY, digest.generatedAt);
  params.store.setSetting(LAST_WEEKLY_DIGEST_JSON_KEY, JSON.stringify(digest));

  if (params.sendTelegram === false) {
    return { digest, telegramSent: false, messageId: null, skippedReason: 'sendTelegram_false' };
  }
  if (!params.bot) {
    return { digest, telegramSent: false, messageId: null, skippedReason: 'telegram_not_configured' };
  }
  if (params.store.isNotificationsPaused()) {
    return { digest, telegramSent: false, messageId: null, skippedReason: 'notifications_paused' };
  }

  const html = formatWeeklyDigestTelegramHtml(digest);
  const messageId = await params.bot.sendMessage(html);
  return {
    digest,
    telegramSent: Boolean(messageId),
    messageId,
  };
}
