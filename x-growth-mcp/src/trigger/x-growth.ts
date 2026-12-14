import { schedules, task, tasks } from '@trigger.dev/sdk';
import {
  buildDailyComplaintsQuery,
  buildDailyDebatesQuery,
  buildOwnPostsQuery,
  buildReplyRadarQuery,
  buildSwipeFileQuery,
  filterQualifyingRadarTweets,
  runApifyXSearch,
  type XTweet,
} from '../apify.js';
import { DEFAULT_RADAR_LOOKBACK_MINUTES, requireRuntimeEnv } from '../config.js';
import { draftDailyPlaybook, draftRepliesForTweet, draftSundayReview } from '../draft.js';
import {
  formatDailyBriefHtml,
  formatReplyAlertHtml,
  formatSundayReviewHtml,
  sendTelegramHtml,
} from '../telegram.js';

/**
 * Job 2a — Runs every 10 minutes during active CT hours (12:00–00:50 Asia/Tehran).
 * Queries all monitored reply-list handles in ONE Apify call, pre-filters noise,
 * then triggers idempotent per-tweet relevance + draft workers.
 */
export const xReplyRadar = schedules.task({
  id: 'x-reply-radar',
  machine: 'micro',
  cron: {
    pattern: '*/10 12-23,0 * * *',
    timezone: 'Asia/Tehran',
    environments: ['PRODUCTION'],
  },
  run: async (payload) => {
    const env = requireRuntimeEnv();
    const nowMs = new Date(payload.timestamp).getTime();
    const sinceDate = new Date(nowMs - DEFAULT_RADAR_LOOKBACK_MINUTES * 60_000);
    const query = buildReplyRadarQuery(env.replyHandles, sinceDate);

    const raw = await runApifyXSearch({
      token: env.apifyToken,
      searchTerms: [query],
      queryType: 'Latest',
      maxItems: 25,
    });

    const qualifying = filterQualifyingRadarTweets(raw, {
      allowedHandles: env.replyHandles,
      sinceMs: sinceDate.getTime(),
    });

    const triggered: string[] = [];
    for (const tweet of qualifying.slice(0, 5)) {
      await tasks.trigger<typeof xDraftReplyAlert>('x-draft-reply-alert', tweet, {
        idempotencyKey: `x-reply-alert:${tweet.id}`,
        idempotencyKeyTTL: '48h',
      });
      triggered.push(tweet.id);
    }

    return {
      ok: true,
      scanned: raw.length,
      qualifying: qualifying.length,
      triggeredCount: triggered.length,
      triggeredIds: triggered,
    };
  },
});

/**
 * Job 2b — Idempotent per-tweet worker: checks Setova relevance (>= minRelevanceScore),
 * classifies reply vs same-day quote-post (10x weight), drafts 3 high-signal options,
 * and pings Telegram only when relevant.
 */
export const xDraftReplyAlert = task({
  id: 'x-draft-reply-alert',
  machine: 'micro',
  retry: { maxAttempts: 2 },
  run: async (tweet: XTweet) => {
    const env = requireRuntimeEnv();
    const drafts = await draftRepliesForTweet(env.geminiApiKey, tweet, env.minRelevanceScore);
    if (!drafts.shouldReply) {
      return {
        ok: true,
        skipped: true,
        tweetId: tweet.id,
        author: tweet.authorHandle,
        relevanceScore: drafts.relevanceScore,
        skipReason: drafts.skipReason,
      };
    }
    const html = formatReplyAlertHtml(tweet, drafts);
    const sent = await sendTelegramHtml({
      botToken: env.telegramBotToken,
      fallbackBotToken: env.fallbackTelegramBotToken,
      chatId: env.telegramChatId,
      html,
    });
    return {
      ok: true,
      skipped: false,
      tweetId: tweet.id,
      author: tweet.authorHandle,
      recommendedAction: drafts.recommendedAction,
      relevanceScore: drafts.relevanceScore,
      usedFallbackBot: sent.usedFallbackBot,
      messageIds: sent.messageIds,
    };
  },
});

/**
 * Job 1 — Runs daily at 16:00 Asia/Tehran (90 min before US Market Open peak).
 * Combines @RuzTV's live debate/complaint scan with @tobiadonadon_'s 4-slot schedule
 * (3 variations for today's Big Post + 3 light slots, 10-hook filtered, 1 ask per post).
 */
export const xDailyBrief = schedules.task({
  id: 'x-daily-brief',
  machine: 'micro',
  cron: {
    pattern: '0 16 * * *',
    timezone: 'Asia/Tehran',
    environments: ['PRODUCTION'],
  },
  run: async (payload) => {
    const env = requireRuntimeEnv();
    const now = new Date(payload.timestamp);
    const debatesSince = new Date(now.getTime() - 36 * 3_600_000);
    const complaintsSince = new Date(now.getTime() - 14 * 86_400_000);

    const [debatesRaw, complaintsRaw] = await Promise.all([
      runApifyXSearch({
        token: env.apifyToken,
        searchTerms: [buildDailyDebatesQuery(debatesSince)],
        queryType: 'Top',
        maxItems: 30,
      }),
      runApifyXSearch({
        token: env.apifyToken,
        searchTerms: [buildDailyComplaintsQuery(complaintsSince)],
        queryType: 'Top',
        maxItems: 25,
      }),
    ]);

    const debates = debatesRaw.filter((t) => !t.isRetweet);
    const complaints = complaintsRaw.filter((t) => !t.isRetweet && !t.isReply);

    const dateLabel = now.toISOString().slice(0, 10);
    const playbook = await draftDailyPlaybook(
      env.geminiApiKey,
      debates,
      complaints,
      env.dailySlots,
      dateLabel,
    );
    const html = formatDailyBriefHtml(playbook, dateLabel);
    const sent = await sendTelegramHtml({
      botToken: env.telegramBotToken,
      fallbackBotToken: env.fallbackTelegramBotToken,
      chatId: env.telegramChatId,
      html,
    });

    return {
      ok: true,
      dateLabel,
      debatesScanned: debates.length,
      complaintsScanned: complaints.length,
      usedFallbackBot: sent.usedFallbackBot,
      messageIds: sent.messageIds,
    };
  },
});

/**
 * Job 3 — Runs every Sunday at 18:00 Asia/Tehran (Tobi Step 05: 20-Min Winner Review).
 * Ranks last 7 days of own posts by bookmarks/replies/quotes, repackages #1 winner 3 ways,
 * pulls 5 niche swipe-file winners, and suggests 1 weekly free giveaway asset.
 */
export const xSundayReview = schedules.task({
  id: 'x-sunday-review',
  machine: 'micro',
  cron: {
    pattern: '0 18 * * 0',
    timezone: 'Asia/Tehran',
    environments: ['PRODUCTION'],
  },
  run: async (payload) => {
    const env = requireRuntimeEnv();
    const now = new Date(payload.timestamp);
    const sevenDaysAgo = new Date(now.getTime() - 7 * 86_400_000);

    const [ownRaw, swipeRaw] = await Promise.all([
      runApifyXSearch({
        token: env.apifyToken,
        searchTerms: [buildOwnPostsQuery(env.ownHandles, sevenDaysAgo)],
        queryType: 'Latest',
        maxItems: 40,
      }),
      runApifyXSearch({
        token: env.apifyToken,
        searchTerms: [buildSwipeFileQuery(sevenDaysAgo)],
        queryType: 'Top',
        maxItems: 30,
      }),
    ]);

    const ownHandlesLower = new Set(env.ownHandles.map((h) => h.toLowerCase()));
    const ownPosts = ownRaw.filter(
      (t) => !t.isRetweet && !t.isReply && ownHandlesLower.has(t.authorHandle.toLowerCase()),
    );
    const swipePosts = swipeRaw.filter((t) => !t.isRetweet && !t.isReply);

    const dateLabel = now.toISOString().slice(0, 10);
    const review = await draftSundayReview(env.geminiApiKey, ownPosts, swipePosts, dateLabel);
    const html = formatSundayReviewHtml(review, dateLabel);
    const sent = await sendTelegramHtml({
      botToken: env.telegramBotToken,
      fallbackBotToken: env.fallbackTelegramBotToken,
      chatId: env.telegramChatId,
      html,
    });

    return {
      ok: true,
      dateLabel,
      ownPostsScanned: ownPosts.length,
      swipeScanned: swipePosts.length,
      usedFallbackBot: sent.usedFallbackBot,
      messageIds: sent.messageIds,
    };
  },
});
