import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildOwnPostsQuery,
  buildReplyRadarQuery,
  buildSwipeFileQuery,
  filterQualifyingRadarTweets,
  normalizeApifyTweet,
  rankScoreForTweet,
  type XTweet,
} from './apify.js';
import { countFirstLineWords, geminiEndpointForKey, parseGeminiApiKeys, sanitizeDraftText } from './draft.js';
import {
  formatHooksForPrompt,
  selectDailyHookPack,
  selectSundayHookPack,
  VIRAL_HOOKS,
} from './hooks.js';
import {
  chunkTelegramHtml,
  escapeHtml,
  formatDailyBriefHtml,
  formatReplyAlertHtml,
  formatSundayReviewHtml,
} from './telegram.js';

describe('apify query, filtering & ranking', () => {
  it('wraps OR handles in parentheses so reply/RT exclusions apply to every handle', () => {
    const since = new Date('2026-11-30T12:00:00Z');
    const q = buildReplyRadarQuery(['@xStocksFi', 'jessepollak'], since);
    assert.equal(
      q,
      '(from:xStocksFi OR from:jessepollak) -filter:replies -filter:retweets since:2026-11-30_12:00:00_UTC',
    );
    assert.equal(
      buildOwnPostsQuery(['@setova_xyz', 'SamyWalters'], since),
      '(from:setova_xyz OR from:SamyWalters) -filter:replies -filter:retweets since:2026-11-30',
    );
    assert.ok(buildSwipeFileQuery(since).includes('min_faves:150'));
  });

  it('drops replies, retweets, stale tweets, bare links, and short gm noise', () => {
    const now = Date.parse('2026-11-30T13:00:00Z');
    const sinceMs = now - 25 * 60_000;
    const rawItems = [
      {
        id: '1',
        text: '@someone nice!',
        createdAt: 'Mon Nov 30 12:55:00 +0000 2026',
        isReply: true,
        author: { userName: 'xStocksFi', name: 'xStocks', followers: 88000 },
      },
      {
        id: '2',
        text: 'RT @solana: big news',
        createdAt: 'Mon Nov 30 12:56:00 +0000 2026',
        isRetweet: true,
        author: { userName: 'xStocksFi', name: 'xStocks', followers: 88000 },
      },
      {
        id: '3',
        text: 'gm',
        createdAt: 'Mon Nov 30 12:57:00 +0000 2026',
        author: { userName: 'jessepollak', name: 'Jesse', followers: 350000 },
      },
      {
        id: '4',
        text: 'Older post from 2 hours ago that should be ignored by lookback window',
        createdAt: 'Mon Nov 30 10:00:00 +0000 2026',
        author: { userName: 'jessepollak', name: 'Jesse', followers: 350000 },
      },
      {
        id: '6',
        text: 'https://t.co/IJYg1MLfQY',
        createdAt: 'Mon Nov 30 12:54:00 +0000 2026',
        isQuote: true,
        quoted_tweet: {
          text: 'Some unrelated long tweet that was quote-tweeted with zero commentary.',
          author: { userName: 'someone' },
        },
        author: { userName: 'patfscott', name: 'Patrick', followers: 96000 },
      },
      {
        id: '5',
        text: 'Tokenized stocks onchain crossed 100k holders faster than anyone expected.',
        createdAt: 'Mon Nov 30 12:52:00 +0000 2026',
        bookmarkCount: 12,
        quoteCount: 3,
        replyCount: 5,
        retweetCount: 4,
        likeCount: 20,
        author: { userName: 'jessepollak', name: 'Jesse', followers: 350000 },
      },
    ];

    const normalized = rawItems
      .map((r) => normalizeApifyTweet(r))
      .filter((t): t is XTweet => t !== null);

    const kept = filterQualifyingRadarTweets(normalized, {
      allowedHandles: ['xStocksFi', 'jessepollak', 'patfscott'],
      sinceMs,
    });

    assert.equal(kept.length, 1);
    assert.equal(kept[0]?.id, '5');
    assert.equal(kept[0]?.bookmarks, 12);
    assert.equal(kept[0]?.quotes, 3);
    assert.equal(rankScoreForTweet(kept[0]!), 12 * 15 + 5 * 10 + 3 * 10 + 4 * 2 + 20);
  });
});

describe('draft sanitization & telegram formatting', () => {
  it('parses comma-separated Gemini keys and builds generativelanguage endpoint', () => {
    assert.deepEqual(parseGeminiApiKeys(' AQ.key1 , AQ.key2 , AQ.key1 '), ['AQ.key1', 'AQ.key2']);
    const endpoint = geminiEndpointForKey('AQ.test', 'gemini-3.5-flash-lite');
    assert.ok(endpoint.startsWith('https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent?key='));
  });

  it('strips stray em dashes and counts first-line hook words', () => {
    assert.equal(
      sanitizeDraftText('"One tap — straight to your wallet."'),
      'One tap, straight to your wallet.',
    );
    assert.equal(countFirstLineWords('Wall Street brags about 23/5.\n\nStill closed on weekends.'), 5);
  });

  it('formats quote-post radar alerts, 4-slot daily packs, and Sunday reviews cleanly', () => {
    assert.equal(escapeHtml('a < b & c > d'), 'a &lt; b &amp; c &gt; d');
    const tweet: XTweet = {
      id: '99',
      url: 'https://x.com/PreStocks/status/99',
      text: 'New 24/7 tokenized stock is live on Solana.',
      createdAt: 'Mon Nov 30 12:55:00 +0000 2026',
      createdAtMs: Date.parse('2026-11-30T12:55:00Z'),
      authorHandle: 'PreStocks',
      authorName: 'PreStocks',
      authorFollowers: 61500,
      likes: 10,
      replies: 2,
      reposts: 1,
      quotes: 1,
      bookmarks: 5,
      views: 500,
      isReply: false,
      isRetweet: false,
      isQuote: false,
      quotedText: null,
      quotedAuthor: null,
    };

    const radarHtml = formatReplyAlertHtml(
      tweet,
      {
        shouldReply: true,
        relevanceScore: 9,
        skipReason: null,
        recommendedAction: 'quote',
        whyReply: 'Major tokenized stock launch worth quoting same day',
        recommendedAccount: '@SamyWalters',
        drafts: [
          { label: 'Number / Example', text: 'Tested a 2-asset Solana stock buy in 9 seconds.' },
          { label: 'Counterpoint', text: 'Single tickers are step one; baskets come next.' },
          { label: 'Follow-up Question', text: 'How does weekend spread hold up?' },
        ],
      },
      Date.parse('2026-11-30T13:00:00Z'),
    );
    assert.ok(radarHtml.includes('QUOTE-POST (10x)'));
    assert.ok(radarHtml.includes('9/10 fit'));

    const dailyHtml = formatDailyBriefHtml(
      {
        debates: [
          { topic: '23/5 vs 24/7', winningSide: 'Burnout', sourceHandles: ['@BullTheoryio'], setovaAngle: 'Own a basket' },
        ],
        complaints: [{ handle: '@u', quote: 'hate bridging', url: 'https://x.com/u/status/1' }],
        bigPost: {
          slotLabel: '16:30 Big Post (Pre-US Open)',
          account: '@setova_xyz',
          selfReplyReminder: 'Browse: https://app.setova.xyz',
          variations: [
            { label: 'Debate Hook', hookCode: 'H28', text: 'Line one.', hookWordCount: 2 },
            { label: 'Contrarian Logic', hookCode: 'H12*', text: 'Line two.', hookWordCount: 2 },
            { label: 'Buyer Words', hookCode: 'H35', text: 'Line three.', hookWordCount: 2 },
          ],
        },
        lightSlots: [
          { slotLabel: '19:30 Light', account: '@SamyWalters', angle: 'Check-in', hookCode: 'H24*', hookWordCount: 3, text: 'Quick builder note.' },
        ],
      },
      '2026-12-01',
    );
    assert.ok(dailyHtml.includes("Today's Big Post"));
    assert.ok(dailyHtml.includes('+15 min self-reply'));
    assert.ok(dailyHtml.includes('[H12*]'));
    assert.ok(dailyHtml.includes('[H24*]'));

    const sundayHtml = formatSundayReviewHtml(
      {
        topOwnPosts: [{ handle: '@setova_xyz', url: 'https://x.com/setova_xyz/status/1', statsLine: '56 views', whyItWorked: 'Timely' }],
        repackagedWinner: {
          sourceUrl: 'https://x.com/setova_xyz/status/1',
          coreIdea: '23/5 vs 24/7 baskets',
          variations: [
            { label: 'Short Take', text: 'Short take.', hookWordCount: 2 },
            { label: 'Mini-List', text: 'List take.', hookWordCount: 2 },
            { label: 'Question', text: 'Question take?', hookWordCount: 2 },
          ],
        },
        swipeFile: [{ handle: '@phantom', url: 'https://x.com/phantom/status/1', whyItBlewUp: 'Short hook' }],
        weeklyGiveaway: {
          assetTitle: 'AI Risk Checklist',
          whatToGiveAway: 'Free 1-page PDF',
          oneAskCta: 'Reply RISK',
          draftPost: 'Made a 1-page risk checklist. Reply RISK.',
        },
      },
      '2026-12-06',
    );
    assert.ok(sundayHtml.includes('Sunday 20-Min X Winner Review'));
    assert.ok(sundayHtml.includes('Repackage Your #1 Winner'));
  });

  it('chunks long Telegram HTML messages cleanly under limit', () => {
    const big = Array.from({ length: 10 }, (_, i) => `Paragraph ${i} ${'x'.repeat(600)}`).join('\n\n');
    const chunks = chunkTelegramHtml(big, 1500);
    assert.ok(chunks.length >= 4);
    for (const c of chunks) {
      assert.ok(c.length <= 1500);
    }
  });
});

describe('50-hook curated swipe library & daily rotation', () => {
  it('stores all 50 hooks with all 10 starred top performers and excludes avoided AI-tell hooks', () => {
    assert.equal(VIRAL_HOOKS.length, 50);
    assert.deepEqual(
      VIRAL_HOOKS.map((h) => h.id),
      Array.from({ length: 50 }, (_, i) => i + 1),
    );
    const starredIds = VIRAL_HOOKS.filter((h) => h.starred).map((h) => h.id);
    assert.deepEqual(starredIds, [12, 17, 18, 21, 23, 24, 34, 36, 43, 49]);

    const avoidedIds = new Set(VIRAL_HOOKS.filter((h) => h.fit === 'avoid').map((h) => h.id));
    for (const bannedId of [3, 6, 8, 10, 11, 15, 26, 27, 39, 45, 47]) {
      assert.ok(avoidedIds.has(bannedId), `expected hook #${bannedId} to be avoided`);
    }

    const day1 = selectDailyHookPack('2026-12-03');
    const day2 = selectDailyHookPack('2026-12-04');
    const sunday = selectSundayHookPack('2026-12-06');

    const selectedAll = [
      ...day1.bigDebate,
      ...day1.bigContrarian,
      ...day1.bigBuyer,
      ...day1.lightSlots,
      ...sunday.repackage,
      ...sunday.giveaway,
    ];
    for (const hook of selectedAll) {
      assert.notEqual(hook.fit, 'avoid');
      assert.ok(!avoidedIds.has(hook.id));
    }
    assert.ok(day1.bigContrarian.some((h) => h.starred));
    assert.ok(day1.bigBuyer.some((h) => h.starred));
    assert.ok(sunday.repackage.some((h) => h.starred));
    assert.ok(sunday.giveaway.some((h) => h.starred));

    const sig1 = day1.bigDebate.map((h) => h.id).join(',') + '|' + day1.lightSlots.map((h) => h.id).join(',');
    const sig2 = day2.bigDebate.map((h) => h.id).join(',') + '|' + day2.lightSlots.map((h) => h.id).join(',');
    assert.notEqual(sig1, sig2);

    const formatted = formatHooksForPrompt(day1.bigContrarian);
    assert.ok(formatted.includes('[H'));
  });
});
