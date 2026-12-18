import { GEMINI_MODEL, getDailySlots, getMinRelevanceScore } from './config.js';
import { rankScoreForTweet, type XTweet } from './apify.js';
import { formatHooksForPrompt, selectDailyHookPack, selectSundayHookPack } from './hooks.js';
import { callVertexGeminiJson, resolveVertexConfig } from './system/vertex.js';

export type ReplyActionMode = 'reply' | 'quote';
export type TargetXAccount = '@SamyWalters' | '@setova_xyz';

export interface DraftVariant {
  label: string;
  text: string;
  hookCode?: string;
  hookWordCount?: number;
}

export interface ReplyDraftSet {
  shouldReply: boolean;
  relevanceScore: number;
  skipReason: string | null;
  recommendedAction: ReplyActionMode;
  whyReply: string;
  recommendedAccount: TargetXAccount;
  drafts: [DraftVariant, DraftVariant, DraftVariant];
}

export interface ScheduledPostSlot {
  slotLabel: string;
  account: TargetXAccount;
  angle: string;
  hookCode?: string;
  hookWordCount: number;
  text: string;
}

export interface DailyPlaybookResult {
  debates: Array<{
    topic: string;
    winningSide: string;
    sourceHandles: string[];
    setovaAngle: string;
  }>;
  complaints: Array<{
    handle: string;
    quote: string;
    url: string;
  }>;
  bigPost: {
    slotLabel: string;
    account: TargetXAccount;
    selfReplyReminder: string;
    variations: [DraftVariant, DraftVariant, DraftVariant];
  };
  lightSlots: ScheduledPostSlot[];
}

export interface SundayReviewResult {
  topOwnPosts: Array<{
    handle: string;
    url: string;
    statsLine: string;
    whyItWorked: string;
  }>;
  repackagedWinner: {
    sourceUrl: string | null;
    coreIdea: string;
    variations: [DraftVariant, DraftVariant, DraftVariant];
  };
  swipeFile: Array<{
    handle: string;
    url: string;
    whyItBlewUp: string;
  }>;
  weeklyGiveaway: {
    assetTitle: string;
    whatToGiveAway: string;
    oneAskCta: string;
    hookCode?: string;
    draftPost: string;
  };
}

export const ANTI_AI_VOICE_RULES = `
STRICT WRITING & VOICE RULES (Sam Shariat / Setova):
- Sound like a sharp, normal human software engineer / founder typing on X, NOT a marketer or AI.
- Write so a 12-year-old understands it (many X readers read in their second language). Short sentences, white space, zero heavy crypto jargon unless the original tweet uses it.
- ZERO em dashes (—) or en dashes (–). Use periods or commas instead.
- NEVER use "It's not X, it's Y" or "Not X, Y" contrast frames.
- NEVER use AI clichés: unlock, game-changer, seamless, seamlessly, delve, elevate, streamline, reimagine, thrilled, excited to share, here's the thing, let's unpack, that changes today, massive unlock.
- NEVER use empty praise like "great post", "so true", "100% agree", "love this", or fire emojis.
- NEVER end with "Thoughts?" or "What do you think?" or "Agree?".
- When asking a question, make it answerable in 3 words or fewer (e.g. "BTC+ETH or AI stocks?", "Base or Solana?"), strictly ONE ask per post.
- ZERO hashtags, ZERO emojis, ZERO external URLs in main copy.
- Be 100% truthful about Setova: consumer non-custodial portfolio app where you buy multi-token Sets (crypto + tokenized stocks like BTC/ETH on Base and NVDAx/ANTx on Solana, minimum $0.20) in one tap straight into your own wallet, plus AutoBuy, limit orders, perps, AI risk checks, and Setova MCP (connect your wallet to ChatGPT, Claude, or Cursor to read live balances and stage crypto, tokenized stock, limit-order, and perp reviews; AI prepares the review and only your wallet signs). Never fabricate user counts, volume, or returns.
`.trim();

export function sanitizeDraftText(text: string): string {
  return text
    .replace(/\s*[—–]\s*/g, ', ')
    .replace(/,\s*,/g, ',')
    .replace(/\s+\./g, '.')
    .replace(/^["'`]+|["'`]+$/g, '')
    .trim();
}

export function countFirstLineWords(text: string): number {
  const firstLine = text.split('\n')[0] ?? text;
  return firstLine.trim().split(/\s+/).filter(Boolean).length;
}

export function parseGeminiApiKeys(raw: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of raw.split(',')) {
    const trimmed = part.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    out.push(trimmed);
  }
  return out;
}

export function geminiEndpointForKey(apiKey: string, model: string): string {
  const encodedModel = encodeURIComponent(model);
  const encodedKey = encodeURIComponent(apiKey);
  return `https://generativelanguage.googleapis.com/v1beta/models/${encodedModel}:generateContent?key=${encodedKey}`;
}

const GEMINI_FALLBACK_MODELS = ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-3.8-flash'];

export async function callOpenRouterJson<T>(params: {
  apiKey: string;
  model: string;
  prompt: string;
  fetchImpl?: typeof fetch;
}): Promise<T> {
  const fetchFn = params.fetchImpl ?? fetch;
  const res = await fetchFn('https://openrouter.ai/api/v1/chat/completions', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${params.apiKey.trim()}`,
      'Content-Type': 'application/json',
      'HTTP-Referer': 'https://setova.xyz',
      'X-Title': 'Setova Social Growth OS',
    },
    signal: AbortSignal.timeout(30_000),
    body: JSON.stringify({
      model: params.model,
      temperature: 0.7,
      response_format: { type: 'json_object' },
      messages: [
        { role: 'system', content: 'Return strict valid JSON only. No markdown fences.' },
        { role: 'user', content: params.prompt },
      ],
    }),
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`OpenRouter ${params.model} failed (${res.status}): ${errText.slice(0, 300)}`);
  }
  const data = (await res.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  const rawText = data.choices?.[0]?.message?.content ?? '';
  if (!rawText.trim()) throw new Error(`OpenRouter ${params.model} returned empty content`);
  const cleaned = rawText.trim().replace(/^```(?:json)?\s*|\s*```$/gi, '').trim();
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  const jsonSlice = start !== -1 && end > start ? cleaned.slice(start, end + 1) : cleaned;
  return JSON.parse(jsonSlice) as T;
}

/**
 * Dual-model router:
 * - For high-value final drafting (`role: 'draft'`), uses OpenRouter (`OPENROUTER_API_KEY` +
 *   `OPENROUTER_DRAFT_MODEL` / `X_GROWTH_DRAFT_MODEL`) when configured, or Gemini (`X_GROWTH_DRAFT_MODEL`
 *   falling back to `GEMINI_MODEL`).
 * - For cheap fast filtering (`role: 'filter'`), always prefers fast Gemini Flash-Lite.
 */
export async function callRoutedLlmJson<T>(params: {
  role: 'draft' | 'filter';
  prompt: string;
  geminiApiKey?: string;
  openRouterApiKey?: string;
  draftModel?: string;
  geminiJson?: typeof callGeminiJson;
  fetchImpl?: typeof fetch;
  onModelUsed?: (meta: { provider: string; model: string }) => void;
}): Promise<T> {
  // Respect explicit test mocks first
  if (params.geminiJson && params.geminiJson !== callGeminiJson) {
    params.onModelUsed?.({ provider: 'mock', model: params.draftModel?.trim() || 'mock-llm' });
    return params.geminiJson<T>(params.geminiApiKey ?? '', params.prompt);
  }

  const vertexCfg = resolveVertexConfig();
  const vertexPrimary = process.env.VERTEX_PRIMARY === '1';
  const orKey = (params.openRouterApiKey ?? process.env.OPENROUTER_API_KEY ?? '').trim();
  const draftModel = (
    params.draftModel ??
    process.env.OPENROUTER_DRAFT_MODEL ??
    process.env.X_GROWTH_DRAFT_MODEL ??
    ''
  ).trim();

  if (vertexCfg.enabled && process.env.VERTEX_LLM_DISABLED !== '1' && vertexPrimary) {
    const vModel = params.role === 'draft' ? vertexCfg.draftModel : vertexCfg.fastModel;
    try {
      const out = await callVertexGeminiJson<T>({
        prompt: params.prompt,
        config: vertexCfg,
        model: vModel,
        fetchImpl: params.fetchImpl,
      });
      params.onModelUsed?.({ provider: 'vertex', model: vModel });
      return out;
    } catch {
      // Fall back to OpenRouter / Gemini API key below
    }
  }

  if (params.role === 'draft' && orKey && draftModel && draftModel.includes('/')) {
    try {
      const out = await callOpenRouterJson<T>({
        apiKey: orKey,
        model: draftModel,
        prompt: params.prompt,
        fetchImpl: params.fetchImpl,
      });
      params.onModelUsed?.({ provider: 'openrouter', model: draftModel });
      return out;
    } catch {
      // Fall back to Vertex / Gemini below so drafting never hard-fails on OpenRouter hiccups
    }
  }

  if (vertexCfg.enabled && process.env.VERTEX_LLM_DISABLED !== '1' && !vertexPrimary) {
    const vModel = params.role === 'draft' ? vertexCfg.draftModel : vertexCfg.fastModel;
    try {
      const out = await callVertexGeminiJson<T>({
        prompt: params.prompt,
        config: vertexCfg,
        model: vModel,
        fetchImpl: params.fetchImpl,
      });
      params.onModelUsed?.({ provider: 'vertex', model: vModel });
      return out;
    } catch {
      // Fall back to Gemini API key below
    }
  }

  const gKey = (params.geminiApiKey ?? '').trim();
  if (!gKey) {
    throw new Error('No LLM API key configured (Vertex AI, GEMINI_API_KEY, or OPENROUTER_API_KEY).');
  }
  const fn = params.geminiJson ?? callGeminiJson;
  return fn<T>(gKey, params.prompt, (usedModel) => {
    params.onModelUsed?.({ provider: 'gemini', model: usedModel });
  });
}

export async function callGeminiJson<T>(
  apiKeyRaw: string,
  prompt: string,
  onModelUsed?: (model: string) => void,
): Promise<T> {
  const keys = parseGeminiApiKeys(apiKeyRaw);
  if (keys.length === 0) {
    throw new Error('No Gemini API keys configured');
  }

  const models = Array.from(new Set([GEMINI_MODEL, ...GEMINI_FALLBACK_MODELS]));
  let lastError = 'Unknown Gemini error';

  for (const model of models) {
    for (const apiKey of keys) {
      const endpoint = geminiEndpointForKey(apiKey, model);
      let res: Response;
      try {
        res = await fetch(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: AbortSignal.timeout(25_000),
          body: JSON.stringify({
            contents: [{ role: 'user', parts: [{ text: prompt }] }],
            generationConfig: {
              temperature: 0.7,
              responseMimeType: 'application/json',
            },
          }),
        });
      } catch (err) {
        lastError = `Gemini ${model} network/timeout error: ${err instanceof Error ? err.message : String(err)}`;
        continue;
      }

      if (!res.ok) {
        const errText = await res.text().catch(() => '');
        lastError = `Gemini ${model} failed (${res.status}): ${errText.slice(0, 300)}`;
        if (
          res.status === 401 ||
          res.status === 403 ||
          res.status === 404 ||
          res.status === 429 ||
          res.status >= 500
        ) {
          continue;
        }
        throw new Error(lastError);
      }

      const data = (await res.json()) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      };
      const rawText = data.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
      if (!rawText) {
        lastError = `Gemini ${model} returned empty response text`;
        continue;
      }
      const cleaned = rawText.replace(/^```json\s*/i, '').replace(/```$/i, '').trim();
      const parsed = JSON.parse(cleaned) as T;
      onModelUsed?.(model);
      return parsed;
    }
  }

  throw new Error(lastError);
}

export async function draftRepliesForTweet(
  apiKey: string,
  tweet: XTweet,
  minRelevanceScore = getMinRelevanceScore(),
): Promise<ReplyDraftSet> {
  const quotedSection = tweet.quotedText
    ? `\nQuoted tweet (by @${tweet.quotedAuthor ?? 'unknown'}):\n"${tweet.quotedText}"\n`
    : '';

  const prompt = `
You are helping Sam (@SamyWalters, founder of @setova_xyz) respond within 15 minutes to a new X post from his target reply list.

TARGET TWEET:
Author: @${tweet.authorHandle} (${tweet.authorName}, ${tweet.authorFollowers.toLocaleString()} followers)
Posted: ${tweet.createdAt}
Text:
"${tweet.text}"${quotedSection}

${ANTI_AI_VOICE_RULES}

TASK:
STEP 1 — STRICT RELEVANCE GATE (be ruthless; Sam only wants high-signal alerts):
Score this tweet 1–10 for how directly relevant it is to Setova (@setova_xyz) and Sam (@SamyWalters).
Set "shouldReply": true ONLY if relevanceScore >= ${minRelevanceScore} AND the tweet is directly about:
- Crypto wallets, self-custody UX, seed phrases, multi-chain/bridging friction, CEX lockups/fees/outages
- Tokenized stocks (xStocks, NVDAx, ANTx, pre-IPO stocks onchain), 24/7 vs 23/5 stock markets, weekend stock trading
- Crypto or stock portfolios, baskets, index funds, DCA/AutoBuy, limit orders / TP-SL, copy trading / trading signals
- Consumer trading/fintech apps on Base or Solana, AI finance/trading agents, Hyperliquid/perps risk management

Set "shouldReply": false (relevanceScore <= ${minRelevanceScore - 1}) for:
- Unrelated macro/geopolitics/news headlines without a clear wallet, portfolio, or trading UX angle
- Personal updates, jokes, sports, politics, vague hype/one-liners, bare links/media without context
- Random memecoin pumps, NFT drama, giveaways, low-level validator/consensus/RPC infra announcements

STEP 2 — DECIDE REPLY vs. SAME-DAY QUOTE-POST:
- Set "recommendedAction": "quote" ONLY if this tweet is a major product launch, new tokenized stock listing, big market milestone, or breaking market-structure shift worth quoting with Sam's own take (10x weight on X).
- Otherwise set "recommendedAction": "reply".

STEP 3 — If shouldReply is true, write 3 distinct, high-signal options (strictly under 175 characters each) using Tobi's rule ("a number, a concrete example, or a counterpoint — reads like a mini-post of its own, NEVER empty praise"):
1. "Number / Real Example": Concrete real-world builder observation with a specific number or workflow detail (e.g. 9-second multi-asset buy, $0.20 min, 24/7 vs 23/5, 5 apps vs 1 tap). Mention @setova_xyz ONLY if directly natural, never salesy.
2. "Sharp Counterpoint": Respectful, logical second-order take or edge case the original post didn't mention.
3. "3-Word-Answer Question": One concrete, genuine follow-up question that @${tweet.authorHandle} can answer fast.

If shouldReply is false, return empty strings for the 3 drafts and fill skipReason.

Return STRICT JSON matching:
{
  "shouldReply": true,
  "relevanceScore": 8,
  "skipReason": null,
  "recommendedAction": "reply",
  "whyReply": "One short line (<=12 words) explaining the exact Setova connection",
  "recommendedAccount": "@SamyWalters",
  "drafts": [
    { "label": "Number / Example", "text": "..." },
    { "label": "Counterpoint", "text": "..." },
    { "label": "Follow-up Question", "text": "..." }
  ]
}
`.trim();

  const parsed = await callGeminiJson<ReplyDraftSet>(apiKey, prompt);
  const score = Math.max(1, Math.min(10, Math.round(Number(parsed.relevanceScore) || 0)));
  const shouldReply = Boolean(parsed.shouldReply) && score >= minRelevanceScore;
  const makeVariant = (v: DraftVariant | undefined, fallbackLabel: string): DraftVariant => {
    const text = sanitizeDraftText(v?.text || '');
    return {
      label: sanitizeDraftText(v?.label || fallbackLabel),
      text,
      hookWordCount: countFirstLineWords(text),
    };
  };

  return {
    shouldReply,
    relevanceScore: score,
    skipReason: parsed.skipReason ? sanitizeDraftText(parsed.skipReason) : null,
    recommendedAction: parsed.recommendedAction === 'quote' ? 'quote' : 'reply',
    whyReply: sanitizeDraftText(parsed.whyReply || 'Relevant post from your reply list'),
    recommendedAccount:
      parsed.recommendedAccount === '@setova_xyz' ? '@setova_xyz' : '@SamyWalters',
    drafts: [
      makeVariant(parsed.drafts?.[0], 'Number / Example'),
      makeVariant(parsed.drafts?.[1], 'Counterpoint'),
      makeVariant(parsed.drafts?.[2], 'Follow-up Question'),
    ],
  };
}

function summarizeTweetForPrompt(t: XTweet): string {
  return `- @${t.authorHandle} (views=${t.views}, likes=${t.likes}, replies=${t.replies}, quotes=${t.quotes}, bookmarks=${t.bookmarks}) [${t.url}]: ${t.text.replace(/\s+/g, ' ').slice(0, 240)}`;
}

export async function draftDailyPlaybook(
  apiKey: string,
  debateTweets: XTweet[],
  complaintTweets: XTweet[],
  slots = getDailySlots(),
  dateSeed = new Date().toISOString().slice(0, 10),
): Promise<DailyPlaybookResult> {
  const debatesBlock =
    debateTweets.slice(0, 25).map(summarizeTweetForPrompt).join('\n') || '(none found)';
  const complaintsBlock =
    complaintTweets.slice(0, 20).map(summarizeTweetForPrompt).join('\n') || '(none found)';
  const bigSlot = slots[0] ?? '16:30 Big Post (Pre-US Open)';
  const lightSlotLabels = slots.slice(1, 4);
  const hookPack = selectDailyHookPack(dateSeed);

  const prompt = `
You are running Sam's combined @RuzTV + @tobiadonadon_ daily X growth engine for Setova (@setova_xyz) and founder Sam (@SamyWalters).

REAL TWEETS FROM THE LAST 24-36 HOURS (Debates / Launches):
${debatesBlock}

REAL BUYER COMPLAINTS FROM X:
${complaintsBlock}

${ANTI_AI_VOICE_RULES}

TODAY'S CURATED VIRAL HOOK TEMPLATES (rotated daily from the 50-hook swipe library; "*" = highest track record):
Pick ONE natural hook per draft, adapt the [brackets] to real facts (never force brackets literally, never fabricate numbers), and return its exact "hookCode" (e.g. "H12*"):

For Big Post Variation 1 (Debate / Launch):
${formatHooksForPrompt(hookPack.bigDebate)}

For Big Post Variation 2 (Contrarian Operator Take):
${formatHooksForPrompt(hookPack.bigContrarian)}

For Big Post Variation 3 (Buyer Words / Proof):
${formatHooksForPrompt(hookPack.bigBuyer)}

For Light / Follow-up Slots:
${formatHooksForPrompt(hookPack.lightSlots)}

TOBI'S DAILY STRUCTURE RULES:
- Use the curated hook templates above to craft a scroll-stopping first line (<12 words, 12-year-old clarity, opens a loop, makes a concrete claim, or shows a real verified number).
- Every post has STRICTLY ONE ask at the end (preferably answerable in 3 words to earn 10x reply weight), OR zero forced asks if a pure punchline lands harder.
- Keep single tweets under 255 characters with generous line breaks for mobile readers.

TASK:
Using ONLY the real tweets above (never invent quotes, handles, or URLs):
1. Identify the top 3 active debates right now, which side is getting more engagement, and Setova's natural angle.
2. Pick up to 4 real verbatim buyer frustration quotes from the complaints list (exact short quote + exact handle + exact url).
3. For today's BIG POST slot ("${bigSlot}"), write 3 DIFFERENT ready-to-post variations Sam can review in Telegram and pick 1 from:
   - Variation 1: Rides Debate #1 or #2 using one of the Debate hooks above (hook <12 words)
   - Variation 2: Contrarian operator take using one of the Contrarian hooks above (hook <12 words)
   - Variation 3: Uses a real buyer complaint's exact everyday phrasing + one of the Buyer/Proof hooks above (hook <12 words)
   Plus a 1-line "+15 min self-reply" suggestion (mentioning browsing app.setova.xyz with no deposit needed).
4. Write 1 short light/feed post (under 180 chars, hook <10 words) for each of these remaining fixed daily slots: ${JSON.stringify(lightSlotLabels)}, picking a distinct Light Slot hook for each. Mix between @SamyWalters and @setova_xyz.

Return STRICT JSON matching:
{
  "debates": [
    { "topic": "...", "winningSide": "...", "sourceHandles": ["@h1"], "setovaAngle": "..." }
  ],
  "complaints": [
    { "handle": "@h", "quote": "...", "url": "https://x.com/..." }
  ],
  "bigPost": {
    "slotLabel": "${bigSlot}",
    "account": "@setova_xyz",
    "selfReplyReminder": "Short +15m self-reply text with https://app.setova.xyz",
    "variations": [
      { "label": "Debate Hook", "hookCode": "H28", "text": "..." },
      { "label": "Contrarian Logic", "hookCode": "H12*", "text": "..." },
      { "label": "Buyer Words", "hookCode": "H35", "text": "..." }
    ]
  },
  "lightSlots": [
    { "slotLabel": "${lightSlotLabels[0] ?? '19:30 Light'}", "account": "@SamyWalters", "angle": "...", "hookCode": "H24*", "text": "..." }
  ]
}
`.trim();

  const parsed = await callGeminiJson<DailyPlaybookResult>(apiKey, prompt);
  const cleanVar = (v: DraftVariant | undefined, fallbackLabel: string): DraftVariant => {
    const text = sanitizeDraftText(v?.text || '');
    const hookCode = v?.hookCode ? sanitizeDraftText(v.hookCode) : undefined;
    return {
      label: sanitizeDraftText(v?.label || fallbackLabel),
      text,
      ...(hookCode ? { hookCode } : {}),
      hookWordCount: countFirstLineWords(text),
    };
  };

  return {
    debates: (parsed.debates ?? []).slice(0, 3).map((d) => ({
      topic: sanitizeDraftText(d.topic),
      winningSide: sanitizeDraftText(d.winningSide),
      sourceHandles: Array.isArray(d.sourceHandles) ? d.sourceHandles.slice(0, 3) : [],
      setovaAngle: sanitizeDraftText(d.setovaAngle),
    })),
    complaints: (parsed.complaints ?? []).slice(0, 4).map((c) => ({
      handle: c.handle,
      quote: c.quote.trim(),
      url: c.url,
    })),
    bigPost: {
      slotLabel: sanitizeDraftText(parsed.bigPost?.slotLabel || bigSlot),
      account: parsed.bigPost?.account === '@SamyWalters' ? '@SamyWalters' : '@setova_xyz',
      selfReplyReminder: sanitizeDraftText(
        parsed.bigPost?.selfReplyReminder ||
          'Browse Setova (no deposit needed): https://app.setova.xyz',
      ),
      variations: [
        cleanVar(parsed.bigPost?.variations?.[0], 'Debate Hook'),
        cleanVar(parsed.bigPost?.variations?.[1], 'Contrarian Logic'),
        cleanVar(parsed.bigPost?.variations?.[2], 'Buyer Words'),
      ],
    },
    lightSlots: (parsed.lightSlots ?? []).slice(0, 3).map((s, idx) => {
      const text = sanitizeDraftText(s.text || '');
      const hookCode = s.hookCode ? sanitizeDraftText(s.hookCode) : undefined;
      return {
        slotLabel: sanitizeDraftText(s.slotLabel || lightSlotLabels[idx] || `Slot ${idx + 2}`),
        account: s.account === '@setova_xyz' ? '@setova_xyz' : '@SamyWalters',
        angle: sanitizeDraftText(s.angle || 'Light feed post'),
        ...(hookCode ? { hookCode } : {}),
        hookWordCount: countFirstLineWords(text),
        text,
      };
    }),
  };
}

export async function draftSundayReview(
  apiKey: string,
  ownTweets: XTweet[],
  swipeCandidates: XTweet[],
  dateSeed = new Date().toISOString().slice(0, 10),
): Promise<SundayReviewResult> {
  const rankedOwn = [...ownTweets]
    .sort((a, b) => rankScoreForTweet(b) - rankScoreForTweet(a))
    .slice(0, 10);
  const rankedSwipe = [...swipeCandidates]
    .sort((a, b) => rankScoreForTweet(b) - rankScoreForTweet(a))
    .slice(0, 15);
  const sundayHooks = selectSundayHookPack(dateSeed);

  const ownBlock =
    rankedOwn
      .map(
        (t, idx) =>
          `${idx + 1}. [score=${rankScoreForTweet(t)}] ${summarizeTweetForPrompt(t)}`,
      )
      .join('\n') || '(no own posts found in the last 7 days)';
  const swipeBlock =
    rankedSwipe.map(summarizeTweetForPrompt).join('\n') || '(none found)';

  const prompt = `
You are running Tobi's Sunday 20-Minute Winner Review (Step 05) for @setova_xyz and @SamyWalters.

SAM'S OWN POSTS FROM THE LAST 7 DAYS (pre-sorted by weighted score = bookmarks*15 + replies*10 + quotes*10 + reposts*2 + likes):
${ownBlock}

TOP VIRAL NICHE POSTS THIS WEEK (Swipe-File Candidates):
${swipeBlock}

${ANTI_AI_VOICE_RULES}

THIS WEEK'S CURATED VIRAL HOOKS (rotated from the 50-hook swipe library; "*" = highest track record):
For Repackaging #1 Winner (use 3 distinct hooks below and return each exact "hookCode"):
${formatHooksForPrompt(sundayHooks.repackage)}

For Weekly Free Giveaway Post (pick 1 hook below and return its exact "hookCode"):
${formatHooksForPrompt(sundayHooks.giveaway)}

TASK:
1. Summarize Sam's Top 3 own posts (if fewer than 3 exist, include only the real ones — never invent posts!) with exact URL, real stats, and 1 crisp sentence on why it worked.
2. Take the #1 own post (or if 0 own posts exist, take the #1 most Setova-aligned viral theme from the swipe file) and REPACKAGE that same core idea into 3 fresh next-week variations (each <255 chars, new <12-word first line using 3 distinct hooks from the Repackage list above, different formats: e.g. short take, mini-list, question/demo opener).
3. Pick the 5 best viral niche swipe-file posts from the candidate list (exact handle, exact URL, and 1 line explaining the hook/psychology that made it blow up).
4. Propose 1 concrete FREE GIVEAWAY asset for next week (PDF, prompt, MCP setup guide, AI trading skill, or live Set teardown — Tobi Step 03) using one of the Giveaway hooks above, with a single 3-word-answer CTA and a ready-to-post draft (<255 chars, no links in main tweet).

Return STRICT JSON matching:
{
  "topOwnPosts": [
    { "handle": "@setova_xyz", "url": "https://x.com/...", "statsLine": "56 views · 1 like · 0 bookmarks", "whyItWorked": "..." }
  ],
  "repackagedWinner": {
    "sourceUrl": "https://x.com/...",
    "coreIdea": "1 short line summarizing the winning idea",
    "variations": [
      { "label": "New Hook + Short Take", "hookCode": "H17*", "text": "..." },
      { "label": "Mini-List Format", "hookCode": "H33", "text": "..." },
      { "label": "3-Word Question Format", "hookCode": "H24*", "text": "..." }
    ]
  },
  "swipeFile": [
    { "handle": "@handle", "url": "https://x.com/...", "whyItBlewUp": "..." }
  ],
  "weeklyGiveaway": {
    "assetTitle": "...",
    "whatToGiveAway": "...",
    "oneAskCta": "...",
    "hookCode": "H36*",
    "draftPost": "..."
  }
}
`.trim();

  const parsed = await callGeminiJson<SundayReviewResult>(apiKey, prompt);
  const cleanVar = (v: DraftVariant | undefined, fallbackLabel: string): DraftVariant => {
    const text = sanitizeDraftText(v?.text || '');
    const hookCode = v?.hookCode ? sanitizeDraftText(v.hookCode) : undefined;
    return {
      label: sanitizeDraftText(v?.label || fallbackLabel),
      text,
      ...(hookCode ? { hookCode } : {}),
      hookWordCount: countFirstLineWords(text),
    };
  };

  return {
    topOwnPosts: (parsed.topOwnPosts ?? []).slice(0, 3).map((p) => ({
      handle: p.handle,
      url: p.url,
      statsLine: sanitizeDraftText(p.statsLine),
      whyItWorked: sanitizeDraftText(p.whyItWorked),
    })),
    repackagedWinner: {
      sourceUrl: parsed.repackagedWinner?.sourceUrl ?? rankedOwn[0]?.url ?? null,
      coreIdea: sanitizeDraftText(parsed.repackagedWinner?.coreIdea || 'Top performing angle'),
      variations: [
        cleanVar(parsed.repackagedWinner?.variations?.[0], 'New Hook + Short Take'),
        cleanVar(parsed.repackagedWinner?.variations?.[1], 'Mini-List Format'),
        cleanVar(parsed.repackagedWinner?.variations?.[2], '3-Word Question Format'),
      ],
    },
    swipeFile: (parsed.swipeFile ?? []).slice(0, 5).map((s) => ({
      handle: s.handle,
      url: s.url,
      whyItBlewUp: sanitizeDraftText(s.whyItBlewUp),
    })),
    weeklyGiveaway: {
      assetTitle: sanitizeDraftText(parsed.weeklyGiveaway?.assetTitle || 'Free Setova Resource'),
      whatToGiveAway: sanitizeDraftText(parsed.weeklyGiveaway?.whatToGiveAway || ''),
      oneAskCta: sanitizeDraftText(parsed.weeklyGiveaway?.oneAskCta || ''),
      ...(parsed.weeklyGiveaway?.hookCode
        ? { hookCode: sanitizeDraftText(parsed.weeklyGiveaway.hookCode) }
        : {}),
      draftPost: sanitizeDraftText(parsed.weeklyGiveaway?.draftPost || ''),
    },
  };
}
