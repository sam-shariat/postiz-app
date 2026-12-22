import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { describe, it } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import {
  buildDynamicComplaintsQuery,
  buildDynamicDebatesQuery,
  buildUserRecentPostsQuery,
  buildWatchlistDiscoveryQuery,
  cleanXHandle,
  extractTweetId,
  isValidXHandle,
  type XTweet,
} from '../apify.js';
import { auditXDraft, countXChars } from './audit.js';
import { createXGrowthHttpServer } from './http.js';
import { AccountProfileCache, analyzeAccountFromTweets } from './profile.js';
import { createXGrowthMcpServer } from './server.js';
import { GrowthStore } from '../system/db.js';

function makeTweet(overrides: Partial<XTweet> & { id: string; text: string }): XTweet {
  return {
    id: overrides.id,
    url: overrides.url ?? `https://x.com/${overrides.authorHandle ?? 'setova_xyz'}/status/${overrides.id}`,
    text: overrides.text,
    createdAt: overrides.createdAt ?? 'Wed Dec 03 18:00:00 +0000 2026',
    createdAtMs: overrides.createdAtMs ?? Date.parse('2026-12-03T18:00:00Z'),
    authorHandle: overrides.authorHandle ?? 'setova_xyz',
    authorName: overrides.authorName ?? 'Setova',
    authorFollowers: overrides.authorFollowers ?? 4200,
    likes: overrides.likes ?? 10,
    replies: overrides.replies ?? 2,
    reposts: overrides.reposts ?? 1,
    quotes: overrides.quotes ?? 0,
    bookmarks: overrides.bookmarks ?? 3,
    views: overrides.views ?? 450,
    isReply: overrides.isReply ?? false,
    isRetweet: overrides.isRetweet ?? false,
    isQuote: overrides.isQuote ?? false,
    quotedText: overrides.quotedText ?? null,
    quotedAuthor: overrides.quotedAuthor ?? null,
  };
}

describe('apify MCP query & URL helpers', () => {
  it('cleans and validates X handles across @, URLs, and invalid strings', () => {
    assert.equal(cleanXHandle('@setova_xyz'), 'setova_xyz');
    assert.equal(cleanXHandle('https://x.com/SamyWalters?s=20'), 'SamyWalters');
    assert.equal(cleanXHandle('https://twitter.com/jessepollak/status/123'), 'jessepollak');
    assert.equal(isValidXHandle('setova_xyz'), true);
    assert.equal(isValidXHandle('too_long_handle_name_999'), false);
    assert.equal(isValidXHandle('bad handle'), false);
  });

  it('extracts tweet IDs from x.com, twitter.com, i/web/status, and raw numeric strings', () => {
    assert.equal(
      extractTweetId('https://x.com/tobiadonadon_/status/2127507968027717824?s=20'),
      '2127507968027717824',
    );
    assert.equal(
      extractTweetId('https://twitter.com/i/web/status/1846987139428634858'),
      '1846987139428634858',
    );
    assert.equal(extractTweetId('2127507968027717824'), '2127507968027717824');
    assert.equal(extractTweetId('not a url'), null);
  });

  it('builds sanitized dynamic niche queries and falls back cleanly when keywords are empty', () => {
    const since = new Date('2026-12-01T00:00:00Z');
    assert.equal(
      buildUserRecentPostsQuery('@SamyWalters', 30, new Date('2026-12-04T00:00:00Z')),
      'from:SamyWalters -filter:replies -filter:retweets since:2026-11-04',
    );
    assert.throws(() => buildUserRecentPostsQuery('bad handle!!'), /Invalid X handle/);

    const dynDebate = buildDynamicDebatesQuery(['Setova MCP', 'tokenized stocks', 'BTC'], since);
    assert.ok(dynDebate.includes('"Setova MCP" OR "tokenized stocks" OR BTC'));
    assert.ok(buildDynamicDebatesQuery([], since).includes('tokenized stocks'));

    const dynComplaint = buildDynamicComplaintsQuery(['MCP wallet', 'Base'], since);
    assert.ok(dynComplaint.includes('("MCP wallet" OR Base)'));
    assert.ok(buildDynamicComplaintsQuery([], since).includes('coinbase'));

    const watchQ = buildWatchlistDiscoveryQuery(['MCP', 'Solana'], since);
    assert.ok(watchQ.includes('(MCP OR Solana)'));
    assert.ok(watchQ.includes('-filter:replies -filter:retweets'));
  });
});

describe('account voice profiler & cache', () => {
  it('computes voice fingerprint, inferred topics, Phoenix top winners, and confidence bands', () => {
    const sampleTweets = Array.from({ length: 12 }, (_, idx) =>
      makeTweet({
        id: String(100000000000 + idx),
        authorHandle: 'SamyWalters',
        authorName: 'Sam Shariat',
        authorFollowers: 3400,
        text:
          idx === 2
            ? 'just shipped Setova MCP for ChatGPT and Claude.\n\nread your portfolio and stage BTC or tokenized stocks from chat. how are you scoping AI tool writes?'
            : `shipped another update for Setova MCP wallet flows on Base and Solana (#${idx})`,
        bookmarks: idx === 2 ? 24 : 2,
        replies: idx === 2 ? 9 : 1,
        quotes: idx === 2 ? 4 : 0,
        likes: 15,
        createdAtMs: Date.parse('2026-12-03T18:00:00Z') - idx * 3_600_000,
      }),
    );

    const profile = analyzeAccountFromTweets('@SamyWalters', sampleTweets);
    assert.equal(profile.handle, '@SamyWalters');
    assert.equal(profile.analyzedPostCount, 12);
    assert.equal(profile.profileConfidence, 'high');
    assert.equal(profile.voiceFingerprint.lowercaseStartRatio, 1);
    assert.ok(profile.voiceFingerprint.styleSummary.includes('casual lowercase starts'));
    assert.ok(profile.inferredTopics.some((t) => t.toLowerCase() === 'mcp' || t.toLowerCase() === 'setova'));
    assert.equal(profile.topPerformingPosts[0]?.id, '100000000002');

    const emptyProfile = analyzeAccountFromTweets('brandnew', []);
    assert.equal(emptyProfile.profileConfidence, 'low');
    assert.equal(emptyProfile.analyzedPostCount, 0);
  });

  it('caches profiles within TTL, expires after TTL, and evicts oldest entry at maxEntries', () => {
    const cache = new AccountProfileCache(60_000, 2);
    const p1 = analyzeAccountFromTweets('acct1', []);
    const p2 = analyzeAccountFromTweets('acct2', []);
    const p3 = analyzeAccountFromTweets('acct3', []);

    cache.set('acct1', p1, 1000);
    cache.set('acct2', p2, 1000);
    assert.equal(cache.get('@acct1', 30_000)?.handle, '@acct1');
    assert.equal(cache.get('acct1', 62_000), null);

    cache.set('acct1', p1, 100_000);
    cache.set('acct2', p2, 100_000);
    cache.set('acct3', p3, 100_000);
    assert.equal(cache.get('acct1', 100_500), null);
    assert.equal(cache.get('acct3', 100_500)?.handle, '@acct3');
  });
});

describe('deterministic x-humanizer V3 & Phoenix draft auditor', () => {
  it('passes a clean human tweet under 280 chars', () => {
    const clean =
      'Use your crypto wallet inside ChatGPT and Claude with Setova MCP:\n\n- read your live portfolio\n- buy or sell crypto and tokenized stocks\n- stage limit orders and perps\n\nAI prepares the review. Only your wallet signs the trade.';
    const res = auditXDraft(clean, 'standard');
    assert.equal(res.status, 'PASS');
    assert.equal(res.blockers.length, 0);
    assert.equal(res.warnings.length, 0);
    assert.ok(res.charCount <= 280);
  });

  it('flags >280 chars (counting emoji as 2), external links, banned AI frames, em dashes, and AI vocab clusters', () => {
    assert.deepEqual(countXChars('hi 🚀'), { charCount: 5, emojiCount: 1 });

    const bad =
      "I'll be honest: Stop using old wallets. Start using ours — it's not a wallet, it's a seamless comprehensive robust unlock — check https://example.com. Thoughts?";
    const res = auditXDraft(bad, 'standard');
    assert.equal(res.status, 'FAIL');
    assert.ok(res.hasExternalLink);
    assert.ok(res.emDashCount === 2);
    assert.ok(res.aiTellCount >= 3);
    assert.ok(res.blockers.length >= 6);

    const longPost = 'a'.repeat(285);
    assert.equal(auditXDraft(longPost, 'standard').status, 'FAIL');
    assert.equal(auditXDraft(longPost, 'premium').status, 'PASS');
  });
});

describe('MCP server protocol & Streamable HTTP integration', () => {
  it('registers all 8 tools and executes full workflows over InMemoryTransport with mocked Apify/Gemini', async () => {
    let searchCalls = 0;
    const now = new Date('2026-12-04T02:00:00Z');
    const ownTweets: XTweet[] = Array.from({ length: 6 }, (_, i) =>
      makeTweet({
        id: String(2127000000000 + i),
        authorHandle: 'setova_xyz',
        authorName: 'Setova',
        authorFollowers: 1200,
        text: `Setova MCP lets you trade crypto and tokenized stocks on Base from ChatGPT (#${i})`,
        bookmarks: i === 1 ? 19 : 2,
        replies: i === 1 ? 8 : 1,
        quotes: 2,
        createdAtMs: now.getTime() - (i + 1) * 3_600_000,
      }),
    );

    const radarTweet = makeTweet({
      id: '2127999999999',
      authorHandle: 'jessepollak',
      authorName: 'Jesse',
      authorFollowers: 350000,
      text: 'Base consumer apps with MCP wallet connections are crossing 10x faster onboarding this week.',
      bookmarks: 42,
      replies: 14,
      quotes: 8,
      likes: 210,
      createdAtMs: now.getTime() - 20 * 60_000,
    });

    const watchlistTweet = makeTweet({
      id: '2127888888888',
      authorHandle: 'basebuilder',
      authorName: 'Base Builder',
      authorFollowers: 18500,
      text: 'Built a tokenized stocks demo on Base in one weekend.',
      bookmarks: 15,
      replies: 6,
      quotes: 3,
      likes: 88,
      createdAtMs: now.getTime() - 86_400_000,
    });

    const memStore = new GrowthStore(':memory:');
    const server = createXGrowthMcpServer({
      store: memStore,
      getApifyToken: () => 'test-apify-token',
      getGeminiApiKey: () => 'test-gemini-key',
      now: () => now,
      searchTweets: async ({ searchTerms }) => {
        searchCalls += 1;
        const q = searchTerms[0] ?? '';
        if (q.startsWith('from:setova_xyz')) return ownTweets;
        if (q.includes('from:jessepollak')) return [radarTweet];
        return [radarTweet, watchlistTweet];
      },
      fetchTweetsByIds: async ({ tweetIds }) => {
        if (tweetIds.includes('2127999999999')) return [radarTweet];
        return [];
      },
      geminiJson: (async () => ({
        variations: [
          { label: 'Debate Hook', hookCode: 'H28', text: 'Tested Setova MCP with a live $5 BTC buy on Base.' },
          { label: 'Contrarian', hookCode: 'H12*', text: 'AI should prepare your trade review, never hold your keys.' },
          { label: 'Question', hookCode: 'H24*', text: 'What is the first wallet action you would run in ChatGPT?' },
        ],
      })) as typeof import('../draft.js').callGeminiJson,
    });

    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: 'test-client', version: '1.0.0' });
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);

    try {
      const listed = await client.listTools();
      const names = listed.tools.map((t) => t.name).sort();
      assert.equal(names.length, 42);
      for (const coreTool of [
        'x_accounts_feed',
        'x_analyze_account',
        'x_audit_draft',
        'x_big_post_from_idea',
        'x_browser_like_post',
        'x_browser_reply',
        'x_browser_thread',
        'x_campaign_add_post',
        'x_crm_list',
        'x_crm_upsert',
        'x_discover_watchlist',
        'x_dispatch_queue',
        'x_enrich_author_profile',
        'x_fetch_website_data',
        'x_gbrain_memory',
        'x_home_feed',
        'x_phoenix_optimize',
        'x_post_detail',
        'x_queue_and_digest',
        'x_live_x_post',
        'x_postiz_upload_media',
        'x_repackage_winners',
        'x_reply_radar',
        'x_reply_to_post',
        'x_thread_history',
        'x_ticker_pulse',
        'x_profile_list',
        'x_profile_upsert',
        'x_campaign_create',
        'x_campaign_list',
        'x_campaign_update_post',
        'x_postiz_sync_integrations',
        'x_campaign_schedule_postiz',
        'x_outbound_discover',
        'x_outbound_queue',
        'x_inbound_scan',
        'x_inbound_inbox',
        'x_analytics_dashboard',
        'x_telegram_control',
      ]) {
        assert.ok(names.includes(coreTool), `missing tool ${coreTool}`);
      }

      // 1. x_audit_draft (local 0ms)
      const auditRes = await client.callTool({
        name: 'x_audit_draft',
        arguments: { text: 'AI prepares the review. Only your wallet signs the trade.' },
      });
      assert.equal(auditRes.isError, undefined);
      assert.equal((auditRes.structuredContent as { status: string }).status, 'PASS');
      assert.equal(searchCalls, 0);

      // 2. x_analyze_account + cache hit
      const analyze1 = await client.callTool({
        name: 'x_analyze_account',
        arguments: { handle: '@setova_xyz' },
      });
      assert.equal((analyze1.structuredContent as { fromCache: boolean }).fromCache, false);
      assert.equal(searchCalls, 1);

      const analyze2 = await client.callTool({
        name: 'x_analyze_account',
        arguments: { handle: 'setova_xyz' },
      });
      assert.equal((analyze2.structuredContent as { fromCache: boolean }).fromCache, true);
      assert.equal(searchCalls, 1);

      // 3. x_big_post_from_idea (host-native + optional Gemini)
      const bigNative = await client.callTool({
        name: 'x_big_post_from_idea',
        arguments: { handle: '@setova_xyz', idea: 'We launched Setova MCP for ChatGPT and Claude.' },
      });
      const bigNativeData = bigNative.structuredContent as { selectedHooks: unknown[]; variations?: unknown[] };
      assert.equal(bigNativeData.selectedHooks.length, 3);
      assert.equal(bigNativeData.variations, undefined);

      const bigGemini = await client.callTool({
        name: 'x_big_post_from_idea',
        arguments: { handle: '@setova_xyz', idea: 'We launched Setova MCP for ChatGPT.', use_gemini: true },
      });
      assert.equal((bigGemini.structuredContent as { variations: unknown[] }).variations.length, 3);

      // 4. x_live_x_post
      const liveRes = await client.callTool({
        name: 'x_live_x_post',
        arguments: { handle: '@setova_xyz' },
      });
      assert.ok((liveRes.structuredContent as { liveDebates: unknown[] }).liveDebates.length >= 1);

      // 5. x_reply_to_post (by URL -> Quote-Post 10x classification)
      const replyRes = await client.callTool({
        name: 'x_reply_to_post',
        arguments: {
          handle: '@setova_xyz',
          post_url: 'https://x.com/jessepollak/status/2127999999999',
        },
      });
      assert.equal((replyRes.structuredContent as { recommendedAction: string }).recommendedAction, 'quote');
      assert.equal((replyRes.structuredContent as { fetchedViaApify: boolean }).fetchedViaApify, true);

      // 6. x_reply_radar
      const radarRes = await client.callTool({
        name: 'x_reply_radar',
        arguments: { handles: ['@jessepollak'], lookback_minutes: 60 },
      });
      assert.equal((radarRes.structuredContent as { opportunities: unknown[] }).opportunities.length, 1);

      // 7. x_repackage_winners
      const repackageRes = await client.callTool({
        name: 'x_repackage_winners',
        arguments: { handle: '@setova_xyz', days: 14 },
      });
      assert.equal(
        (repackageRes.structuredContent as { primaryWinner: { id: string } }).primaryWinner.id,
        '2127000000001',
      );

      // 8. x_discover_watchlist (excludes self + filters follower band)
      const watchRes = await client.callTool({
        name: 'x_discover_watchlist',
        arguments: { handle: '@setova_xyz', min_followers: 1500, max_followers: 100000 },
      });
      const handlesArr = (watchRes.structuredContent as { handlesArray: string[] }).handlesArray;
      assert.deepEqual(handlesArr, ['basebuilder']);
    } finally {
      await client.close();
      await server.close();
    }
  });

  it('enforces Bearer auth on Streamable HTTP /mcp and serves /health + JSON-RPC tools/call', async () => {
    const httpServer = createXGrowthHttpServer({
      apiKey: 'secret-test-key-123',
      deps: { store: new GrowthStore(':memory:'), getApifyToken: () => 'test-apify' },
    });

    await new Promise<void>((resolve) => httpServer.listen(0, '127.0.0.1', () => resolve()));
    const { port } = httpServer.address() as AddressInfo;
    const baseUrl = `http://127.0.0.1:${port}`;

    try {
      // /health open for Railway healthcheck
      const health = await fetch(`${baseUrl}/health`);
      assert.equal(health.status, 200);
      const healthBody = (await health.json()) as { ok: boolean; server: string };
      assert.equal(healthBody.ok, true);
      assert.equal(healthBody.server, 'x-growth-mcp');

      // GET /mcp -> 405
      const getMcp = await fetch(`${baseUrl}/mcp`);
      assert.equal(getMcp.status, 405);

      // POST /mcp without Bearer -> 401
      const unauth = await fetch(`${baseUrl}/mcp`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
      });
      assert.equal(unauth.status, 401);

      // POST /mcp with valid Bearer -> 200 JSON-RPC response
      const callAudit = await fetch(`${baseUrl}/mcp`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
          Authorization: 'Bearer secret-test-key-123',
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 2,
          method: 'tools/call',
          params: {
            name: 'x_audit_draft',
            arguments: { text: 'Short human post with zero links.' },
          },
        }),
      });
      assert.equal(callAudit.status, 200);
      const rpc = (await callAudit.json()) as {
        result?: { structuredContent?: { status?: string } };
      };
      assert.equal(rpc.result?.structuredContent?.status, 'PASS');

      // POST /mcp/<wrong-key> -> 401
      const badPathAuth = await fetch(`${baseUrl}/mcp/wrong-key`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'tools/list', params: {} }),
      });
      assert.equal(badPathAuth.status, 401);

      // POST /mcp/<valid-key> (no Authorization header, generic Accept) -> 200 (ChatGPT / Claude.ai style)
      const pathAuthCall = await fetch(`${baseUrl}/mcp/secret-test-key-123`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: '*/*' },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 4,
          method: 'tools/call',
          params: {
            name: 'x_audit_draft',
            arguments: { text: 'Short human post with zero links.' },
          },
        }),
      });
      assert.equal(pathAuthCall.status, 200);
      const pathRpc = (await pathAuthCall.json()) as {
        result?: { structuredContent?: { status?: string } };
      };
      assert.equal(pathRpc.result?.structuredContent?.status, 'PASS');
    } finally {
      await new Promise<void>((resolve) => httpServer.close(() => resolve()));
    }
  });
});
