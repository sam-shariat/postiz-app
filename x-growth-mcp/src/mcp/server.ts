import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import {
  buildDynamicComplaintsQuery,
  buildDynamicDebatesQuery,
  buildReplyRadarQuery,
  buildUserRecentPostsQuery,
  buildWatchlistDiscoveryQuery,
  cleanXHandle,
  extractTweetId,
  filterQualifyingRadarTweets,
  isValidXHandle,
  rankScoreForTweet,
  runApifyFetchTweetsByIds,
  runApifyXSearch,
  type XTweet,
} from '../apify.js';
import { DEFAULT_REPLY_LIST_HANDLES, loadLocalDotEnvIfNeeded } from '../config.js';
import { callGeminiJson, countFirstLineWords, sanitizeDraftText } from '../draft.js';
import {
  formatHooksForPrompt,
  pickHooksForSlot,
  selectDailyHookPack,
  selectSundayHookPack,
  type HookSlot,
  type ViralHook,
} from '../hooks.js';
import { auditXDraft, type XAccountTier } from './audit.js';
import {
  AccountProfileCache,
  analyzeAccountFromTweets,
  toCompactPostSummary,
  type AccountProfile,
} from './profile.js';
import { registerSocialSystemTools } from './system-tools.js';
import { GrowthStore } from '../system/db.js';
import { generateThreeReplyOptions } from '../system/engagement.js';
import { formatGbrainMemoryPromptBlock, queryGbrainMemory } from '../system/gbrain.js';
import { hasRegenerationSteering } from '../system/learning.js';
import { PostizClient } from '../system/postiz.js';
import { ApifyXDataProvider, type XDataProvider } from '../system/provider.js';
import { GrowthTelegramBot } from '../system/telegram-bot.js';
import { PgVectorStore, resolveVectorDatabaseUrl } from '../system/vectors.js';
import type { GrowthSchedulerHandle } from '../system/scheduler.js';

export const MCP_SERVER_NAME = 'x-growth-mcp';
export const MCP_SERVER_VERSION = '2.0.0';

export interface XGrowthMcpDeps {
  getApifyToken: () => string;
  getGeminiApiKey?: () => string;
  searchTweets?: typeof runApifyXSearch;
  fetchTweetsByIds?: typeof runApifyFetchTweetsByIds;
  geminiJson?: typeof callGeminiJson;
  profileCache?: AccountProfileCache;
  store?: GrowthStore;
  vectorStore?: PgVectorStore | null;
  provider?: XDataProvider;
  getPostizClient?: () => PostizClient | null;
  getTelegramBot?: () => GrowthTelegramBot | null;
  getScheduler?: () => GrowthSchedulerHandle | null;
  now?: () => Date;
}

const HOST_WRITING_INSTRUCTIONS = [
  'Match the analyzed account voice fingerprint (casing, average length, punctuation, and product positioning from recentPosts).',
  'Write at 12-year-old clarity: short sentences, clean line breaks, zero heavy jargon.',
  'Strict 280-char limit per single tweet (target 140-255 chars; emojis count as 2 chars).',
  'First line under 12 words and standalone (X has no fold).',
  'ZERO external URLs in main tweet body (put links in a +15m self-reply instead).',
  'ZERO em dashes (—), en dashes (–), or double dashes (--).',
  'NEVER use "It\'s not X, it\'s Y", "Stop X. Start Y.", "I\'ll be honest:", "Unpopular opinion:", or dead closers ("Thoughts?", "What do you think?", "Agree?").',
  'ZERO hashtags, 0-1 emoji max, strictly ONE ask per post (prefer a 3-word-answer question) or a clean landing.',
  'Never invent user counts, revenue, or product capabilities not evidenced in the account posts or user idea.',
];

function toolSuccess(markdown: string, data: Record<string, unknown>) {
  return {
    content: [{ type: 'text' as const, text: markdown }],
    structuredContent: data,
  };
}

function toolError(message: string) {
  return {
    isError: true as const,
    content: [{ type: 'text' as const, text: `Error: ${message}` }],
  };
}

function requireValidHandle(raw: string): string {
  const clean = cleanXHandle(raw);
  if (!isValidXHandle(clean)) {
    throw new Error(`Invalid X handle "${raw}". Expected 1-15 letters, digits, or underscores (e.g. "@setova_xyz").`);
  }
  return clean;
}

function classifyReplyAction(tweet: XTweet): {
  recommendedAction: 'reply' | 'quote';
  reason: string;
} {
  const text = tweet.text.toLowerCase();
  const isMajorLaunchOrMilestone =
    /\b(launching|launched|introducing|announcing|just shipped|now live|new listing|crosses|crossed|milestone|breaking)\b/i.test(
      text,
    ) ||
    tweet.quotes >= 5 ||
    tweet.bookmarks >= 25 ||
    tweet.likes >= 150;

  if (isMajorLaunchOrMilestone) {
    return {
      recommendedAction: 'quote',
      reason: 'High-signal launch, milestone, or high-bookmark post — same-day Quote-Post earns 10x weight + timeline reach.',
    };
  }
  return {
    recommendedAction: 'reply',
    reason: 'Conversational or tactical post — fast high-value Reply (number, example, or counterpoint) earns 10x weight.',
  };
}

function formatProfileBriefMarkdown(profile: AccountProfile, fromCache: boolean): string {
  const vf = profile.voiceFingerprint;
  const lines = [
    `## X Account Profile: ${profile.handle} (${profile.displayName})`,
    `- **Followers:** ${profile.followers.toLocaleString()} · **Analyzed originals:** ${profile.analyzedPostCount} (${profile.profileConfidence} confidence${fromCache ? ', cached' : ''})`,
    `- **Voice fingerprint:** ${vf.styleSummary} (avg ${vf.avgChars} chars, median ${vf.medianChars} chars, lowercase starts ${Math.round(vf.lowercaseStartRatio * 100)}%, questions ${Math.round(vf.questionRate * 100)}%)`,
    `- **Inferred product/niche topics:** ${profile.inferredTopics.length > 0 ? profile.inferredTopics.join(', ') : '(none yet — ask user for 1-line product summary)'}`,
  ];

  if (profile.topPerformingPosts.length > 0) {
    lines.push('', '### Top Recent Posts (Ranked by Bookmarks/Replies/Quotes)');
    profile.topPerformingPosts.slice(0, 3).forEach((p, idx) => {
      lines.push(
        `${idx + 1}. [score ${p.phoenixScore} · ${p.bookmarks} bm · ${p.replies} rep · ${p.quotes} qt · ${p.views} views] ${p.text.replace(/\s+/g, ' ').slice(0, 180)} (${p.url})`,
      );
    });
  }

  return lines.join('\n');
}

function formatHookList(hooks: readonly ViralHook[]): string {
  return hooks
    .map((h) => `- **[${h.code}]** \`${h.template}\` — *${h.mechanism}*`)
    .join('\n');
}

async function generateOptionalGeminiVariations(params: {
  geminiApiKey: string;
  geminiJson: typeof callGeminiJson;
  taskPrompt: string;
}): Promise<Array<{ label: string; hookCode?: string; text: string; hookWordCount: number; charCount: number }>> {
  const parsed = await params.geminiJson<{
    variations?: Array<{ label?: string; hookCode?: string; text?: string }>;
  }>(params.geminiApiKey, params.taskPrompt);

  return (parsed.variations ?? []).slice(0, 3).map((v, i) => {
    const text = sanitizeDraftText(v.text ?? '');
    const audit = auditXDraft(text);
    return {
      label: sanitizeDraftText(v.label || `Option ${i + 1}`),
      ...(v.hookCode ? { hookCode: sanitizeDraftText(v.hookCode) } : {}),
      text,
      hookWordCount: countFirstLineWords(text),
      charCount: audit.charCount,
    };
  });
}

export function createDefaultDeps(): XGrowthMcpDeps {
  loadLocalDotEnvIfNeeded();
  const store = new GrowthStore();
  const getApifyToken = () => process.env.APIFY_TOKEN?.trim() ?? '';
  const botToken =
    process.env.AUTOPOST_TELEGRAM_BOT_TOKEN?.trim() ||
    process.env.X_GROWTH_TELEGRAM_BOT_TOKEN?.trim() ||
    process.env.TELEGRAM_BOT_TOKEN?.trim() ||
    '';
  const chatId =
    process.env.AUTOPOST_TELEGRAM_CHAT_ID?.trim() ||
    process.env.X_GROWTH_TELEGRAM_CHAT_ID?.trim() ||
    process.env.PIMLICO_ALERT_TELEGRAM_CHAT_ID?.trim() ||
    '';
  const telegramBot =
    botToken && chatId ? new GrowthTelegramBot({ botToken, authorizedChatId: chatId, store }) : null;
  const vecUrl = resolveVectorDatabaseUrl();
  const vectorStore = vecUrl ? new PgVectorStore(vecUrl) : null;

  return {
    getApifyToken,
    getGeminiApiKey: () => process.env.GEMINI_API_KEY?.trim() ?? '',
    searchTweets: runApifyXSearch,
    fetchTweetsByIds: runApifyFetchTweetsByIds,
    geminiJson: callGeminiJson,
    profileCache: new AccountProfileCache(),
    store,
    vectorStore,
    provider: new ApifyXDataProvider(getApifyToken),
    getPostizClient: () => PostizClient.fromEnv(),
    getTelegramBot: () => telegramBot,
    now: () => new Date(),
  };
}

export function createXGrowthMcpServer(customDeps?: Partial<XGrowthMcpDeps>): McpServer {
  const defaults = createDefaultDeps();
  const getApifyToken = customDeps?.getApifyToken ?? defaults.getApifyToken;
  const searchTweets = customDeps?.searchTweets ?? defaults.searchTweets!;
  const fetchTweetsByIds = customDeps?.fetchTweetsByIds ?? defaults.fetchTweetsByIds!;
  const store = customDeps?.store ?? defaults.store!;
  const provider =
    customDeps?.provider ??
    new ApifyXDataProvider(getApifyToken, {
      searchFn: searchTweets,
      fetchByIdsFn: fetchTweetsByIds,
    });

  const deps = {
    getApifyToken,
    getGeminiApiKey: customDeps?.getGeminiApiKey ?? defaults.getGeminiApiKey!,
    searchTweets,
    fetchTweetsByIds,
    geminiJson: customDeps?.geminiJson ?? defaults.geminiJson!,
    profileCache: customDeps?.profileCache ?? defaults.profileCache!,
    store,
    vectorStore: customDeps?.vectorStore !== undefined ? customDeps.vectorStore : (defaults.vectorStore ?? null),
    provider,
    getPostizClient: customDeps?.getPostizClient ?? defaults.getPostizClient!,
    getTelegramBot: customDeps?.getTelegramBot ?? defaults.getTelegramBot!,
    getScheduler: customDeps?.getScheduler ?? (() => null),
    now: customDeps?.now ?? defaults.now!,
  };

  const server = new McpServer({
    name: MCP_SERVER_NAME,
    version: MCP_SERVER_VERSION,
  });

  function requireApifyToken(): string {
    const token = deps.getApifyToken();
    if (!token) {
      throw new Error('APIFY_TOKEN is not configured on this MCP server.');
    }
    return token;
  }

  async function loadAccountProfile(
    rawHandle: string,
    options?: { limit?: number; lookbackDays?: number; forceRefresh?: boolean },
  ): Promise<{ profile: AccountProfile; fromCache: boolean }> {
    const handle = requireValidHandle(rawHandle);
    const now = deps.now();

    if (!options?.forceRefresh) {
      const cached = deps.profileCache.get(handle, now.getTime());
      if (cached) return { profile: cached, fromCache: true };
    }

    const token = requireApifyToken();
    const limit = Math.min(20, Math.max(5, options?.limit ?? 15));
    const lookbackDays = Math.min(180, Math.max(7, options?.lookbackDays ?? 90));
    const query = buildUserRecentPostsQuery(handle, lookbackDays, now);

    const tweets = await deps.searchTweets({
      token,
      searchTerms: [query],
      queryType: 'Latest',
      maxItems: limit,
      timeoutSec: 45,
    });

    const profile = analyzeAccountFromTweets(handle, tweets, now);
    deps.profileCache.set(handle, profile, now.getTime());
    return { profile, fromCache: false };
  }

  // =========================================================================
  // 1. x_analyze_account — Fetch 10-20 latest posts, infer product & voice
  // =========================================================================
  server.registerTool(
    'x_analyze_account',
    {
      title: 'Analyze X Account Voice & Product Positioning',
      description:
        'Fetches the 10-20 latest original posts for an X handle to infer product positioning, niche topics, top-performing winners (ranked by bookmarks/replies/quotes), and exact writing style fingerprint. Results are cached for 15 minutes.',
      inputSchema: {
        handle: z.string().min(1).describe('X username with or without @ (e.g. "@setova_xyz" or "SamyWalters")'),
        limit: z.number().int().min(5).max(20).optional().describe('Number of recent original posts to fetch (default 15, max 20)'),
        lookback_days: z.number().int().min(7).max(180).optional().describe('Days back to look for posts (default 90)'),
        force_refresh: z.boolean().optional().describe('Bypass 15-minute in-memory cache'),
      },
    },
    async ({ handle, limit, lookback_days, force_refresh }) => {
      try {
        const { profile, fromCache } = await loadAccountProfile(handle, {
          limit,
          lookbackDays: lookback_days,
          forceRefresh: force_refresh,
        });

        const recentSection =
          profile.recentPosts.length > 0
            ? [
                '',
                `### Recent Original Posts (${profile.recentPosts.length})`,
                ...profile.recentPosts.map(
                  (p, i) => `${i + 1}. (${p.createdAt || 'recent'}) ${p.text.replace(/\s+/g, ' ').slice(0, 260)}`,
                ),
              ].join('\n')
            : '\n*No recent original posts found in this lookback window.*';

        const md = [formatProfileBriefMarkdown(profile, fromCache), recentSection].join('\n');
        return toolSuccess(md, { fromCache, profile });
      } catch (err) {
        return toolError(err instanceof Error ? err.message : String(err));
      }
    },
  );

  // =========================================================================
  // 2. x_big_post_from_idea — Big Post with 3 variations from a user idea
  // =========================================================================
  server.registerTool(
    'x_big_post_from_idea',
    {
      title: 'Plan Big X Post From Idea (3 Variations)',
      description:
        'Builds a complete Big Post brief with 3 distinct curated viral hook templates [H##] grounded in the account\'s real voice & recent posts, plus +15m self-reply link guidance. Set use_gemini=true to also pre-draft 3 ready-to-paste variations on the server.',
      inputSchema: {
        handle: z.string().min(1).describe('Your X handle (e.g. "@setova_xyz")'),
        idea: z.string().min(5).max(1200).describe('The product update, lesson, demo, or opinion you want to turn into a Big Post'),
        goal: z
          .enum(['bookmarks', 'replies', 'reposts', 'profile_clicks'])
          .optional()
          .describe('Primary X algorithm goal (default: bookmarks)'),
        use_gemini: z.boolean().optional().describe('Optional: also generate 3 server-side Gemini draft variations (default false; host AI drafts natively)'),
      },
    },
    async ({ handle, idea, goal, use_gemini }) => {
      try {
        const { profile, fromCache } = await loadAccountProfile(handle);
        const dateSeed = deps.now().toISOString().slice(0, 10);
        const primaryGoal = goal ?? 'bookmarks';

        const slotByGoal: Record<string, [HookSlot, HookSlot, HookSlot]> = {
          bookmarks: ['big_buyer', 'big_contrarian', 'repackage'],
          replies: ['big_contrarian', 'light_slot', 'big_debate'],
          reposts: ['big_debate', 'big_contrarian', 'big_buyer'],
          profile_clicks: ['big_buyer', 'big_debate', 'big_contrarian'],
        };

        const slots = slotByGoal[primaryGoal]!;
        const pickedHooks: ViralHook[] = [];
        const seen = new Set<number>();
        for (const s of slots) {
          const candidates = pickHooksForSlot(s, `${dateSeed}:${idea.slice(0, 32)}`, 3);
          const chosen = candidates.find((c) => !seen.has(c.id)) ?? candidates[0];
          if (chosen) {
            pickedHooks.push(chosen);
            seen.add(chosen.id);
          }
        }

        let geminiVariations:
          | Array<{ label: string; hookCode?: string; text: string; hookWordCount: number; charCount: number }>
          | undefined;

        if (use_gemini) {
          const geminiKey = deps.getGeminiApiKey();
          if (!geminiKey) {
            return toolError('use_gemini=true requested, but GEMINI_API_KEY is not configured.');
          }
          const prompt = `
You are drafting 3 distinct X Big Post variations for ${profile.handle}.
Account voice: ${profile.voiceFingerprint.styleSummary} (avg ${profile.voiceFingerprint.avgChars} chars).
Recent posts for context:
${profile.recentPosts.slice(0, 8).map((p) => `- ${p.text.replace(/\s+/g, ' ').slice(0, 200)}`).join('\n')}

User's idea: "${idea}"
Primary goal: ${primaryGoal}

Use ONE distinct hook template below for each of the 3 variations (adapt brackets naturally, never invent numbers):
${formatHooksForPrompt(pickedHooks)}

Rules:
${HOST_WRITING_INSTRUCTIONS.map((r) => `- ${r}`).join('\n')}

Return STRICT JSON:
{ "variations": [ { "label": "Short angle label", "hookCode": "H12*", "text": "..." } ] }
`.trim();
          geminiVariations = await generateOptionalGeminiVariations({
            geminiApiKey: geminiKey,
            geminiJson: deps.geminiJson,
            taskPrompt: prompt,
          });
        }

        const mdParts = [
          `## Big Post Studio · ${profile.handle} (Goal: ${primaryGoal})`,
          `**User Idea:** ${idea}`,
          '',
          formatProfileBriefMarkdown(profile, fromCache),
          '',
          '### 3 Selected Viral Hook Templates (Use 1 per Variation)',
          formatHookList(pickedHooks),
          '',
          '### Writing & Algorithm Rules',
          ...HOST_WRITING_INSTRUCTIONS.map((r) => `- ${r}`),
          '- Always include a **+15 min self-reply** with the product link (never put the link in tweet 1).',
          '- Remind the user to stay online **30 minutes** after posting to answer every reply.',
        ];

        if (geminiVariations && geminiVariations.length > 0) {
          mdParts.push('', '### Pre-Drafted Variations (Gemini)');
          geminiVariations.forEach((v, i) => {
            mdParts.push(
              `**Option ${i + 1} · ${v.label}${v.hookCode ? ` [${v.hookCode}]` : ''}** (${v.hookWordCount}w hook · ${v.charCount}/280c)\n\`\`\`\n${v.text}\n\`\`\``,
            );
          });
        } else {
          mdParts.push(
            '',
            '*Next step for assistant:* Write 3 distinct, ready-to-copy variations directly in chat matching this account voice (each using one of the 3 `[H##]` hooks above) plus a +15m self-reply.',
          );
        }

        return toolSuccess(mdParts.join('\n'), {
          handle: profile.handle,
          idea,
          goal: primaryGoal,
          profileConfidence: profile.profileConfidence,
          voiceFingerprint: profile.voiceFingerprint,
          selectedHooks: pickedHooks,
          writingRules: HOST_WRITING_INSTRUCTIONS,
          ...(geminiVariations ? { variations: geminiVariations } : {}),
        });
      } catch (err) {
        return toolError(err instanceof Error ? err.message : String(err));
      }
    },
  );

  // =========================================================================
  // 3. x_live_x_post — Suggest posts based on what's live on X right now
  // =========================================================================
  server.registerTool(
    'x_live_x_post',
    {
      title: 'Scan Live X Trends & Complaints for Timely Posts',
      description:
        'Auto-derives niche topics from the user\'s X account (or uses custom topics), fetches live X debates and verbatim buyer frustrations via Apify, ranks them by Phoenix engagement score, and pairs them with rotated viral hooks so you can draft 3 timely posts.',
      inputSchema: {
        handle: z.string().min(1).describe('Your X handle to match voice & infer niche topics'),
        topics: z.array(z.string().min(2)).max(8).optional().describe('Optional custom niche keywords to override auto-inferred topics'),
        hours_back: z.number().int().min(6).max(168).optional().describe('Lookback window in hours for live debates (default 36)'),
        use_gemini: z.boolean().optional().describe('Optional: also generate 3 server-side Gemini draft variations'),
      },
    },
    async ({ handle, topics, hours_back, use_gemini }) => {
      try {
        const { profile, fromCache } = await loadAccountProfile(handle);
        const token = requireApifyToken();
        const now = deps.now();
        const hours = hours_back ?? 36;
        const debatesSince = new Date(now.getTime() - hours * 3_600_000);
        const complaintsSince = new Date(now.getTime() - 14 * 86_400_000);

        const activeTopics =
          topics && topics.length > 0 ? topics : profile.inferredTopics.slice(0, 6);

        const debatesQuery = buildDynamicDebatesQuery(activeTopics, debatesSince);
        const complaintsQuery = buildDynamicComplaintsQuery(activeTopics, complaintsSince);

        const [debatesRaw, complaintsRaw] = await Promise.all([
          deps.searchTweets({
            token,
            searchTerms: [debatesQuery],
            queryType: 'Top',
            maxItems: 20,
            timeoutSec: 45,
          }),
          deps.searchTweets({
            token,
            searchTerms: [complaintsQuery],
            queryType: 'Top',
            maxItems: 15,
            timeoutSec: 45,
          }),
        ]);

        const liveDebates = debatesRaw
          .filter((t) => !t.isRetweet)
          .sort((a, b) => rankScoreForTweet(b) - rankScoreForTweet(a))
          .slice(0, 8)
          .map(toCompactPostSummary);

        const buyerComplaints = complaintsRaw
          .filter((t) => !t.isRetweet && !t.isReply)
          .sort((a, b) => rankScoreForTweet(b) - rankScoreForTweet(a))
          .slice(0, 6)
          .map(toCompactPostSummary);

        const dateSeed = now.toISOString().slice(0, 10);
        const hookPack = selectDailyHookPack(dateSeed);
        const suggestedHooks = [
          hookPack.bigDebate[0],
          hookPack.bigContrarian[0],
          hookPack.bigBuyer[0],
        ].filter((h): h is ViralHook => Boolean(h));

        let geminiVariations:
          | Array<{ label: string; hookCode?: string; text: string; hookWordCount: number; charCount: number }>
          | undefined;

        if (use_gemini) {
          const geminiKey = deps.getGeminiApiKey();
          if (!geminiKey) {
            return toolError('use_gemini=true requested, but GEMINI_API_KEY is not configured.');
          }
          const prompt = `
Draft 3 timely X posts for ${profile.handle} riding live debates and buyer complaints.
Voice: ${profile.voiceFingerprint.styleSummary}
Live debates:
${liveDebates.map((d) => `- [${d.phoenixScore}] ${d.text.replace(/\s+/g, ' ').slice(0, 200)}`).join('\n') || '(none)'}
Buyer complaints:
${buyerComplaints.map((c) => `- ${c.text.replace(/\s+/g, ' ').slice(0, 200)}`).join('\n') || '(none)'}
Hooks:
${formatHooksForPrompt(suggestedHooks)}
Rules:
${HOST_WRITING_INSTRUCTIONS.map((r) => `- ${r}`).join('\n')}
Return STRICT JSON: { "variations": [ { "label": "...", "hookCode": "H28", "text": "..." } ] }
`.trim();
          geminiVariations = await generateOptionalGeminiVariations({
            geminiApiKey: geminiKey,
            geminiJson: deps.geminiJson,
            taskPrompt: prompt,
          });
        }

        const mdParts = [
          `## Live X Pulse · ${profile.handle}`,
          `- **Topics scanned:** ${activeTopics.length > 0 ? activeTopics.join(', ') : '(default niche queries)'} (last ${hours}h)`,
          '',
          formatProfileBriefMarkdown(profile, fromCache),
          '',
          `### Top Live Debates & Posts on X (${liveDebates.length})`,
          ...(liveDebates.length > 0
            ? liveDebates.map(
                (d, i) =>
                  `${i + 1}. [score ${d.phoenixScore} · ${d.bookmarks} bm · ${d.replies} rep] ${d.text.replace(/\s+/g, ' ').slice(0, 220)} (${d.url})`,
              )
            : ['- No high-engagement debate posts matched this window. Try broadening `topics` or `hours_back`.']),
          '',
          `### Real Buyer Frustrations (${buyerComplaints.length})`,
          ...(buyerComplaints.length > 0
            ? buyerComplaints.map(
                (c, i) => `${i + 1}. "${c.text.replace(/\s+/g, ' ').slice(0, 200)}" (${c.url})`,
              )
            : ['- No matching complaints in this window.']),
          '',
          '### Rotated Hooks for Today\'s 3 Angles',
          formatHookList(suggestedHooks),
        ];

        if (geminiVariations && geminiVariations.length > 0) {
          mdParts.push('', '### Pre-Drafted Timely Variations (Gemini)');
          geminiVariations.forEach((v, i) => {
            mdParts.push(
              `**Option ${i + 1} · ${v.label}${v.hookCode ? ` [${v.hookCode}]` : ''}** (${v.hookWordCount}w hook · ${v.charCount}/280c)\n\`\`\`\n${v.text}\n\`\`\``,
            );
          });
        } else {
          mdParts.push(
            '',
            '*Next step for assistant:* Draft 3 timely posts directly in chat for this handle — (1) Debate Ride, (2) Contrarian Take, (3) Buyer-Words Post — following the voice fingerprint and hooks above.',
          );
        }

        return toolSuccess(mdParts.join('\n'), {
          handle: profile.handle,
          topicsScanned: activeTopics,
          debatesQuery,
          complaintsQuery,
          liveDebates,
          buyerComplaints,
          suggestedHooks,
          voiceFingerprint: profile.voiceFingerprint,
          ...(geminiVariations ? { variations: geminiVariations } : {}),
        });
      } catch (err) {
        return toolError(err instanceof Error ? err.message : String(err));
      }
    },
  );

  // =========================================================================
  // 4. x_reply_to_post — Fetch shared post & prep 3 high-signal reply/quote angles
  // =========================================================================
  server.registerTool(
    'x_reply_to_post',
    {
      title: 'Draft Reply or Quote-Post for a Shared X Post',
      description:
        'Reads an X post from its URL (fetched live via Apify tweetIDs) or pasted text, decides whether to Reply (10x) or Quote-Post (10x), and prepares 3 high-signal angles (Number/Real Example, Sharp Counterpoint, 3-Word Question) tuned to your handle voice.',
      inputSchema: {
        handle: z.string().min(1).describe('Your X handle replying/quoting'),
        post_url: z.string().optional().describe('X post URL or numeric tweet ID (e.g. "https://x.com/user/status/123...")'),
        post_text: z.string().optional().describe('Optional raw post text if URL is unavailable or user pasted text directly'),
        author_handle: z.string().optional().describe('Optional author handle when passing raw post_text without URL'),
        use_gemini: z.boolean().optional().describe('Optional: also generate 3 server-side reply drafts using full reply rules, Author Profile, and GBrain Memory'),
        presets: z.array(z.string()).max(8).optional().describe('Optional Regenerate Config steering presets (e.g. shorter_punchier, more_optimistic, casual_human)'),
        custom_note: z.string().optional().describe('Optional top-priority custom steering note (overrides lower rules and is saved to learning)'),
      },
    },
    async ({ handle, post_url, post_text, author_handle, use_gemini, presets, custom_note }) => {
      try {
        if (!post_url?.trim() && !post_text?.trim()) {
          return toolError('Provide either post_url or post_text.');
        }

        const { profile, fromCache } = await loadAccountProfile(handle);
        let targetTweet: XTweet | null = null;
        let fetchedViaApify = false;

        if (post_url?.trim()) {
          const tweetId = extractTweetId(post_url);
          if (!tweetId) {
            return toolError(
              `Could not extract a numeric tweet ID from "${post_url}". Paste a full x.com/.../status/<id> URL or pass post_text directly.`,
            );
          }
          const token = requireApifyToken();
          const fetched = await deps.fetchTweetsByIds({ token, tweetIds: [tweetId], timeoutSec: 45 });
          targetTweet = fetched[0] ?? null;
          fetchedViaApify = Boolean(targetTweet);
          if (!targetTweet && !post_text?.trim()) {
            return toolError(
              `Tweet ${tweetId} was not returned by Apify (it may be deleted or protected). Paste the post_text directly to draft a reply.`,
            );
          }
        }

        if (!targetTweet) {
          const cleanAuthor = author_handle ? cleanXHandle(author_handle) : 'author';
          targetTweet = {
            id: extractTweetId(post_url ?? '') ?? 'manual',
            url: post_url?.trim() || '',
            text: post_text!.trim(),
            createdAt: '',
            createdAtMs: 0,
            authorHandle: cleanAuthor || 'author',
            authorName: cleanAuthor || 'author',
            authorFollowers: 0,
            likes: 0,
            replies: 0,
            reposts: 0,
            quotes: 0,
            bookmarks: 0,
            views: 0,
            isReply: false,
            isRetweet: false,
            isQuote: false,
            quotedText: null,
            quotedAuthor: null,
          };
        }

        const classification = classifyReplyAction(targetTweet);
        const replyFrameworks = [
          {
            slot: '1. 3-Word-Answer Curiosity Question (Highest Reply-Back)',
            rule: `Ask one genuine, peer-to-peer question @${targetTweet.authorHandle} wants to answer in seconds (never condescending, never "Thoughts?" or "Agree?").`,
          },
          {
            slot: '2. Constructive Builder Addition',
            rule: 'Share a helpful technical detail, workflow lesson, or positive angle that adds to their point without sycophancy or trashing their build.',
          },
          {
            slot: '3. Forward-Looking Take / Trade-off',
            rule: 'Offer an energized founder observation ("this gets even better when X" / constructive trade-off) that invites discussion rather than snark.',
          },
        ];

        const storeAccount = deps.store?.getAccountByHandle(cleanXHandle(handle)) ?? null;
        const customPromptCfg = deps.store?.getCustomPromptConfig() ?? null;
        const authorPerson = deps.store?.getPerson(targetTweet.authorHandle) ?? null;
        const cachedPeers = deps.store?.getThreadPeerReplies(targetTweet.id, 24) ?? null;
        const steering = hasRegenerationSteering({ presets, customNote: custom_note })
          ? { presets: presets ?? [], customNote: custom_note?.trim() || undefined }
          : null;

        let gbrainMemoryText = '';
        if (deps.store && process.env.GBRAIN_ENABLED !== '0') {
          const gq = await queryGbrainMemory(
            `${targetTweet.authorHandle} ${targetTweet.text.slice(0, 140)}`,
            { limit: 3 },
          ).catch(() => ({ ok: false, hits: [] }));
          if (gq.ok && gq.hits.length > 0) {
            gbrainMemoryText = formatGbrainMemoryPromptBlock(gq.hits);
          }
        }

        let geminiVariations:
          | Array<{ label: string; hookCode?: string; text: string; hookWordCount: number; charCount: number }>
          | undefined;

        if (use_gemini) {
          const geminiKey = deps.getGeminiApiKey();
          if (!geminiKey && !process.env.OPENROUTER_API_KEY?.trim()) {
            return toolError('use_gemini=true requested, but GEMINI_API_KEY is not configured.');
          }
          if (deps.store && storeAccount) {
            const opts = await generateThreeReplyOptions({
              tweet: targetTweet,
              account: storeAccount,
              topic: targetTweet.authorHandle,
              person: authorPerson,
              threadPeerReplies: cachedPeers,
              store: deps.store,
              steering,
              geminiApiKey: geminiKey,
              geminiJson: deps.geminiJson,
            });
            if (steering) {
              deps.store.recordRegenerationSteer({
                socialAccountId: storeAccount.id,
                surface: 'reply',
                targetId: targetTweet.id,
                presets: steering.presets,
                customNote: steering.customNote,
                targetSnippet: `@${targetTweet.authorHandle}: ${targetTweet.text}`,
              });
            }
            geminiVariations = opts.map((o) => ({
              label: `${o.style}${typeof o.groxScore === 'number' ? ` (Grox ${o.groxScore}/3)` : ''}`,
              text: o.text,
              hookWordCount: countFirstLineWords(o.text),
              charCount: o.charCount,
            }));
          } else {
            const prompt = `
Draft 3 distinct ${classification.recommendedAction === 'quote' ? 'QUOTE-POST' : 'REPLY'} options (<175 chars each) for ${profile.handle} responding to @${targetTweet.authorHandle}.
Account voice: ${profile.voiceFingerprint.styleSummary}
Target post:
"${targetTweet.text}"${targetTweet.quotedText ? `\nQuoted: "${targetTweet.quotedText}"` : ''}
Frameworks:
${replyFrameworks.map((f) => `- ${f.slot}: ${f.rule}`).join('\n')}
Rules:
${HOST_WRITING_INSTRUCTIONS.map((r) => `- ${r}`).join('\n')}
Return STRICT JSON: { "variations": [ { "label": "Number / Example", "text": "..." } ] }
`.trim();
            geminiVariations = await generateOptionalGeminiVariations({
              geminiApiKey: geminiKey,
              geminiJson: deps.geminiJson,
              taskPrompt: prompt,
            });
          }
        }

        const mdParts = [
          `## Reply / Quote Studio · ${profile.handle} → @${targetTweet.authorHandle}`,
          `- **Recommended Action:** **${classification.recommendedAction === 'quote' ? 'QUOTE-POST (10x)' : 'REPLY (10x)'}** — ${classification.reason}`,
          `- **Target Post${fetchedViaApify ? ' (live fetched)' : ''}:** ${targetTweet.url || '(pasted text)'}`,
          `> ${targetTweet.text.replace(/\n/g, '\n> ')}`,
          ...(targetTweet.quotedText
            ? [`> *(Quoting @${targetTweet.quotedAuthor ?? 'unknown'}: ${targetTweet.quotedText})*`]
            : []),
          ...(customPromptCfg?.replyExtraRules
            ? ['', `### Active Dynamic Reply Rules (max ${customPromptCfg.maxReplyChars} chars)`, customPromptCfg.replyExtraRules]
            : []),
          ...(authorPerson && (authorPerson.bio || authorPerson.linkIntel || authorPerson.pinnedPostText)
            ? [
                '',
                `### Author Profile Intel (@${authorPerson.handle})`,
                ...(authorPerson.bio ? [`- **Bio:** ${authorPerson.bio}`] : []),
                ...(authorPerson.linkIntel
                  ? [`- **Link [${authorPerson.linkIntel.relationshipLabel}]:** ${authorPerson.linkIntel.finalUrl} — ${authorPerson.linkIntel.summary}`]
                  : []),
                ...(authorPerson.pinnedPostText ? [`- **Pinned Post:** "${authorPerson.pinnedPostText.slice(0, 220)}"`] : []),
              ]
            : []),
          ...(gbrainMemoryText ? ['', '### GBrain Social Knowledge Graph Memory', gbrainMemoryText] : []),
          ...(steering
            ? [
                '',
                '### Priority User Steering',
                ...(steering.presets?.length ? [`- **Presets:** ${steering.presets.join(', ')}`] : []),
                ...(steering.customNote ? [`- **Custom Note:** ${steering.customNote}`] : []),
              ]
            : []),
          '',
          formatProfileBriefMarkdown(profile, fromCache),
          '',
          '### 3 High-Signal Reply Frameworks',
          ...replyFrameworks.map((f) => `- **${f.slot}:** ${f.rule}`),
        ];

        if (geminiVariations && geminiVariations.length > 0) {
          mdParts.push('', '### Pre-Drafted Options (Full Reply Engine + Rules + GBrain)');
          geminiVariations.forEach((v, i) => {
            mdParts.push(`**${i + 1}. ${v.label}** (${v.charCount}c)\n\`\`\`\n${v.text}\n\`\`\``);
          });
        } else {
          mdParts.push(
            '',
            `*Next step for assistant:* Write 3 crisp options (<= ${customPromptCfg?.maxReplyChars ?? 165} chars each) following the Active Dynamic Reply Rules, Author Profile Intel, and GBrain Memory above.`,
          );
        }

        return toolSuccess(mdParts.join('\n'), {
          handle: profile.handle,
          recommendedAction: classification.recommendedAction,
          actionReason: classification.reason,
          fetchedViaApify,
          targetPost: toCompactPostSummary(targetTweet),
          voiceFingerprint: profile.voiceFingerprint,
          replyExtraRules: customPromptCfg?.replyExtraRules ?? null,
          maxReplyChars: customPromptCfg?.maxReplyChars ?? 165,
          authorProfile: authorPerson,
          gbrainMemory: gbrainMemoryText || null,
          replyFrameworks,
          ...(geminiVariations ? { variations: geminiVariations } : {}),
        });
      } catch (err) {
        return toolError(err instanceof Error ? err.message : String(err));
      }
    },
  );

  // =========================================================================
  // 5. x_reply_radar — Scan ~10 target accounts in ONE Apify call
  // =========================================================================
  server.registerTool(
    'x_reply_radar',
    {
      title: 'Scan Target Accounts for Fresh Reply Opportunities',
      description:
        'Scans up to 15 target X accounts in ONE Apify call (defaulting to the configured 10-account watchlist if omitted), strips RTs/replies/bare-links/"gm" noise, and ranks fresh posts to reply to within the golden 15-60 minute window.',
      inputSchema: {
        handles: z
          .array(z.string().min(1))
          .min(1)
          .max(15)
          .optional()
          .describe('Up to 15 target X handles (e.g. ["jessepollak", "xStocksFi"]). Defaults to configured watchlist.'),
        lookback_minutes: z
          .number()
          .int()
          .min(15)
          .max(1440)
          .optional()
          .describe('Minutes back to scan (default 180 = 3 hours; use 30-60 for live sniping)'),
        max_results: z.number().int().min(1).max(20).optional().describe('Max ranked opportunities to return (default 10)'),
      },
    },
    async ({ handles, lookback_minutes, max_results }) => {
      try {
        const token = requireApifyToken();
        const rawList = handles && handles.length > 0 ? handles : [...DEFAULT_REPLY_LIST_HANDLES];
        const cleanHandles = Array.from(new Set(rawList.map(requireValidHandle)));
        const lookbackMins = lookback_minutes ?? 180;
        const limit = max_results ?? 10;
        const now = deps.now();
        const sinceDate = new Date(now.getTime() - lookbackMins * 60_000);

        const query = buildReplyRadarQuery(cleanHandles, sinceDate);
        const raw = await deps.searchTweets({
          token,
          searchTerms: [query],
          queryType: 'Latest',
          maxItems: Math.min(40, limit * 3),
          timeoutSec: 45,
        });

        const qualifying = filterQualifyingRadarTweets(raw, {
          allowedHandles: cleanHandles,
          sinceMs: sinceDate.getTime(),
        })
          .slice(0, limit)
          .map((t) => {
            const ageMins = t.createdAtMs > 0 ? Math.max(1, Math.round((now.getTime() - t.createdAtMs) / 60_000)) : null;
            const action = classifyReplyAction(t);
            return {
              ...toCompactPostSummary(t),
              authorHandle: `@${t.authorHandle}`,
              authorFollowers: t.authorFollowers,
              ageMinutes: ageMins,
              recommendedAction: action.recommendedAction,
            };
          });

        const mdLines = [
          `## Reply Radar (${cleanHandles.length} accounts · last ${lookbackMins}m)`,
          `Scanned ${raw.length} raw items → **${qualifying.length} qualifying reply/quote opportunities**:`,
          '',
          ...(qualifying.length > 0
            ? qualifying.map(
                (q, idx) =>
                  `${idx + 1}. **${q.authorHandle}** (${q.ageMinutes !== null ? `${q.ageMinutes}m ago` : 'recent'} · ${q.recommendedAction.toUpperCase()} 10x · score ${q.phoenixScore})\n   > ${q.text.replace(/\s+/g, ' ').slice(0, 220)}\n   ${q.url}`,
              )
            : ['No qualifying original posts found in this window. Try increasing `lookback_minutes` (e.g. `360`).']),
        ];

        return toolSuccess(mdLines.join('\n'), {
          scannedHandles: cleanHandles.map((h) => `@${h}`),
          lookbackMinutes: lookbackMins,
          rawCount: raw.length,
          opportunities: qualifying,
        });
      } catch (err) {
        return toolError(err instanceof Error ? err.message : String(err));
      }
    },
  );

  // =========================================================================
  // 6. x_audit_draft — Instant <1ms x-humanizer V3 + Phoenix pre-publish audit
  // =========================================================================
  server.registerTool(
    'x_audit_draft',
    {
      title: 'Audit X Draft Before Posting (<1ms)',
      description:
        'Runs an instant deterministic pre-publish check against x-humanizer V3 and X Phoenix ranking rules: exact 280-char count (emoji=2c), first-line word count (<12w), link-in-body blocker, em-dash cap, banned AI frames, and 2026 AI-vocab density. Zero API calls.',
      inputSchema: {
        text: z.string().min(1).describe('The exact tweet text to audit before posting'),
        account_tier: z.enum(['standard', 'premium']).optional().describe('Account character limit tier (default: standard = 280 chars)'),
      },
    },
    async ({ text, account_tier }) => {
      const tier: XAccountTier = account_tier ?? 'standard';
      const result = auditXDraft(text, tier);
      const mdLines = [
        `## X Draft Audit: **${result.status}**`,
        `- **Length:** ${result.charCount}/${result.charLimit} chars (${tier}) · **First line:** ${result.firstLineWordCount} words · **AI tells:** ${result.aiTellCount}`,
        `- **Blockers (${result.blockers.length}):** ${result.blockers.length > 0 ? '\n' + result.blockers.map((b) => `  - ❌ ${b}`).join('\n') : 'None'}`,
        `- **Warnings (${result.warnings.length}):** ${result.warnings.length > 0 ? '\n' + result.warnings.map((w) => `  - ⚠️ ${w}`).join('\n') : 'None'}`,
      ];
      return toolSuccess(mdLines.join('\n'), result as unknown as Record<string, unknown>);
    },
  );

  // =========================================================================
  // 7. x_repackage_winners — Tobi Step 05 on demand (bookmarks/replies/quotes)
  // =========================================================================
  server.registerTool(
    'x_repackage_winners',
    {
      title: 'Find & Repackage Your Top Performing X Posts',
      description:
        'Ranks your recent posts by X Phoenix weights (bookmarks*15 + replies*10 + quotes*10 + reposts*2 + likes — not vanity likes) and pairs your #1 proven idea with 3 fresh rotated viral hook templates to repackage it next week (Tobi Step 05).',
      inputSchema: {
        handle: z.string().min(1).describe('Your X handle'),
        days: z.number().int().min(7).max(90).optional().describe('Lookback days (default 21)'),
      },
    },
    async ({ handle, days }) => {
      try {
        const clean = requireValidHandle(handle);
        const lookbackDays = days ?? 21;
        const { profile } = await loadAccountProfile(clean, {
          limit: 20,
          lookbackDays,
          forceRefresh: true,
        });

        const dateSeed = deps.now().toISOString().slice(0, 10);
        const sundayHooks = selectSundayHookPack(dateSeed);
        const top3 = profile.topPerformingPosts.slice(0, 3);
        const winner = top3[0] ?? null;

        const mdLines = [
          `## Winner Repackager · ${profile.handle} (Last ${lookbackDays} days)`,
          'Ranked by `bookmarks*15 + replies*10 + quotes*10 + reposts*2 + likes`:',
          '',
          ...(top3.length > 0
            ? top3.map(
                (p, i) =>
                  `${i + 1}. **Score ${p.phoenixScore}** (${p.bookmarks} bm · ${p.replies} rep · ${p.quotes} qt · ${p.views} views)\n   > ${p.text.replace(/\s+/g, ' ').slice(0, 220)}\n   ${p.url}`,
              )
            : ['No original posts found in this window.']),
          '',
          '### Fresh Repackage Hooks for Your #1 Winner',
          formatHookList(sundayHooks.repackage.slice(0, 3)),
          '',
          '### Optional Weekly Free Giveaway Hooks (Tobi Step 03)',
          formatHookList(sundayHooks.giveaway),
          '',
          '*Next step for assistant:* Repackage Winner #1 into 3 fresh next-week posts using the 3 hooks above (new first line <12w, different format: short take, mini-list, and 3-word question).',
        ];

        return toolSuccess(mdLines.join('\n'), {
          handle: profile.handle,
          lookbackDays,
          topWinners: top3,
          primaryWinner: winner,
          repackageHooks: sundayHooks.repackage.slice(0, 3),
          giveawayHooks: sundayHooks.giveaway,
          voiceFingerprint: profile.voiceFingerprint,
        });
      } catch (err) {
        return toolError(err instanceof Error ? err.message : String(err));
      }
    },
  );

  // =========================================================================
  // 8. x_discover_watchlist — Find 10 high-leverage niche accounts to reply to
  // =========================================================================
  server.registerTool(
    'x_discover_watchlist',
    {
      title: 'Discover High-Leverage Reply Watchlist Accounts',
      description:
        'Scans recent high-engagement posts in your account\'s niche (or custom topics) and recommends ~10 active accounts (preferring 2k-150k follower sweet-spot accounts that actually reply back) to plug into x_reply_radar.',
      inputSchema: {
        handle: z.string().optional().describe('Optional X handle to auto-infer niche topics & exclude self'),
        topics: z.array(z.string().min(2)).max(7).optional().describe('Optional custom niche keywords'),
        min_followers: z.number().int().min(100).optional().describe('Minimum follower filter (default 1500)'),
        max_followers: z.number().int().min(1000).optional().describe('Maximum follower filter (default 250000)'),
      },
    },
    async ({ handle, topics, min_followers, max_followers }) => {
      try {
        const token = requireApifyToken();
        const now = deps.now();
        const sinceDate = new Date(now.getTime() - 10 * 86_400_000);
        let excludeLower = '';
        let activeTopics = topics ?? [];

        if (handle?.trim()) {
          const { profile } = await loadAccountProfile(handle);
          excludeLower = cleanXHandle(profile.handle).toLowerCase();
          if (activeTopics.length === 0) {
            activeTopics = profile.inferredTopics.slice(0, 6);
          }
        }

        const query = buildWatchlistDiscoveryQuery(activeTopics, sinceDate);
        const raw = await deps.searchTweets({
          token,
          searchTerms: [query],
          queryType: 'Top',
          maxItems: 40,
          timeoutSec: 45,
        });

        const minF = min_followers ?? 1_500;
        const maxF = max_followers ?? 250_000;

        const byAuthor = new Map<
          string,
          {
            handle: string;
            name: string;
            followers: number;
            postCount: number;
            totalPhoenixScore: number;
            samplePostUrl: string;
            sampleText: string;
          }
        >();

        for (const t of raw) {
          if (t.isRetweet || t.isReply) continue;
          const lower = t.authorHandle.toLowerCase();
          if (lower === excludeLower) continue;
          if (t.authorFollowers > 0 && (t.authorFollowers < minF || t.authorFollowers > maxF)) {
            continue;
          }
          const score = rankScoreForTweet(t);
          const existing = byAuthor.get(lower);
          if (!existing) {
            byAuthor.set(lower, {
              handle: `@${t.authorHandle}`,
              name: t.authorName,
              followers: t.authorFollowers,
              postCount: 1,
              totalPhoenixScore: score,
              samplePostUrl: t.url,
              sampleText: t.text.replace(/\s+/g, ' ').slice(0, 160),
            });
          } else {
            existing.postCount += 1;
            existing.totalPhoenixScore += score;
            if (score > existing.totalPhoenixScore / existing.postCount) {
              existing.samplePostUrl = t.url;
              existing.sampleText = t.text.replace(/\s+/g, ' ').slice(0, 160);
            }
          }
        }

        const recommended = Array.from(byAuthor.values())
          .sort((a, b) => b.totalPhoenixScore - a.totalPhoenixScore)
          .slice(0, 10);

        const mdLines = [
          `## Recommended Reply Watchlist (${recommended.length} accounts)`,
          `- **Topics:** ${activeTopics.length > 0 ? activeTopics.join(', ') : '(default niche)'} · **Follower band:** ${minF.toLocaleString()}–${maxF.toLocaleString()}`,
          '',
          ...(recommended.length > 0
            ? recommended.map(
                (a, i) =>
                  `${i + 1}. **${a.handle}** (${a.followers.toLocaleString()} followers · score ${a.totalPhoenixScore}) — "${a.sampleText}" (${a.samplePostUrl})`,
              )
            : ['No accounts matched that follower band. Try widening `min_followers`/`max_followers` or custom `topics`.']),
        ];

        return toolSuccess(mdLines.join('\n'), {
          topicsScanned: activeTopics,
          query,
          recommendedAccounts: recommended,
          handlesArray: recommended.map((a) => a.handle.replace(/^@/, '')),
        });
      } catch (err) {
        return toolError(err instanceof Error ? err.message : String(err));
      }
    },
  );

  registerSocialSystemTools(server, {
    store: deps.store,
    vectorStore: deps.vectorStore,
    provider: deps.provider,
    getPostizClient: deps.getPostizClient,
    getTelegramBot: deps.getTelegramBot,
    getScheduler: deps.getScheduler,
    getGeminiApiKey: deps.getGeminiApiKey,
    geminiJson: deps.geminiJson,
    now: deps.now,
  });

  return server;
}
