import { cleanXHandle, stripUrlsForLengthCheck, type XTweet } from '../apify.js';
import { escapeHtml } from '../telegram.js';
import type {
  FeedbackSourceType,
  GrowthStore,
  PerformanceFeedbackRecord,
} from './db.js';
import type { XDataProvider } from './provider.js';

export interface RankedDimension {
  key: string;
  samples: number;
  avgPhoenixScore: number;
  totalBookmarks: number;
  totalReplies: number;
  totalQuotes: number;
}

export interface WatchlistOptimizationReport {
  promoteCandidates: Array<{ handle: string; replyBackRate: number; theirReplies: number; warmthTier: string }>;
  retireCandidates: Array<{ handle: string; ourReplies: number; theirReplies: number }>;
}

export interface ClosedLoopOptimizationReport {
  generatedAt: string;
  accountFilter: string | null;
  totalSamples: number;
  overallReplyBackRatePct: number;
  topHooks: RankedDimension[];
  topPillars: RankedDimension[];
  watchlist: WatchlistOptimizationReport;
  recommendations: string[];
}

/**
 * Phoenix-aligned quality score (bookmarks, replies, quotes, and author reply-back — never vanity likes).
 */
export function computePhoenixFeedbackScore(input: {
  bookmarks?: number;
  replies?: number;
  quotes?: number;
  authorRepliedBack?: boolean;
  profileClicks?: number;
}): number {
  const bm = Math.max(0, input.bookmarks ?? 0);
  const rep = Math.max(0, input.replies ?? 0);
  const qt = Math.max(0, input.quotes ?? 0);
  const clicks = Math.max(0, input.profileClicks ?? 0);
  const replyBackBonus = input.authorRepliedBack ? 25 : 0;
  return Math.round((bm * 15 + rep * 10 + qt * 10 + clicks * 2 + replyBackBonus) * 10) / 10;
}

/**
 * Records a 24h/48h outcome for a campaign post or reply, automatically resolving
 * hook_code / content_pillar / target_author_handle from SQLite and updating CRM warmth
 * if the target author replied back.
 */
export function recordFeedbackOutcome(
  store: GrowthStore,
  input: {
    handle: string;
    sourceType: FeedbackSourceType;
    sourceId: string;
    postId?: string | null;
    hookCode?: string | null;
    contentPillar?: string | null;
    targetAuthorHandle?: string | null;
    authorRepliedBack?: boolean;
    bookmarks?: number;
    replies?: number;
    quotes?: number;
    impressions?: number;
    profileClicks?: number;
    now?: Date;
  },
): PerformanceFeedbackRecord {
  const account = store.getAccountByHandle(input.handle);
  if (!account) {
    throw new Error(`Social account not found: ${input.handle}`);
  }

  let hookCode = input.hookCode ?? null;
  let contentPillar = input.contentPillar ?? null;
  let targetAuthor = input.targetAuthorHandle ?? null;

  if (input.sourceType === 'campaign_post') {
    const cpost = store.getCampaignPost(input.sourceId);
    if (cpost) {
      hookCode = hookCode ?? cpost.hookCode;
      contentPillar = contentPillar ?? cpost.contentPillar;
    }
  } else {
    const conv = store.getConversation(input.sourceId);
    if (conv) {
      targetAuthor = targetAuthor ?? conv.authorHandle;
      contentPillar = contentPillar ?? conv.topic;
    }
  }

  const phoenixScore = computePhoenixFeedbackScore({
    bookmarks: input.bookmarks,
    replies: input.replies,
    quotes: input.quotes,
    authorRepliedBack: input.authorRepliedBack,
    profileClicks: input.profileClicks,
  });

  const record = store.upsertPerformanceFeedback({
    socialAccountId: account.id,
    sourceType: input.sourceType,
    sourceId: input.sourceId,
    postId: input.postId ?? null,
    hookCode,
    contentPillar,
    targetAuthorHandle: targetAuthor,
    authorRepliedBack: input.authorRepliedBack,
    bookmarks: input.bookmarks,
    replies: input.replies,
    quotes: input.quotes,
    impressions: input.impressions,
    profileClicks: input.profileClicks,
    phoenixScore,
    measuredAt: (input.now ?? new Date()).toISOString(),
  });

  // Also record into engagement_metrics when postId is provided so /dashboard stays unified
  if (input.postId) {
    store.recordEngagementMetric({
      socialAccountId: account.id,
      postId: input.postId,
      impressions: input.impressions ?? 0,
      bookmarks: input.bookmarks ?? 0,
      replies: input.replies ?? 0,
      quotes: input.quotes ?? 0,
      profileVisits: input.profileClicks ?? 0,
    });
  }

  // If the author replied back to our reply, immediately boost their CRM record!
  if (input.authorRepliedBack && targetAuthor) {
    store.recordPersonInteraction({
      handle: targetAuthor,
      direction: 'inbound_received',
      topic: contentPillar ?? undefined,
      now: input.now,
    });
  }

  return record;
}

function rankByDimension(
  rows: PerformanceFeedbackRecord[],
  extractKey: (r: PerformanceFeedbackRecord) => string | null,
): RankedDimension[] {
  const buckets = new Map<
    string,
    { samples: number; sumScore: number; bm: number; rep: number; qt: number }
  >();
  for (const r of rows) {
    const k = extractKey(r)?.trim();
    if (!k) continue;
    const prev = buckets.get(k) ?? { samples: 0, sumScore: 0, bm: 0, rep: 0, qt: 0 };
    prev.samples += 1;
    prev.sumScore += r.phoenixScore;
    prev.bm += r.bookmarks;
    prev.rep += r.replies;
    prev.qt += r.quotes;
    buckets.set(k, prev);
  }
  return [...buckets.entries()]
    .map(([key, b]) => ({
      key,
      samples: b.samples,
      avgPhoenixScore: Math.round((b.sumScore / b.samples) * 10) / 10,
      totalBookmarks: b.bm,
      totalReplies: b.rep,
      totalQuotes: b.qt,
    }))
    .sort((a, b) => b.avgPhoenixScore - a.avgPhoenixScore || b.samples - a.samples);
}

/**
 * Generates a weekly Phoenix closed-loop optimization report ranking winning hooks,
 * winning content pillars, high-return builders to promote to the watchlist, and
 * dead watchlist handles (0 reply-backs after >= 5 attempts) to retire.
 */
export function buildClosedLoopOptimizationReport(
  store: GrowthStore,
  options?: { handle?: string },
): ClosedLoopOptimizationReport {
  const account = options?.handle ? store.getAccountByHandle(options.handle) : null;
  const feedback = store.listPerformanceFeedback({
    socialAccountId: account?.id,
    limit: 200,
  });

  const topHooks = rankByDimension(feedback, (r) => r.hookCode).slice(0, 8);
  const topPillars = rankByDimension(feedback, (r) => r.contentPillar).slice(0, 8);

  const replyRows = feedback.filter((r) => r.sourceType !== 'campaign_post');
  const repliedBackCount = replyRows.filter((r) => r.authorRepliedBack).length;
  const overallReplyBackRatePct =
    replyRows.length > 0 ? Math.round((repliedBackCount / replyRows.length) * 100) : 0;

  // Analyze CRM people vs current watchlist(s)
  const targetAccounts = account ? [account] : store.listAccounts();
  const currentWatchlist = new Set(
    targetAccounts.flatMap((a) => a.watchlist.map((h) => cleanXHandle(h).toLowerCase())),
  );
  const allPeople = store.listPeople({ limit: 200 });

  const promoteCandidates = allPeople
    .filter(
      (p) =>
        !currentWatchlist.has(p.handle) &&
        (p.theirRepliesCount >= 2 || (p.theirRepliesCount >= 1 && p.replyBackRate >= 0.5)),
    )
    .slice(0, 8)
    .map((p) => ({
      handle: `@${p.handle}`,
      replyBackRate: Math.round(p.replyBackRate * 100),
      theirReplies: p.theirRepliesCount,
      warmthTier: p.warmthTier,
    }));

  const retireCandidates = allPeople
    .filter(
      (p) =>
        currentWatchlist.has(p.handle) &&
        p.ourRepliesCount >= 5 &&
        p.theirRepliesCount === 0,
    )
    .slice(0, 8)
    .map((p) => ({
      handle: `@${p.handle}`,
      ourReplies: p.ourRepliesCount,
      theirReplies: p.theirRepliesCount,
    }));

  const recommendations: string[] = [];
  if (topHooks[0]) {
    recommendations.push(
      `Double down on hook ${topHooks[0].key} (avg Phoenix ${topHooks[0].avgPhoenixScore} across ${topHooks[0].samples} post(s), ${topHooks[0].totalBookmarks} bookmarks).`,
    );
  }
  if (topPillars[0]) {
    recommendations.push(
      `Lean into "${topPillars[0].key}" pillar next week (avg Phoenix ${topPillars[0].avgPhoenixScore}).`,
    );
  }
  if (promoteCandidates.length > 0) {
    recommendations.push(
      `Promote high-dialogue accounts to your watchlist: ${promoteCandidates.slice(0, 4).map((p) => p.handle).join(', ')}.`,
    );
  }
  if (retireCandidates.length > 0) {
    recommendations.push(
      `Retire unresponsive watchlist accounts (0 reply-backs after 5+ tries): ${retireCandidates.slice(0, 4).map((p) => p.handle).join(', ')}.`,
    );
  }
  if (recommendations.length === 0) {
    recommendations.push(
      'Record 24h/48h outcomes via x_phoenix_optimize (action="record_outcome") to unlock hook, pillar, and watchlist auto-tuning.',
    );
  }

  return {
    generatedAt: new Date().toISOString(),
    accountFilter: account ? `@${account.handle}` : null,
    totalSamples: feedback.length,
    overallReplyBackRatePct,
    topHooks,
    topPillars,
    watchlist: { promoteCandidates, retireCandidates },
    recommendations,
  };
}

/**
 * Applies recommended watchlist promotions and retirements for an account.
 */
export function applyWatchlistOptimization(
  store: GrowthStore,
  handle: string,
  options?: { dryRun?: boolean; maxWatchlistSize?: number },
): {
  account: string;
  dryRun: boolean;
  promoted: string[];
  retired: string[];
  updatedWatchlist: string[];
} {
  const account = store.getAccountByHandle(handle);
  if (!account) {
    throw new Error(`Social account not found: ${handle}`);
  }
  const report = buildClosedLoopOptimizationReport(store, { handle: account.handle });
  const retiredSet = new Set(report.watchlist.retireCandidates.map((r) => cleanXHandle(r.handle).toLowerCase()));
  const promotedHandles = report.watchlist.promoteCandidates.map((p) => cleanXHandle(p.handle));

  const kept = account.watchlist.filter((h) => !retiredSet.has(cleanXHandle(h).toLowerCase()));
  const seen = new Set(kept.map((h) => cleanXHandle(h).toLowerCase()));
  const added: string[] = [];
  const cap = options?.maxWatchlistSize ?? 25;

  for (const h of promotedHandles) {
    if (kept.length >= cap) break;
    const low = h.toLowerCase();
    if (!seen.has(low)) {
      seen.add(low);
      kept.push(h);
      added.push(h);
    }
  }

  const retired = account.watchlist.filter((h) => retiredSet.has(cleanXHandle(h).toLowerCase()));
  const dryRun = Boolean(options?.dryRun);
  if (!dryRun && (added.length > 0 || retired.length > 0)) {
    store.upsertAccount({ handle: account.handle, watchlist: kept });
  }

  return {
    account: `@${account.handle}`,
    dryRun,
    promoted: added.map((h) => `@${h}`),
    retired: retired.map((h) => `@${h}`),
    updatedWatchlist: kept,
  };
}

export function formatOptimizationTelegramHtml(report: ClosedLoopOptimizationReport): string {
  const lines: string[] = [
    `<b>Phoenix Closed-Loop Optimizer</b>${report.accountFilter ? ` (${escapeHtml(report.accountFilter)})` : ''}`,
    `• Samples tracked: <b>${report.totalSamples}</b> · Outbound reply-back rate: <b>${report.overallReplyBackRatePct}%</b>`,
  ];

  if (report.topHooks.length > 0) {
    lines.push(
      '',
      '<b>Top Hooks (by bookmarks/replies/quotes):</b>',
      ...report.topHooks.slice(0, 4).map(
        (h) => `• <code>${escapeHtml(h.key)}</code> — avg <b>${h.avgPhoenixScore}</b> (${h.totalBookmarks} bm · ${h.totalReplies} rep)`,
      ),
    );
  }
  if (report.topPillars.length > 0) {
    lines.push(
      '',
      '<b>Top Pillars:</b>',
      ...report.topPillars.slice(0, 4).map(
        (p) => `• ${escapeHtml(p.key)} — avg <b>${p.avgPhoenixScore}</b> (${p.samples} posts)`,
      ),
    );
  }
  if (report.watchlist.promoteCandidates.length > 0) {
    lines.push(
      '',
      `<b>Promote to Watchlist:</b> ${report.watchlist.promoteCandidates.slice(0, 5).map((p) => `${escapeHtml(p.handle)} (${p.replyBackRate}%)`).join(', ')}`,
    );
  }
  if (report.watchlist.retireCandidates.length > 0) {
    lines.push(
      `<b>Retire from Watchlist:</b> ${report.watchlist.retireCandidates.slice(0, 5).map((p) => escapeHtml(p.handle)).join(', ')}`,
    );
  }
  lines.push('', '<b>Next Week Actions:</b>', ...report.recommendations.map((r) => `→ ${escapeHtml(r)}`));
  return lines.join('\n');
}

/**
 * Automated 48h Apify metrics collector (completing Phase D closed-loop feedback):
 * refreshes bookmarks/replies/quotes/views for sent dispatches and recent own posts (<= 72h old),
 * updates `account_posts` + `performance_feedback`, and triggers CRM warmth updates.
 */
export async function collectPublishedMetricsTick(params: {
  store: GrowthStore;
  provider: XDataProvider;
  now?: Date;
}): Promise<{
  checkedIds: number;
  ownAccountsScanned: number;
  postsRefreshed: number;
  feedbackRecorded: number;
}> {
  const now = params.now ?? new Date();
  const nowMs = now.getTime();
  const cutoff72hMs = nowMs - 72 * 3_600_000;

  const sentDispatches = params.store.listDispatchQueue({ status: 'sent', limit: 40 });
  const dispatchByPostId = new Map(
    sentDispatches
      .filter((d) => d.sentPostId && /^\d{10,25}$/.test(d.sentPostId))
      .map((d) => [d.sentPostId!, d]),
  );

  const ownAccounts = params.store.listAccounts();
  const ownCorpusIds: string[] = [];
  for (const acct of ownAccounts) {
    const recent = params.store.listAccountPosts({ accountHandle: acct.handle, limit: 20 });
    for (const p of recent) {
      const ms = Date.parse(p.postedAt);
      if (Number.isFinite(ms) && ms >= cutoff72hMs && /^\d{10,25}$/.test(p.xPostId)) {
        ownCorpusIds.push(p.xPostId);
      }
    }
  }

  const allIds = Array.from(new Set([...dispatchByPostId.keys(), ...ownCorpusIds])).slice(0, 50);
  const byTweetId = new Map<string, XTweet>();

  if (allIds.length > 0) {
    try {
      const byIds = await params.provider.fetchTweetsByIds(allIds, 45);
      for (const t of byIds) byTweetId.set(t.id, t);
    } catch {
      // Fall through to recent-posts refresh per own account cleanly
    }
  }

  let ownAccountsScanned = 0;
  for (const acct of ownAccounts) {
    try {
      const recent = await params.provider.fetchUserRecentPosts(acct.handle, 20, 4);
      ownAccountsScanned += 1;
      for (const t of recent) {
        if (!t.isRetweet) byTweetId.set(t.id, t);
      }
    } catch {
      // Keep scanning other own accounts safely
    }
  }

  let postsRefreshed = 0;
  let feedbackRecorded = 0;
  const ownByLower = new Map(ownAccounts.map((a) => [a.handle.toLowerCase(), a]));

  for (const t of byTweetId.values()) {
    const cleanAuthor = cleanXHandle(t.authorHandle);
    const ownAcct = ownByLower.get(cleanAuthor.toLowerCase());
    const dispatch = dispatchByPostId.get(t.id);
    const targetAcct = ownAcct ?? (dispatch ? params.store.getAccountById(dispatch.socialAccountId) : null);
    if (!targetAcct) continue;

    const cleanText = stripUrlsForLengthCheck(t.text);
    if (cleanText.length >= 4) {
      params.store.upsertAccountPost({
        accountHandle: targetAcct.handle,
        socialAccountId: targetAcct.id,
        corpusRole: 'own',
        xPostId: t.id,
        postType: t.isReply ? 'reply' : t.isQuote ? 'quote' : 'original',
        inReplyToHandle: t.inReplyToHandle ?? null,
        url: t.url || `https://x.com/${targetAcct.handle}/status/${t.id}`,
        text: t.text,
        cleanText,
        likes: t.likes,
        replies: t.replies,
        reposts: t.reposts,
        quotes: t.quotes,
        bookmarks: t.bookmarks,
        views: t.views,
        postedAt: t.createdAtMs > 0 ? new Date(t.createdAtMs).toISOString() : t.createdAt || now.toISOString(),
      });
      postsRefreshed += 1;
    }

    if (dispatch) {
      const conv = params.store.getConversation(dispatch.conversationId);
      const sourceType: FeedbackSourceType =
        conv?.conversationType === 'outbound' ? 'outbound_reply' : 'inbound_reply';
      recordFeedbackOutcome(params.store, {
        handle: targetAcct.handle,
        sourceType,
        sourceId: dispatch.conversationId,
        postId: t.id,
        authorRepliedBack: t.replies > 0,
        bookmarks: t.bookmarks,
        replies: t.replies,
        quotes: t.quotes,
        impressions: t.views,
        now,
      });
      feedbackRecorded += 1;
    } else if (ownAcct && t.createdAtMs >= cutoff72hMs) {
      recordFeedbackOutcome(params.store, {
        handle: ownAcct.handle,
        sourceType: t.isReply ? 'outbound_reply' : 'campaign_post',
        sourceId: `auto_${t.id}`,
        postId: t.id,
        bookmarks: t.bookmarks,
        replies: t.replies,
        quotes: t.quotes,
        impressions: t.views,
        now,
      });
      feedbackRecorded += 1;
    }
  }

  return {
    checkedIds: allIds.length,
    ownAccountsScanned,
    postsRefreshed,
    feedbackRecorded,
  };
}
