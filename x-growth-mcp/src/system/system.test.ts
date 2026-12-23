import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { describe, it } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type { XTweet } from '../apify.js';
import { callRoutedLlmJson } from '../draft.js';
import {
  clearXToolsReadCacheForTests,
  fetchAccountsFeed,
  fetchTickerPulse,
} from './x-tools-api.js';
import { createXGrowthHttpServer } from '../mcp/http.js';
import { createXGrowthMcpServer } from '../mcp/server.js';
import { buildAnalyticsReport } from './analytics.js';
import {
  buildGitHubPostPrompt,
  evaluateMajorPush,
  parseGitHubRepoInput,
  pollGitHubRepoCommits,
  verifyGitHubWebhookSignature,
} from './github.js';
import { harvestGoodXReplies } from './reply-patterns.js';
import {
  extractTweetsFromGraphQlPayload,
  extractUserProfileFromGraphQlPayload,
  getXBrowserSessionStatus,
  parseSsrProfileFromDomText,
  saveXBrowserSession,
} from './browser-harvester.js';
import {
  buildSemanticVoiceCloningRagBlock,
  buildVoiceCloningRagBlock,
  computeAccountVoiceDna,
  findRelevantHistoricalPosts,
  ingestAccountCorpus,
  ingestTweetsIntoCorpus,
  normalizeInspirationMix,
} from './corpus.js';
import {
  collectPublishedMetricsTick,
} from './optimizer.js';
import {
  formatPgVectorLiteral,
  syncWorkspaceVectorsFromSqlite,
  type PgVectorStore,
  type SemanticVectorUpsertInput,
} from './vectors.js';
import {
  callVertexGeminiJson,
  embedTextsWithVertex,
  resetVertexTokenCache,
  type VertexConfig,
} from './vertex.js';
import {
  formatGbrainMemoryPromptBlock,
  queryGbrainMemory,
  renderPersonGbrainPage,
  renderProjectGbrainPage,
  renderSteeringGbrainPage,
  resetGbrainInitStateForTests,
  syncStoreToGbrain,
  type GbrainCommandRunner,
} from './gbrain.js';
import {
  buildAutonomyReadinessReport,
  buildLearningPromptBlock,
  buildRegenerationSteeringPromptBlock,
  evaluateNegativeSkipPenalty,
  REGENERATE_PRESETS,
} from './learning.js';
import {
  buildPlaybookPostPrompt,
  generatePlaybookPostOptions,
  syncPlaybookWatchlistToAccounts,
} from './playbooks.js';
import {
  findFocalArticleIndex,
  getBrowserLikeSafetyStatus,
  getBrowserReplySafetyStatus,
  likePostViaBrowser,
  parseCreateTweetGraphqlResult,
  parseFavoriteTweetGraphqlResult,
  publishPostViaBrowser,
  publishThreadViaBrowser,
  quotePostViaBrowser,
  replyPostViaBrowser,
  resolveStrictAccountBrowserSession,
} from './browser-harvester.js';
import {
  analyzeThreadPeerReplies,
  buildPeerRepliesPromptBlock,
  checkPeerReplyEcho,
} from './thread-context.js';
import {
  syncWatchlistFromEngagements,
  syncWatchlistFromLikes,
} from './watchlist-sync.js';
import {
  addCampaignPost,
  BROWSER_QUEUED_POST_MARKER,
  createCustomCampaign,
  createThirtyDayCampaign,
  processDueBrowserCampaignPosts,
  scheduleApprovedPostsInPostiz,
  syncPostizIntegrations,
  updateAndAuditCampaignPost,
} from './campaign.js';
import {
  assertSafePublicUrl,
  classifyProfileLinkRelationship,
  decideEngagementAction,
  extractExternalUrlsFromTweet,
  fetchAndClassifyAuthorLink,
  fetchLinkedContext,
  fetchWebsiteData,
} from './context-reader.js';
import {
  computeCrmPriorityBoost,
  detectSuspectedBot,
  gradeReplyGroxStyle,
  isPersonOnCooldown,
  shouldContinueThread,
} from './crm.js';
import { DEFAULT_RANKING_WEIGHTS, extractTweetTimestampIso, GrowthStore } from './db.js';
import {
  approveAndQueueDispatch,
  buildXOAuthAuthorizeUrl,
  completeXOAuthCallback,
  computeActiveSessionHours,
  computeHumanSendTime,
  createEnvDirectReplySender,
  isHourInAwakeWindow,
  listXOAuthAccountStatuses,
  loadDispatchSafety,
  processDueDispatches,
  saveDispatchSafety,
} from './dispatcher.js';
import {
  applyWatchlistOptimization,
  buildClosedLoopOptimizationReport,
  recordFeedbackOutcome,
} from './optimizer.js';
import {
  buildReplyGenerationPrompt,
  buildSearchLanguageSuffix,
  classifyInboundInteraction,
  discoverOutboundOpportunities,
  extractPostArgument,
  generateThreeReplyOptions,
  matchesAllowedLanguages,
  purgeNonAllowedLanguageConversations,
  scanInboundInteractions,
  scoreOutboundCandidate,
  selectReplyModeForPost,
  validateReplySpecificity,
} from './engagement.js';
import { PostizClient } from './postiz.js';
import type { XDataProvider } from './provider.js';
import {
  runInboundSchedulerTick,
  runOutboundSchedulerTick,
  startGrowthSchedulerWithRedis,
} from './scheduler.js';
import { parseRedisConnectionOptions } from './bullmq-scheduler.js';
import {
  buildWeeklySelfTuningDigest,
  formatWeeklyDigestTelegramHtml,
  LAST_WEEKLY_DIGEST_AT_KEY,
  sendWeeklySelfTuningDigest,
} from './digest.js';
import { buildConversationTelegramCard, GrowthTelegramBot } from './telegram-bot.js';

function makeTweet(overrides: Partial<XTweet> & { id: string; text: string }): XTweet {
  return {
    id: overrides.id,
    url: overrides.url ?? `https://x.com/${overrides.authorHandle ?? 'builder1'}/status/${overrides.id}`,
    text: overrides.text,
    createdAt: overrides.createdAt ?? 'Fri Dec 06 14:00:00 +0000 2026',
    createdAtMs: overrides.createdAtMs ?? Date.parse('2026-12-06T14:00:00Z'),
    authorHandle: overrides.authorHandle ?? 'builder1',
    authorName: overrides.authorName ?? 'Builder One',
    authorFollowers: overrides.authorFollowers ?? 18_500,
    likes: overrides.likes ?? 28,
    replies: overrides.replies ?? 9,
    reposts: overrides.reposts ?? 4,
    quotes: overrides.quotes ?? 2,
    bookmarks: overrides.bookmarks ?? 11,
    views: overrides.views ?? 1_800,
    isReply: overrides.isReply ?? false,
    isRetweet: overrides.isRetweet ?? false,
    isQuote: overrides.isQuote ?? false,
    quotedText: overrides.quotedText ?? null,
    quotedAuthor: overrides.quotedAuthor ?? null,
    inReplyToHandle: overrides.inReplyToHandle ?? null,
    inReplyToId: overrides.inReplyToId ?? null,
  };
}

describe('Phase 1 & 2: Persistent profiles, 30-day campaign, and unmodified Postiz API bridge', () => {
  it('seeds separate @samywalters (personal) and @setova_xyz (brand) profiles and builds exact 30-day campaign with Dec 25 post', () => {
    const store = new GrowthStore(':memory:');
    try {
      const accounts = store.listAccounts();
      assert.equal(accounts.length, 2);
      const personal = store.getAccountByHandle('@samywalters')!;
      const brand = store.getAccountByHandle('@setova_xyz')!;
      assert.equal(personal.accountType, 'personal');
      assert.equal(brand.accountType, 'brand');
      assert.notDeepEqual(personal.voiceProfile.tone, brand.voiceProfile.tone);

      const { campaign, posts } = createThirtyDayCampaign(store, {
        startDate: '2026-12-06',
        defaultPublishHourUtc: 14,
      });
      assert.equal(campaign.startDate, '2026-12-06');
      assert.equal(campaign.endDate, '2027-01-04');
      assert.equal(posts.length, 30);

      // Verify exact pillar distribution from Handoff §3
      const counts = new Map<string, number>();
      for (const p of posts) counts.set(p.contentPillar, (counts.get(p.contentPillar) ?? 0) + 1);
      assert.equal(counts.get('defi_education'), 9);
      assert.equal(counts.get('product_demo'), 8);
      assert.equal(counts.get('opinion_contrarian'), 6);
      assert.equal(counts.get('market_commentary'), 5);
      assert.equal(counts.get('founder_update'), 1);
      assert.equal(counts.get('christmas'), 1);

      // Personal 60-65% (18/30 = 60%), Brand 35-40% (12/30 = 40%)
      const personalPosts = posts.filter((p) => p.accountType === 'personal');
      const brandPosts = posts.filter((p) => p.accountType === 'brand');
      assert.equal(personalPosts.length, 18);
      assert.equal(brandPosts.length, 12);

      // Christmas post pinned strictly to Dec 25!
      const xmas = posts.find((p) => p.contentPillar === 'christmas')!;
      assert.equal(xmas.scheduledAt?.slice(0, 10), '2026-12-25');
      assert.equal(xmas.accountHandle, '@setova_xyz');

      // Market commentary posts remain flexible (not pre-scheduled weeks ahead)
      for (const m of posts.filter((p) => p.contentPillar === 'market_commentary')) {
        assert.equal(m.flexibleTiming, true);
        assert.equal(m.scheduledAt, null);
      }
    } finally {
      store.close();
    }
  });

  it('syncs Postiz integrations and schedules only audited approved posts via /public/v1/posts', async () => {
    const store = new GrowthStore(':memory:');
    const apiCalls: Array<{ method: string; url: string; body?: unknown }> = [];
    const mockFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      apiCalls.push({ method, url, body });

      if (url.endsWith('/integrations')) {
        return new Response(
          JSON.stringify([
            { id: 'int_sam', name: 'Sam', identifier: 'x', profile: 'samywalters' },
            { id: 'int_setova', name: 'Setova', identifier: 'x', profile: 'setova_xyz' },
          ]),
          { status: 200 },
        );
      }
      if (url.endsWith('/posts') && method === 'POST') {
        return new Response(JSON.stringify([{ postId: 'pz_post_123' }]), { status: 201 });
      }
      return new Response('{}', { status: 200 });
    };

    try {
      const postiz = new PostizClient({
        baseUrl: 'http://postiz:5000',
        apiKey: 'pz_test_key',
        fetchImpl: mockFetch,
      });

      const sync = await syncPostizIntegrations(store, postiz);
      assert.equal(sync.matched.length, 2);
      assert.equal(store.getAccountByHandle('setova_xyz')?.connectedIntegrationId, 'int_setova');

      const { campaign, posts } = createThirtyDayCampaign(store, { startDate: '2026-12-06' });
      const goodPost = posts[0]!;
      const badPost = posts[1]!;

      // Good audited post (<=12 words on line 1)
      const updGood = updateAndAuditCampaignPost(store, goodPost.id, {
        content: 'Use your crypto wallet inside ChatGPT with Setova MCP.\n\nAI prepares the review. Only your wallet signs the trade.',
        status: 'approved',
      });
      assert.equal(updGood.audit?.status, 'PASS');

      // Bad post with link in tweet 1 (should be refused before hitting Postiz!)
      const updBad = updateAndAuditCampaignPost(store, badPost.id, {
        content: 'Check out https://app.setova.xyz right now! Thoughts?',
        status: 'approved',
      });
      assert.equal(updBad.audit?.status, 'FAIL');

      const sched = await scheduleApprovedPostsInPostiz(store, postiz, {
        campaignId: campaign.id,
        mode: 'schedule',
      });
      assert.equal(sched.scheduled.length, 1);
      assert.equal(sched.scheduled[0]?.postizPostId, 'pz_post_123');
      assert.equal(sched.skipped.length, 1);
      assert.ok(sched.skipped[0]?.reason.includes('Failed pre-publish audit'));
      assert.equal(store.getCampaignPost(goodPost.id)?.status, 'scheduled');
    } finally {
      store.close();
    }
  });
});

describe('Phase 3 & 4: Outbound 100-post queue ranker & checkpointed inbound monitor', () => {
  it('ranks outbound candidates with 5-signal weights, deduplicates across runs, and generates 3 distinct reply styles', async () => {
    const store = new GrowthStore(':memory:');
    const now = new Date('2026-12-06T15:00:00Z');
    const goodTweet = makeTweet({
      id: '3000000000001',
      authorHandle: 'defi_builder',
      authorFollowers: 24_000,
      text: 'How are teams handling non-custodial wallet permissions for AI agents in DeFi portfolios? Handing an LLM a hot key feels crazy.',
      createdAtMs: now.getTime() - 45 * 60_000,
      likes: 45,
      replies: 18,
      bookmarks: 22,
    });
    const spamTweet = makeTweet({
      id: '3000000000002',
      authorHandle: 'spambot',
      text: 'Drop your wallet address for free airdrop whitelist spot!',
      createdAtMs: now.getTime() - 10 * 60_000,
    });

    const mockProvider: XDataProvider = {
      name: 'mock',
      searchTweets: async () => [goodTweet, spamTweet],
      fetchTweetsByIds: async () => [],
      fetchUserRecentPosts: async () => [],
      fetchInboundInteractions: async () => [],
    };

    try {
      const personal = store.getAccountByHandle('samywalters')!;
      const scored = scoreOutboundCandidate(goodTweet, personal, DEFAULT_RANKING_WEIGHTS, now.getTime());
      assert.ok(scored.totalScore >= 60);
      assert.ok(scored.breakdown.freshness === 100);

      const run1 = await discoverOutboundOpportunities({
        store,
        provider: mockProvider,
        accountHandle: 'samywalters',
        targetAddCount: 10,
        now,
      });
      assert.equal(run1.insertedCount, 1);
      assert.equal(run1.added[0]?.suggestion?.alternativeSuggestions.length, 3);
      assert.deepEqual(
        run1.added[0]?.suggestion?.alternativeSuggestions.map((o) => o.style),
        ['insightful', 'opinionated', 'conversational'],
      );

      // Re-run with same tweet -> strictly deduplicated!
      const run2 = await discoverOutboundOpportunities({
        store,
        provider: mockProvider,
        accountHandle: 'samywalters',
        targetAddCount: 10,
        now,
      });
      assert.equal(run2.insertedCount, 0);
      assert.equal(run2.duplicateCount, 1);
    } finally {
      store.close();
    }
  });

  it('classifies inbound interactions, preserves cursor on failure, and skips spam automatically', async () => {
    const store = new GrowthStore(':memory:');
    const now = new Date('2026-12-06T15:00:00Z');
    const supportTweet = makeTweet({
      id: '4000000000001',
      authorHandle: 'realuser',
      text: '@setova_xyz my smart wallet connection is stuck on Base review, can you help?',
      isReply: true,
    });
    const spamTweet = makeTweet({
      id: '4000000000002',
      authorHandle: 'scammer',
      text: '@samywalters claim now 100x gem airdrop!',
      isReply: true,
    });

    assert.equal(classifyInboundInteraction(supportTweet).category, 'support_request');
    assert.equal(classifyInboundInteraction(supportTweet).priority, 'high');
    assert.equal(classifyInboundInteraction(spamTweet).category, 'spam');

    // Failure must NOT advance cursor and must track consecutiveFailures
    const failingProvider: XDataProvider = {
      name: 'failing',
      searchTweets: async () => [],
      fetchTweetsByIds: async () => [],
      fetchUserRecentPosts: async () => [],
      fetchInboundInteractions: async () => {
        throw new Error('503 Upstream Apify temporary outage');
      },
    };

    try {
      await assert.rejects(
        () => scanInboundInteractions({ store, provider: failingProvider, now }),
        /cursor NOT advanced/,
      );
      const failedCursor = store.getCursor('inbound:samywalters,setova_xyz');
      assert.equal(failedCursor?.lastSeenAt, null);
      assert.equal(failedCursor?.consecutiveFailures, 1);

      const okProvider: XDataProvider = {
        name: 'ok',
        searchTweets: async () => [],
        fetchTweetsByIds: async () => [],
        fetchUserRecentPosts: async () => [],
        fetchInboundInteractions: async () => [supportTweet, spamTweet],
      };

      const scan = await scanInboundInteractions({ store, provider: okProvider, now });
      assert.equal(scan.newCount, 2);
      assert.equal(scan.highPriorityCount, 1);

      const pending = store.listConversations({
        conversationType: ['inbound_reply', 'inbound_mention'],
        status: ['new'],
      });
      assert.equal(pending.length, 1);
      assert.equal(pending[0]?.inboundCategory, 'support_request');
      assert.equal(pending[0]?.accountHandle, '@setova_xyz');
    } finally {
      store.close();
    }
  });
});

describe('Phase 5 & 6: Interactive Telegram bot, Analytics Dashboard, and full MCP OS tools', () => {
  it('handles Telegram commands, auth lock, pause/resume, inline callbacks, and alert deduplication', async () => {
    const store = new GrowthStore(':memory:');
    const sentCalls: Array<{ method: string; body: Record<string, unknown> }> = [];
    const mockFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      const method = url.split('/').pop() ?? '';
      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
      sentCalls.push({ method, body });
      return new Response(JSON.stringify({ ok: true, result: { message_id: 777 } }), { status: 200 });
    };

    try {
      const bot = new GrowthTelegramBot({
        botToken: 'test-bot-token',
        authorizedChatId: '12345',
        store,
        fetchImpl: mockFetch,
      });

      // Unauthorized user gets ignored
      assert.equal(await bot.handleCommand('/stats', '99999'), null);

      // Pause & resume commands
      const pausedReply = await bot.handleCommand('/pause', '12345');
      assert.ok(pausedReply?.includes('paused'));
      assert.equal(store.isNotificationsPaused(), true);

      const acct = store.getAccountByHandle('samywalters')!;
      const { record: conv } = store.upsertConversation({
        socialAccountId: acct.id,
        sourcePostId: '5000000000001',
        authorHandle: 'founderx',
        originalPostUrl: 'https://x.com/founderx/status/5000000000001',
        originalPostText: 'What wallet UX still feels broken in 2026?',
        conversationType: 'outbound',
        relevanceScore: 88,
      });
      store.upsertReplySuggestion({
        conversationId: conv.id,
        socialAccountId: acct.id,
        suggestedText: 'bridging before you can even test a $5 swap.',
        alternativeSuggestions: [],
      });
      const fullConv = store.getConversation(conv.id)!;

      // Alert blocked while paused
      const blocked = await bot.sendConversationAlert(fullConv, 'outbound_opportunity');
      assert.equal(blocked.sent, false);

      // Resume -> first alert succeeds, second is deduplicated!
      await bot.handleCommand('/resume', '12345');
      const first = await bot.sendConversationAlert(fullConv, 'outbound_opportunity');
      assert.equal(first.sent, true);
      const dup = await bot.sendConversationAlert(fullConv, 'outbound_opportunity');
      assert.equal(dup.sent, false);

      // Inline callback: Copy -> sends clean text, Mark Published -> updates analytics
      const copyRes = await bot.handleCallback('cb1', `copy:${conv.id}`, '12345');
      assert.equal(copyRes.handled, true);
      const pubRes = await bot.handleCallback('cb2', `pub:${conv.id}`, '12345');
      assert.equal(pubRes.handled, true);
      assert.equal(store.getConversation(conv.id)?.status, 'published');

      const report = buildAnalyticsReport(store);
      assert.equal(report.totals.manualRepliesSent, 1);
    } finally {
      store.close();
    }
  });

  it('exposes the full Social Growth OS over MCP and serves authenticated /dashboard HTML', async () => {
    const store = new GrowthStore(':memory:');
    const server = createXGrowthMcpServer({
      store,
      getApifyToken: () => 'test-apify',
    });

    const [ct, st] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: 'os-test', version: '1.0.0' });
    await Promise.all([server.connect(st), client.connect(ct)]);

    try {
      const profiles = await client.callTool({ name: 'x_profile_list', arguments: {} });
      assert.equal((profiles.structuredContent as { accounts: unknown[] }).accounts.length, 2);

      const created = await client.callTool({
        name: 'x_campaign_create',
        arguments: { start_date: '2026-12-06' },
      });
      assert.equal((created.structuredContent as { postCount: number }).postCount, 30);

      const dash = await client.callTool({
        name: 'x_analytics_dashboard',
        arguments: {
          record_snapshot: {
            handle: '@setova_xyz',
            post_id: '2127052951634186669',
            impressions: 560,
            bookmarks: 14,
            replies: 6,
            likes: 18,
          },
        },
      });
      const report = dash.structuredContent as { totals: { totalBookmarks: number } };
      assert.equal(report.totals.totalBookmarks, 14);

      // Verify /dashboard HTTP auth + HTML output
      const httpServer = createXGrowthHttpServer({
        apiKey: 'dash-secret',
        deps: { store, getApifyToken: () => 'test-apify' },
      });
      await new Promise<void>((resolve) => httpServer.listen(0, '127.0.0.1', () => resolve()));
      const { port } = httpServer.address() as AddressInfo;
      try {
        const unauth = await fetch(`http://127.0.0.1:${port}/dashboard`);
        assert.equal(unauth.status, 401);
        const okDash = await fetch(`http://127.0.0.1:${port}/dashboard?key=dash-secret`);
        assert.equal(okDash.status, 200);
        const html = await okDash.text();
        assert.ok(html.includes('Setova Social Growth OS'));
        assert.ok(html.includes('@samywalters'));
        assert.ok(html.includes('@setova_xyz'));
      } finally {
        await new Promise<void>((resolve) => httpServer.close(() => resolve()));
      }
    } finally {
      await client.close();
      await server.close();
      store.close();
    }
  });
});

describe('Reply specificity gate, strict inbound relevance filter, and manual Telegram approval cards', () => {
  it('rejects generic paste-anywhere replies and retries/grounds replies in the post argument', async () => {
    const store = new GrowthStore(':memory:');
    try {
      const account = store.getAccountByHandle('samywalters')!;
      const tweet = makeTweet({
        id: '6000000000001',
        authorHandle: 'infra_dev',
        text: 'Comparing ZeroDev session keys vs raw EOA approvals for recurring USDC buys on Base: revoking scoped spend limits feels way safer than infinite allowances.',
      });

      const arg = extractPostArgument(tweet.text);
      assert.ok(arg.entities.length > 0);
      assert.ok(arg.contentTerms.some((t) => t.includes('session') || t.includes('zerodev') || t.includes('allowances')));

      // Generic paste-anywhere replies MUST be rejected
      const generic1 = validateReplySpecificity(
        'Great point! Most teams try to fix this with more dashboards when the real bottleneck is trust.',
        tweet.text,
      );
      assert.equal(generic1.ok, false);

      const generic2 = validateReplySpecificity(
        'Totally agree, UX matters way more than extra steps in crypto right now.',
        tweet.text,
      );
      assert.equal(generic2.ok, false);

      // Argument-grounded reply MUST pass
      const specific = validateReplySpecificity(
        'ZeroDev session keys beat infinite allowances because revoking a bounded spend limit does not expose the rest of the Base wallet.',
        tweet.text,
      );
      assert.equal(specific.ok, true);
      assert.ok(specific.overlapTerms.length >= 2);

      // Mock Gemini: 1st call returns generic slop -> must trigger 1 retry -> 2nd call returns grounded replies
      let geminiCalls = 0;
      const options = await generateThreeReplyOptions({
        tweet,
        account,
        topic: 'Wallet & self-custody',
        geminiApiKey: 'mock-gemini-key',
        geminiJson: async <T>() => {
          geminiCalls += 1;
          if (geminiCalls === 1) {
            return {
              options: [
                { style: 'insightful', text: 'Great point! Keeping UX clean matters way more than extra steps.' },
                { style: 'opinionated', text: '100% agree, most teams ignore trust until it is too late.' },
                { style: 'conversational', text: 'Which part breaks first for your users today? Thoughts?' },
              ],
            } as T;
          }
          return {
            options: [
              {
                style: 'insightful',
                text: 'scoped spend limits on ZeroDev session keys cut the blast radius of recurring Base buys way below infinite allowances.',
              },
              {
                style: 'opinionated',
                text: 'raw EOA infinite allowances should never touch recurring USDC flows once session keys exist.',
              },
              {
                style: 'conversational',
                text: 'are you enforcing per-tx caps inside the ZeroDev hook or only an expiry window on Base?',
              },
            ],
          } as T;
        },
      });

      assert.equal(geminiCalls, 2);
      assert.equal(options.length, 3);
      for (const opt of options) {
        assert.equal(validateReplySpecificity(opt.text, tweet.text).ok, true);
      }

      // Deterministic fallback (no Gemini key) must ALSO pass specificity validation!
      const fallbackOpts = await generateThreeReplyOptions({
        tweet,
        account,
        topic: 'Wallet & self-custody',
      });
      assert.equal(fallbackOpts.length, 3);
      for (const opt of fallbackOpts) {
        assert.equal(validateReplySpecificity(opt.text, tweet.text).ok, true);
      }
    } finally {
      store.close();
    }
  });

  it('strictly distinguishes direct_reply, meaningful_mention, tag_only, spam, and unrelated_mention', async () => {
    const store = new GrowthStore(':memory:');
    const now = new Date('2026-12-06T16:00:00Z');

    const directReply = makeTweet({
      id: '7000000000001',
      authorHandle: 'user_direct',
      text: '@setova_xyz does AutoBuy on Base let me set a weekly USDC cap before signing?',
      isReply: true,
      inReplyToHandle: 'setova_xyz',
    });
    const meaningfulMention = makeTweet({
      id: '7000000000002',
      authorHandle: 'defi_writer',
      text: 'Just tested @setova_xyz MCP inside ChatGPT for staging Base portfolio reviews without giving the model signing keys.',
      isReply: false,
    });
    const tagOnlyShort = makeTweet({
      id: '7000000000003',
      authorHandle: 'tagger1',
      text: 'cc @samywalters 👀',
      isReply: false,
    });
    const tagOnlyMass = makeTweet({
      id: '7000000000004',
      authorHandle: 'mass_tagger',
      text: '@a1 @b2 @c3 @d4 @samywalters check out this new alpha thread on everything!',
      isReply: false,
    });
    const spamMention = makeTweet({
      id: '7000000000005',
      authorHandle: 'bot_spam',
      text: '@setova_xyz DM me for promo and 100x gem whitelist spot!',
      isReply: false,
    });
    const unrelatedMention = makeTweet({
      id: '7000000000006',
      authorHandle: 'contest_acc',
      text: 'Big holiday giveaway! Retweet & follow @samywalters and tag 3 friends to enter!',
      isReply: false,
    });

    assert.equal(classifyInboundInteraction(directReply).relevanceClass, 'direct_reply');
    assert.equal(classifyInboundInteraction(directReply).shouldSuggestReply, true);

    assert.equal(classifyInboundInteraction(meaningfulMention).relevanceClass, 'meaningful_mention');
    assert.equal(classifyInboundInteraction(meaningfulMention).shouldSuggestReply, true);

    assert.equal(classifyInboundInteraction(tagOnlyShort).relevanceClass, 'tag_only');
    assert.equal(classifyInboundInteraction(tagOnlyShort).shouldSuggestReply, false);

    assert.equal(classifyInboundInteraction(tagOnlyMass).relevanceClass, 'tag_only');
    assert.equal(classifyInboundInteraction(tagOnlyMass).shouldSuggestReply, false);

    assert.equal(classifyInboundInteraction(spamMention).relevanceClass, 'spam');
    assert.equal(classifyInboundInteraction(spamMention).shouldSuggestReply, false);

    assert.equal(classifyInboundInteraction(unrelatedMention).relevanceClass, 'unrelated_mention');
    assert.equal(classifyInboundInteraction(unrelatedMention).shouldSuggestReply, false);

    const provider: XDataProvider = {
      name: 'mock',
      searchTweets: async () => [],
      fetchTweetsByIds: async () => [],
      fetchUserRecentPosts: async () => [],
      fetchInboundInteractions: async () => [
        directReply,
        meaningfulMention,
        tagOnlyShort,
        tagOnlyMass,
        spamMention,
        unrelatedMention,
      ],
    };

    try {
      const scan = await scanInboundInteractions({ store, provider, now });
      assert.equal(scan.actionableCount, 2);
      assert.equal(scan.filteredOutCount, 4);
      assert.equal(scan.filteredCounts.direct_reply, 1);
      assert.equal(scan.filteredCounts.meaningful_mention, 1);
      assert.equal(scan.filteredCounts.tag_only, 2);
      assert.equal(scan.filteredCounts.spam, 1);
      assert.equal(scan.filteredCounts.unrelated_mention, 1);

      const activeInbox = store.listConversations({
        conversationType: ['inbound_reply', 'inbound_mention'],
        status: ['new'],
      });
      assert.equal(activeInbox.length, 2);
      assert.ok(activeInbox.every((c) => c.suggestion && c.suggestion.suggestedText.length > 0));

      // Telegram approval card MUST include original post, author, clickable link, and suggested response
      const card = buildConversationTelegramCard(activeInbox[0]!);
      assert.ok(card.html.includes('<b>Author:</b>'));
      assert.ok(card.html.includes('<b>Link:</b>'));
      assert.ok(card.html.includes(activeInbox[0]!.originalPostUrl));
      assert.ok(card.html.includes('<b>Original post:</b>'));
      assert.ok(card.html.includes('<b>Suggested response:</b>'));
      assert.ok(card.buttons.flat().some((b) => b.url === activeInbox[0]!.originalPostUrl));
      assert.ok(card.buttons.flat().some((b) => b.callback_data?.startsWith('copy:')));
      assert.ok(card.buttons.flat().some((b) => b.callback_data?.startsWith('pub:')));

      // Filtered-out items must NEVER be sent as Telegram alerts
      const skippedTag = scan.items.find((i) => i.inboundRelevance === 'tag_only')!;
      const bot = new GrowthTelegramBot({
        botToken: 'test-token',
        authorizedChatId: '12345',
        store,
        fetchImpl: async () => {
          throw new Error('Should never send Telegram alert for filtered tag_only item');
        },
      });
      const alertRes = await bot.sendConversationAlert(skippedTag, 'inbound_alert');
      assert.equal(alertRes.sent, false);
      assert.ok(alertRes.skippedReason?.includes('tag_only'));
    } finally {
      store.close();
    }
  });

  it('adds a new post via x_campaign_add_post and uploads/attaches media via x_postiz_upload_media (URL & base64)', async () => {
    const store = new GrowthStore(':memory:');
    const seenRequests: Array<{ method: string; url: string; contentType: string | null; body?: unknown }> = [];

    const mockFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      const headers = new Headers(init?.headers);
      const contentType = headers.get('content-type');
      let parsedBody: unknown;
      if (typeof init?.body === 'string') {
        parsedBody = JSON.parse(init.body);
      } else if (init?.body instanceof FormData) {
        parsedBody = { isFormData: true, hasFile: init.body.has('file') };
      }
      seenRequests.push({ method, url, contentType, body: parsedBody });

      if (url.endsWith('/integrations')) {
        return new Response(
          JSON.stringify([{ id: 'int_setova', name: 'Setova', identifier: 'x', profile: 'setova_xyz' }]),
          { status: 200 },
        );
      }
      if (url.endsWith('/upload-from-url')) {
        return new Response(
          JSON.stringify({
            id: 'media_url_001',
            name: 'demo.png',
            path: 'https://postiz.ai-cdn.xyz/uploads/demo.png',
          }),
          { status: 201 },
        );
      }
      if (url.endsWith('/upload')) {
        return new Response(
          JSON.stringify({
            id: 'media_b64_002',
            name: 'clip.png',
            path: 'https://postiz.ai-cdn.xyz/uploads/clip.png',
          }),
          { status: 201 },
        );
      }
      if (url.endsWith('/posts') && method === 'POST') {
        return new Response(JSON.stringify([{ postId: 'pz_media_post_99' }]), { status: 201 });
      }
      return new Response('{}', { status: 200 });
    };

    const postiz = new PostizClient({
      baseUrl: 'http://postiz:5000',
      apiKey: 'pz_test_key',
      fetchImpl: mockFetch,
    });
    const server = createXGrowthMcpServer({
      store,
      getApifyToken: () => 'test-apify',
      getPostizClient: () => postiz,
    });
    const [ct, st] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: 'media-test', version: '1.0.0' });
    await Promise.all([server.connect(st), client.connect(ct)]);

    try {
      await client.callTool({ name: 'x_postiz_sync_integrations', arguments: {} });
      await client.callTool({ name: 'x_campaign_create', arguments: { start_date: '2026-12-06' } });

      // 1. Upload via URL first
      const urlUpload = await client.callTool({
        name: 'x_postiz_upload_media',
        arguments: { url: 'https://example.com/demo.png' },
      });
      const urlMedia = (urlUpload.structuredContent as { media: { id: string; path: string } }).media;
      assert.equal(urlMedia.id, 'media_url_001');
      assert.equal(urlMedia.path, 'https://postiz.ai-cdn.xyz/uploads/demo.png');

      // 2. Add a brand-new post directly to the active campaign (omitting campaign_id)
      const added = await client.callTool({
        name: 'x_campaign_add_post',
        arguments: {
          handle: '@setova_xyz',
          title: 'Bonus Setova MCP video demo',
          content: 'Connect your crypto wallet to ChatGPT with Setova MCP.\n\nAI stages the trade review. Only your wallet signs.',
          content_pillar: 'product_demo',
          scheduled_at: '2026-12-20T14:00:00.000Z',
          media_urls: [urlMedia.path],
          status: 'approved',
        },
      });
      const addedPost = (added.structuredContent as { post: { id: string; dayNumber: number; mediaUrls: string[]; auditStatus: string } }).post;
      assert.equal(addedPost.dayNumber, 31);
      assert.equal(addedPost.auditStatus, 'PASS');
      assert.deepEqual(addedPost.mediaUrls, [urlMedia.path]);

      // 3. Upload a second image via base64 data URI and attach directly to that new post
      const b64Upload = await client.callTool({
        name: 'x_postiz_upload_media',
        arguments: {
          base64_data: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
          filename: 'clip.png',
          attach_to_post_id: addedPost.id,
        },
      });
      const attached = (b64Upload.structuredContent as { attachedPost: { mediaUrls: string[] } }).attachedPost;
      assert.equal(attached.mediaUrls.length, 2);
      assert.ok(seenRequests.some((r) => r.url.endsWith('/upload') && (r.body as { hasFile?: boolean })?.hasFile));

      // 4. Schedule into Postiz -> verify BOTH cached Postiz media {id, path} are forwarded cleanly
      const sched = await client.callTool({
        name: 'x_campaign_schedule_postiz',
        arguments: { post_ids: [addedPost.id], mode: 'schedule' },
      });
      const schedRes = sched.structuredContent as { scheduled: Array<{ postizPostId: string }> };
      assert.equal(schedRes.scheduled.length, 1);
      assert.equal(schedRes.scheduled[0]?.postizPostId, 'pz_media_post_99');

      const postReq = seenRequests.find((r) => r.url.endsWith('/posts') && r.method === 'POST')!;
      const postPayload = postReq.body as { posts: Array<{ value: Array<{ image: Array<{ id: string; path: string }> }> }> };
      assert.deepEqual(postPayload.posts[0]?.value[0]?.image, [
        { id: 'media_url_001', path: 'https://postiz.ai-cdn.xyz/uploads/demo.png' },
        { id: 'media_b64_002', path: 'https://postiz.ai-cdn.xyz/uploads/clip.png' },
      ]);

      // 5. Signed/extensionless CDN URL -> automatically downloads, sniffs PNG magic bytes, and uploads via multipart /upload!
      const pngBytes = Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
        'base64',
      );
      const extlessClient = new PostizClient({
        baseUrl: 'http://postiz:5000',
        apiKey: 'pz_test_key',
        fetchImpl: async (input, init) => {
          const u = String(input);
          if (u.startsWith('https://files.oaiusercontent.com/')) {
            return new Response(pngBytes, { status: 200, headers: { 'Content-Type': 'application/octet-stream' } });
          }
          if (u.endsWith('/upload') && init?.body instanceof FormData) {
            return new Response(
              JSON.stringify({ id: 'media_signed_003', name: 'upload.png', path: 'https://postiz.ai-cdn.xyz/uploads/upload.png' }),
              { status: 201 },
            );
          }
          return new Response('unexpected', { status: 400 });
        },
      });
      const signedUploaded = await extlessClient.uploadMediaFromUrl(
        'https://files.oaiusercontent.com/file-abc123?se=2026-12-07',
      );
      assert.equal(signedUploaded.id, 'media_signed_003');
      assert.equal(signedUploaded.path, 'https://postiz.ai-cdn.xyz/uploads/upload.png');
    } finally {
      await client.close();
      await server.close();
      store.close();
    }
  });

  it('runs Docker background scheduler ticks with strict filtering and respects Telegram /pause', async () => {
    const store = new GrowthStore(':memory:');
    const now = new Date('2026-12-06T18:00:00Z');
    const telegramPayloads: unknown[] = [];

    const bot = new GrowthTelegramBot({
      botToken: 'test-token',
      authorizedChatId: '12345',
      store,
      fetchImpl: async (_url, init) => {
        telegramPayloads.push(init?.body ? JSON.parse(String(init.body)) : {});
        return new Response(JSON.stringify({ ok: true, result: { message_id: 900 } }), { status: 200 });
      },
    });

    const provider: XDataProvider = {
      name: 'mock',
      searchTweets: async () => [
        makeTweet({
          id: '8000000000001',
          authorHandle: 'base_founder',
          authorFollowers: 32_000,
          text: 'How are wallets enforcing spend limits on ZeroDev session keys for recurring DeFi buys on Base?',
          createdAtMs: now.getTime() - 30 * 60_000,
          likes: 50,
          replies: 16,
          bookmarks: 25,
        }),
      ],
      fetchTweetsByIds: async () => [],
      fetchUserRecentPosts: async () => [],
      fetchInboundInteractions: async () => [
        makeTweet({
          id: '8000000000002',
          authorHandle: 'real_builder',
          text: '@setova_xyz can I run AutoBuy on Solana tokenized stocks like NVDAx?',
          isReply: true,
          inReplyToHandle: 'setova_xyz',
        }),
        makeTweet({
          id: '8000000000003',
          authorHandle: 'spam_bot',
          text: '@samywalters claim now 100x gem airdrop!',
          isReply: false,
        }),
      ],
    };

    try {
      const inTick = await runInboundSchedulerTick({
        store,
        provider,
        getTelegramBot: () => bot,
        getGeminiApiKey: () => '',
        now: () => now,
      });
      assert.equal(inTick.actionable, 1);
      assert.equal(inTick.filteredOut, 1);
      assert.equal(inTick.alertsSent, 1);
      assert.equal(telegramPayloads.length, 1);

      // Pause notifications -> outbound tick still discovers & queues, but sends 0 Telegram alerts!
      store.setNotificationsPaused(true);
      const outTick = await runOutboundSchedulerTick({
        store,
        provider,
        getTelegramBot: () => bot,
        getGeminiApiKey: () => '',
        now: () => now,
      });
      assert.equal(outTick.scanned, true);
      assert.equal(outTick.added, 1);
      assert.equal(outTick.alertsSent, 0);
      assert.equal(telegramPayloads.length, 1);
    } finally {
      store.close();
    }
  });
});

describe('Phase A: Relationship CRM, Multi-Turn Thread Engine, and Grox 0-3 Reply Grader', () => {
  it('boosts mutual/warm relationships, enforces 48h cooldown, and clears cooldown when they reply back', async () => {
    const store = new GrowthStore(':memory:');
    const now = new Date('2026-12-14T18:00:00Z');
    try {
      const account = store.getAccountByHandle('samywalters')!;
      const mutual = store.upsertPerson({
        handle: '@jessepollak',
        displayName: 'Jesse Pollak',
        followers: 140_000,
        isMutual: true,
        topics: ['Base', 'wallet UX'],
      });
      assert.equal(mutual.warmthTier, 'mutual');
      assert.equal(computeCrmPriorityBoost(mutual).bonusPoints, 10);

      const tweet = makeTweet({
        id: '9000000000001',
        authorHandle: 'jessepollak',
        authorFollowers: 140_000,
        text: 'How should non-custodial smart wallets handle Base session keys without scary popups?',
        createdAtMs: now.getTime() - 25 * 60_000,
      });

      const scoreWithoutCrm = scoreOutboundCandidate(tweet, account, DEFAULT_RANKING_WEIGHTS, now.getTime(), null);
      const scoreWithCrm = scoreOutboundCandidate(tweet, account, DEFAULT_RANKING_WEIGHTS, now.getTime(), mutual);
      assert.ok(scoreWithCrm.totalScore > scoreWithoutCrm.totalScore);
      assert.ok(scoreWithCrm.whyRelevant.includes('mutual follow'));

      // Sending an outbound reply puts the author on 48h cooldown
      const afterSend = store.recordPersonInteraction({
        handle: 'jessepollak',
        direction: 'outbound_sent',
        cooldownHours: 48,
        now,
      });
      assert.equal(isPersonOnCooldown(afterSend, now.getTime() + 60_000), true);

      // Outbound discovery must skip author while on 48h cooldown
      const provider: XDataProvider = {
        name: 'mock',
        searchTweets: async () => [tweet],
        fetchTweetsByIds: async () => [],
        fetchUserRecentPosts: async () => [],
        fetchInboundInteractions: async () => [],
      };
      const blockedRun = await discoverOutboundOpportunities({
        store,
        provider,
        accountHandle: 'samywalters',
        now: new Date(now.getTime() + 2 * 3_600_000),
      });
      assert.equal(blockedRun.insertedCount, 0);
      assert.equal(blockedRun.cooldownSkippedCount, 1);

      // Inbound reply from them immediately clears cooldown and upgrades warmth!
      const afterInbound = store.recordPersonInteraction({
        handle: 'jessepollak',
        direction: 'inbound_received',
        now: new Date(now.getTime() + 3 * 3_600_000),
      });
      assert.equal(isPersonOnCooldown(afterInbound, now.getTime() + 4 * 3_600_000), false);
      assert.equal(afterInbound.theirRepliesCount, 1);
      assert.equal(afterInbound.replyBackRate, 1);
    } finally {
      store.close();
    }
  });

  it('tracks multi-turn conversation history, halts bot loops & >3 turns, and grades replies on the Grox 0-3 rubric', async () => {
    const store = new GrowthStore(':memory:');
    const now = new Date('2026-12-14T19:00:00Z');
    try {
      // Grox 0-3 rubric checks
      const tweetText =
        'Comparing ZeroDev session keys vs raw EOA approvals for recurring USDC buys on Base: revoking scoped spend limits feels way safer.';
      const g0 = gradeReplyGroxStyle({
        replyText: 'Great point! 100% agree with this take.',
        postText: tweetText,
      });
      assert.equal(g0.score, 0);

      const g3 = gradeReplyGroxStyle({
        replyText:
          'ZeroDev session keys beat raw EOA allowances because revoking a scoped spend limit caps blast radius on Base.',
        postText: tweetText,
      });
      assert.equal(g3.score, 3);

      // Bot detection catches automated shill bots & identical loop replies
      const botTweet = makeTweet({
        id: '9100000000001',
        authorHandle: 'alpha_signals_bot',
        authorFollowers: 340,
        text: '@setova_xyz great project sir kindly dm for promo!',
        isReply: true,
        inReplyToHandle: 'setova_xyz',
      });
      assert.equal(detectSuspectedBot(botTweet).isBot, true);

      // Seed a multi-turn thread with 3 of our replies already sent -> turn 4 must be capped!
      const acct = store.getAccountByHandle('setova_xyz')!;
      const { record: conv } = store.upsertConversation({
        socialAccountId: acct.id,
        sourcePostId: '9200000000001',
        authorHandle: 'chatty_dev',
        originalPostUrl: 'https://x.com/chatty_dev/status/9200000000001',
        originalPostText: '@setova_xyz how do Base session keys handle weekly caps?',
        conversationType: 'inbound_reply',
        relevanceScore: 90,
      });
      store.appendConversationTurn({ conversationId: conv.id, threadRootPostId: '9200000000001', speaker: 'them', postId: '9200000000001', authorHandle: 'chatty_dev', text: 'turn 1' });
      store.appendConversationTurn({ conversationId: conv.id, threadRootPostId: '9200000000001', speaker: 'us', authorHandle: 'setova_xyz', text: 'our turn 1' });
      store.appendConversationTurn({ conversationId: conv.id, threadRootPostId: '9200000000001', speaker: 'them', postId: '9200000000002', authorHandle: 'chatty_dev', text: 'turn 2' });
      store.appendConversationTurn({ conversationId: conv.id, threadRootPostId: '9200000000001', speaker: 'us', authorHandle: 'setova_xyz', text: 'our turn 2' });
      store.appendConversationTurn({ conversationId: conv.id, threadRootPostId: '9200000000001', speaker: 'them', postId: '9200000000003', authorHandle: 'chatty_dev', text: 'turn 3' });
      store.appendConversationTurn({ conversationId: conv.id, threadRootPostId: '9200000000001', speaker: 'us', authorHandle: 'setova_xyz', text: 'our turn 3' });

      const prior = store.listConversationTurns({ conversationId: conv.id });
      assert.equal(shouldContinueThread(prior, 3).allow, false);

      // Inbound scan with bot + capped thread + fresh genuine reply -> only fresh genuine reply stays active
      const freshReply = makeTweet({
        id: '9200000000099',
        authorHandle: 'new_builder',
        text: '@setova_xyz does your Base AutoBuy hook enforce per-order USDC caps on-chain?',
        isReply: true,
        inReplyToHandle: 'setova_xyz',
      });
      const cappedReply = makeTweet({
        id: '9200000000004',
        authorHandle: 'chatty_dev',
        text: '@setova_xyz one more question about Base session keys?',
        isReply: true,
        inReplyToHandle: 'setova_xyz',
        inReplyToId: '9200000000001',
      });

      const scan = await scanInboundInteractions({
        store,
        provider: {
          name: 'mock',
          searchTweets: async () => [],
          fetchTweetsByIds: async () => [],
          fetchUserRecentPosts: async () => [],
          fetchInboundInteractions: async () => [botTweet, cappedReply, freshReply],
        },
        now,
      });
      assert.equal(scan.actionableCount, 1);
      assert.equal(scan.botFilteredCount, 1);
      assert.equal(scan.threadCappedCount, 1);

      // Verify MCP CRM + Thread History tools & Telegram /crm command
      const server = createXGrowthMcpServer({ store, getApifyToken: () => 'test-apify' });
      const [ct, st] = InMemoryTransport.createLinkedPair();
      const client = new Client({ name: 'crm-test', version: '1.0.0' });
      await Promise.all([server.connect(st), client.connect(ct)]);
      try {
        await client.callTool({
          name: 'x_crm_upsert',
          arguments: { handle: '@new_builder', is_mutual: true, notes: 'Interested in Base AutoBuy' },
        });
        const crmList = await client.callTool({
          name: 'x_crm_list',
          arguments: { mutual_only: true },
        });
        const crmData = crmList.structuredContent as { people: Array<{ handle: string; warmthTier: string }> };
        assert.equal(crmData.people.length, 1);
        assert.equal(crmData.people[0]?.handle, 'new_builder');
        assert.equal(crmData.people[0]?.warmthTier, 'mutual');

        const history = await client.callTool({
          name: 'x_thread_history',
          arguments: { conversation_id: conv.id },
        });
        assert.equal((history.structuredContent as { count: number }).count, 6);

        const bot = new GrowthTelegramBot({
          botToken: 'test-token',
          authorizedChatId: '12345',
          store,
        });
        const crmReply = await bot.handleCommand('/crm', '12345');
        assert.ok(crmReply?.includes('@new_builder'));
      } finally {
        await client.close();
        await server.close();
      }
    } finally {
      store.close();
    }
  });
});

describe('Phase B & C: Link Context Reader, Reply-vs-Quote Decision, Dual-Model Router, and Jittered Dispatch Queue', () => {
  it('reads linked article context safely (SSRF-guarded), decides reply vs quote-tweet, and routes dual-model drafting with fallback', async () => {
    // 1. URL extraction skips x.com & captures external blog/docs
    const urls = extractExternalUrlsFromTweet(
      'Just shipped ZeroDev session hooks: https://blog.example.com/session-keys and see https://x.com/foo/status/1',
    );
    assert.deepEqual(urls, ['https://blog.example.com/session-keys']);

    // 2. SSRF guard blocks private/loopback hosts
    assert.throws(() => assertSafePublicUrl('http://127.0.0.1:3000/admin'), /Blocked private/);
    assert.throws(() => assertSafePublicUrl('http://169.254.169.254/latest/meta-data'), /Blocked private/);
    assert.throws(() => assertSafePublicUrl('http://postiz.internal/secret'), /Blocked private/);

    // 3. Linked HTML page extraction
    const linked = await fetchLinkedContext('Read our benchmark: https://blog.example.com/session-keys', {
      fetchImpl: async () =>
        new Response(
          '<html><head><title>Scoped Session Keys on Base</title><meta name="description" content="Per-order spend caps cut wallet blast radius by 98%."></head><body><script>bad()</script><article><p>Kernel v3 hooks validate spend caps on-chain before execution.</p></article></body></html>',
          { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8' } },
        ),
    });
    assert.ok(linked);
    assert.equal(linked.title, 'Scoped Session Keys on Base');
    assert.ok(linked.summaryText.includes('Kernel v3 hooks'));
    assert.ok(!linked.summaryText.includes('bad()'));

    // 4. Reply vs Quote-Tweet decisioning
    const bigAnnouncement = makeTweet({
      id: '9500000000001',
      authorHandle: 'major_protocol',
      authorFollowers: 85_000,
      likes: 120,
      bookmarks: 42,
      text: 'Announcing our v3 architecture for 24/7 tokenized stocks on Solana vs traditional 23/5 venues.',
    });
    const qDecision = decideEngagementAction(bigAnnouncement, { totalScore: 84, topic: 'Tokenized stocks' }, null);
    assert.equal(qDecision.action, 'quote_tweet');

    const questionTweet = makeTweet({
      id: '9500000000002',
      authorHandle: 'founder_pal',
      authorFollowers: 12_000,
      likes: 14,
      text: 'How are teams verifying slippage bounds before smart wallet signing?',
    });
    const rDecision = decideEngagementAction(questionTweet, { totalScore: 76, topic: 'Wallet & self-custody' }, null);
    assert.equal(rDecision.action, 'reply');

    // 5. Dual-model routing: tries OpenRouter first for role="draft", falls back cleanly to Gemini on error
    const openRouterResult = await callRoutedLlmJson<{ ok: boolean }>({
      role: 'draft',
      prompt: 'return json',
      openRouterApiKey: 'or-test',
      draftModel: 'anthropic/claude-3.5-sonnet',
      fetchImpl: async () =>
        new Response(
          JSON.stringify({ choices: [{ message: { content: '{"ok":true}' } }] }),
          { status: 200 },
        ),
    });
    assert.equal(openRouterResult.ok, true);

    const fallbackResult = await callRoutedLlmJson<{ via: string }>({
      role: 'draft',
      prompt: 'return json',
      openRouterApiKey: 'or-test',
      draftModel: 'anthropic/claude-3.5-sonnet',
      geminiApiKey: 'gemini-test',
      fetchImpl: async () => new Response('upstream error', { status: 503 }),
      geminiJson: async <T>() => ({ via: 'gemini-fallback' }) as T,
    });
    assert.equal(fallbackResult.via, 'gemini-fallback');
  });

  it('enforces human jitter, awake-hours deferral, hourly caps, /pause kill switch, and official API dispatch in Phase C', async () => {
    const store = new GrowthStore(':memory:');
    try {
      const safety = {
        minJitterMinutes: 2,
        maxJitterMinutes: 10,
        activeHoursStart: 10,
        activeHoursEnd: 23,
        timezoneOffsetMinutes: 0, // UTC for deterministic assertions
        maxRepliesPerHour: 1,
        maxRepliesPerDay: 5,
        minSpacingMinutes: 0,
        activeSessionsPerDay: 0,
      };

      // 1. Sleep-hour approval (02:00 UTC) MUST defer to 10:00 UTC + jitter!
      const nightTime = new Date('2026-12-15T02:00:00.000Z');
      const deferredSend = computeHumanSendTime(nightTime, safety, () => 0.5); // 6 min jitter
      assert.equal(deferredSend.toISOString(), '2026-12-15T10:06:00.000Z');

      // 2. Awake-hour approval (14:00 UTC) adds 6 min human jitter (never instant!)
      const dayTime = new Date('2026-12-15T14:00:00.000Z');
      const jitteredSend = computeHumanSendTime(dayTime, safety, () => 0.5);
      assert.equal(jitteredSend.toISOString(), '2026-12-15T14:06:00.000Z');

      // Setup connected account + 2 conversations (1 quote_tweet + 1 direct reply)
      const acct = store.upsertAccount({
        handle: 'samywalters',
        connectedIntegrationId: 'int_sam_live',
      });
      const { record: convQuote } = store.upsertConversation({
        socialAccountId: acct.id,
        sourcePostId: '9600000000001',
        authorHandle: 'big_founder',
        originalPostUrl: 'https://x.com/big_founder/status/9600000000001',
        originalPostText: 'Announcing 24/7 onchain equity trading on Base.',
        conversationType: 'outbound',
        recommendedAction: 'quote_tweet',
        relevanceScore: 86,
      });
      store.upsertReplySuggestion({
        conversationId: convQuote.id,
        socialAccountId: acct.id,
        suggestedText: '24/7 onchain equity venues only stick when custody stays in the user wallet.',
        alternativeSuggestions: [
          {
            style: 'insightful',
            text: '24/7 onchain equity venues only stick when custody stays in the user wallet.',
            charCount: 76,
            auditStatus: 'PASS',
            groxScore: 3,
          },
        ],
      });

      const { record: convReply } = store.upsertConversation({
        socialAccountId: acct.id,
        sourcePostId: '9600000000002',
        authorHandle: 'builder_two',
        originalPostUrl: 'https://x.com/builder_two/status/9600000000002',
        originalPostText: 'How do session keys cap USDC spend on Base?',
        conversationType: 'inbound_reply',
        recommendedAction: 'reply',
        relevanceScore: 90,
      });
      store.upsertReplySuggestion({
        conversationId: convReply.id,
        socialAccountId: acct.id,
        suggestedText: 'the on-chain spend hook checks both per-order and weekly USDC bounds before executing.',
        alternativeSuggestions: [],
      });

      // Verify Telegram card shows Approve & Queue button when enabled
      const card = buildConversationTelegramCard(store.getConversation(convQuote.id)!, {
        autoDispatchEnabled: true,
      });
      assert.ok(card.html.includes('QUOTE-TWEET'));
      assert.ok(card.buttons.flat().some((b) => b.callback_data === `send1:${convQuote.id}`));

      // Queue both items via human approval
      const q1 = approveAndQueueDispatch({
        store,
        conversationId: convQuote.id,
        approvedBy: 'telegram',
        safety,
        now: dayTime,
        randomFn: () => 0.5,
      });
      const q2 = approveAndQueueDispatch({
        store,
        conversationId: convReply.id,
        approvedBy: 'mcp',
        safety,
        now: dayTime,
        randomFn: () => 0.5,
      });
      assert.equal(q1.actionType, 'quote_tweet');
      assert.equal(q2.actionType, 'reply');

      // /pause kill switch MUST halt dispatching completely!
      store.setNotificationsPaused(true);
      const pausedRun = await processDueDispatches({
        store,
        getPostizClient: () => null,
        safety,
        now: new Date('2026-12-15T14:15:00.000Z'),
      });
      assert.equal(pausedRun.paused, true);
      assert.equal(pausedRun.sent.length, 0);

      // Resume -> 1st item (quote_tweet) dispatches via Postiz; 2nd item hits hourly cap (1/hr) and defers cleanly!
      store.setNotificationsPaused(false);
      const postizBodies: unknown[] = [];
      const mockPostiz = new PostizClient({
        baseUrl: 'http://postiz:5000',
        apiKey: 'pz_test',
        fetchImpl: async (_url, init) => {
          postizBodies.push(init?.body ? JSON.parse(String(init.body)) : {});
          return new Response(JSON.stringify([{ postId: 'pz_quote_777' }]), { status: 201 });
        },
      });
      const run1 = await processDueDispatches({
        store,
        getPostizClient: () => mockPostiz,
        safety,
        now: new Date('2026-12-15T14:15:00.000Z'),
      });
      assert.equal(run1.sent.length, 1);
      assert.equal(run1.sent[0]?.sentPostId, 'pz_quote_777');
      assert.equal(run1.deferred.length, 1);
      assert.ok(run1.deferred[0]?.reason.includes('Hourly cap'));
      assert.equal(store.getConversation(convQuote.id)?.status, 'published');
      assert.equal(postizBodies.length, 1);

      // 2 hours later -> 2nd item (direct reply) dispatches cleanly via DirectReplySender!
      const directSent: Array<{ targetPostId: string; text: string }> = [];
      const run2 = await processDueDispatches({
        store,
        getPostizClient: () => mockPostiz,
        directReplySender: {
          sendReply: async ({ targetPostId, text }) => {
            directSent.push({ targetPostId, text });
            return { postId: 'x_reply_888' };
          },
        },
        safety,
        now: new Date('2026-12-15T16:00:00.000Z'),
      });
      assert.equal(run2.sent.length, 1);
      assert.equal(run2.sent[0]?.sentPostId, 'x_reply_888');
      assert.equal(directSent.length, 1);
      assert.equal(directSent[0]?.targetPostId, '9600000000002');
      assert.equal(store.getConversation(convReply.id)?.status, 'published');
    } finally {
      store.close();
    }
  });
});

describe('Phase D: 48h Phoenix Closed-Loop Optimizer & Watchlist Auto-Tuning', () => {
  it('ranks winning hooks/pillars by Phoenix score and promotes/retires watchlist accounts cleanly', async () => {
    const store = new GrowthStore(':memory:');
    try {
      const { posts } = createThirtyDayCampaign(store, { startDate: '2026-12-15' });
      const p1 = posts[0]!;
      const p2 = posts[1]!;

      // Record strong Phoenix outcome on p1 and modest outcome on p2
      recordFeedbackOutcome(store, {
        handle: p1.accountHandle,
        sourceType: 'campaign_post',
        sourceId: p1.id,
        postId: '9700000000001',
        hookCode: 'H01',
        contentPillar: 'product_demo',
        bookmarks: 24,
        replies: 11,
        quotes: 4,
        impressions: 3200,
      });
      recordFeedbackOutcome(store, {
        handle: p2.accountHandle,
        sourceType: 'campaign_post',
        sourceId: p2.id,
        postId: '9700000000002',
        hookCode: 'H09',
        contentPillar: 'defi_education',
        bookmarks: 2,
        replies: 1,
        quotes: 0,
        impressions: 400,
      });

      // Seed CRM: one high-dialogue non-watchlist builder (promote) & one unresponsive watchlist handle (retire)
      store.upsertPerson({
        handle: 'engaged_founder',
        followers: 22_000,
        ourRepliesCount: 2,
        theirRepliesCount: 2,
      });
      store.upsertPerson({
        handle: 'davidtsocy', // present in DEFAULT_REPLY_LIST_HANDLES
        ourRepliesCount: 6,
        theirRepliesCount: 0,
      });

      const report = buildClosedLoopOptimizationReport(store);
      assert.equal(report.totalSamples, 2);
      assert.equal(report.topHooks[0]?.key, 'H01');
      assert.ok(report.topHooks[0]!.avgPhoenixScore > report.topHooks[1]!.avgPhoenixScore);
      assert.ok(report.watchlist.promoteCandidates.some((c) => c.handle === '@engaged_founder'));
      assert.ok(report.watchlist.retireCandidates.some((c) => c.handle === '@davidtsocy'));

      // Apply watchlist optimization on @samywalters
      const tuned = applyWatchlistOptimization(store, 'samywalters');
      assert.ok(tuned.promoted.includes('@engaged_founder'));
      assert.ok(tuned.retired.includes('@davidtsocy'));
      const updatedAcct = store.getAccountByHandle('samywalters')!;
      assert.ok(updatedAcct.watchlist.includes('engaged_founder'));
      assert.ok(!updatedAcct.watchlist.includes('davidtsocy'));

      // Verify MCP x_phoenix_optimize & Telegram /optimize command
      const server = createXGrowthMcpServer({ store, getApifyToken: () => 'test-apify' });
      const [ct, st] = InMemoryTransport.createLinkedPair();
      const client = new Client({ name: 'opt-test', version: '1.0.0' });
      await Promise.all([server.connect(st), client.connect(ct)]);
      try {
        const res = await client.callTool({ name: 'x_phoenix_optimize', arguments: { action: 'report' } });
        const sc = res.structuredContent as { totalSamples: number; topHooks: Array<{ key: string }> };
        assert.equal(sc.totalSamples, 2);
        assert.equal(sc.topHooks[0]?.key, 'H01');

        const bot = new GrowthTelegramBot({ botToken: 'test-token', authorizedChatId: '12345', store });
        const tgReply = await bot.handleCommand('/optimize', '12345');
        assert.ok(tgReply?.includes('H01'));
      } finally {
        await client.close();
        await server.close();
      }
    } finally {
      store.close();
    }
  });
});

describe('Interactive Command Center Dashboard & API', () => {
  it('enforces auth, issues HttpOnly session cookies, and executes full Command Center actions', async () => {
    const store = new GrowthStore(':memory:');
    const httpServer = createXGrowthHttpServer({
      apiKey: 'cmd-secret-key',
      deps: { store, getApifyToken: () => 'test-apify' },
    });
    await new Promise<void>((resolve) => httpServer.listen(0, '127.0.0.1', () => resolve()));
    const { port } = httpServer.address() as AddressInfo;
    const base = `http://127.0.0.1:${port}`;

    try {
      // 1. Browser Accept: text/html gets sleek login page; API clients get 401
      const htmlLogin = await fetch(`${base}/dashboard`, { headers: { Accept: 'text/html' } });
      assert.equal(htmlLogin.status, 200);
      assert.ok((await htmlLogin.text()).includes('Unlock Command Center'));

      const unauthApi = await fetch(`${base}/api/dashboard/state`);
      assert.equal(unauthApi.status, 401);

      // 2. Wrong key rejected; valid key returns HttpOnly session cookie
      const badLogin = await fetch(`${base}/api/dashboard/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ apiKey: 'wrong' }),
      });
      assert.equal(badLogin.status, 401);

      const okLogin = await fetch(`${base}/api/dashboard/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ apiKey: 'cmd-secret-key' }),
      });
      assert.equal(okLogin.status, 200);
      const setCookie = okLogin.headers.get('set-cookie') ?? '';
      assert.ok(setCookie.includes('xgrowth_dash_session='));
      assert.ok(setCookie.includes('HttpOnly'));
      const cookiePair = setCookie.split(';')[0]!;

      const authHeaders = {
        Cookie: cookiePair,
        'Content-Type': 'application/json',
      };

      // 3. Initial state hydrated with accounts & server metadata
      const stateRes = await fetch(`${base}/api/dashboard/state`, { headers: { Cookie: cookiePair } });
      assert.equal(stateRes.status, 200);
      const state = (await stateRes.json()) as {
        ok: boolean;
        server: { tools: number; notificationsPaused: boolean };
        accounts: Array<{ handle: string }>;
      };
      assert.equal(state.ok, true);
      assert.equal(state.server.tools, 33);
      assert.equal(state.accounts.length, 2);

      // 4. Pause toggle
      const pauseRes = await fetch(`${base}/api/dashboard/actions/pause`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ paused: true }),
      });
      assert.equal(((await pauseRes.json()) as { notificationsPaused: boolean }).notificationsPaused, true);
      assert.equal(store.isNotificationsPaused(), true);

      // 5. Create campaign + add custom post + approve
      const campRes = await fetch(`${base}/api/dashboard/campaigns/create`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ startDate: '2026-12-15' }),
      });
      const campData = (await campRes.json()) as { ok: boolean; campaign: { id: string }; postsCount: number };
      assert.equal(campData.ok, true);
      assert.equal(campData.postsCount, 30);

      const addPostRes = await fetch(`${base}/api/dashboard/campaigns/add-post`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          campaignId: campData.campaign.id,
          handle: 'setova_xyz',
          title: 'Dashboard launch post',
          content: 'Setova lets you track crypto and tokenized stocks in one smart wallet without giving up custody.',
          contentPillar: 'product_demo',
          status: 'draft',
        }),
      });
      const addPostData = (await addPostRes.json()) as { ok: boolean; post: { id: string; status: string } };
      assert.equal(addPostData.ok, true);
      assert.equal(addPostData.post.status, 'draft');

      // 6. CRM upsert + watchlist add
      const crmRes = await fetch(`${base}/api/dashboard/crm/upsert`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ handle: '@vitalik_test', warmthTier: 'vip', notes: 'Protocol builder' }),
      });
      assert.equal(((await crmRes.json()) as { person: { warmthTier: string } }).person.warmthTier, 'vip');

      const wlRes = await fetch(`${base}/api/dashboard/crm/watchlist`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ accountHandle: 'samywalters', targetHandle: 'vitalik_test', action: 'add' }),
      });
      const wlData = (await wlRes.json()) as { watchlist: string[] };
      assert.ok(wlData.watchlist.includes('vitalik_test'));

      // 7. Seed a conversation -> approve & queue dispatch -> cancel dispatch
      const acct = store.getAccountByHandle('samywalters')!;
      const conv = store.upsertConversation({
        socialAccountId: acct.id,
        sourcePostId: '999888777',
        authorHandle: 'vitalik_test',
        originalPostUrl: 'https://x.com/vitalik_test/status/999888777',
        originalPostText: 'Smart wallet session keys need strict per-tx spend limits.',
        conversationType: 'outbound',
        recommendedAction: 'reply',
        relevanceScore: 88,
      }).record;
      store.upsertReplySuggestion({
        conversationId: conv.id,
        socialAccountId: acct.id,
        suggestedText: 'Exact reason we enforce spend bounds onchain via a Kernel hook instead of trusting offchain prompts.',
        alternativeSuggestions: [],
      });

      const queueRes = await fetch(`${base}/api/dashboard/conversations/queue-dispatch`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ conversationId: conv.id }),
      });
      const queueData = (await queueRes.json()) as { ok: boolean; dispatchItem: { id: string; status: string } };
      assert.equal(queueData.ok, true);
      assert.equal(queueData.dispatchItem.status, 'queued');

      const cancelRes = await fetch(`${base}/api/dashboard/dispatch/cancel`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ id: queueData.dispatchItem.id }),
      });
      assert.equal(((await cancelRes.json()) as { cancelled: number }).cancelled, 1);

      // 8. Record 48h Phoenix outcome
      const fbRes = await fetch(`${base}/api/dashboard/optimizer/record-outcome`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          handle: 'setova_xyz',
          sourceType: 'campaign_post',
          sourceId: addPostData.post.id,
          bookmarks: 8,
          replies: 4,
          quotes: 2,
          impressions: 2400,
        }),
      });
      const fbData = (await fbRes.json()) as { ok: boolean; record: { phoenixScore: number } };
      assert.equal(fbData.ok, true);
      assert.ok(fbData.record.phoenixScore > 100);

      // 9. Create a second custom project campaign (BaseTree / basetree.app) & update Config & Prompts
      const btRes = await fetch(`${base}/api/dashboard/campaigns/create`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          mode: 'project_launch_7day',
          name: 'BaseTree Launch Week',
          projectName: 'BaseTree',
          projectUrl: 'https://basetree.app',
          handle: 'samywalters',
          startDate: '2026-12-20',
        }),
      });
      const btData = (await btRes.json()) as { ok: boolean; campaign: { id: string; projectName: string; projectUrl: string }; postsCount: number };
      assert.equal(btData.ok, true);
      assert.equal(btData.campaign.projectName, 'BaseTree');
      assert.equal(btData.campaign.projectUrl, 'https://basetree.app');
      assert.equal(btData.postsCount, 7);
      assert.equal(store.listCampaigns().length, 2);

      const cfgRes = await fetch(`${base}/api/dashboard/config/update-prompts`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          replyExtraRules: 'Keep replies under 15 words, pure Web3/AI engineer vibe.',
          maxReplyChars: 140,
          includeProductFactsOnPersonal: false,
          outboundTopics: ['AI agents', 'Base builders', 'MCP servers'],
        }),
      });
      const cfgData = (await cfgRes.json()) as { ok: boolean; promptConfig: { maxReplyChars: number }; outboundTopics: string[] };
      assert.equal(cfgData.ok, true);
      assert.equal(cfgData.promptConfig.maxReplyChars, 140);
      assert.deepEqual(cfgData.outboundTopics, ['AI agents', 'Base builders', 'MCP servers']);

      const addExRes = await fetch(`${base}/api/dashboard/config/add-reply-example`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          authorHandle: '@sharp_dev',
          replyText: 'wait does this handle chain reorgs or only finalized blocks?',
          patternTag: 'curious_engineer_q',
        }),
      });
      assert.equal(((await addExRes.json()) as { ok: boolean }).ok, true);

      const regenRes = await fetch(`${base}/api/dashboard/conversations/regenerate`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ conversationId: conv.id }),
      });
      assert.equal(((await regenRes.json()) as { ok: boolean }).ok, true);

      // Phase 4 Scheduler Telemetry, Digest & Copilot guard endpoints
      const schRes = await fetch(`${base}/api/dashboard/scheduler/telemetry`, { headers: authHeaders });
      assert.equal(schRes.status, 200);
      const schData = (await schRes.json()) as { ok: boolean; weeklyDigest: { autonomy: { autoDispatchEnabled: boolean } } };
      assert.equal(schData.ok, true);
      assert.equal(schData.weeklyDigest.autonomy.autoDispatchEnabled, false);

      const digRes = await fetch(`${base}/api/dashboard/scheduler/digest`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ sendTelegram: false }),
      });
      assert.equal(digRes.status, 200);

      const blockedDisp = await fetch(`${base}/api/dashboard/scheduler/run`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ jobName: 'dispatch_tick' }),
      });
      assert.equal(blockedDisp.status, 403);

      // Browser Like Safety Lock must return 403 disabled by default
      const blockedLike = await fetch(`${base}/api/dashboard/browser/like-post`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ conversationId: conv.id }),
      });
      assert.equal(blockedLike.status, 403);
      const blockedLikeJson = (await blockedLike.json()) as { disabled?: boolean };
      assert.equal(blockedLikeJson.disabled, true);
    } finally {
      await new Promise<void>((resolve) => httpServer.close(() => resolve()));
      store.close();
    }
  });
});

describe('Web3/AI Builder Voice, X-Native Reply Pattern Harvester, and Multi-Project Campaigns', () => {
  it('keeps personal @samywalters prompts Setova-free, rejects AI essay cadence, and harvests real X reply patterns', async () => {
    const store = new GrowthStore(':memory:');
    try {
      const personal = store.getAccountByHandle('samywalters')!;
      const brand = store.getAccountByHandle('setova_xyz')!;
      const tweet = makeTweet({
        id: '7770001',
        authorHandle: 'ai_infra_dev',
        text: 'We shrank our MCP server from 20 tools to 4 typed endpoints and eval pass rate jumped to 91%.',
      });
      const arg = extractPostArgument(tweet.text);

      // Personal prompt must NOT inject Setova product pitch when tweet doesn't mention Setova
      const personalPrompt = buildReplyGenerationPrompt({ tweet, account: personal, arg, store });
      assert.ok(personalPrompt.includes('NO PRODUCT PITCHING'));
      assert.ok(!personalPrompt.includes('ZeroDev Kernel'));
      assert.ok(personalPrompt.includes('REAL X-NATIVE REPLY EXAMPLES'));

      // Brand prompt keeps verified Setova product knowledge
      const brandPrompt = buildReplyGenerationPrompt({ tweet, account: brand, arg, store });
      assert.ok(brandPrompt.includes('Verified product facts'));

      // Stiff AI-essay reply rejected; crisp X-native reply earns Grox 3/3
      const aiStiff = validateReplySpecificity(
        'Solid point on MCP tools; what most teams underestimate is reliability in production.',
        tweet.text,
      );
      assert.equal(aiStiff.ok, false);

      const xNative = gradeReplyGroxStyle({
        replyText: 'shrinking our mcp tool surface cut 90% of bad tool calls way faster than tweaking prompts',
        postText: tweet.text,
      });
      assert.equal(xNative.score, 3);

      // Harvest real X replies via mocked provider (filters gm/hype noise, saves crisp human replies)
      const mockProvider: XDataProvider = {
        name: 'mock',
        searchTweets: async () => [
          makeTweet({ id: 'h1', authorHandle: 'real_eng', text: '@someone wait how are you handling rpc rate limits on base when 100 agents hit it?', likes: 44, isReply: true }),
          makeTweet({ id: 'h2', authorHandle: 'spammer', text: '@someone gm lfg!', likes: 50, isReply: true }),
          makeTweet({ id: 'h3', authorHandle: 'ai_bot', text: '@someone Great point! 100% agree with this take.', likes: 30, isReply: true }),
        ],
        fetchInboundInteractions: async () => [],
        fetchTweetsByIds: async () => [],
        fetchUserRecentPosts: async () => [],
      };
      const harvested = await harvestGoodXReplies({ store, provider: mockProvider, minLikes: 15 });
      assert.equal(harvested.savedCount, 1);
      assert.ok(harvested.saved[0]!.replyText.startsWith('wait how are you handling rpc rate limits'));
      assert.ok(harvested.analysis.sampleCount >= 11);

      // Multi-project custom blank campaign works cleanly
      const blank = createCustomCampaign(store, {
        name: 'BaseTree Beta',
        projectName: 'BaseTree',
        projectUrl: 'https://basetree.app',
        seedLaunchBlueprint: false,
      });
      assert.equal(blank.posts.length, 0);
      assert.equal(blank.campaign.projectName, 'BaseTree');
    } finally {
      store.close();
    }
  });
});

describe('GitHub Build-in-Public Major Push Detector, Webhook, and Polling', () => {
  it('classifies major vs minor pushes, verifies webhook HMAC, and generates build-in-public posts', async () => {
    const store = new GrowthStore(':memory:');
    store.setSetting('github_webhook_secret', 'whsec-test-123');

    const parsed = parseGitHubRepoInput('https://github.com/sam-shariat/basetree.git');
    assert.deepEqual(parsed, { owner: 'sam-shariat', repo: 'basetree' });

    // Minor chore/docs push is ignored
    const minor = evaluateMajorPush({
      repoFullName: 'sam-shariat/basetree',
      branch: 'main',
      headSha: 'aaa111',
      compareUrl: null,
      commitCount: 1,
      filesChanged: 2,
      additions: 12,
      deletions: 4,
      commitMessages: ['chore: update README and lockfile'],
      changedFiles: ['README.md', 'package-lock.json'],
    });
    assert.equal(minor.isMajor, false);

    // Major feature push is flagged
    const major = evaluateMajorPush({
      repoFullName: 'sam-shariat/basetree',
      branch: 'main',
      headSha: 'bbb222',
      compareUrl: null,
      commitCount: 2,
      filesChanged: 5,
      additions: 340,
      deletions: 42,
      commitMessages: ['feat(ui): add onchain profile link tree editor and Base ENS resolver'],
      changedFiles: ['src/editor.tsx', 'src/ens.ts', 'src/api/profile.ts', 'src/db.ts', 'src/theme.css'],
    });
    assert.equal(major.isMajor, true);

    // Connect repo linked to a BaseTree campaign
    const camp = createCustomCampaign(store, {
      name: 'BaseTree Launch',
      projectName: 'BaseTree',
      projectUrl: 'https://basetree.app',
      seedLaunchBlueprint: false,
    });
    const repo = store.upsertGitHubRepo({
      owner: 'sam-shariat',
      repo: 'basetree',
      branch: 'main',
      projectName: 'BaseTree',
      projectUrl: 'https://basetree.app',
      accountHandle: 'samywalters',
      campaignId: camp.campaign.id,
      minFilesChanged: 3,
      minLinesChanged: 80,
    });

    // Spin up HTTP server and verify signed GitHub webhook
    const httpServer = createXGrowthHttpServer({
      apiKey: 'gh-test-key',
      deps: { store, getApifyToken: () => 'test-apify' },
    });
    await new Promise<void>((resolve) => httpServer.listen(0, '127.0.0.1', () => resolve()));
    const { port } = httpServer.address() as AddressInfo;
    const base = `http://127.0.0.1:${port}`;

    try {
      const webhookPayload = JSON.stringify({
        ref: 'refs/heads/main',
        after: 'ccc333444555666',
        compare: 'https://github.com/sam-shariat/basetree/compare/aaa111...ccc333444555666',
        repository: { full_name: 'sam-shariat/basetree' },
        commits: [
          {
            message: 'feat: launch custom themes and Base ENS profile resolution',
            added: ['src/themes.ts', 'src/ens.ts'],
            modified: ['src/app.tsx', 'src/profile.tsx'],
            removed: [],
          },
        ],
      });

      // Invalid signature rejected 401
      const badSig = await fetch(`${base}/webhooks/github`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-GitHub-Event': 'push',
          'X-Hub-Signature-256': 'sha256=deadbeef',
        },
        body: webhookPayload,
      });
      assert.equal(badSig.status, 401);

      // Valid HMAC signature accepted and generates post + campaign draft
      const validSig = `sha256=${crypto.createHmac('sha256', 'whsec-test-123').update(webhookPayload).digest('hex')}`;
      assert.equal(verifyGitHubWebhookSignature(webhookPayload, validSig, 'whsec-test-123'), true);

      const okHook = await fetch(`${base}/webhooks/github`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-GitHub-Event': 'push',
          'X-Hub-Signature-256': validSig,
        },
        body: webhookPayload,
      });
      assert.equal(okHook.status, 200);
      const hookData = (await okHook.json()) as { ok: boolean; isMajor: boolean; generated: boolean };
      assert.equal(hookData.ok, true);
      assert.equal(hookData.isMajor, true);
      assert.equal(hookData.generated, true);

      const events = store.listGitHubPushEvents(10);
      assert.equal(events.length, 1);
      assert.ok(events[0]!.generatedPostText && events[0]!.generatedPostText.length > 20);
      assert.equal(store.listCampaignPosts({ campaignId: camp.campaign.id }).length, 1);

      // Polling mocked GitHub API detects a new major push and drafts a second post
      const mockFetch = (async (input: string | URL) => {
        const u = String(input);
        if (u.includes('/commits?')) {
          return new Response(JSON.stringify([{ sha: 'ddd444555', html_url: 'https://github.com/sam-shariat/basetree/commit/ddd444555', commit: { message: 'feat: add analytics dashboard for BaseTree links' } }]), { status: 200 });
        }
        return new Response(
          JSON.stringify({
            html_url: 'https://github.com/sam-shariat/basetree/compare/ccc333...ddd444',
            commits: [{ commit: { message: 'feat: add analytics dashboard for BaseTree links' } }],
            files: [
              { filename: 'src/analytics.ts', additions: 140, deletions: 10 },
              { filename: 'src/chart.tsx', additions: 95, deletions: 5 },
              { filename: 'src/api/clicks.ts', additions: 60, deletions: 2 },
            ],
          }),
          { status: 200 },
        );
      }) as typeof fetch;

      const polled = await pollGitHubRepoCommits({
        store,
        repo: store.getGitHubRepoById(repo.id)!,
        fetchImpl: mockFetch,
      });
      assert.equal(polled.newPushFound, true);
      assert.equal(polled.generated, true);
      assert.equal(store.listGitHubPushEvents(10).length, 2);
    } finally {
      await new Promise<void>((resolve) => httpServer.close(() => resolve()));
      store.close();
    }
  });
});

describe('Liked/Engaged Watchlist Auto-Sync, Dynamic Ecosystem Playbooks, and Custom Prompt Overrides', () => {
  it('auto-adds authors liked >=2 times via X API v2 and engaged >=2 times via Apify, plus runs Base Builders playbook & dynamic prompt overrides', async () => {
    const store = new GrowthStore(':memory:');
    try {
      // 1. Default Base Builders playbook seeded automatically
      const basePb = store.getPlaybookBySlug('base');
      assert.ok(basePb);
      assert.ok(basePb.mentionHandles.includes('@base'));
      assert.ok(basePb.communityWatchlist.includes('jessepollak'));

      // Sync Base Builders watchlist into accounts
      const syncedPb = syncPlaybookWatchlistToAccounts(store, basePb.id);
      assert.ok(syncedPb.accountsUpdated.includes('@samywalters'));
      assert.ok(store.getAccountByHandle('samywalters')!.watchlist.includes('jessepollak'));

      // Generate Base Builders post options
      const acct = store.getAccountByHandle('samywalters')!;
      const drafts = await generatePlaybookPostOptions({
        store,
        playbook: basePb,
        account: acct,
        topic: 'launching BaseTree ENS profiles on Base',
      });
      assert.equal(drafts.length, 3);
      assert.ok(drafts[0]!.text.includes('@base'));

      // 2. Dynamic full prompt override works with {{placeholders}}
      store.setCustomPromptConfig({
        customReplyPromptOverride: 'CUSTOM_OVERRIDE for {{account_handle}} replying to {{target_post}} (max {{max_chars}})',
      });
      const sampleTweet = makeTweet({ id: '9001', authorHandle: 'jessepollak', text: 'Base smart wallets just hit a new milestone.' });
      const compiled = buildReplyGenerationPrompt({
        tweet: sampleTweet,
        account: acct,
        arg: extractPostArgument(sampleTweet.text),
        store,
      });
      assert.ok(compiled.startsWith('CUSTOM_OVERRIDE for @samywalters replying to Base smart wallets'));

      // 3. Official X API v2 Liked-Posts Watchlist Sync (threshold >= 2 likes)
      const mockXFetch = (async (input: string | URL) => {
        const u = String(input);
        if (u.endsWith('/2/users/me')) {
          return new Response(JSON.stringify({ data: { id: '42', username: 'samywalters' } }), { status: 200 });
        }
        return new Response(
          JSON.stringify({
            data: [
              { id: 't1', author_id: 'u_hot' },
              { id: 't2', author_id: 'u_hot' },
              { id: 't3', author_id: 'u_once' },
            ],
            includes: {
              users: [
                { id: 'u_hot', username: 'base_builder_fan', name: 'Base Fan', public_metrics: { followers_count: 14000 } },
                { id: 'u_once', username: 'one_like_only', name: 'Once', public_metrics: { followers_count: 5000 } },
              ],
            },
          }),
          { status: 200 },
        );
      }) as typeof fetch;

      const likedRes = await syncWatchlistFromLikes({
        store,
        handle: 'samywalters',
        minLikes: 2,
        accessToken: 'test-oauth2-token',
        fetchImpl: mockXFetch,
      });
      assert.equal(likedRes.scannedItems, 3);
      assert.deepEqual(likedRes.addedHandles, ['@base_builder_fan']);
      assert.ok(store.getAccountByHandle('samywalters')!.watchlist.includes('base_builder_fan'));
      assert.ok(!store.getAccountByHandle('samywalters')!.watchlist.includes('one_like_only'));
      assert.equal(store.getPerson('base_builder_fan')?.warmthTier, 'warm');

      // 4. $0 Apify Engagement Sync (replies/quotes >= 2 times)
      const mockProv: XDataProvider = {
        name: 'mock',
        searchTweets: async () => [
          makeTweet({ id: 'e1', authorHandle: 'samywalters', text: '@ai_shipper nice setup', isReply: true, inReplyToHandle: 'ai_shipper' }),
          makeTweet({ id: 'e2', authorHandle: 'samywalters', text: '@ai_shipper agreed on latency', isReply: true, inReplyToHandle: 'ai_shipper' }),
          makeTweet({ id: 'e3', authorHandle: 'samywalters', text: '@once_replied cool', isReply: true, inReplyToHandle: 'once_replied' }),
        ],
        fetchInboundInteractions: async () => [],
        fetchTweetsByIds: async () => [],
        fetchUserRecentPosts: async () => [],
      };
      const engRes = await syncWatchlistFromEngagements({
        store,
        provider: mockProv,
        handle: 'samywalters',
        minInteractions: 2,
      });
      assert.equal(engRes.estimatedApiCostUsd, 0);
      assert.deepEqual(engRes.addedHandles, ['@ai_shipper']);
      assert.ok(store.getAccountByHandle('samywalters')!.watchlist.includes('ai_shipper'));
    } finally {
      store.close();
    }
  });
});

describe('Phase 1 & 2: Skip-Reason Learning Loop, Edit-Diff Capture, and Historical Voice Corpus RAG', () => {
  it('logs skip reasons + notes, auto-mutes repeat low-value authors, captures AI->human edits, and computes Autonomy Readiness', async () => {
    const store = new GrowthStore(':memory:');
    try {
      const acct = store.getAccountByHandle('samywalters')!;
      const c1 = store.upsertConversation({
        socialAccountId: acct.id,
        sourcePostId: 'skip1',
        authorHandle: 'airdrop_farmer',
        originalPostUrl: 'https://x.com/airdrop_farmer/status/skip1',
        originalPostText: 'Drop your Base address for a guaranteed token airdrop and giveaway right now!',
        conversationType: 'outbound',
        relevanceScore: 70,
      }).record;
      const c2 = store.upsertConversation({
        socialAccountId: acct.id,
        sourcePostId: 'skip2',
        authorHandle: 'airdrop_farmer',
        originalPostUrl: 'https://x.com/airdrop_farmer/status/skip2',
        originalPostText: 'Second airdrop farm post with referral links',
        conversationType: 'outbound',
        relevanceScore: 68,
      }).record;

      // Skip twice as low_value_author -> triggers auto-mute on 2nd strike
      store.updateConversationStatus(c1.id, 'skipped', {
        skipReasonCode: 'low_value_author',
        skipNote: 'Farming wallets with fake airdrops',
      });
      assert.equal(store.getAuthorSignal('airdrop_farmer')?.autoMuted, false);
      store.updateConversationStatus(c2.id, 'skipped', {
        skipReasonCode: 'low_value_author',
        skipNote: 'Second spammy farm post',
      });
      assert.equal(store.getAuthorSignal('airdrop_farmer')?.autoMuted, true);

      const muteEval = evaluateNegativeSkipPenalty(
        store,
        acct.id,
        'Random post by muted account',
        'airdrop_farmer',
      );
      assert.equal(muteEval.skipImmediately, true);

      // Similar post from another author gets a negative score penalty
      const simEval = evaluateNegativeSkipPenalty(
        store,
        acct.id,
        'Drop your Base address for another guaranteed token airdrop giveaway today!',
        'other_user',
      );
      assert.equal(simEval.skipImmediately, false);
      assert.ok(simEval.penalty >= 20);

      // Edit-diff capture on publish
      const c3 = store.upsertConversation({
        socialAccountId: acct.id,
        sourcePostId: 'pub1',
        authorHandle: 'real_builder',
        originalPostUrl: 'https://x.com/real_builder/status/pub1',
        originalPostText: 'Shrinking MCP tool surfaces helped our agent pass rate hit 91%.',
        conversationType: 'outbound',
        relevanceScore: 88,
      }).record;
      store.upsertReplySuggestion({
        conversationId: c3.id,
        socialAccountId: acct.id,
        suggestedText: 'Reducing the MCP tool count usually improves reliability in production workflows.',
        alternativeSuggestions: [],
      });
      store.updateConversationStatus(c3.id, 'published', {
        editedSuggestionText: 'shrinking our mcp tool count fixed more failures than any prompt tweak',
      });

      const learnBlock = buildLearningPromptBlock(store, acct.id, 'mcp tool surface reliability');
      assert.ok(learnBlock.includes('HUMAN PREFERENCE LEARNING'));
      assert.ok(learnBlock.includes('Farming wallets with fake airdrops'));
      assert.ok(learnBlock.includes('User rewrote:'));

      const rep = buildAutonomyReadinessReport(store, 'samywalters');
      assert.equal(rep.skippedCount, 2);
      assert.equal(rep.editedCount, 1);
      assert.equal(rep.mutedAuthorsCount, 1);
      assert.equal(rep.autonomyLevel, 1);

      // Telegram `skipr:` callback records typed skip reason cleanly
      const c4 = store.upsertConversation({
        socialAccountId: acct.id,
        sourcePostId: 'skip_tg',
        authorHandle: 'meme_shiller',
        originalPostUrl: 'https://x.com/meme_shiller/status/skip_tg',
        originalPostText: 'Check out this 100x coin launch',
        conversationType: 'outbound',
        relevanceScore: 60,
      }).record;
      const bot = new GrowthTelegramBot({
        botToken: 'test-tok',
        authorizedChatId: '999',
        store,
        fetchImpl: async () => new Response(JSON.stringify({ ok: true, result: true }), { status: 200 }),
      });
      const cb = await bot.handleCallback('cb1', `skipr:${c4.id}:off_topic`, '999');
      assert.equal(cb.handled, true);
      assert.equal(store.getConversation(c4.id)?.status, 'skipped');
    } finally {
      store.close();
    }
  });

  it('ingests full historical posts & replies, computes Voice DNA, detects overlap, and injects Voice RAG into prompts', async () => {
    const store = new GrowthStore(':memory:');
    const now = new Date();
    const recentIso = new Date(now.getTime() - 2 * 86_400_000).toISOString();

    const mockProvider: XDataProvider = {
      name: 'mock',
      searchTweets: async ({ searchTerms }) => {
        const q = searchTerms[0] ?? '';
        if (q.includes('filter:replies') && !q.includes('-filter:replies')) {
          return [
            makeTweet({
              id: 'r100',
              authorHandle: 'samywalters',
              text: '@jessepollak wait did you keep gas sponsorship enabled for the first Base tx?',
              isReply: true,
              inReplyToHandle: 'jessepollak',
              likes: 18,
              replies: 3,
              createdAt: recentIso,
              createdAtMs: Date.parse(recentIso),
            }),
            makeTweet({
              id: 'r101',
              authorHandle: 'samywalters',
              text: '@wilsoncusack smart wallet session keys fixed onboarding dropoff completely on Base',
              isReply: true,
              inReplyToHandle: 'wilsoncusack',
              likes: 25,
              replies: 4,
              bookmarks: 5,
              createdAt: recentIso,
              createdAtMs: Date.parse(recentIso),
            }),
          ];
        }
        return [
          makeTweet({
            id: 'o100',
            authorHandle: 'samywalters',
            text: 'just shipped smart wallet session keys on Base.\n\nzero seed phrases on first launch, bounded spend limits onchain.',
            isReply: false,
            likes: 80,
            bookmarks: 22,
            replies: 9,
            quotes: 3,
            createdAt: recentIso,
            createdAtMs: Date.parse(recentIso),
          }),
        ];
      },
      fetchInboundInteractions: async () => [],
      fetchTweetsByIds: async () => [],
      fetchUserRecentPosts: async () => [],
    };

    try {
      const ingest = await ingestAccountCorpus({
        store,
        provider: mockProvider,
        handle: 'samywalters',
        corpusRole: 'own',
        maxPosts: 60,
        includeReplies: true,
      });
      assert.equal(ingest.insertedCount, 3);
      assert.equal(ingest.originalsCount, 1);
      assert.equal(ingest.repliesCount, 2);

      const posts = store.listAccountPosts({ accountHandle: 'samywalters' });
      const dna = computeAccountVoiceDna('samywalters', posts);
      assert.equal(dna.replyLowercasePct, 100);
      assert.equal(dna.replyNoPeriodPct, 100);
      assert.equal(dna.topWinners[0]?.url, 'https://x.com/samywalters/status/o100');

      // Anti-repetition overlap check detects very close recent Base smart wallet take
      const overlap = findRelevantHistoricalPosts(
        store,
        'samywalters',
        'just shipped smart wallet session keys on Base with zero seed phrases on first launch',
        { postType: 'any', nowMs: now.getTime() },
      );
      assert.ok(overlap.recentOverlapWarning);
      assert.ok(overlap.recentOverlapWarning!.similarityPct >= 42);

      // Voice RAG block appears in compiled prompt
      const ragBlock = buildVoiceCloningRagBlock(
        store,
        'samywalters',
        'smart wallet onboarding and gas sponsorship on Base',
        'reply',
      );
      assert.ok(ragBlock.includes('ACCOUNT HISTORICAL VOICE CLONE (@samywalters'));
      assert.ok(ragBlock.includes('Real past replies by @samywalters'));

      const acct = store.getAccountByHandle('samywalters')!;
      const prompt = buildReplyGenerationPrompt({
        tweet: makeTweet({ id: 'tgt1', authorHandle: 'builder', text: 'How do smart wallet session keys handle gas sponsorship on Base?' }),
        account: acct,
        arg: extractPostArgument('How do smart wallet session keys handle gas sponsorship on Base?'),
        store,
      });
      assert.ok(prompt.includes('ACCOUNT HISTORICAL VOICE CLONE'));

      // Verify Dashboard API endpoints for corpus & skip-with-reason
      const httpServer = createXGrowthHttpServer({
        apiKey: 'learn-secret',
        deps: { store, provider: mockProvider, getApifyToken: () => 'test-apify' },
      });
      await new Promise<void>((resolve) => httpServer.listen(0, '127.0.0.1', () => resolve()));
      const { port } = httpServer.address() as AddressInfo;
      const base = `http://127.0.0.1:${port}`;
      const hdrs = { Authorization: 'Bearer learn-secret', 'Content-Type': 'application/json' };
      try {
        const ingestRes = await fetch(`${base}/api/dashboard/corpus/ingest`, {
          method: 'POST',
          headers: hdrs,
          body: JSON.stringify({ handle: 'samywalters', corpusRole: 'own' }),
        });
        assert.equal(ingestRes.status, 200);
        const stateRes = await fetch(`${base}/api/dashboard/state`, { headers: { Authorization: 'Bearer learn-secret' } });
        const st = (await stateRes.json()) as { ok: boolean; learning: unknown; corpus: { countsByHandle: unknown[] } };
        assert.equal(st.ok, true);
        assert.ok(st.learning);
        assert.ok(st.corpus.countsByHandle.length >= 1);

        const unmuteRes = await fetch(`${base}/api/dashboard/learning/unmute-author`, {
          method: 'POST',
          headers: hdrs,
          body: JSON.stringify({ handle: 'airdrop_farmer' }),
        });
        assert.equal(unmuteRes.status, 200);
      } finally {
        await new Promise<void>((resolve) => httpServer.close(() => resolve()));
      }
    } finally {
      store.close();
    }
  });

  it('paginates backwards across until: windows in deep/older corpus backfill and blends weighted reference voices', async () => {
    const store = new GrowthStore(':memory:');
    const now = Date.now();
    const slice1Iso = new Date(now - 2 * 86_400_000).toISOString();
    const slice2Iso = new Date(now - 20 * 86_400_000).toISOString();

    const paginatedProvider: XDataProvider = {
      name: 'mock-paginated',
      searchTweets: async ({ searchTerms, queryType }) => {
        const q = searchTerms[0] ?? '';
        if (q.includes('jessepollak')) {
          return [
            makeTweet({
              id: 'jp1',
              authorHandle: 'jessepollak',
              text: 'build for real users on Base every single day, keep shipping fast',
              likes: 420,
              bookmarks: 90,
              createdAt: slice1Iso,
              createdAtMs: Date.parse(slice1Iso),
            }),
          ];
        }
        if (q.includes('elonmusk')) {
          return [
            makeTweet({
              id: 'em1',
              authorHandle: 'elonmusk',
              text: 'physics first principles beat bureaucracy every time',
              likes: 5000,
              bookmarks: 400,
              createdAt: slice1Iso,
              createdAtMs: Date.parse(slice1Iso),
            }),
          ];
        }
        if (q.includes('until:')) {
          if (q.includes('filter:replies') && !q.includes('-filter:replies')) {
            return [
              makeTweet({
                id: 'old_r1',
                authorHandle: 'samywalters',
                text: '@dwrfc yeah account abstraction gasless UX matters most on mobile',
                isReply: true,
                inReplyToHandle: 'dwrfc',
                likes: 12,
                createdAt: slice2Iso,
                createdAtMs: Date.parse(slice2Iso),
              }),
            ];
          }
          return [
            makeTweet({
              id: 'old_o1',
              authorHandle: 'samywalters',
              text: 'shipped non-custodial session limits in production before coffee',
              likes: 44,
              bookmarks: 11,
              createdAt: slice2Iso,
              createdAtMs: Date.parse(slice2Iso),
            }),
          ];
        }
        if (queryType === 'Top') {
          return [
            makeTweet({
              id: 'top_o1',
              authorHandle: 'samywalters',
              text: 'why non-custodial AI agents win consumer crypto wallets',
              likes: 150,
              bookmarks: 45,
              createdAt: slice1Iso,
              createdAtMs: Date.parse(slice1Iso),
            }),
          ];
        }
        if (q.includes('filter:replies') && !q.includes('-filter:replies')) {
          return [];
        }
        return [
          makeTweet({
            id: 'new_o1',
            authorHandle: 'samywalters',
            text: 'testing smart wallet onboarding speed on Base mainnet today',
            likes: 20,
            bookmarks: 4,
            createdAt: slice1Iso,
            createdAtMs: Date.parse(slice1Iso),
          }),
        ];
      },
      fetchInboundInteractions: async () => [],
      fetchTweetsByIds: async () => [],
      fetchUserRecentPosts: async () => [],
    };

    try {
      // Deep mode automatically walks backwards past slice 1 using until: + Top winners
      const deepRes = await ingestAccountCorpus({
        store,
        provider: paginatedProvider,
        handle: 'samywalters',
        corpusRole: 'own',
        backfillMode: 'deep',
        maxPosts: 100,
      });
      assert.ok(deepRes.slicesRun >= 2);
      assert.equal(deepRes.insertedCount, 4);

      // Normalize mixed blend weights cleanly to 100%
      const normMix = normalizeInspirationMix('samywalters', [
        { handle: 'samywalters', weightPct: 50 },
        { handle: 'jessepollak', weightPct: 30 },
        { handle: 'elonmusk', weightPct: 20 },
      ]);
      assert.equal(
        normMix.reduce((s, e) => s + e.weightPct, 0),
        100,
      );
      assert.equal(normMix.find((e) => e.handle === 'samywalters')?.role, 'owner');
      assert.equal(normMix.find((e) => e.handle === 'jessepollak')?.role, 'reference');

      await ingestAccountCorpus({
        store,
        provider: paginatedProvider,
        handle: 'jessepollak',
        corpusRole: 'reference',
        backfillMode: 'latest',
      });
      await ingestAccountCorpus({
        store,
        provider: paginatedProvider,
        handle: 'elonmusk',
        corpusRole: 'reference',
        backfillMode: 'latest',
      });

      const httpServer = createXGrowthHttpServer({
        apiKey: 'voice-secret',
        deps: { store, provider: paginatedProvider, getApifyToken: () => 'test-apify' },
      });
      await new Promise<void>((resolve) => httpServer.listen(0, '127.0.0.1', () => resolve()));
      const { port } = httpServer.address() as AddressInfo;
      const base = `http://127.0.0.1:${port}`;
      const hdrs = { Authorization: 'Bearer voice-secret', 'Content-Type': 'application/json' };
      try {
        const upRes = await fetch(`${base}/api/dashboard/config/update-voice`, {
          method: 'POST',
          headers: hdrs,
          body: JSON.stringify({
            handle: 'samywalters',
            inspirationMix: [
              { handle: 'samywalters', weightPct: 50, note: 'core founder identity' },
              { handle: 'jessepollak', weightPct: 30, note: 'Base builder energy' },
              { handle: 'elonmusk', weightPct: 20, note: 'sharp brevity' },
            ],
            styleSettings: {
              replyPosture: 'peer_builder',
              targetReplyWords: { min: 5, max: 16 },
              lowercaseRepliesMode: 'always',
              trailingPeriodMode: 'omit',
              allowHashtags: false,
              allowEmojis: 'none',
              customVoiceNotes: 'Keep first sentence sharp and under 14 words.',
            },
          }),
        });
        assert.equal(upRes.status, 200);

        const ragRes = await fetch(`${base}/api/dashboard/voices/preview-rag`, {
          method: 'POST',
          headers: hdrs,
          body: JSON.stringify({
            handle: 'samywalters',
            queryText: 'Base smart wallets for AI agents',
            mode: 'reply',
          }),
        });
        assert.equal(ragRes.status, 200);
        const ragData = (await ragRes.json()) as { ok: boolean; ragBlock: string };
        assert.equal(ragData.ok, true);
        assert.ok(ragData.ragBlock.includes('VOICE INSPIRATION BLEND RECIPE'));
        assert.ok(ragData.ragBlock.includes('50% @samywalters'));
        assert.ok(ragData.ragBlock.includes('30% @jessepollak'));
        assert.ok(ragData.ragBlock.includes('20% @elonmusk'));
        assert.ok(ragData.ragBlock.includes('VOICE STYLE CONTROLS'));
        assert.ok(ragData.ragBlock.includes('[@jessepollak · 30%'));
        assert.ok(ragData.ragBlock.includes('[@elonmusk · 20%'));
      } finally {
        await new Promise<void>((resolve) => httpServer.close(() => resolve()));
      }
    } finally {
      store.close();
    }
  });

  it('Phase 3: executes Vertex AI OAuth + 768d embeddings, pgvector semantic Voice Blend RAG, and 48h Apify metrics collector', async () => {
    const store = new GrowthStore(':memory:');
    const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
    const privatePem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
    resetVertexTokenCache();

    const vertexCfg: VertexConfig = {
      enabled: true,
      projectId: 'gen-lang-client-test',
      location: 'us-central1',
      embeddingModel: 'text-embedding-005',
      draftModel: 'gemini-2.5-pro',
      fastModel: 'gemini-2.5-flash',
      credentialsPath: null,
      credentials: {
        client_email: 'xgrowth-vertex@gen-lang-client-test.iam.gserviceaccount.com',
        private_key: privatePem,
        project_id: 'gen-lang-client-test',
      },
    };

    const vecFor = (text: string): number[] => {
      const lower = text.toLowerCase();
      const v = new Array<number>(768).fill(0);
      v[0] = lower.includes('wallet') || lower.includes('seed') || lower.includes('non-custodial') ? 0.92 : 0.12;
      v[1] = lower.includes('base') || lower.includes('agent') ? 0.85 : 0.1;
      v[2] = lower.includes('first principles') ? 0.9 : 0.05;
      const norm = Math.hypot(...v) || 1;
      return v.map((x) => x / norm);
    };

    const mockFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      if (url.includes('oauth2.googleapis.com/token')) {
        return new Response(JSON.stringify({ access_token: 'vtx-access-tok', expires_in: 3600 }), { status: 200 });
      }
      if (url.includes(':predict')) {
        const body = JSON.parse(String(init?.body ?? '{}')) as { instances: Array<{ content: string }> };
        return new Response(
          JSON.stringify({
            predictions: body.instances.map((i) => ({ embeddings: { values: vecFor(i.content) } })),
          }),
          { status: 200 },
        );
      }
      if (url.includes(':generateContent')) {
        return new Response(
          JSON.stringify({
            candidates: [{ content: { parts: [{ text: JSON.stringify({ ok: true, model: 'gemini-2.5-pro' }) }] } }],
          }),
          { status: 200 },
        );
      }
      throw new Error(`Unexpected fetch URL in mock: ${url}`);
    };

    // 1. Test Vertex AI 768d embeddings + Vertex Gemini 2.5 Pro JSON generation
    const vecs = await embedTextsWithVertex(['non-custodial smart wallet on Base'], {
      config: vertexCfg,
      fetchImpl: mockFetch,
    });
    assert.equal(vecs.length, 1);
    assert.equal(vecs[0]!.length, 768);
    assert.ok(formatPgVectorLiteral(vecs[0]!).startsWith('['));

    const genRes = await callVertexGeminiJson<{ ok: boolean; model: string }>({
      prompt: 'Return JSON',
      config: vertexCfg,
      fetchImpl: mockFetch,
    });
    assert.equal(genRes.model, 'gemini-2.5-pro');

    // 2. Test in-memory PgVectorStore fake implementing cosine search + incremental delta sync
    const storedVecs = new Map<string, SemanticVectorUpsertInput>();
    const fakeVectorStore = {
      async ensureSchema() {},
      async getExistingHashes(sourceKind: string) {
        const m = new Map<string, string>();
        for (const v of storedVecs.values()) {
          if (v.sourceKind === sourceKind) m.set(v.sourceId, v.textHash);
        }
        return m;
      },
      async upsertVectors(items: SemanticVectorUpsertInput[]) {
        for (const it of items) storedVecs.set(`${it.sourceKind}:${it.sourceId}`, it);
        return items.length;
      },
      async searchSimilar(p: {
        queryEmbedding: number[];
        sourceKind: string;
        accountHandle?: string;
        postType?: string;
        minPostedAtIso?: string;
        limit?: number;
      }) {
        const cos = (a: number[], b: number[]) => a.reduce((s, x, i) => s + x * (b[i] ?? 0), 0);
        return [...storedVecs.values()]
          .filter((v) => v.sourceKind === p.sourceKind)
          .filter(
            (v) =>
              !p.accountHandle ||
              v.accountHandle.replace(/^@/, '').toLowerCase() === p.accountHandle.replace(/^@/, '').toLowerCase(),
          )
          .filter((v) => !p.postType || p.postType === 'any' || v.postType === p.postType)
          .map((v) => {
            const c = Math.round(Math.max(0, cos(p.queryEmbedding, v.embedding)) * 1000) / 1000;
            return {
              id: v.id,
              sourceKind: v.sourceKind,
              sourceId: v.sourceId,
              accountHandle: v.accountHandle,
              postType: v.postType ?? null,
              postedAt: v.postedAt ?? null,
              phoenixScore: v.phoenixScore ?? 0,
              textPreview: v.textPreview,
              cosineSimilarity: c,
              combinedRank: c,
            };
          })
          .sort((a, b) => b.cosineSimilarity - a.cosineSimilarity)
          .slice(0, p.limit ?? 5);
      },
      async getStatus() {
        return {
          configured: true,
          connected: true,
          totalVectors: storedVecs.size,
          byKind: { account_post: storedVecs.size },
          lastError: null,
        };
      },
      async close() {},
    } as unknown as PgVectorStore;

    try {
      const acct = store.upsertAccount({
        handle: 'samywalters',
        accountType: 'personal',
        voiceProfile: {
          inspirationMix: [
            { handle: 'samywalters', role: 'owner', weightPct: 70 },
            { handle: 'jessepollak', role: 'reference', weightPct: 30 },
          ],
        },
      });
      const recentIso = new Date(Date.now() - 86_400_000).toISOString();
      store.upsertAccountPost({
        accountHandle: 'samywalters',
        socialAccountId: acct.id,
        corpusRole: 'own',
        xPostId: 'sem_o1',
        postType: 'original',
        url: 'https://x.com/samywalters/status/sem_o1',
        text: 'zero seed phrases on first session, bounded smart wallet keys on Base',
        cleanText: 'zero seed phrases on first session, bounded smart wallet keys on Base',
        likes: 45,
        bookmarks: 14,
        replies: 6,
        postedAt: recentIso,
      });
      store.upsertAccountPost({
        accountHandle: 'jessepollak',
        corpusRole: 'reference',
        xPostId: 'sem_jp1',
        postType: 'original',
        url: 'https://x.com/jessepollak/status/sem_jp1',
        text: 'smart wallets unlock smooth consumer agent flows on Base',
        cleanText: 'smart wallets unlock smooth consumer agent flows on Base',
        likes: 300,
        bookmarks: 60,
        postedAt: recentIso,
      });

      const sync1 = await syncWorkspaceVectorsFromSqlite({
        store,
        vectorStore: fakeVectorStore,
        vertexConfig: vertexCfg,
        embedFn: (texts, opts) => embedTextsWithVertex(texts, { ...opts, config: vertexCfg, fetchImpl: mockFetch }),
      });
      assert.equal(sync1.syncedPosts, 2);

      // Second sync skips already-indexed identical text hashes
      const sync2 = await syncWorkspaceVectorsFromSqlite({
        store,
        vectorStore: fakeVectorStore,
        vertexConfig: vertexCfg,
        embedFn: (texts, opts) => embedTextsWithVertex(texts, { ...opts, config: vertexCfg, fetchImpl: mockFetch }),
      });
      assert.equal(sync2.syncedPosts, 0);
      assert.equal(sync2.skippedAlreadyIndexed, 2);

      const semRag = await buildSemanticVoiceCloningRagBlock({
        store,
        vectorStore: fakeVectorStore,
        accountHandle: 'samywalters',
        queryText: 'self-custody agent wallets without seed phrase friction on Base',
        mode: 'post',
        vertexConfig: vertexCfg,
        embedFn: (texts, opts) => embedTextsWithVertex(texts, { ...opts, config: vertexCfg, fetchImpl: mockFetch }),
      });
      assert.equal(semRag.mode, 'semantic_pgvector');
      assert.ok(semRag.semanticHits >= 2);
      assert.ok(semRag.semanticOverlapPct !== null && semRag.semanticOverlapPct >= 78);
      assert.ok(semRag.ragBlock.includes('SEMANTIC PGVECTOR VOICE MATCHES'));
      assert.ok(semRag.ragBlock.includes('SEMANTIC ANTI-REPETITION GUARD'));

      // 3. Test 48h Apify metrics collector updates account_posts + performance_feedback
      const metricsProvider: XDataProvider = {
        name: 'mock-metrics',
        searchTweets: async () => [],
        fetchInboundInteractions: async () => [],
        fetchTweetsByIds: async () => [],
        fetchUserRecentPosts: async (h) =>
          h.toLowerCase() === 'samywalters'
            ? [
                makeTweet({
                  id: '9999999999999',
                  authorHandle: 'samywalters',
                  text: 'shipped bounded spend limits for ChatGPT crypto orders on Base',
                  likes: 62,
                  bookmarks: 19,
                  replies: 8,
                  quotes: 2,
                  views: 4200,
                  createdAt: recentIso,
                  createdAtMs: Date.parse(recentIso),
                }),
              ]
            : [],
      };
      const collected = await collectPublishedMetricsTick({ store, provider: metricsProvider });
      assert.ok(collected.postsRefreshed >= 1);
      assert.ok(collected.feedbackRecorded >= 1);
      const feedbacks = store.listPerformanceFeedback({ socialAccountId: acct.id });
      assert.ok(feedbacks.some((f) => f.postId === '9999999999999' && f.bookmarks === 19));
    } finally {
      resetVertexTokenCache();
      store.close();
    }
  });

  it('Phase 3.5: enforces English-only outbound filter and parses X GraphQL payloads for VM browser timeline harvesting', async () => {
    const store = new GrowthStore(':memory:');
    try {
      // 1. Language filter helper + outbound discovery lang:en enforcement
      assert.equal(matchesAllowedLanguages('building smart wallets on Base for AI agents?', ['en']), true);
      assert.equal(matchesAllowedLanguages('Yapay zeka ajanları için Base ağında akıllı cüzdanlar nasıl çalışıyor?', ['en']), false);
      assert.equal(matchesAllowedLanguages('これは暗号資産ウォレットとAIエージェントの未来です', ['en']), false);
      assert.equal(matchesAllowedLanguages('El futuro de los monederos inteligentes en Base para agentes', ['en']), false);
      assert.equal(matchesAllowedLanguages('¿Quieres empezar a crear en Base? - Builders: construye con stablecoins', ['en']), false);
      assert.equal(matchesAllowedLanguages('El futuro de los monederos en Base', ['all']), true);
      const acctLang = store.upsertAccount({ handle: 'samywalters', accountType: 'personal' });
      const badConv = store.upsertConversation({
        socialAccountId: acctLang.id,
        sourcePostId: 'es_stale_1',
        authorHandle: 'acidlazzer',
        originalPostUrl: 'https://x.com/acidlazzer/status/es_stale_1',
        originalPostText: '¿Quieres empezar a crear en Base?\n\n- Builders: construye con stablecoins',
        conversationType: 'outbound',
        relevanceScore: 70,
      }).record;
      const purged = purgeNonAllowedLanguageConversations(store);
      assert.equal(purged.purgedCount, 1);
      assert.equal(store.getConversation(badConv.id)?.status, 'skipped');
      assert.equal(buildSearchLanguageSuffix(['en']), ' lang:en');
      assert.equal(buildSearchLanguageSuffix(['all']), '');

      const capturedQueries: string[] = [];
      const langProvider: XDataProvider = {
        name: 'mock-lang',
        searchTweets: async ({ searchTerms }) => {
          capturedQueries.push(...searchTerms);
          return [
            makeTweet({
              id: 'tr_non_en_1',
              authorHandle: 'tr_builder',
              authorFollowers: 15_000,
              text: 'Base ağında yapay zeka ajanları için cüzdan altyapısı neden bu kadar önemli?',
              likes: 40,
              replies: 8,
            }),
            makeTweet({
              id: 'ar_non_en_1',
              authorHandle: 'ar_builder',
              authorFollowers: 20_000,
              text: 'مستقبل المحافظ الذكية والعملات الرقمية على شبكة بيس؟',
              likes: 50,
              replies: 10,
            }),
            makeTweet({
              id: 'en_good_1',
              authorHandle: 'base_builder',
              authorFollowers: 18_000,
              text: 'Why do most smart wallet session keys still break when AI agents batch swaps on Base?',
              likes: 35,
              replies: 7,
            }),
          ];
        },
        fetchInboundInteractions: async () => [],
        fetchTweetsByIds: async () => [],
        fetchUserRecentPosts: async () => [],
      };

      const disc = await discoverOutboundOpportunities({
        store,
        provider: langProvider,
        accountHandle: 'samywalters',
        targetAddCount: 5,
        minScore: 10,
        now: new Date('2026-12-06T18:00:00Z'),
      });
      assert.ok(capturedQueries.every((q) => q.includes('lang:en')));
      assert.equal(disc.languageSkippedCount, 2);
      assert.equal(disc.insertedCount, 1);
      assert.equal(disc.added[0]?.authorHandle, 'base_builder');

      // 2. VM Browser cookie store (never returns secret cookie values) & X GraphQL recursive parser
      const savedStatus = saveXBrowserSession(store, 'samywalters', {
        authToken: 'secret-auth-tok-123',
        ct0: 'secret-ct0-csrf-456',
      });
      assert.equal(savedStatus.configured, true);
      assert.equal(savedStatus.hasAuthToken, true);
      assert.equal(savedStatus.hasCt0, true);
      const statusJson = JSON.stringify(getXBrowserSessionStatus(store, 'samywalters'));
      assert.equal(statusJson.includes('secret-auth-tok-123'), false);
      assert.equal(statusJson.includes('secret-ct0-csrf-456'), false);

      const sampleGraphQl = {
        data: {
          user: {
            result: {
              timeline_v2: {
                timeline: {
                  instructions: [
                    {
                      entries: [
                        {
                          content: {
                            itemContent: {
                              tweet_results: {
                                result: {
                                  __typename: 'Tweet',
                                  rest_id: '1888888888888888881',
                                  core: {
                                    user_results: {
                                      result: { legacy: { screen_name: 'SamyWalters', name: 'Sam', followers_count: 1200 } },
                                    },
                                  },
                                  views: { count: '4200' },
                                  note_tweet: {
                                    note_tweet_results: {
                                      result: {
                                        text: 'long note tweet about non-custodial smart wallets on Base with bounded session keys and zero seed phrase friction.',
                                      },
                                    },
                                  },
                                  legacy: {
                                    id_str: '1888888888888888881',
                                    full_text: 'truncated fallback text',
                                    created_at: 'Mon Dec 14 10:00:00 +0000 2026',
                                    favorite_count: 25,
                                    reply_count: 4,
                                    retweet_count: 3,
                                    quote_count: 1,
                                    bookmark_count: 9,
                                  },
                                },
                              },
                            },
                          },
                        },
                        {
                          content: {
                            itemContent: {
                              tweet_results: {
                                result: {
                                  __typename: 'Tweet',
                                  rest_id: '1888888888888888882',
                                  core: {
                                    user_results: {
                                      result: { legacy: { screen_name: 'SamyWalters', name: 'Sam' } },
                                    },
                                  },
                                  legacy: {
                                    id_str: '1888888888888888882',
                                    full_text: '@jessepollak yeah smart wallet onboarding on Base feels instant now',
                                    in_reply_to_screen_name: 'jessepollak',
                                    in_reply_to_status_id_str: '1888888888888888000',
                                    created_at: 'Mon Dec 14 11:00:00 +0000 2026',
                                    favorite_count: 7,
                                    reply_count: 1,
                                  },
                                },
                              },
                            },
                          },
                        },
                      ],
                    },
                  ],
                },
              },
            },
          },
        },
      };

      const extracted = extractTweetsFromGraphQlPayload(sampleGraphQl, { targetAuthorFilter: 'samywalters' });
      assert.equal(extracted.length, 2);
      const longPost = extracted.find((t) => t.id === '1888888888888888881');
      assert.ok(longPost?.text.includes('long note tweet'));
      assert.equal(longPost?.bookmarks, 9);
      assert.equal(longPost?.views, 4200);
      const replyPost = extracted.find((t) => t.id === '1888888888888888882');
      assert.equal(replyPost?.isReply, true);
      assert.equal(replyPost?.inReplyToHandle, 'jessepollak');

      const ingested = await ingestTweetsIntoCorpus({
        store,
        handle: 'samywalters',
        corpusRole: 'own',
        tweets: extracted,
      });
      assert.equal(ingested.insertedCount, 2);
      assert.equal(ingested.originalsCount, 1);
      assert.equal(ingested.repliesCount, 1);
    } finally {
      store.close();
    }
  });
});

describe('Phase 4 — BullMQ scheduler, DLQ fallback & Weekly Self-Tuning Digest', () => {
  it('parses redis:// and rediss:// URLs cleanly with BullMQ worker-required options', () => {
    const plain = parseRedisConnectionOptions('redis://postiz-redis:6379');
    assert.equal(plain.host, 'postiz-redis');
    assert.equal(plain.port, 6379);
    assert.equal(plain.maxRetriesPerRequest, null);
    assert.equal(plain.enableReadyCheck, false);
    assert.equal(plain.tls, undefined);

    const tls = parseRedisConnectionOptions('rediss://user1:secret%21@cache.example.com:6380/3');
    assert.equal(tls.host, 'cache.example.com');
    assert.equal(tls.port, 6380);
    assert.equal(tls.username, 'user1');
    assert.equal(tls.password, 'secret!');
    assert.equal(tls.db, 3);
    assert.ok(tls.tls);
  });

  it('builds Weekly Self-Tuning Digest from skip notes, edit diffs & Phoenix scores, delivers via Telegram /digest', async () => {
    const store = new GrowthStore(':memory:');
    try {
      const samy = store.upsertAccount({ handle: 'samywalters', accountType: 'personal' });
      const conv = store.upsertConversation({
        socialAccountId: samy.id,
        sourcePostId: 'p_digest_1',
        authorHandle: 'spammer',
        originalPostUrl: 'https://x.com/spammer/status/p_digest_1',
        originalPostText: 'GM fren join our airdrop giveaway right now',
        conversationType: 'outbound',
        topic: 'airdrop',
        relevanceScore: 35,
      });
      store.updateConversationStatus(conv.record.id, 'skipped', {
        skipReasonCode: 'low_value_author',
        skipNote: 'Always ignore engagement-bait giveaway accounts',
      });

      const conv2 = store.upsertConversation({
        socialAccountId: samy.id,
        sourcePostId: 'p_digest_2',
        authorHandle: 'basebuilder',
        originalPostUrl: 'https://x.com/basebuilder/status/p_digest_2',
        originalPostText: 'Base smart wallets cut onboarding dropoff below 15%',
        conversationType: 'outbound',
        topic: 'base',
        relevanceScore: 88,
      });
      const aiReply = 'Indeed! Moreover, Base smart wallets optimize onboarding.';
      store.upsertReplySuggestion({
        conversationId: conv2.record.id,
        socialAccountId: samy.id,
        suggestedText: aiReply,
        alternativeSuggestions: [
          { style: 'insightful', text: aiReply, charCount: aiReply.length, auditStatus: 'pass' },
        ],
      });
      store.updateConversationStatus(conv2.record.id, 'published', {
        editedSuggestionText: 'session keys did most of that work on our Base flows too',
      });

      recordFeedbackOutcome(store, {
        handle: 'samywalters',
        sourceType: 'campaign_post',
        sourceId: 'camp_digest_1',
        hookCode: 'num_specific',
        contentPillar: 'defi_education',
        bookmarks: 6,
        replies: 4,
        quotes: 2,
      });

      const digest = buildWeeklySelfTuningDigest(store, { windowDays: 7 });
      assert.equal(digest.autonomy.autoDispatchEnabled, false);
      assert.equal(digest.activity.skippedInWindow, 1);
      assert.equal(digest.activity.editedInWindow, 1);
      assert.ok(digest.topSkipReasons.some((r) => r.reasonCode === 'low_value_author' && r.count === 1));
      assert.ok(digest.recentSkipNotes.some((n) => n.note.includes('engagement-bait giveaway')));
      assert.ok(digest.learnedEditPatterns.some((e) => e.humanSnippet.includes('session keys')));
      assert.ok(digest.phoenix.topHooks.some((h) => h.key === 'num_specific'));

      const sentTexts: string[] = [];
      const bot = new GrowthTelegramBot({
        botToken: '123:abc',
        authorizedChatId: '999',
        store,
        fetchImpl: async (_url, init) => {
          const parsed = JSON.parse(String(init?.body ?? '{}')) as { text?: string };
          if (parsed.text) sentTexts.push(parsed.text);
          return new Response(JSON.stringify({ ok: true, result: { message_id: 777 } }), { status: 200 });
        },
      });

      const cmdHtml = await bot.handleCommand('/digest', '999');
      assert.ok(cmdHtml?.includes('Weekly Self-Tuning Digest'));
      assert.ok(cmdHtml?.includes('Copilot Only'));
      assert.ok(formatWeeklyDigestTelegramHtml(digest).includes('Top Skip Drivers'));

      const res = await sendWeeklySelfTuningDigest({ store, bot, sendTelegram: true });
      assert.equal(res.telegramSent, true);
      assert.equal(res.messageId, 777);
      assert.equal(sentTexts.length, 1);
      assert.equal(store.getSetting(LAST_WEEKLY_DIGEST_AT_KEY), res.digest.generatedAt);
    } finally {
      store.close();
    }
  });

  it('falls back cleanly when REDIS_URL is absent, records run telemetry, and blocks dispatch_tick in Copilot mode', async () => {
    const store = new GrowthStore(':memory:');
    const prevAuto = process.env.X_AUTO_DISPATCH_APPROVED;
    const prevRedis = process.env.REDIS_URL;
    process.env.X_AUTO_DISPATCH_APPROVED = '0';
    delete process.env.REDIS_URL;
    try {
      store.upsertAccount({ handle: 'samywalters', accountType: 'personal' });
      const stubProvider: XDataProvider = {
        name: 'stub',
        searchTweets: async () => [],
        fetchTweetsByIds: async () => [],
        fetchUserRecentPosts: async () => [],
        fetchInboundInteractions: async () => [],
      };
      const handle = await startGrowthSchedulerWithRedis(
        {
          store,
          provider: stubProvider,
          getTelegramBot: () => null,
          getGeminiApiKey: () => '',
        },
        {
          inboundIntervalMinutes: 30,
          outboundIntervalHours: 6,
        },
      );
      try {
        assert.equal(handle.mode, 'interval');
        const digestRun = await handle.runJobNow!('weekly_tuning_digest', { extra: { sendTelegram: false } });
        assert.equal(digestRun.ok, true);
        const dispatchRun = await handle.runJobNow!('dispatch_tick');
        assert.ok(dispatchRun.summary?.includes('Copilot-only'));
        const telemetry = await handle.getTelemetry!();
        assert.equal(telemetry.autoDispatchEnabled, false);
        assert.equal(telemetry.mode, 'interval');
        assert.ok(telemetry.recentRuns.length >= 2);
      } finally {
        await handle.stop();
      }
    } finally {
      if (prevAuto === undefined) delete process.env.X_AUTO_DISPATCH_APPROVED;
      else process.env.X_AUTO_DISPATCH_APPROVED = prevAuto;
      if (prevRedis === undefined) delete process.env.REDIS_URL;
      else process.env.REDIS_URL = prevRedis;
      store.close();
    }
  });

  it('rejects condescending "sounds great until" and snarky put-down replies and avoids fake stopword comparisons', () => {
    const arg = extractPostArgument('We packed every business vertical inside SpaceX except over buying public shares');
    assert.equal(arg.comparison, null);

    const baseTweet = 'Stocking stuffers just got an upgrade on Base with instant micro-gifts';
    const snark1 = validateReplySpecificity('stocking stuffers on Base look great until oracle fees drain your wallet', baseTweet);
    assert.equal(snark1.ok, false);
    assert.ok(snark1.reasons.some((r) => r.includes('until')));

    const snark2 = validateReplySpecificity('paying for Base wallets feels like redundant bloat and five cent jpeg bait', baseTweet);
    assert.equal(snark2.ok, false);
    assert.ok(snark2.reasons.some((r) => r.includes('put-down')));

    const good = validateReplySpecificity('instant micro-gifts on Base are such a fun holiday hook, do they auto-claim into a smart wallet?', baseTweet);
    assert.equal(good.ok, true);
  });

  it('extracts 2026 api.x.com GraphQL details/counts/core UserOriginalsTimeline & reply_to_user_results payloads', () => {
    const newSchemaPayload = {
      data: {
        user_result_by_screen_name: {
          result: {
            __typename: 'User',
            profile_user_originals_timeline: {
              timeline: {
                instructions: [
                  {
                    __typename: 'TimelineAddEntries',
                    entries: [
                      {
                        content: {
                          itemContent: {
                            tweet_results: {
                              result: {
                                __typename: 'Tweet',
                                rest_id: '2131101463665607073',
                                core: {
                                  user_results: {
                                    result: {
                                      core: { name: 'jesse.base.eth', screen_name: 'jessepollak' },
                                      relationship_counts: { followers: 352535 },
                                    },
                                  },
                                },
                                counts: {
                                  bookmark_count: 20,
                                  favorite_count: 389,
                                  quote_count: 7,
                                  reply_count: 84,
                                  retweet_count: 41,
                                },
                                details: {
                                  created_at_ms: 1796929157000,
                                  full_text: "i'm going to start writing again on Base",
                                },
                                views: { count: '29561' },
                                legacy: { conversation_id_str: '2131101463665607073' },
                              },
                            },
                          },
                        },
                      },
                      {
                        content: {
                          itemContent: {
                            tweet_results: {
                              result: {
                                __typename: 'Tweet',
                                rest_id: '1749377375685546222',
                                core: {
                                  user_results: {
                                    result: {
                                      core: { name: 'Sam', screen_name: 'SamyWalters' },
                                      relationship_counts: { followers: 1850 },
                                    },
                                  },
                                },
                                reply_to_user_results: {
                                  result: { core: { screen_name: 'vela_exchange' } },
                                },
                                reply_to_results: {
                                  result: { rest_id: '1749370000000000000' },
                                },
                                counts: { bookmark_count: 2, favorite_count: 5, quote_count: 0, reply_count: 1, retweet_count: 0 },
                                details: {
                                  created_at_ms: 1705919042000,
                                  full_text: '@vela_exchange clean wallet telemetry on Base',
                                },
                                views: { count: '410' },
                                legacy: { conversation_id_str: '1746956128892928299' },
                              },
                            },
                          },
                        },
                      },
                    ],
                  },
                ],
              },
            },
          },
        },
      },
    };

    const jesseTweets = extractTweetsFromGraphQlPayload(newSchemaPayload, { targetAuthorFilter: 'jessepollak' });
    assert.equal(jesseTweets.length, 1);
    assert.equal(jesseTweets[0]?.id, '2131101463665607073');
    assert.equal(jesseTweets[0]?.createdAtMs, 1796929157000);
    assert.equal(jesseTweets[0]?.likes, 389);
    assert.equal(jesseTweets[0]?.bookmarks, 20);
    assert.equal(jesseTweets[0]?.views, 29561);
    assert.equal(jesseTweets[0]?.authorFollowers, 352535);
    assert.equal(jesseTweets[0]?.isReply, false);

    const samyTweets = extractTweetsFromGraphQlPayload(newSchemaPayload, { targetAuthorFilter: 'samywalters' });
    assert.equal(samyTweets.length, 1);
    assert.equal(samyTweets[0]?.isReply, true);
    assert.equal(samyTweets[0]?.inReplyToHandle, 'vela_exchange');
    assert.equal(samyTweets[0]?.inReplyToId, '1749370000000000000');
  });

  it('scores human peer replies, blocks echo drafts, uses optimistic technical @samywalters prompt, and locks browser liking OFF by default', async () => {
    const store = new GrowthStore(':memory:');
    const prevLikeEnv = process.env.X_BROWSER_LIKE_ENABLED;
    delete process.env.X_BROWSER_LIKE_ENABLED;
    try {
      const samy = store.getAccountByHandle('samywalters')!;
      assert.ok(samy.voiceProfile.tone.some((t) => t.toLowerCase().includes('optimistic')));

      const focalPost = makeTweet({
        id: '9001001',
        authorHandle: 'jessepollak',
        text: 'we shipped smart wallet session keys on Base so consumer apps skip seed phrases completely',
      });

      const rawThread: XTweet[] = [
        focalPost,
        makeTweet({
          id: '9001002',
          authorHandle: 'spam_bot',
          text: 'LFG! DM me for 100x airdrop https://scam.xyz',
          inReplyToId: '9001001',
          inReplyToHandle: 'jessepollak',
          likes: 50,
        }),
        makeTweet({
          id: '9001003',
          authorHandle: 'ai_slop_bot',
          text: "It's not just wallets, it's a seamless game-changer — let's unpack how this elevates web3",
          inReplyToId: '9001001',
          inReplyToHandle: 'jessepollak',
          likes: 3,
        }),
        makeTweet({
          id: '9001004',
          authorHandle: 'real_builder_1',
          text: '@jessepollak cutting seed phrases out of session one is huge, how fast are passkey confirmations on mobile?',
          inReplyToId: '9001001',
          inReplyToHandle: 'jessepollak',
          likes: 18,
          replies: 2,
        }),
        makeTweet({
          id: '9001005',
          authorHandle: 'jessepollak',
          text: '@real_builder_1 under 400ms on Base mainnet now!',
          inReplyToId: '9001004',
          inReplyToHandle: 'real_builder_1',
          likes: 22,
        }),
        makeTweet({
          id: '9001006',
          authorHandle: 'real_builder_2',
          text: 'session keys with spend caps make recurring onchain flows feel like normal fintech apps',
          inReplyToId: '9001001',
          inReplyToHandle: 'jessepollak',
          likes: 9,
        }),
      ];

      const analysis = analyzeThreadPeerReplies({
        rawTweets: rawThread,
        focalPostId: focalPost.id,
        focalAuthorHandle: focalPost.authorHandle,
        focalPostText: focalPost.text,
      });
      assert.equal(analysis.peerReplies.length, 2);
      assert.equal(analysis.peerReplies[0]?.authorHandle, 'real_builder_1');
      assert.equal(analysis.peerReplies[0]?.authorEngaged, true);

      const savedRec = store.upsertThreadPeerReplies({
        sourcePostId: focalPost.id,
        postUrl: focalPost.url,
        authorHandle: focalPost.authorHandle,
        scannedCount: analysis.scannedCount,
        peerReplies: analysis.peerReplies,
        vibeSummary: analysis.vibeSummary,
      });

      const peerBlock = buildPeerRepliesPromptBlock(savedRec);
      assert.ok(peerBlock.includes('LIVE HUMAN REPLIES IN THIS THREAD'));
      assert.ok(peerBlock.includes('AUTHOR REPLIED'));

      const prompt = buildReplyGenerationPrompt({
        tweet: focalPost,
        account: samy,
        arg: extractPostArgument(focalPost.text),
        threadPeerReplies: savedRec,
        store,
      });
      assert.ok(prompt.includes('OPTIMISTIC TECHNICAL BUILDER TONE'));
      assert.ok(prompt.includes('ANTI-ECHO RULE'));

      const echoCheck = checkPeerReplyEcho(
        'session keys with spend caps make recurring onchain flows feel just like normal fintech apps',
        savedRec.peerReplies,
      );
      assert.equal(echoCheck.isEcho, true);

      const freshCheck = checkPeerReplyEcho(
        'curious if session key rotation works cleanly across multiple smart wallet devices on Base?',
        savedRec.peerReplies,
      );
      assert.equal(freshCheck.isEcho, false);

      // Browser Like Dual-Gate Lock must stay OFF by default
      const safety = getBrowserLikeSafetyStatus(store, 'samywalters');
      assert.equal(safety.fullyEnabled, false);
      const blocked = await likePostViaBrowser({
        store,
        accountHandle: 'samywalters',
        tweetId: focalPost.id,
        postUrl: focalPost.url,
      });
      assert.equal(blocked.ok, false);
      assert.equal(blocked.disabled, true);
      assert.equal(blocked.status, 'disabled_blocked');
    } finally {
      if (prevLikeEnv === undefined) delete process.env.X_BROWSER_LIKE_ENABLED;
      else process.env.X_BROWSER_LIKE_ENABLED = prevLikeEnv;
      store.close();
    }
  });

  it('prepends priority regeneration steering to reply/github/playbook prompts and learns from past steers', async () => {
    const store = new GrowthStore(':memory:');
    try {
      const samy = store.getAccountByHandle('samywalters')!;
      assert.ok(REGENERATE_PRESETS.length >= 8);

      const steering = {
        presets: ['shorter_punchier', 'more_optimistic'],
        customNote: 'Highlight Base sub-second finality and keep under 100 chars',
      };
      const block = buildRegenerationSteeringPromptBlock(steering);
      assert.ok(block.includes('HIGHEST PRIORITY USER DIRECTION'));
      assert.ok(block.includes('Highlight Base sub-second finality'));
      assert.ok(block.includes('Shorter & punchier'));

      // 1. Reply prompt starts with steering block
      const tweet = makeTweet({
        id: '99123456789',
        authorHandle: 'jessepollak',
        text: 'Base flashblocks just dropped confirmation latency to 200ms on mainnet.',
      });
      const replyPrompt = buildReplyGenerationPrompt({
        tweet,
        account: samy,
        arg: extractPostArgument(tweet.text),
        store,
        steering,
      });
      assert.equal(replyPrompt.indexOf('HIGHEST PRIORITY USER DIRECTION') < 100, true);
      assert.ok(replyPrompt.indexOf('HIGHEST PRIORITY USER DIRECTION') < replyPrompt.indexOf('ACCOUNT VOICE PROFILE'));

      // 2. GitHub post prompt starts with steering block
      const ghPrompt = buildGitHubPostPrompt({
        repo: {
          fullName: 'sam-shariat/postiz-app',
          projectName: 'X Growth Engine',
          projectUrl: 'https://xgrowth.ai-cdn.xyz',
          branch: 'setova-social-hub',
        },
        push: {
          repoFullName: 'sam-shariat/postiz-app',
          branch: 'setova-social-hub',
          headSha: 'abc12345',
          compareUrl: null,
          commitCount: 2,
          filesChanged: 4,
          additions: 120,
          deletions: 12,
          commitMessages: ['feat: add regenerate config priority steering'],
          changedFiles: ['x-growth-mcp/src/system/learning.ts'],
        },
        account: samy,
        store,
        steering,
      });
      assert.equal(ghPrompt.indexOf('HIGHEST PRIORITY USER DIRECTION') < 100, true);

      // 3. Playbook post prompt starts with steering block
      const pb = store.listPlaybooks()[0]!;
      const pbPrompt = buildPlaybookPostPrompt({
        playbook: pb,
        account: samy,
        topic: 'Shipping Base smart wallet tools',
        store,
        steering,
      });
      assert.equal(pbPrompt.indexOf('HIGHEST PRIORITY USER DIRECTION') < 100, true);

      // 4. HTTP /api/dashboard/conversations/regenerate persists steering & injects it into LLM prompt
      const conv = store.upsertConversation({
        socialAccountId: samy.id,
        sourcePostId: tweet.id,
        authorHandle: tweet.authorHandle,
        originalPostUrl: tweet.url,
        originalPostText: tweet.text,
        conversationType: 'outbound',
        topic: 'Base builders',
        relevanceScore: 88,
      }).record;

      let capturedPrompt = '';
      const server = createXGrowthHttpServer({
        apiKey: 'steer-test-key',
        deps: {
          store,
          getApifyToken: () => 'test-apify',
          getGeminiApiKey: () => 'test-gemini-key',
          geminiJson: (async (_apiKey: string, prompt: string) => {
            capturedPrompt = prompt;
            return {
              options: [
                { style: 'insightful', text: '200ms Base flashblocks make onchain UX feel instant for builders' },
                { style: 'opinionated', text: 'sub-second Base finality removes the last UX excuse for consumer apps' },
                { style: 'conversational', text: 'huge unlock on Base flashblocks, how is RPC indexing keeping up at 200ms?' },
              ],
            };
          }) as unknown as typeof import('../draft.js').callGeminiJson,
        },
      });
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
      const { port } = server.address() as AddressInfo;
      try {
        const res = await fetch(`http://127.0.0.1:${port}/api/dashboard/conversations/regenerate`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: 'Bearer steer-test-key',
          },
          body: JSON.stringify({
            conversationId: conv.id,
            presets: ['shorter_punchier', 'more_optimistic'],
            customNote: 'mention Base 200ms finality and keep super short',
          }),
        });
        assert.equal(res.status, 200);
        const body = (await res.json()) as {
          ok: boolean;
          steerRecorded: { id: string; presets: string[]; customNote: string } | null;
          suggestion: { suggestedText: string };
        };
        assert.equal(body.ok, true);
        assert.ok(body.steerRecorded);
        assert.deepEqual(body.steerRecorded.presets, ['shorter_punchier', 'more_optimistic']);
        assert.ok(capturedPrompt.includes('HIGHEST PRIORITY USER DIRECTION'));
        assert.ok(capturedPrompt.includes('mention Base 200ms finality'));
      } finally {
        await new Promise<void>((resolve) => server.close(() => resolve()));
      }

      // 5. Future learning block & AutonomyReadinessReport automatically include recorded steer!
      const learnedBlock = buildLearningPromptBlock(store, samy.id, 'Base flashblocks latency', 'reply');
      assert.ok(learnedBlock.includes('User regeneration steering patterns'));
      assert.ok(learnedBlock.includes('Shorter & punchier (1x)'));
      assert.ok(learnedBlock.includes('mention Base 200ms finality'));

      const readiness = buildAutonomyReadinessReport(store, 'samywalters');
      assert.equal(readiness.regenerationSteerCount, 1);
      assert.equal(readiness.recentSteers.length, 1);
      assert.equal(readiness.steerPresetBreakdown[0]?.count, 1);
    } finally {
      store.close();
    }
  });

  it('extracts X GraphQL profiles, fetches & classifies bio links, stores CRM intel, and injects into reply prompts', async () => {
    const store = new GrowthStore(':memory:');
    try {
      // 1. SSRF guard on fetchWebsiteData
      const blocked = await fetchWebsiteData('http://127.0.0.1:8080/admin');
      assert.equal(blocked.ok, false);
      assert.ok(blocked.error?.includes('Blocked private/internal'));

      // 2. Parse X UserByScreenName GraphQL payload
      const parsed = extractUserProfileFromGraphQlPayload(
        {
          data: {
            user: {
              result: {
                is_blue_verified: true,
                legacy: {
                  screen_name: 'alicebuilder',
                  name: 'Alice Builder',
                  description: 'Building @basetree — fast link hubs on Base. Prev infra eng.',
                  location: 'San Francisco, CA',
                  followers_count: 14200,
                  friends_count: 420,
                  pinned_tweet_ids_str: ['213300999888'],
                  entities: {
                    url: {
                      urls: [{ expanded_url: 'https://basetree.app', display_url: 'basetree.app' }],
                    },
                    description: { urls: [] },
                  },
                },
              },
            },
          },
        },
        'alicebuilder',
      );
      assert.ok(parsed);
      assert.equal(parsed.handle, 'alicebuilder');
      assert.equal(parsed.websiteUrl, 'https://basetree.app');
      assert.equal(parsed.pinnedPostId, '213300999888');
      assert.equal(parsed.followers, 14200);

      // 3. Classify relationships accurately across builder project, personal site, social, newsletter
      const mockFetch = (async () =>
        new Response(
          '<html><head><title>BaseTree — Onchain Link Hubs</title><meta name="description" content="Ship a fast creator link hub on Base in 30 seconds." /></head><body><h1>BaseTree for Base builders</h1></body></html>',
          { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } },
        )) as unknown as typeof fetch;

      const intel = await fetchAndClassifyAuthorLink({
        url: parsed.websiteUrl!,
        authorHandle: parsed.handle,
        authorDisplayName: parsed.displayName,
        authorBio: parsed.bio,
        fetchImpl: mockFetch,
      });
      assert.ok(intel);
      assert.equal(intel.relationship, 'built_project');
      assert.ok(intel.summary.includes('BaseTree'));

      const socialRel = classifyProfileLinkRelationship({
        url: 'https://linktr.ee/alicebuilder',
        authorHandle: 'alicebuilder',
        authorBio: 'Crypto dev',
      });
      assert.equal(socialRel.relationship, 'social_profile');

      const personalRel = classifyProfileLinkRelationship({
        url: 'https://alicebuilder.dev',
        authorHandle: 'alicebuilder',
        authorDisplayName: 'Alice Builder',
        authorBio: 'Writing about distributed systems',
      });
      assert.equal(personalRel.relationship, 'personal_site');

      const newsRel = classifyProfileLinkRelationship({
        url: 'https://alice.substack.com',
        authorHandle: 'alicebuilder',
        authorBio: 'Weekly crypto notes',
      });
      assert.equal(newsRel.relationship, 'newsletter_blog');

      // 4. Persist into CRM people & verify prompt injection
      const person = store.upsertPerson({
        handle: parsed.handle,
        displayName: parsed.displayName,
        followers: parsed.followers,
        followingCount: parsed.followingCount,
        verified: parsed.verified,
        bio: parsed.bio,
        websiteUrl: parsed.websiteUrl,
        location: parsed.location,
        pinnedPostId: parsed.pinnedPostId,
        pinnedPostText: 'Just shipped BaseTree v2 with instant ENS & Basename resolution!',
        pinnedPostUrl: 'https://x.com/alicebuilder/status/213300999888',
        profileFetchedAt: new Date().toISOString(),
        linkIntel: intel,
      });
      assert.equal(person.linkIntel?.relationship, 'built_project');
      assert.ok(person.pinnedPostText?.includes('Basename'));

      const samy = store.getAccountByHandle('samywalters')!;
      const tweet = makeTweet({
        id: '21330111222',
        authorHandle: 'alicebuilder',
        text: 'Curious how everyone handles instant profile resolution on Base without hammering RPCs?',
      });
      const prompt = buildReplyGenerationPrompt({
        tweet,
        account: samy,
        arg: extractPostArgument(tweet.text),
        person,
        store,
      });
      assert.ok(prompt.includes('RELATIONSHIP & AUTHOR PROFILE CONTEXT'));
      assert.ok(prompt.includes('Built / Founder Project'));
      assert.ok(prompt.includes('BaseTree'));
      assert.ok(prompt.includes('Just shipped BaseTree v2'));

      // 5. Parse X 2026 SSR profile DOM text (no UserByScreenName / no data-testid)
      const ssr = parseSsrProfileFromDomText(
        [
          'jesse.base.eth',
          '62K posts',
          'jesse.base.eth',
          '@jessepollak',
          '@base builder #001 | send your agent base.org/AGENTS.md to get building',
          'east bay & the internet',
          'jesse.xyz',
          'Joined January 2009',
          '4,916 Following',
          '352.5K Followers',
          'Posts',
          'Pinned',
          'jesse.base.eth',
          '@jessepollak',
          'Dec 1',
          'We are building Base into the global onchain economy.',
          '120',
        ].join('\n'),
        [
          { text: 'base.org/AGENTS.md', href: 'https://t.co/cEy8Ih50qK' },
          { text: 'jesse.xyz', href: 'https://t.co/b0wXk39N1H' },
          { text: 'Dec 1', href: '/jessepollak/status/2133229537001672917' },
        ],
        'jessepollak',
      );
      assert.ok(ssr);
      assert.equal(ssr.displayName, 'jesse.base.eth');
      assert.ok(ssr.bio.includes('@base builder #001'));
      assert.equal(ssr.location, 'east bay & the internet');
      assert.equal(ssr.websiteUrl, 'https://jesse.xyz');
      assert.ok(ssr.bioLinks.includes('https://base.org/AGENTS.md'));
      assert.equal(ssr.followingCount, 4916);
      assert.equal(ssr.followers, 352500);
      assert.equal(ssr.pinnedPostId, '2133229537001672917');
      assert.ok(ssr.pinnedPostText?.includes('global onchain economy'));
    } finally {
      store.close();
    }
  });

  it('renders GBrain markdown pages with wikilinks, syncs with hash dedup, and formats grounded query memory', async () => {
    const store = new GrowthStore(':memory:');
    resetGbrainInitStateForTests();
    try {
      const samy = store.getAccountByHandle('samywalters')!;
      const person = store.upsertPerson({
        handle: 'jessepollak',
        displayName: 'jesse.base.eth',
        followers: 352500,
        followingCount: 4916,
        bio: '@base builder #001',
        websiteUrl: 'https://base.org',
        location: 'east bay',
        topics: ['Base builders'],
        warmthTier: 'warm',
        ourRepliesCount: 2,
        theirRepliesCount: 1,
        pinnedPostText: 'Base is for everyone.',
        profileFetchedAt: new Date().toISOString(),
        linkIntel: {
          url: 'https://base.org',
          finalUrl: 'https://base.org',
          title: 'Base',
          description: 'Onchain economy L2',
          summary: 'Base — Onchain economy L2',
          relationship: 'built_project',
          relationshipLabel: 'Built / Founder Project',
          relationshipReason: 'Bio mentions building Base',
          fetchedAt: new Date().toISOString(),
        },
      });
      store.recordRegenerationSteer({
        socialAccountId: samy.id,
        surface: 'reply',
        presets: ['shorter_punchier'],
        customNote: 'keep replies warm and concise',
        targetSnippet: '@jessepollak: Base update',
      });

      const personMd = renderPersonGbrainPage(person);
      assert.ok(personMd.includes('type: person'));
      assert.ok(personMd.includes('[[projects/base-org]]'));
      assert.ok(personMd.includes('[[topics/base-builders]]'));
      assert.ok(personMd.includes('Base is for everyone.'));

      const proj = renderProjectGbrainPage(person);
      assert.ok(proj);
      assert.equal(proj.slug, 'projects/base-org');
      assert.ok(proj.content.includes('[[people/jessepollak]]'));

      const steerPage = renderSteeringGbrainPage(
        'samywalters',
        store.listRegenerationSteers({ socialAccountId: samy.id }),
      );
      assert.ok(steerPage);
      assert.ok(steerPage.content.includes('keep replies warm and concise'));

      // Mock GBrain CLI runner and verify full sync + idempotent second sync (dedup!)
      const calls: string[][] = [];
      const mockRunner: GbrainCommandRunner = async (args) => {
        calls.push(args);
        if (args[0] === 'query') {
          return {
            stdout: JSON.stringify({
              results: [
                {
                  slug: 'people/jessepollak',
                  title: '@jessepollak',
                  snippet: '@base builder #001. Built [[projects/base-org]].',
                  score: 0.92,
                },
              ],
            }),
            stderr: '',
          };
        }
        return { stdout: '{}', stderr: '' };
      };
      const cfg = {
        enabled: true,
        bin: 'gbrain',
        homeDir: '/tmp/gbrain-unit-test-noop',
        databaseUrl: null,
        embeddingModel: 'google:gemini-embedding-001',
        googleApiKey: '',
      };

      const first = await syncStoreToGbrain(store, { cfg, runner: mockRunner });
      assert.equal(first.ok, true);
      assert.equal(first.peopleSynced, 1);
      assert.equal(first.projectsSynced, 1);
      assert.equal(first.steeringPagesSynced, 1);
      assert.equal(first.linksCreated, 1);
      assert.equal(first.timelineEntriesAdded, 1);

      // Second sync skips all unchanged pages!
      const second = await syncStoreToGbrain(store, { cfg, runner: mockRunner });
      assert.equal(second.ok, true);
      assert.equal(second.peopleSynced, 0);
      assert.equal(second.projectsSynced, 0);
      assert.ok(second.skippedUnchanged >= 3);

      // Query & format prompt memory block
      const qRes = await queryGbrainMemory('Base builder jessepollak', { cfg, runner: mockRunner });
      assert.equal(qRes.ok, true);
      assert.equal(qRes.hits.length, 1);
      const memBlock = formatGbrainMemoryPromptBlock(qRes.hits);
      assert.ok(memBlock.includes('GBRAIN SOCIAL KNOWLEDGE GRAPH MEMORY'));
      assert.ok(memBlock.includes('[people/jessepollak]'));
    } finally {
      store.close();
    }
  });

  it('supports overnight waking hours (10 AM -> 2 AM next day), DB safety config, and queue publish time updates', async () => {
    assert.equal(isHourInAwakeWindow(10, 10, 2), true);
    assert.equal(isHourInAwakeWindow(23, 10, 2), true);
    assert.equal(isHourInAwakeWindow(1, 10, 2), true);
    assert.equal(isHourInAwakeWindow(2, 10, 2), false);
    assert.equal(isHourInAwakeWindow(9, 10, 2), false);

    const store = new GrowthStore(':memory:');
    try {
      const saved = saveDispatchSafety(store, {
        activeHoursStart: 10,
        activeHoursEnd: 2,
        timezoneOffsetMinutes: 0,
        minJitterMinutes: 2,
        maxJitterMinutes: 2,
      });
      assert.equal(saved.activeHoursStart, 10);
      assert.equal(saved.activeHoursEnd, 2);
      assert.equal(loadDispatchSafety(store).activeHoursEnd, 2);

      // 01:00 UTC is inside 10->2 window (no morning deferral)
      const at1am = computeHumanSendTime(new Date('2026-12-17T01:00:00.000Z'), saved, () => 0);
      assert.equal(at1am.toISOString(), '2026-12-17T01:02:00.000Z');

      // 03:00 UTC is outside 10->2 window -> defers to 10:02 same day
      const at3am = computeHumanSendTime(new Date('2026-12-17T03:00:00.000Z'), saved, () => 0);
      assert.equal(at3am.toISOString(), '2026-12-17T10:02:00.000Z');

      const samy = store.getAccountByHandle('samywalters')!;
      const conv = store.upsertConversation({
        socialAccountId: samy.id,
        sourcePostId: '2133999888',
        authorHandle: 'iwishhewood',
        originalPostUrl: 'https://x.com/iwishhewood/status/2133999888',
        originalPostText: 'Working on my third app',
        conversationType: 'outbound',
        topic: 'Builders',
        relevanceScore: 85,
      }).record;
      const queued = approveAndQueueDispatch({
        store,
        conversationId: conv.id,
        customText: 'Nice! What is the app about?',
        approvedBy: 'mcp',
      });

      const server = createXGrowthHttpServer({
        apiKey: 'qtime-test-key',
        deps: { store, getApifyToken: () => 'test-apify' },
      });
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
      const { port } = server.address() as AddressInfo;
      try {
        const res = await fetch(`http://127.0.0.1:${port}/api/dashboard/dispatch/update-time`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer qtime-test-key' },
          body: JSON.stringify({ id: queued.id, scheduledSendAt: '2026-12-17T18:30:00.000Z' }),
        });
        assert.equal(res.status, 200);
        const body = (await res.json()) as { ok: boolean; dispatchItem: { scheduledSendAt: string } };
        assert.equal(body.ok, true);
        assert.equal(body.dispatchItem.scheduledSendAt, '2026-12-17T18:30:00.000Z');
      } finally {
        await new Promise<void>((resolve) => server.close(() => resolve()));
      }
    } finally {
      store.close();
    }
  });

  it('completes 1-click X OAuth 2.0 PKCE flow and auto-refreshes expired tokens on direct reply', async () => {
    const prevId = process.env.X_CLIENT_ID;
    const prevSecret = process.env.X_CLIENT_SECRET;
    process.env.X_CLIENT_ID = 'test-client-id';
    process.env.X_CLIENT_SECRET = 'test-client-secret';
    const store = new GrowthStore(':memory:');
    try {
      const { authorizeUrl, state } = buildXOAuthAuthorizeUrl({
        accountHandle: 'samywalters',
        callbackUrl: 'https://xgrowth.ai-cdn.xyz/api/dashboard/oauth/x/callback',
      });
      assert.ok(authorizeUrl.includes('offline.access'));
      assert.ok(authorizeUrl.includes('code_challenge_method=S256'));

      const calls: string[] = [];
      const mockFetch = (async (input: string | URL, init?: RequestInit) => {
        const u = String(input);
        calls.push(u);
        if (u.includes('/2/oauth2/token')) {
          const bodyStr = String(init?.body ?? '');
          if (bodyStr.includes('grant_type=refresh_token')) {
            return new Response(
              JSON.stringify({
                access_token: 'fresh-access-tok',
                refresh_token: 'rotated-refresh-tok',
                expires_in: 7200,
              }),
              { status: 200 },
            );
          }
          return new Response(
            JSON.stringify({
              access_token: 'initial-access-tok',
              refresh_token: 'initial-refresh-tok',
              expires_in: 1, // expires immediately to force auto-refresh on send
              scope: 'tweet.read tweet.write users.read offline.access',
            }),
            { status: 200 },
          );
        }
        if (u.includes('/2/users/me')) {
          return new Response(JSON.stringify({ data: { id: '42', username: 'SamyWalters' } }), { status: 200 });
        }
        if (u.includes('/2/tweets')) {
          const auth = (init?.headers as Record<string, string>)?.Authorization ?? '';
          assert.equal(auth, 'Bearer fresh-access-tok');
          return new Response(JSON.stringify({ data: { id: '9988776655' } }), { status: 200 });
        }
        return new Response('{}', { status: 404 });
      }) as typeof fetch;

      const rec = await completeXOAuthCallback({ store, code: 'auth-code-123', state, fetchImpl: mockFetch });
      assert.equal(rec.handle, 'samywalters');
      assert.equal(rec.refreshToken, 'initial-refresh-tok');

      const statuses = listXOAuthAccountStatuses(store);
      const samyStatus = statuses.find((s) => s.handle === '@samywalters');
      assert.equal(samyStatus?.connected, true);
      assert.equal(samyStatus?.hasRefreshToken, true);

      // Sending a reply auto-refreshes the expired token & posts with fresh-access-tok
      const sender = createEnvDirectReplySender(mockFetch, store)!;
      const sent = await sender.sendReply({
        accountHandle: 'samywalters',
        targetPostId: '123456',
        text: 'Nice! What is the app about?',
      });
      assert.equal(sent.postId, '9988776655');
      assert.equal(calls.filter((c) => c.includes('/2/oauth2/token')).length, 2);
    } finally {
      if (prevId === undefined) delete process.env.X_CLIENT_ID;
      else process.env.X_CLIENT_ID = prevId;
      if (prevSecret === undefined) delete process.env.X_CLIENT_SECRET;
      else process.env.X_CLIENT_SECRET = prevSecret;
      store.close();
    }
  });

  it('enforces browser reply safety lock, hourly/daily caps, and deduplication', async () => {
    const store = new GrowthStore(':memory:');
    const prevEnv = process.env.X_BROWSER_REPLY_ENABLED;
    const prevHr = process.env.X_MAX_BROWSER_REPLIES_PER_HOUR;
    delete process.env.X_BROWSER_REPLY_ENABLED;
    try {
      const locked = getBrowserReplySafetyStatus(store, 'samywalters');
      assert.equal(locked.fullyEnabled, false);
      assert.match(locked.lockedReason ?? '', /X_BROWSER_REPLY_ENABLED=0/);

      const blocked = await replyPostViaBrowser({
        store,
        accountHandle: 'samywalters',
        tweetId: '2133222153939976674',
        postUrl: 'https://x.com/IWishHeWood/status/2133222153939976674',
        text: 'Clean point!',
      });
      assert.equal(blocked.ok, false);
      assert.equal(blocked.disabled, true);
      assert.equal(blocked.status, 'disabled_blocked');

      process.env.X_BROWSER_REPLY_ENABLED = '1';
      process.env.X_MAX_BROWSER_REPLIES_PER_HOUR = '1';
      store.setBrowserReplySettingEnabled(true);

      const now = new Date();
      store.recordBrowserReply({
        accountHandle: 'samywalters',
        tweetId: '111222333',
        postUrl: 'https://x.com/test/status/111222333',
        replyText: 'Nice build!',
        replyTweetId: '999888777',
        status: 'replied',
        createdAt: now.toISOString(),
      });

      const dup = await replyPostViaBrowser({
        store,
        accountHandle: 'samywalters',
        tweetId: '111222333',
        postUrl: 'https://x.com/test/status/111222333',
        text: 'Nice build!',
        now,
      });
      assert.equal(dup.ok, true);
      assert.equal(dup.status, 'already_replied');
      assert.equal(dup.replyTweetId, '999888777');

      const capped = await replyPostViaBrowser({
        store,
        accountHandle: 'samywalters',
        tweetId: '444555666',
        postUrl: 'https://x.com/test/status/444555666',
        text: 'Another reply',
        now,
      });
      assert.equal(capped.ok, false);
      assert.equal(capped.status, 'rate_limited');
      assert.match(capped.message, /Hourly browser reply cap reached/);
    } finally {
      if (prevEnv === undefined) delete process.env.X_BROWSER_REPLY_ENABLED;
      else process.env.X_BROWSER_REPLY_ENABLED = prevEnv;
      if (prevHr === undefined) delete process.env.X_MAX_BROWSER_REPLIES_PER_HOUR;
      else process.env.X_MAX_BROWSER_REPLIES_PER_HOUR = prevHr;
      store.close();
    }
  });

  it('targets exact focal tweet in multi-tweet threads, validates GraphQL errors, and isolates cookies per account', () => {
    // 1. Focal tweet lookup on 5-article thread (parent at idx 2 liked, focal at idx 4 not liked)
    const threadArticles = [
      { statusHrefs: ['/IWishHeWood/status/2132966956131045735'] },
      { statusHrefs: ['/SamyWalters/status/2133000509405487237'] },
      { statusHrefs: ['/IWishHeWood/status/2133002542091055489'] },
      { statusHrefs: ['/SamyWalters/status/2133170979149168827'] },
      { statusHrefs: ['/IWishHeWood/status/2133222153939976674', '/IWishHeWood/status/2133222153939976674/analytics'] },
    ];
    assert.equal(findFocalArticleIndex(threadArticles, '2133222153939976674'), 4);
    assert.equal(findFocalArticleIndex(threadArticles, '2133002542091055489'), 2);
    assert.equal(findFocalArticleIndex(threadArticles, '9999999999999999999'), -1);

    // Quoted tweet referencing focal ID as second href does not steal match from focal article
    const quotedArticles = [
      { statusHrefs: ['/OtherUser/status/111', '/IWishHeWood/status/2133222153939976674'] },
      { statusHrefs: ['/IWishHeWood/status/2133222153939976674'] },
    ];
    assert.equal(findFocalArticleIndex(quotedArticles, '2133222153939976674'), 1);

    // 2. GraphQL response validation (HTTP 200 errors, TweetWithVisibilityResults rest_id, 429)
    const okCreate = parseCreateTweetGraphqlResult(
      200,
      JSON.stringify({ data: { create_tweet: { tweet_results: { result: { rest_id: '555666777' } } } } }),
    );
    assert.equal(okCreate.ok, true);
    assert.equal(okCreate.replyTweetId, '555666777');

    const nestedCreate = parseCreateTweetGraphqlResult(
      200,
      JSON.stringify({ data: { create_tweet: { tweet_results: { result: { tweet: { rest_id: '888999000' } } } } } }),
    );
    assert.equal(nestedCreate.ok, true);
    assert.equal(nestedCreate.replyTweetId, '888999000');

    const gq226 = parseCreateTweetGraphqlResult(
      200,
      JSON.stringify({ errors: [{ code: 226, message: 'This request looks like it might be automated.' }] }),
    );
    assert.equal(gq226.ok, false);
    assert.equal(gq226.rateLimited, true);
    assert.match(gq226.error ?? '', /code 226/);

    const favOk = parseFavoriteTweetGraphqlResult(200, JSON.stringify({ data: { favorite_tweet: 'Done' } }));
    assert.equal(favOk.ok, true);
    const favErr = parseFavoriteTweetGraphqlResult(
      200,
      JSON.stringify({ errors: [{ code: 326, message: 'Account locked' }] }),
    );
    assert.equal(favErr.ok, false);
    assert.equal(favErr.rateLimited, true);

    // 3. Strict exact-account session isolation (no cross-account cookie leakage)
    const store = new GrowthStore(':memory:');
    try {
      saveXBrowserSession(store, 'samywalters', {
        authToken: 'tok-samy',
        ct0: 'ct0-samy',
        verifiedUsername: 'SamyWalters',
      });

      const okSess = resolveStrictAccountBrowserSession(store, 'samywalters');
      assert.ok('session' in okSess);

      const missingSetova = resolveStrictAccountBrowserSession(store, 'setova_xyz');
      assert.ok('error' in missingSetova);
      assert.match(missingSetova.error, /@setova_xyz/);

      saveXBrowserSession(store, 'setova_xyz', {
        authToken: 'tok-wrong',
        ct0: 'ct0-wrong',
        verifiedUsername: 'SamyWalters',
      });
      const mismatch = resolveStrictAccountBrowserSession(store, 'setova_xyz');
      assert.ok('error' in mismatch);
      assert.match(mismatch.error, /Cookie mismatch/);
    } finally {
      store.close();
    }
  });

  it('defers outside awake hours by default and sends re-queued failed items immediately with ignoreAwakeWindow', async () => {
    const store = new GrowthStore(':memory:');
    try {
      const acct = store.upsertAccount({ handle: 'samywalters' });
      const { record: conv } = store.upsertConversation({
        socialAccountId: acct.id,
        sourcePostId: '2133245914525675557',
        authorHandle: 'example',
        originalPostUrl: 'https://x.com/example/status/2133245914525675557',
        originalPostText: 'Shipping something new',
        conversationType: 'outbound',
        recommendedAction: 'reply',
        relevanceScore: 85,
      });
      // 04:00 local (+03:30) == 00:30 UTC, outside 10:00..03:00 awake window
      const quietNow = new Date('2026-12-17T00:30:00.000Z');
      const safety = {
        minJitterMinutes: 2,
        maxJitterMinutes: 10,
        activeHoursStart: 10,
        activeHoursEnd: 3,
        timezoneOffsetMinutes: 210,
        maxRepliesPerHour: 4,
        maxRepliesPerDay: 20,
      };
      const item = store.enqueueDispatch({
        conversationId: conv.id,
        socialAccountId: acct.id,
        actionType: 'reply',
        targetPostId: '2133245914525675557',
        targetPostUrl: 'https://x.com/example/status/2133245914525675557',
        replyText: 'Clean build!',
        approvedBy: 'mcp',
        approvedAt: quietNow.toISOString(),
        scheduledSendAt: quietNow.toISOString(),
      });

      const deferredRes = await processDueDispatches({
        store,
        getPostizClient: () => null,
        directReplySender: { sendReply: async () => ({ postId: '999' }) },
        safety,
        now: quietNow,
      });
      assert.equal(deferredRes.deferred.length, 1);
      assert.equal(deferredRes.sent.length, 0);

      // Simulate item that previously failed and is retried manually with ignoreAwakeWindow
      store.updateDispatchItem(item.id, { status: 'failed', lastError: 'X API 403' });
      store.updateDispatchItem(item.id, {
        status: 'queued',
        scheduledSendAt: quietNow.toISOString(),
        lastError: null,
      });
      const retryRes = await processDueDispatches({
        store,
        getPostizClient: () => null,
        directReplySender: { sendReply: async () => ({ postId: '777888' }) },
        safety,
        now: quietNow,
        ignoreAwakeWindow: true,
      });
      assert.equal(retryRes.sent.length, 1);
      assert.equal(retryRes.sent[0]?.sentPostId, '777888');
      assert.equal(retryRes.sent[0]?.status, 'sent');
      assert.equal(retryRes.sent[0]?.lastError, null);
    } finally {
      store.close();
    }
  });

  it('pre-likes queued reply ~1 minute before scheduledSendAt and never blocks reply if like fails', async () => {
    const store = new GrowthStore(':memory:');
    const prevLikeEnv = process.env.X_BROWSER_LIKE_ENABLED;
    process.env.X_BROWSER_LIKE_ENABLED = '1';
    store.setBrowserLikeSettingEnabled(true);
    try {
      const acct = store.upsertAccount({ handle: 'samywalters' });
      const { record: conv1 } = store.upsertConversation({
        socialAccountId: acct.id,
        sourcePostId: '555000111',
        authorHandle: 'builder1',
        originalPostUrl: 'https://x.com/builder1/status/555000111',
        originalPostText: 'Shipping fast',
        conversationType: 'outbound',
        recommendedAction: 'reply',
        relevanceScore: 90,
      });

      const safety = {
        minJitterMinutes: 2,
        maxJitterMinutes: 10,
        activeHoursStart: 10,
        activeHoursEnd: 3,
        timezoneOffsetMinutes: 210,
        maxRepliesPerHour: 4,
        maxRepliesPerDay: 20,
      };
      // 14:00 local (+03:30) == 10:30 UTC (inside awake window)
      const now = new Date('2026-12-17T10:30:00.000Z');
      const sendAt = new Date(now.getTime() + 60_000); // +60s later
      store.enqueueDispatch({
        conversationId: conv1.id,
        socialAccountId: acct.id,
        actionType: 'reply',
        targetPostId: '555000111',
        targetPostUrl: 'https://x.com/builder1/status/555000111',
        replyText: 'Clean execution!',
        approvedBy: 'mcp',
        approvedAt: now.toISOString(),
        scheduledSendAt: sendAt.toISOString(),
      });

      const likeCalls: string[] = [];
      const mockPreLike = async (p: {
        store: GrowthStore;
        accountHandle: string;
        tweetId: string;
        postUrl: string;
        conversationId?: string | null;
      }) => {
        likeCalls.push(p.tweetId);
        const rec = p.store.recordBrowserLike({
          accountHandle: p.accountHandle,
          conversationId: p.conversationId,
          tweetId: p.tweetId,
          postUrl: p.postUrl,
          status: 'liked',
        });
        return { ok: true, status: 'liked' as const, message: 'liked', record: rec };
      };

      // Tick 1 at T - 60s -> pre-likes post without sending reply early!
      const t1 = await processDueDispatches({
        store,
        getPostizClient: () => null,
        directReplySender: { sendReply: async () => ({ postId: 'rep_1' }) },
        safety,
        now,
        preLikeLeadSeconds: 75,
        preLikeFn: mockPreLike,
      });
      assert.equal(t1.preLiked.length, 1);
      assert.equal(t1.preLiked[0]?.tweetId, '555000111');
      assert.equal(t1.sent.length, 0);
      assert.deepEqual(likeCalls, ['555000111']);

      // Tick 2 at T + 5s -> does NOT re-like, sends reply!
      const t2 = await processDueDispatches({
        store,
        getPostizClient: () => null,
        directReplySender: { sendReply: async () => ({ postId: 'rep_1' }) },
        safety,
        now: new Date(sendAt.getTime() + 5_000),
        preLikeLeadSeconds: 75,
        preLikeFn: mockPreLike,
      });
      assert.equal(t2.preLiked.length, 0);
      assert.equal(t2.sent.length, 1);
      assert.deepEqual(likeCalls, ['555000111']);

      // Pre-like failure must NEVER block reply delivery
      const { record: conv2 } = store.upsertConversation({
        socialAccountId: acct.id,
        sourcePostId: '555000222',
        authorHandle: 'builder2',
        originalPostUrl: 'https://x.com/builder2/status/555000222',
        originalPostText: 'Testing resilience',
        conversationType: 'outbound',
        recommendedAction: 'reply',
        relevanceScore: 88,
      });
      store.enqueueDispatch({
        conversationId: conv2.id,
        socialAccountId: acct.id,
        actionType: 'reply',
        targetPostId: '555000222',
        targetPostUrl: 'https://x.com/builder2/status/555000222',
        replyText: 'Looks solid!',
        approvedBy: 'mcp',
        approvedAt: now.toISOString(),
        scheduledSendAt: now.toISOString(),
      });
      const tFailLike = await processDueDispatches({
        store,
        getPostizClient: () => null,
        directReplySender: { sendReply: async () => ({ postId: 'rep_2' }) },
        safety,
        now,
        preLikeFn: async () => {
          throw new Error('simulated like error');
        },
      });
      assert.equal(tFailLike.preLiked.length, 0);
      assert.equal(tFailLike.sent.length, 1);
      assert.equal(tFailLike.sent[0]?.sentPostId, 'rep_2');
    } finally {
      if (prevLikeEnv === undefined) delete process.env.X_BROWSER_LIKE_ENABLED;
      else process.env.X_BROWSER_LIKE_ENABLED = prevLikeEnv;
      store.close();
    }
  });

  it('persists edited replyText via store.updateDispatchItem and returns it from getDispatchItem', () => {
    const store = new GrowthStore(':memory:');
    try {
      const acct = store.upsertAccount({ handle: 'samywalters' });
      const { record: conv } = store.upsertConversation({
        socialAccountId: acct.id,
        sourcePostId: '666000111',
        authorHandle: 'builder3',
        originalPostUrl: 'https://x.com/builder3/status/666000111',
        originalPostText: 'Testing editable queue text',
        conversationType: 'outbound',
        recommendedAction: 'reply',
        relevanceScore: 85,
      });
      const now = new Date('2026-12-17T10:30:00.000Z');
      const item = store.enqueueDispatch({
        conversationId: conv.id,
        socialAccountId: acct.id,
        actionType: 'reply',
        targetPostId: '666000111',
        targetPostUrl: 'https://x.com/builder3/status/666000111',
        replyText: 'Initial draft text',
        approvedBy: 'mcp',
        approvedAt: now.toISOString(),
        scheduledSendAt: now.toISOString(),
      });
      const updated = store.updateDispatchItem(item.id, { replyText: 'Edited queue reply text' });
      assert.equal(updated?.replyText, 'Edited queue reply text');
      assert.equal(store.getDispatchItem(item.id)?.replyText, 'Edited queue reply text');
    } finally {
      store.close();
    }
  });

  it('spaces queued approvals by >=8 min and divides queue across 5 active hours per day', () => {
    const store = new GrowthStore(':memory:');
    try {
      assert.deepEqual(computeActiveSessionHours(10, 3, 5), [10, 14, 18, 22, 2]);
      const acct = store.upsertAccount({ handle: 'samywalters' });
      const safety = {
        minJitterMinutes: 2,
        maxJitterMinutes: 10,
        activeHoursStart: 10,
        activeHoursEnd: 3,
        timezoneOffsetMinutes: 210, // +03:30
        maxRepliesPerHour: 4,
        maxRepliesPerDay: 20,
        minSpacingMinutes: 8,
        activeSessionsPerDay: 5,
      };
      // 10:00 AM local (+03:30) == 06:30 UTC
      const startNow = new Date('2026-12-17T06:30:00.000Z');
      const queuedTimes: number[] = [];

      for (let i = 1; i <= 6; i += 1) {
        const { record: conv } = store.upsertConversation({
          socialAccountId: acct.id,
          sourcePostId: `77700000${i}`,
          authorHandle: `author${i}`,
          originalPostUrl: `https://x.com/author${i}/status/77700000${i}`,
          originalPostText: `Post ${i}`,
          conversationType: 'outbound',
          recommendedAction: 'reply',
          relevanceScore: 85,
        });
        store.upsertReplySuggestion({
          conversationId: conv.id,
          socialAccountId: acct.id,
          suggestedText: `Reply text ${i}`,
          alternativeSuggestions: [],
        });
        const rec = approveAndQueueDispatch({
          store,
          conversationId: conv.id,
          approvedBy: 'mcp',
          safety,
          now: startNow,
          randomFn: () => 0.5,
        });
        queuedTimes.push(Date.parse(rec.scheduledSendAt));
      }

      // Every consecutive item must be at least 8 minutes apart (never 2 actions at the same time)
      for (let i = 1; i < queuedTimes.length; i += 1) {
        const diffMin = (queuedTimes[i]! - queuedTimes[i - 1]!) / 60_000;
        assert.ok(diffMin >= 8, `Expected >=8m gap between ${i - 1} and ${i}, got ${diffMin}m`);
      }

      // Local hours for items 1-4 -> session 1 (10:00 local), items 5-6 -> session 2 (14:00 local)
      const localHours = queuedTimes.map((ms) => new Date(ms + 210 * 60_000).getUTCHours());
      assert.deepEqual(localHours, [10, 10, 10, 10, 14, 14]);
    } finally {
      store.close();
    }
  });

  it('routes quote_tweet through quotePostViaBrowser when VM browser reply is enabled and enforces safety lock/caps', async () => {
    const store = new GrowthStore(':memory:');
    const prevEnv = process.env.X_BROWSER_REPLY_ENABLED;
    delete process.env.X_BROWSER_REPLY_ENABLED;
    try {
      const blocked = await quotePostViaBrowser({
        store,
        accountHandle: 'samywalters',
        tweetId: '2132649580558991577',
        postUrl: 'https://x.com/davidtsocy/status/2132649580558991577',
        text: 'Strong builder perspective here.',
      });
      assert.equal(blocked.ok, false);
      assert.equal(blocked.disabled, true);
      assert.equal(blocked.status, 'disabled_blocked');

      process.env.X_BROWSER_REPLY_ENABLED = '1';
      store.setBrowserReplySettingEnabled(true);
      saveXBrowserSession(store, 'samywalters', {
        authToken: 'tok-samy',
        ct0: 'ct0-samy',
        verifiedUsername: 'samywalters',
      });

      const now = new Date('2026-12-17T10:30:00.000Z');
      // Deduplicates quote:<tweetId>
      store.recordBrowserReply({
        accountHandle: 'samywalters',
        tweetId: 'quote:999000111',
        postUrl: 'https://x.com/example/status/999000111',
        replyText: 'Quoted already',
        replyTweetId: '777111222',
        status: 'replied',
        createdAt: now.toISOString(),
      });
      const dup = await quotePostViaBrowser({
        store,
        accountHandle: 'samywalters',
        tweetId: '999000111',
        postUrl: 'https://x.com/example/status/999000111',
        text: 'Quoted already',
        now,
      });
      assert.equal(dup.ok, true);
      assert.equal(dup.status, 'already_replied');
      assert.equal(dup.replyTweetId, '777111222');

      // Routes queued quote_tweet through quotePostFn (skipping broken Postiz!)
      const acct = store.upsertAccount({ handle: 'samywalters', connectedIntegrationId: 'int_broken' });
      const { record: conv } = store.upsertConversation({
        socialAccountId: acct.id,
        sourcePostId: '2132649580558991577',
        authorHandle: 'davidtsocy',
        originalPostUrl: 'https://x.com/davidtsocy/status/2132649580558991577',
        originalPostText: 'Builders keep shipping.',
        conversationType: 'outbound',
        recommendedAction: 'quote_tweet',
        relevanceScore: 90,
      });
      store.enqueueDispatch({
        conversationId: conv.id,
        socialAccountId: acct.id,
        actionType: 'quote_tweet',
        targetPostId: '2132649580558991577',
        targetPostUrl: 'https://x.com/davidtsocy/status/2132649580558991577',
        replyText: 'Shipping fast beats overthinking.',
        approvedBy: 'mcp',
        approvedAt: now.toISOString(),
        scheduledSendAt: now.toISOString(),
      });

      let postizCalled = 0;
      const mockPostiz = new PostizClient({
        baseUrl: 'http://postiz:5000',
        apiKey: 'pz_test',
        fetchImpl: async () => {
          postizCalled += 1;
          return new Response('{}', { status: 500 });
        },
      });
      const quotedCalls: string[] = [];
      const res = await processDueDispatches({
        store,
        getPostizClient: () => mockPostiz,
        safety: {
          minJitterMinutes: 2,
          maxJitterMinutes: 10,
          activeHoursStart: 10,
          activeHoursEnd: 3,
          timezoneOffsetMinutes: 210,
          maxRepliesPerHour: 4,
          maxRepliesPerDay: 20,
          minSpacingMinutes: 8,
          activeSessionsPerDay: 5,
        },
        now,
        quotePostFn: async (p) => {
          quotedCalls.push(p.tweetId);
          return { ok: true, status: 'replied', replyTweetId: 'qt_888999', message: 'Quoted' };
        },
      });
      assert.equal(postizCalled, 0);
      assert.deepEqual(quotedCalls, ['2132649580558991577']);
      assert.equal(res.sent.length, 1);
      assert.equal(res.sent[0]?.sentPostId, 'qt_888999');
      assert.equal(store.getConversation(conv.id)?.status, 'published');
    } finally {
      if (prevEnv === undefined) delete process.env.X_BROWSER_REPLY_ENABLED;
      else process.env.X_BROWSER_REPLY_ENABLED = prevEnv;
      store.close();
    }
  });

  it('deletes queued and failed dispatch items via deleteDispatchItem while protecting sent items', () => {
    const store = new GrowthStore(':memory:');
    try {
      const acct = store.upsertAccount({ handle: 'samywalters' });
      const { record: conv } = store.upsertConversation({
        socialAccountId: acct.id,
        sourcePostId: '888000111',
        authorHandle: 'builder4',
        originalPostUrl: 'https://x.com/builder4/status/888000111',
        originalPostText: 'Testing queue deletion',
        conversationType: 'outbound',
        recommendedAction: 'reply',
        relevanceScore: 80,
      });
      const now = new Date('2026-12-17T10:30:00.000Z').toISOString();
      const queuedItem = store.enqueueDispatch({
        conversationId: conv.id,
        socialAccountId: acct.id,
        actionType: 'reply',
        targetPostId: '888000111',
        targetPostUrl: 'https://x.com/builder4/status/888000111',
        replyText: 'To be deleted',
        approvedBy: 'mcp',
        approvedAt: now,
        scheduledSendAt: now,
      });
      assert.equal(store.deleteDispatchItem(queuedItem.id), true);
      assert.equal(store.getDispatchItem(queuedItem.id), null);

      const sentItem = store.enqueueDispatch({
        conversationId: conv.id,
        socialAccountId: acct.id,
        actionType: 'reply',
        targetPostId: '888000111',
        targetPostUrl: 'https://x.com/builder4/status/888000111',
        replyText: 'Already sent',
        approvedBy: 'mcp',
        approvedAt: now,
        scheduledSendAt: now,
      });
      store.updateDispatchItem(sentItem.id, { status: 'sent', sentAt: now, sentPostId: 'sent_123' });
      assert.equal(store.deleteDispatchItem(sentItem.id), false);
      assert.ok(store.getDispatchItem(sentItem.id));
    } finally {
      store.close();
    }
  });

  it('auto-archives outbound posts older than 24h via Snowflake/postCreatedAt while keeping fresh and queued posts', () => {
    assert.equal(extractTweetTimestampIso('2133355276724064763'), '2026-12-17T00:15:08.452Z');
    assert.equal(extractTweetTimestampIso('9600000000001'), null);

    const store = new GrowthStore(':memory:');
    try {
      const acct = store.upsertAccount({ handle: 'samywalters' });
      const now = new Date('2026-12-17T15:00:00.000Z');
      const oldIso = new Date(now.getTime() - 30 * 3_600_000).toISOString();
      const freshIso = new Date(now.getTime() - 4 * 3_600_000).toISOString();

      const { record: oldConv } = store.upsertConversation({
        socialAccountId: acct.id,
        sourcePostId: 'expired_30h_1',
        authorHandle: 'old_author',
        originalPostUrl: 'https://x.com/old_author/status/1',
        originalPostText: 'Old outbound post',
        conversationType: 'outbound',
        recommendedAction: 'reply',
        relevanceScore: 80,
        postCreatedAt: oldIso,
      });
      const { record: freshConv } = store.upsertConversation({
        socialAccountId: acct.id,
        sourcePostId: 'fresh_4h_1',
        authorHandle: 'fresh_author',
        originalPostUrl: 'https://x.com/fresh_author/status/2',
        originalPostText: 'Fresh outbound post',
        conversationType: 'outbound',
        recommendedAction: 'reply',
        relevanceScore: 85,
        postCreatedAt: freshIso,
      });
      const { record: queuedOldConv } = store.upsertConversation({
        socialAccountId: acct.id,
        sourcePostId: 'queued_30h_1',
        authorHandle: 'queued_author',
        originalPostUrl: 'https://x.com/queued_author/status/3',
        originalPostText: 'Queued old post',
        conversationType: 'outbound',
        recommendedAction: 'reply',
        relevanceScore: 88,
        postCreatedAt: oldIso,
      });
      store.enqueueDispatch({
        conversationId: queuedOldConv.id,
        socialAccountId: acct.id,
        actionType: 'reply',
        targetPostId: 'queued_30h_1',
        targetPostUrl: 'https://x.com/queued_author/status/3',
        replyText: 'Already approved and queued!',
        approvedBy: 'mcp',
        approvedAt: now.toISOString(),
        scheduledSendAt: now.toISOString(),
      });

      const archived = store.archiveExpiredOutboundConversations(24, now);
      assert.equal(archived, 1);
      assert.ok(store.getConversation(oldConv.id)?.archivedAt);
      assert.equal(store.getConversation(freshConv.id)?.archivedAt, null);
      assert.equal(store.getConversation(queuedOldConv.id)?.archivedAt, null);

      const unarchived = store.listConversations({
        conversationType: 'outbound',
        excludeArchived: true,
        limit: 50,
      });
      assert.deepEqual(
        unarchived.map((c) => c.id).sort(),
        [freshConv.id, queuedOldConv.id].sort(),
      );
    } finally {
      store.close();
    }
  });

  it('routes personal replies with 50/10/40 mix (short admiration, what-I-am-building, builder take) while rejecting generic AI slop', async () => {
    const store = new GrowthStore(':memory:');
    try {
      const counts = { short_admiration: 0, self_build: 0, builder_take: 0 };
      for (let i = 0; i < 1000; i += 1) {
        const mode = selectReplyModeForPost({
          tweetId: `21335${String(i).padStart(6, '0')}`,
          accountType: 'personal',
        });
        counts[mode] += 1;
      }
      assert.ok(counts.short_admiration >= 440 && counts.short_admiration <= 560, `unexpected short_admiration count: ${counts.short_admiration}`);
      assert.ok(counts.self_build >= 60 && counts.self_build <= 150, `unexpected self_build count: ${counts.self_build}`);
      assert.ok(counts.builder_take >= 340 && counts.builder_take <= 460, `unexpected builder_take count: ${counts.builder_take}`);

      assert.equal(
        selectReplyModeForPost({ tweetId: '2133522292168962373', accountType: 'brand' }),
        'builder_take',
      );
      assert.equal(
        selectReplyModeForPost({
          tweetId: '2133522292168962373',
          accountType: 'personal',
          inboundCategory: 'support_request',
        }),
        'builder_take',
      );
      assert.equal(
        selectReplyModeForPost({
          tweetId: '2133522292168962373',
          accountType: 'personal',
          steering: { presets: ['short_admiration'] },
        }),
        'short_admiration',
      );
      assert.equal(
        selectReplyModeForPost({
          tweetId: '2133522292168962373',
          accountType: 'personal',
          steering: { presets: ['mention_my_build'] },
        }),
        'self_build',
      );

      const postText = 'Just crossed 120k daily onchain transactions on Base in month two with sub-second confirmation UX.';
      for (const sample of [
        'already burning though 🔥 in a good way',
        'social growth without too much time spending',
        'Amazing stats!',
      ]) {
        const spec = validateReplySpecificity(sample, postText, null, { allowShortAdmiration: true });
        assert.equal(spec.ok, true, `expected short admiration "${sample}" to pass: ${spec.reasons.join('; ')}`);
        const grade = gradeReplyGroxStyle({
          replyText: sample,
          postText,
          allowShortAdmiration: true,
        });
        assert.equal(grade.score, 3, `expected "${sample}" to score Grox 3/3, got ${grade.score} (${grade.reason})`);
      }

      for (const slop of ['Great point! 100% agree', 'Totally agree!', 'Love seeing this', 'gm', 'fire']) {
        const bad = validateReplySpecificity(slop, postText, null, { allowShortAdmiration: true });
        assert.equal(bad.ok, false, `expected AI/filler slop "${slop}" to still be rejected`);
      }

      const personal = store.getAccountByHandle('samywalters')!;
      const arg = extractPostArgument(postText);

      const admPrompt = buildReplyGenerationPrompt({
        tweet: { authorHandle: 'degen_builder', text: postText },
        account: personal,
        arg,
        store,
        replyMode: 'short_admiration',
      });
      assert.ok(admPrompt.includes('SHORT ADMIRATION'));
      assert.ok(admPrompt.includes('Amazing stats!'));
      assert.ok(admPrompt.includes('already burning though 🔥 in a good way'));

      const selfBuildPrompt = buildReplyGenerationPrompt({
        tweet: { authorHandle: 'degen_builder', text: postText },
        account: personal,
        arg,
        store,
        replyMode: 'self_build',
      });
      assert.ok(selfBuildPrompt.includes('SELF-BUILD PEER MENTION'));
      assert.ok(selfBuildPrompt.includes('NO PRODUCT PITCHING'));
      assert.ok(selfBuildPrompt.includes('BaseTree'));
      assert.ok(!selfBuildPrompt.includes('ZeroDev Kernel'));

      let calls = 0;
      const generated = await generateThreeReplyOptions({
        tweet: makeTweet({
          id: '2133570411837210896',
          authorHandle: 'DegenOnBase_',
          text: postText,
        }),
        account: personal,
        topic: 'Builders & founders',
        store,
        replyMode: 'short_admiration',
        geminiApiKey: 'mock-key',
        geminiJson: async <T>() => {
          calls += 1;
          return {
            options: [
              { style: 'insightful', text: 'Amazing stats!' },
              { style: 'opinionated', text: 'month two scaling cleanly 🔥' },
              { style: 'conversational', text: 'what drove the biggest jump in daily Base transactions?' },
            ],
          } as T;
        },
      });
      assert.equal(calls, 1);
      assert.equal(generated[0]?.text, 'Amazing stats!');
      assert.equal(generated[0]?.replyMode, 'short_admiration');
      assert.equal(generated[0]?.groxScore, 3);

      const savedCfg = store.setCustomPromptConfig({
        replyMix: {
          shortAdmirationPct: 60,
          selfBuildPct: 15,
          builderTakePct: 25,
          whatImBuilding: 'Setova + BaseTree',
        },
      });
      assert.equal(savedCfg.replyMix.shortAdmirationPct, 60);
      assert.equal(savedCfg.replyMix.selfBuildPct, 15);
      assert.equal(savedCfg.replyMix.builderTakePct, 25);
      assert.equal(store.getCustomPromptConfig().replyMix.whatImBuilding, 'Setova + BaseTree');
    } finally {
      store.close();
    }
  });

  it('publishes posts via VM browser with safety lock/dedup and falls back automatically when Postiz fails', async () => {
    const store = new GrowthStore(':memory:');
    const prevEnv = process.env.X_BROWSER_REPLY_ENABLED;
    try {
      const now = new Date('2026-12-18T10:00:00.000Z');
      // 1. Safety lock blocks when disabled
      delete process.env.X_BROWSER_REPLY_ENABLED;
      const blocked = await publishPostViaBrowser({
        store,
        accountHandle: 'samywalters',
        text: 'Shipping a cleaner Base UX today',
        dedupKey: 'unit-test-1',
        now,
      });
      assert.equal(blocked.ok, false);
      assert.equal(blocked.status, 'disabled_blocked');

      // 2. Enable VM browser + save session cookies
      process.env.X_BROWSER_REPLY_ENABLED = '1';
      store.setBrowserReplySettingEnabled(true);
      saveXBrowserSession(store, 'samywalters', {
        authToken: 'tok_test',
        ct0: 'ct0_test',
      });

      // Deduplication check
      store.recordBrowserReply({
        accountHandle: 'samywalters',
        tweetId: 'post:unit-test-dup',
        postUrl: 'https://x.com/samywalters/status/999000111',
        replyText: 'Already sent',
        replyTweetId: '999000111',
        status: 'replied',
      });
      const dup = await publishPostViaBrowser({
        store,
        accountHandle: 'samywalters',
        text: 'Already sent',
        dedupKey: 'unit-test-dup',
        now,
      });
      assert.equal(dup.ok, true);
      assert.equal(dup.status, 'already_replied');
      assert.equal(dup.postId, '999000111');

      // 3. Campaign Postiz schedule failure -> automatic VM browser fallback (browser:queued)
      const acct = store.upsertAccount({
        handle: 'samywalters',
        connectedIntegrationId: 'postiz_int_broken',
      });
      const { campaign } = createCustomCampaign(store, {
        name: 'VM Fallback Test',
        handle: 'samywalters',
        startDate: '2026-12-18',
        durationDays: 7,
      });
      const { post } = addCampaignPost(store, {
        campaignId: campaign.id,
        handle: acct.handle,
        title: 'Fallback test post',
        content: 'Testing automatic VM browser fallback when Postiz X OAuth times out.',
        status: 'approved',
        scheduledAt: '2026-12-18T09:55:00.000Z',
      });

      const brokenPostiz = {
        findNextSlot: async () => '2026-12-18T09:55:00.000Z',
        createXPost: async () => {
          throw new Error('The operation was aborted due to timeout');
        },
        uploadMediaFromUrl: async () => ({ id: 'm', path: 'p', name: 'n' }),
      } as unknown as PostizClient;

      const schedRes = await scheduleApprovedPostsInPostiz(store, brokenPostiz, {
        postIds: [post.id],
        mode: 'schedule',
        now,
      });
      assert.equal(schedRes.failed.length, 0);
      assert.equal(schedRes.scheduled.length, 1);
      assert.equal(schedRes.scheduled[0]?.via, 'vm_browser');
      assert.equal(schedRes.scheduled[0]?.postizPostId, BROWSER_QUEUED_POST_MARKER);

      // 4. processDueBrowserCampaignPosts publishes the queued post cleanly
      let browserCalls = 0;
      const dueRes = await processDueBrowserCampaignPosts({
        store,
        now,
        publishPostFn: async (p) => {
          browserCalls += 1;
          assert.equal(p.accountHandle, 'samywalters');
          return {
            ok: true,
            status: 'replied',
            postId: '2133999888777',
            postUrl: 'https://x.com/samywalters/status/2133999888777',
            message: 'Published via mocked VM browser',
          };
        },
      });
      assert.equal(browserCalls, 1);
      assert.equal(dueRes.published.length, 1);
      assert.equal(dueRes.published[0]?.tweetId, '2133999888777');
      const finalPost = store.getCampaignPost(post.id)!;
      assert.equal(finalPost.status, 'published');
      assert.equal(finalPost.postizPostId, 'browser:2133999888777');
    } finally {
      if (prevEnv === undefined) delete process.env.X_BROWSER_REPLY_ENABLED;
      else process.env.X_BROWSER_REPLY_ENABLED = prevEnv;
      store.close();
    }
  });

  it('logs generatedByModel and generatedSource on reply suggestions for scans, dashboard, and MCP clients like Grok', async () => {
    const store = new GrowthStore(':memory:');
    try {
      const acct = store.getAccountByHandle('samywalters')!;
      const tweet = makeTweet({
        id: '2134000111222',
        authorHandle: 'base_eng',
        text: 'Just cut Base smart wallet session key signing latency to 180ms with batched userOps.',
      });

      const opts = await generateThreeReplyOptions({
        tweet,
        account: acct,
        topic: 'Wallet & self-custody',
        store,
        replyMode: 'builder_take',
        generatedSource: 'outbound_scan',
        draftModel: 'gemini-3.1-pro-preview',
        geminiApiKey: 'mock-key',
        geminiJson: async <T>() =>
          ({
            options: [
              { style: 'insightful', text: '180ms on batched userOps makes Base smart wallet signing feel instant' },
              { style: 'opinionated', text: 'sub-200ms session key signing removes the biggest consumer UX wall on Base' },
              { style: 'conversational', text: 'did batching userOps cut paymaster roundtrips too or mostly bundler latency?' },
            ],
          }) as T,
      });
      assert.equal(opts[0]?.generatedByModel, 'mock:gemini-3.1-pro-preview');
      assert.equal(opts[0]?.generatedSource, 'outbound_scan');

      const { record: conv } = store.upsertConversation({
        socialAccountId: acct.id,
        sourcePostId: tweet.id,
        authorHandle: tweet.authorHandle,
        originalPostUrl: tweet.url,
        originalPostText: tweet.text,
        conversationType: 'outbound',
        relevanceScore: 88,
      });
      const sug = store.upsertReplySuggestion({
        conversationId: conv.id,
        socialAccountId: acct.id,
        suggestedText: opts[0]!.text,
        alternativeSuggestions: opts,
      });
      assert.equal(sug.generatedByModel, 'mock:gemini-3.1-pro-preview');
      assert.equal(sug.generatedSource, 'outbound_scan');

      // MCP client (e.g. Grok) updates the suggestion with its own written reply
      const updated = store.updateConversationStatus(conv.id, 'saved', {
        editedSuggestionText: '180ms batched userOps on Base is huge 🔥',
        generatedByModel: 'grok-3',
        generatedSource: 'mcp:grok',
      });
      assert.equal(updated?.suggestion?.generatedByModel, 'grok-3');
      assert.equal(updated?.suggestion?.generatedSource, 'mcp:grok');
    } finally {
      store.close();
    }
  });

  it('serves /api/v1/x/* REST endpoints with auth, ticker pulse, accounts feed, and thread chaining', async () => {
    clearXToolsReadCacheForTests();
    const store = new GrowthStore(':memory:');
    const mockProvider: XDataProvider = {
      name: 'mock',
      searchTweets: async () => [
        makeTweet({
          id: '2134900000001',
          authorHandle: 'base_builder',
          authorFollowers: 12_000,
          text: '$SOL and Base shipping record growth and strong adoption this week!',
          likes: 120,
          bookmarks: 30,
          replies: 15,
        }),
        makeTweet({
          id: '2134900000002',
          authorHandle: 'promo_signals_bot',
          authorFollowers: 200,
          text: 'great project sir kindly dm for promo guaranteed profit!',
          likes: 5,
        }),
      ],
      fetchInboundInteractions: async () => [],
      fetchTweetsByIds: async (ids) => [
        makeTweet({
          id: ids[0] ?? '2134900000001',
          authorHandle: 'base_builder',
          text: 'Shipping record growth on Base today.',
        }),
      ],
      fetchUserRecentPosts: async () => [],
    };

    const server = createXGrowthHttpServer({
      apiKey: 'secret-x-tools-key',
      allowUnauthenticated: false,
      deps: { store, provider: mockProvider },
    });

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const addr = server.address();
    const port = typeof addr === 'object' && addr ? addr.port : 0;
    const base = `http://127.0.0.1:${port}`;

    try {
      // 1. Unauthorized call rejected
      const unauth = await fetch(`${base}/api/v1/x/health`);
      assert.equal(unauth.status, 401);

      // 2. Authorized health check
      const healthRes = await fetch(`${base}/api/v1/x/health`, {
        headers: { Authorization: 'Bearer secret-x-tools-key' },
      });
      assert.equal(healthRes.status, 200);
      const health = (await healthRes.json()) as { ok: boolean; service: string };
      assert.equal(health.ok, true);
      assert.equal(health.service, 'x-vm-tools');

      // 3. Ticker pulse filters bot and scores bullish
      const pulseRes = await fetch(`${base}/api/v1/x/ticker-pulse`, {
        method: 'POST',
        headers: {
          Authorization: 'Bearer secret-x-tools-key',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ symbol: 'SOL', hoursBack: 24 }),
      });
      assert.equal(pulseRes.status, 200);
      const pulse = (await pulseRes.json()) as {
        ok: boolean;
        filteredBotCount: number;
        sentiment: { lean: string; bullish: number };
        posts: Array<{ id: string }>;
      };
      assert.equal(pulse.ok, true);
      assert.equal(pulse.filteredBotCount, 1);
      assert.equal(pulse.sentiment.lean, 'bullish');
      assert.equal(pulse.posts.length, 1);

      // 4. Direct helper fetchAccountsFeed + publishThreadViaBrowser chaining
      const feed = await fetchAccountsFeed({
        provider: mockProvider,
        handles: ['base_builder', 'jessepollak'],
        hoursBack: 24,
      });
      assert.equal(feed.handles.length, 2);
      assert.ok(feed.posts.length >= 1);

      const pulseDirect = await fetchTickerPulse({ provider: mockProvider, symbolOrTopic: 'SOL' });
      assert.equal(pulseDirect.cached, true);

      const chainedIds: string[] = [];
      const threadRes = await publishThreadViaBrowser({
        store,
        accountHandle: 'samywalters',
        tweets: [{ text: 'Tweet 1 of thread' }, { text: 'Tweet 2 self-reply' }],
        delayBetweenTweetsMs: 0,
        publishPostFn: async () => ({
          ok: true,
          status: 'replied',
          postId: '2135000000001',
          postUrl: 'https://x.com/samywalters/status/2135000000001',
          message: 'ok',
        }),
        replyPostFn: async (p) => {
          chainedIds.push(p.tweetId);
          return {
            ok: true,
            status: 'replied',
            replyTweetId: '2135000000002',
            message: 'ok',
          };
        },
      });
      assert.equal(threadRes.ok, true);
      assert.equal(threadRes.publishedCount, 2);
      assert.deepEqual(chainedIds, ['2135000000001']);

      // /api/v1/x/health lists verify-engagement & route validates missing userHandle
      const health2 = (await fetch(`${base}/api/v1/x/health`, {
        headers: { Authorization: 'Bearer secret-x-tools-key' },
      }).then((r) => r.json())) as { endpoints: { read: string[] } };
      assert.ok(health2.endpoints.read.includes('POST /api/v1/x/verify-engagement'));
      const badVerify = await fetch(`${base}/api/v1/x/verify-engagement`, {
        method: 'POST',
        headers: { Authorization: 'Bearer secret-x-tools-key', 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      assert.equal(badVerify.status, 400);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      store.close();
    }
  });
});
