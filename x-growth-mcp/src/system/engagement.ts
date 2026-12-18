import crypto from 'node:crypto';
import {
  buildDynamicDebatesQuery,
  buildReplyRadarQuery,
  cleanXHandle,
  rankScoreForTweet,
  stripUrlsForLengthCheck,
  type XTweet,
} from '../apify.js';
import { callGeminiJson, callRoutedLlmJson, sanitizeDraftText } from '../draft.js';
import { auditXDraft } from '../mcp/audit.js';
import {
  decideEngagementAction,
  fetchLinkedContext,
  type LinkedPageContext,
} from './context-reader.js';
import {
  DEFAULT_REPLY_MIX,
  normalizeReplyMix,
  type AccountType,
  type ConversationRecord,
  type ConversationTurnRecord,
  type GrowthStore,
  type InboundCategory,
  type InboundRelevanceClass,
  type PersonRecord,
  type RankingWeights,
  type ReplyMixConfig,
  type ReplyMode,
  type ReplyOption,
  type SocialAccountRecord,
  type SuggestionStyle,
  type ThreadPeerRepliesRecord,
} from './db.js';
import {
  fetchThreadPeerRepliesViaBrowser,
  resolveAuthenticatedBrowserSession,
} from './browser-harvester.js';
import {
  buildPeerRepliesPromptBlock,
  checkPeerReplyEcho,
} from './thread-context.js';
import {
  computeCrmPriorityBoost,
  DEFAULT_MAX_THREAD_TURNS,
  detectSuspectedBot,
  gradeReplyGroxStyle,
  isPersonOnCooldown,
  shouldContinueThread,
} from './crm.js';
import type { XDataProvider } from './provider.js';
import { buildVoiceCloningRagBlock, resolveVoiceStyleSettings } from './corpus.js';
import {
  formatGbrainMemoryPromptBlock,
  queryGbrainMemory,
} from './gbrain.js';
import {
  buildLearningPromptBlock,
  buildRegenerationSteeringPromptBlock,
  evaluateNegativeSkipPenalty,
  hasRegenerationSteering,
  type RegenerationSteeringInput,
} from './learning.js';
import {
  formatPlaybooksForPrompt,
  getActivePlaybooksForAccount,
  renderDynamicTemplate,
} from './playbooks.js';
import { analyzeReplyStyleCorpus } from './reply-patterns.js';

export const DEFAULT_OUTBOUND_TOPICS = [
  'AI agents',
  'MCP servers',
  'Base builders',
  'Solana builders',
  'DeFi UX',
  'smart wallets',
  'crypto consumer apps',
  'LLM tooling',
  'onchain infra',
  'stablecoins',
] as const;

const TOPIC_KEYWORDS: Array<{ topic: string; patterns: RegExp[] }> = [
  { topic: 'DeFi & yield', patterns: [/\b(defi|yield|lending|borrowing|apy|vault|aave|morpho|kamino|pendle)\b/i] },
  { topic: 'Portfolio & automation', patterns: [/\b(portfolio|rebalanc|basket|index|dca|auto.?buy|allocation)\b/i] },
  { topic: 'Tokenized stocks', patterns: [/\b(tokenized stock|xstocks|nvdax|antx|prestocks|24\/7|23\/5|onchain equity|onchain stock)\b/i] },
  { topic: 'Wallet & self-custody', patterns: [/\b(self.?custody|smart wallet|session key|seed phrase|wallet ux|non.?custodial|bridg)\b/i] },
  { topic: 'AI agents & MCP', patterns: [/\b(mcp|ai agent|chatgpt|claude|tool calling|autonomous|copilot)\b/i] },
  { topic: 'Market structure & perps', patterns: [/\b(hyperliquid|perps|limit order|slippage|stablecoin|usdc|market structure|orderbook)\b/i] },
  { topic: 'Builders & founders', patterns: [/\b(shipping|shipped|founder|builder|base|solana|onboarding|consumer crypto)\b/i] },
];

export interface ScoredCandidate {
  tweet: XTweet;
  totalScore: number; // 0..100
  topic: string;
  whyRelevant: string;
  breakdown: {
    topicRelevance: number;
    conversationPotential: number;
    freshness: number;
    audienceRelevance: number;
    engagementPotential: number;
  };
}

function clamp01(n: number): number {
  return Math.max(0, Math.min(1, n));
}

const NON_LATIN_SCRIPT_REGEX =
  /[\u0370-\u03FF\u0400-\u04FF\u0590-\u05FF\u0600-\u06FF\u0750-\u077F\u0900-\u097F\u0E00-\u0E7F\u3040-\u30FF\u3400-\u4DBF\u4E00-\u9FFF\uAC00-\uD7AF¿¡]/;
const TURKISH_CHAR_REGEX = /[ğĞşŞıİçÇöÖüÜ]/g;
const NON_ENGLISH_LATIN_STOPWORDS = new Set([
  'los', 'las', 'del', 'que', 'para', 'por', 'una', 'unos', 'unas', 'con', 'como', 'pero',
  'sobre', 'entre', 'porque', 'cuando', 'donde', 'quien', 'todos', 'esta', 'este', 'estos',
  'son', 'muy', 'mas', 'más', 'hay', 'ser', 'tiene', 'tienen', 'agentes', 'monederos',
  'nao', 'não', 'com', 'voce', 'você', 'muito', 'tudo', 'isso', 'mais', 'dos', 'das', 'nos', 'nas', 'pelos',
  'pour', 'avec', 'dans', 'une', 'des', 'les', 'sont', 'mais', 'chez', 'cette', 'nous', 'vous', 'sur', 'quels',
  'und', 'nicht', 'eine', 'der', 'die', 'das', 'mit', 'fur', 'für', 'auch', 'sind', 'wie', 'oder',
  'che', 'per', 'gli', 'della', 'nel', 'nella', 'sono', 'questo', 'questa',
  'bir', 'icin', 'için', 'ile', 'gibi', 'ama', 'daha', 'cok', 'çok', 'degil', 'değil', 'olan',
  'yang', 'dengan', 'untuk', 'dari', 'tidak', 'ini', 'itu', 'dan', 'atau', 'bisa',
]);
const ENGLISH_ANCHOR_WORDS = new Set([
  'the', 'and', 'for', 'with', 'this', 'that', 'you', 'are', 'is', 'was', 'will',
  'have', 'from', 'what', 'how', 'why', 'can', 'just', 'but', 'not', 'your',
  'they', 'about', 'into', 'our', 'more', 'when', 'here', 'there', 'only',
]);

/**
 * Checks whether a tweet matches the configured `allowedLanguages` (default `['en']`).
 * When English-only (`en`) is active, rejects non-Latin scripts and clear non-English Latin tweets
 * while preserving concise English crypto/builder posts & slang cleanly.
 */
export function matchesAllowedLanguages(text: string, allowedLanguages: string[] = ['en']): boolean {
  const normalized = allowedLanguages.map((l) => l.trim().toLowerCase()).filter(Boolean);
  if (normalized.length === 0 || normalized.includes('all') || normalized.includes('*')) {
    return true;
  }
  if (!normalized.includes('en')) {
    return true;
  }

  const stripped = stripUrlsForLengthCheck(text)
    .replace(/@[a-zA-Z0-9_]+/g, ' ')
    .replace(/[$#][a-zA-Z0-9_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!stripped) return true;

  if (NON_LATIN_SCRIPT_REGEX.test(stripped)) {
    return false;
  }

  const tokens = stripped
    .toLowerCase()
    .replace(/[^a-z\u00C0-\u024F\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 2);
  if (tokens.length === 0) return true;

  let enHits = 0;
  let foreignHits = 0;
  for (const t of tokens) {
    if (ENGLISH_ANCHOR_WORDS.has(t)) enHits += 1;
    if (NON_ENGLISH_LATIN_STOPWORDS.has(t)) foreignHits += 1;
  }

  const turkishChars = (stripped.match(TURKISH_CHAR_REGEX) ?? []).length;
  if (turkishChars >= 2 && enHits === 0) return false;
  if (foreignHits >= 2 && enHits === 0) return false;
  if (foreignHits >= 4 && foreignHits > enHits * 2) return false;

  return true;
}

export function buildSearchLanguageSuffix(allowedLanguages: string[] = ['en']): string {
  const clean = Array.from(
    new Set(allowedLanguages.map((l) => l.trim().toLowerCase()).filter(Boolean)),
  );
  if (clean.includes('all') || clean.includes('*')) return '';
  const codes = clean.filter((c) => /^[a-z]{2,3}$/.test(c));
  if (codes.length === 0) return ' lang:en';
  if (codes.length === 1) return ` lang:${codes[0]}`;
  return ` (${codes.map((c) => `lang:${c}`).join(' OR ')})`;
}

/**
 * Purges / marks as skipped any existing open outbound conversations (`new`, `saved`, `remind_later`)
 * whose text violates the currently configured `allowedLanguages` (e.g. stale Spanish posts queued before Phase 3.5).
 */
export function purgeNonAllowedLanguageConversations(store: GrowthStore): {
  checkedCount: number;
  purgedCount: number;
  purgedIds: string[];
} {
  const allowedLangs = store.getCustomPromptConfig().allowedLanguages ?? ['en'];
  const open = store.listConversations({
    conversationType: 'outbound',
    status: ['new', 'saved', 'remind_later'],
    limit: 500,
  });
  const purgedIds: string[] = [];
  for (const conv of open) {
    if (!matchesAllowedLanguages(conv.originalPostText, allowedLangs)) {
      store.updateConversationStatus(conv.id, 'skipped', {
        skipReasonCode: 'non_english',
        skipNote: `Filtered by allowedLanguages (${allowedLangs.join(',')})`,
      });
      purgedIds.push(conv.id);
    }
  }
  return {
    checkedCount: open.length,
    purgedCount: purgedIds.length,
    purgedIds,
  };
}

/**
 * Deterministic 5-signal candidate ranker matching Handoff §4:
 * Topic relevance (30%) + Conversation potential (25%) + Freshness (20%)
 * + Audience relevance (15%) + Engagement potential (10%).
 */
export function scoreOutboundCandidate(
  tweet: XTweet,
  account: SocialAccountRecord,
  weights: RankingWeights,
  nowMs = Date.now(),
  person?: PersonRecord | null,
): ScoredCandidate {
  const cleanText = stripUrlsForLengthCheck(tweet.text);
  const lower = cleanText.toLowerCase();

  // 1. Topic relevance (0..1)
  let matchedTopic = 'Crypto & DeFi';
  let topicHits = 0;
  for (const group of TOPIC_KEYWORDS) {
    if (group.patterns.some((p) => p.test(cleanText))) {
      if (topicHits === 0) matchedTopic = group.topic;
      topicHits += 1;
    }
  }
  const preferredWords = account.voiceProfile.preferredTopics
    .join(' ')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 4);
  const prefHits = preferredWords.filter((w) => lower.includes(w)).length;
  const topicRelevance = clamp01(topicHits * 0.4 + Math.min(0.4, prefHits * 0.08));

  // 2. Conversation potential (0..1) — questions, debates, non-broadcast length, active replies
  const hasQuestion = cleanText.includes('?');
  const isSubstantive = cleanText.length >= 70 && cleanText.length <= 600;
  const replyRatio = tweet.likes > 0 ? tweet.replies / tweet.likes : tweet.replies > 0 ? 0.5 : 0;
  const conversationPotential = clamp01(
    (hasQuestion ? 0.38 : 0.12) +
      (isSubstantive ? 0.28 : 0.08) +
      Math.min(0.34, replyRatio * 1.4),
  );

  // 3. Freshness (0..1) — golden window <2h = 1.0, decays smoothly over 48h
  const ageHours =
    tweet.createdAtMs > 0 ? Math.max(0, (nowMs - tweet.createdAtMs) / 3_600_000) : 12;
  const freshness =
    ageHours <= 1 ? 1 : ageHours <= 6 ? 0.85 : ageHours <= 24 ? 0.6 : ageHours <= 48 ? 0.35 : 0.15;

  // 4. Audience relevance (0..1) — sweet spot 1.5k..150k followers (actually replies back!)
  // plus bonus if on the account's curated watchlist
  const onWatchlist = account.watchlist.some(
    (h) => h.toLowerCase() === tweet.authorHandle.toLowerCase(),
  );
  const f = tweet.authorFollowers;
  let followerBandScore = 0.45;
  if (f >= 1_500 && f <= 150_000) followerBandScore = 0.85;
  else if (f > 150_000 && f <= 500_000) followerBandScore = 0.68;
  else if (f > 500_000) followerBandScore = 0.50;
  else if (f > 0 && f < 500) followerBandScore = 0.25;
  const audienceRelevance = clamp01(followerBandScore + (onWatchlist ? 0.15 : 0));

  // 5. Engagement potential (0..1) — Phoenix score log-normalized
  const phoenix = rankScoreForTweet(tweet);
  const engagementPotential = clamp01(Math.log10(phoenix + 1) / 3.5);

  const weightSum =
    weights.topicRelevance +
    weights.conversationPotential +
    weights.freshness +
    weights.audienceRelevance +
    weights.engagementPotential;
  const norm = weightSum > 0 ? weightSum : 1;

  const weighted =
    (topicRelevance * weights.topicRelevance +
      conversationPotential * weights.conversationPotential +
      freshness * weights.freshness +
      audienceRelevance * weights.audienceRelevance +
      engagementPotential * weights.engagementPotential) /
    norm;

  const crmBoost = computeCrmPriorityBoost(person);
  const baseScore = Math.round(weighted * 1000) / 10; // 0..100 with 1 decimal
  const totalScore = Math.min(100, Math.round((baseScore + crmBoost.bonusPoints) * 10) / 10);

  const reasons: string[] = [];
  if (crmBoost.reason) reasons.push(crmBoost.reason);
  if (onWatchlist) reasons.push('on watchlist');
  if (topicHits > 0) reasons.push(`matches ${matchedTopic}`);
  if (hasQuestion) reasons.push('direct question');
  if (ageHours <= 6) reasons.push(`fresh (${Math.max(1, Math.round(ageHours))}h old)`);
  if (f >= 1_500 && f <= 150_000) reasons.push('conversational audience size');

  return {
    tweet,
    totalScore,
    topic: matchedTopic,
    whyRelevant: reasons.length > 0 ? reasons.join(', ') : `Relevant ${matchedTopic} conversation`,
    breakdown: {
      topicRelevance: Math.round(topicRelevance * 100),
      conversationPotential: Math.round(conversationPotential * 100),
      freshness: Math.round(freshness * 100),
      audienceRelevance: Math.round(audienceRelevance * 100),
      engagementPotential: Math.round(engagementPotential * 100),
    },
  };
}

function isLowQualityOutboundNoise(tweet: XTweet, ownHandlesLower: Set<string>): boolean {
  if (tweet.isRetweet || tweet.isReply) return true;
  if (ownHandlesLower.has(tweet.authorHandle.toLowerCase())) return true;
  const clean = stripUrlsForLengthCheck(tweet.text);
  if (clean.length < 30) return true;
  if (/^(gm|gn|soon|lfg|wagmi|bullish|congrats)[.!?\s]*$/i.test(clean)) return true;
  if (/\b(giveaway|airdrop|drop your (?:wallet|address)|rt.{0,20}win|whitelist spot)\b/i.test(clean)) {
    return true;
  }
  return false;
}

export interface PostArgument {
  coreClaim: string;
  entities: string[];
  question: string | null;
  comparison: [string, string] | null;
  stance: 'question' | 'critique' | 'comparison' | 'shipping' | 'claim';
  anchorPhrase: string;
  contentTerms: string[];
}

export interface ReplySpecificityResult {
  ok: boolean;
  reasons: string[];
  overlapTerms: string[];
}

const GENERIC_REPLY_STOPWORDS = new Set([
  'about', 'actually', 'after', 'again', 'agree', 'almost', 'already', 'also', 'always', 'another',
  'around', 'because', 'before', 'being', 'between', 'build', 'builder', 'builders', 'building',
  'built', 'cannot', 'could', 'crypto', 'defi', 'does', 'doing', 'dont', 'even', 'every', 'everyone', 'except',
  'everything', 'feels', 'first', 'from', 'game', 'going', 'good', 'great', 'handling', 'have', 'here', 'historic',
  'into', 'just', 'keep', 'know', 'like', 'look', 'looking', 'make', 'makes', 'making', 'many', 'market',
  'markets', 'matter', 'matters', 'moment', 'more', 'most', 'much', 'need', 'needs', 'never', 'next', 'nice',
  'only', 'other', 'over', 'people', 'point', 'post', 'product', 'really', 'right', 'same', 'should',
  'since', 'some', 'someone', 'something', 'start', 'still', 'such', 'sure', 'take', 'team', 'teams',
  'than', 'that', 'their', 'them', 'then', 'there', 'these', 'they', 'thing', 'things', 'think',
  'this', 'those', 'though', 'through', 'time', 'today', 'true', 'under', 'until', 'user', 'users', 'very',
  'want', 'web3', 'well', 'what', 'when', 'where', 'which', 'while', 'will', 'with', 'without',
  'work', 'working', 'works', 'world', 'would', 'year', 'years', 'your', 'youre',
]);

const GENERIC_PASTE_ANYWHERE_PATTERNS: Array<{ reason: string; pattern: RegExp }> = [
  { reason: 'generic agreement opener', pattern: /^(great point|100% agree|couldn'?t agree more|this is so true|so true|spot on|well said|love this take|facts|this right here|great thread|totally agree)\b/i },
  { reason: 'paste-anywhere dashboard/bottleneck cliché', pattern: /\b(with more dashboards when the real bottleneck is trust|breaks first for your users today|clear signing previews and bounded permissions solve most|hiding chain plumbing while keeping every signing step|still feels unnecessarily manual)\b/i },
  { reason: 'AI essay cadence / stiff opener', pattern: /\b(solid point on|your callout on|what most teams underestimate|what most people miss|when real balances are involved|dead on arrival for serious capital)\b/i },
  { reason: 'stiff semicolon essay structure', pattern: /;\s+[a-z]/i },
  { reason: 'generic filler closer', pattern: /\b(thoughts\??|agree\??|what do you think\??|let'?s discuss|curious what others think)\s*$/i },
  { reason: 'generic praise without argument', pattern: /^(interesting perspective|solid breakdown|important reminder|great insight|love seeing this|super bullish on this)[.!?\s]*$/i },
  { reason: 'condescending "sounds great until" skeptic cliché', pattern: /\b(?:looks?|sounds?)\s+(?:great|cool|clean|nice|fun|impressive|awesome|solid)\s+(?:on paper|in theory|in pitch decks)?\s*(?:right up )?until\b/i },
  { reason: 'gratuitous put-down that kills author reply-back', pattern: /\b(redundant bloat|elaborate procrastination|overengineering a cron job|just another app launch|five cent jpeg|paid three dollars in gas|messy enough offchain)\b/i },
];

function stripMentionsAndUrls(text: string): string {
  return stripUrlsForLengthCheck(text)
    .replace(/(^|\s)@[a-zA-Z0-9_]{1,30}\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeTerm(raw: string): string {
  return raw.toLowerCase().replace(/^[^a-z0-9$]+|[^a-z0-9%]+$/g, '');
}

/**
 * Extracts the concrete argument, entities, question, or comparison from a post
 * so replies respond to what the author actually argued rather than a broad topic bucket.
 */
export function extractPostArgument(
  tweetText: string,
  parentPostText?: string | null,
): PostArgument {
  const cleaned = stripMentionsAndUrls(tweetText);
  const combined = [cleaned, parentPostText ? stripMentionsAndUrls(parentPostText) : '']
    .filter(Boolean)
    .join(' ');

  const sentences = cleaned
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 12);

  const questionSentence = sentences.find((s) => s.includes('?')) ?? null;
  const coreClaim =
    sentences.find((s) => !s.includes('?') && s.length >= 25) ??
    questionSentence ??
    cleaned.slice(0, 180);

  // Extract concrete entities: $TICKERS, metrics/numbers (e.g. 24/7, 4.2%, $50k),
  // capitalized proper nouns/acronyms, and high-signal domain terms.
  const entitySet = new Set<string>();
  const tickerMatches = combined.match(/\$[A-Z]{2,10}\b/g) ?? [];
  for (const t of tickerMatches) entitySet.add(t);

  const metricMatches = combined.match(/\b\d+(?:\.\d+)?(?:%|x|k|m|b|\/\d+|\s*(?:bps|ms|sec|min|hr|days?))\b/gi) ?? [];
  for (const m of metricMatches) entitySet.add(m.trim());

  const phrasePatterns = [
    /\b(?:session keys?|smart wallets?|seed phrases?|hot keys?|cold storage|hardware wallets?|non-custodial|self-custody|limit orders?|stop[- ]loss|take[- ]profit|tokenized stocks?|order ?books?|gas fees?|slippage|auto[- ]?buy|yield vaults?|funding rates?|liquidations?|cross[- ]chain|bridging|account abstraction|passkeys?|tool calling|mcp servers?)\b/gi,
  ];
  for (const pat of phrasePatterns) {
    const hits = combined.match(pat) ?? [];
    for (const h of hits) entitySet.add(h.trim());
  }

  const properMatches = combined.match(/\b(?:[A-Z][a-z0-9]+(?:[A-Z][a-z0-9]+)*|[A-Z]{2,6})\b/g) ?? [];
  for (const p of properMatches) {
    const low = p.toLowerCase();
    if (low.length < 3 || GENERIC_REPLY_STOPWORDS.has(low)) continue;
    if (/^(how|why|what|when|most|the|this|that|there|here|every|some|many|just|still|don|can|not|all|but|and|for|you|our|new|big|real)$/.test(low)) {
      continue;
    }
    entitySet.add(p);
  }

  const contentTerms: string[] = [];
  const seenTerms = new Set<string>();
  for (const raw of combined.split(/[\s,;:()"'“”‘’[\]{}!?/]+/)) {
    const term = normalizeTerm(raw);
    if (!term || term.length < 4) continue;
    if (GENERIC_REPLY_STOPWORDS.has(term)) continue;
    if (!seenTerms.has(term)) {
      seenTerms.add(term);
      contentTerms.push(term);
    }
  }
  for (const e of entitySet) {
    const norm = normalizeTerm(e);
    if (norm && !seenTerms.has(norm)) {
      seenTerms.add(norm);
      contentTerms.unshift(norm);
    }
  }

  const vsMatch = cleaned.match(
    /\b([A-Za-z0-9$][A-Za-z0-9$-]{1,20})\s+(?:vs\.?|versus|over|instead of)\s+([A-Za-z0-9$][A-Za-z0-9$-]{1,20})\b/i,
  );
  const compA = vsMatch?.[1]?.replace(/\.+$/, '').trim() ?? '';
  const compB = vsMatch?.[2]?.replace(/\.+$/, '').trim() ?? '';
  const tinyCommon = /^(the|and|for|our|his|her|its|you|all|any|but|not|are|was|has|had|can|one|two|new|old|big|way|how|why|who|now|out|off|get|got|set|put|run|use|see|say|takes?)$/i;
  const comparison: [string, string] | null =
    compA.length >= 3 &&
    compB.length >= 3 &&
    !tinyCommon.test(compA) &&
    !tinyCommon.test(compB) &&
    !GENERIC_REPLY_STOPWORDS.has(compA.toLowerCase()) &&
    !GENERIC_REPLY_STOPWORDS.has(compB.toLowerCase())
      ? [compA, compB]
      : null;

  let stance: PostArgument['stance'] = 'claim';
  if (questionSentence) stance = 'question';
  else if (comparison) stance = 'comparison';
  else if (/\b(broken|crazy|wrong|overrated|fails?|hate|problem|issue|stuck|friction|risky|terrible|sucks|mistake)\b/i.test(cleaned)) {
    stance = 'critique';
  } else if (/\b(shipped|launched|live now|released|just built|rolling out)\b/i.test(cleaned)) {
    stance = 'shipping';
  }

  const entities = [...entitySet].slice(0, 6);
  const anchorPhrase =
    (comparison ? `${comparison[0]} vs ${comparison[1]}` : '') ||
    entities.slice(0, 2).join(' and ') ||
    contentTerms.slice(0, 2).join(' ') ||
    coreClaim.slice(0, 48);

  return {
    coreClaim,
    entities,
    question: questionSentence,
    comparison,
    stance,
    anchorPhrase,
    contentTerms: contentTerms.slice(0, 20),
  };
}

const SHORT_REACTION_LOW_EFFORT_PATTERN =
  /^(?:gm|gn|lfg|wagmi|nice|cool|fire|based|yes|yep|this|facts|wow|amazing|awesome|great|love it|so good|super cool|dope|sick)[.!?\s🔥🚀💯🙌👏]*$/i;

/**
 * Deterministically selects a reply mode for a post based on the configured mix percentages
 * (default 50% short admiration / 10% casual what-I'm-building mention / 40% builder take).
 * Brand accounts and support/criticism inbound threads always stay in `builder_take`.
 */
export function selectReplyModeForPost(params: {
  tweetId: string;
  accountType: AccountType;
  inboundCategory?: InboundCategory | null;
  replyMix?: Partial<ReplyMixConfig> | null;
  steering?: RegenerationSteeringInput | null;
}): ReplyMode {
  if (params.accountType !== 'personal') return 'builder_take';
  if (params.inboundCategory === 'support_request' || params.inboundCategory === 'criticism') {
    return 'builder_take';
  }
  const presets = new Set((params.steering?.presets ?? []).map((p) => String(p).trim()));
  if (presets.has('short_admiration')) return 'short_admiration';
  if (presets.has('mention_my_build')) return 'self_build';
  if (presets.has('more_technical') || presets.has('sharp_question')) return 'builder_take';

  const mix = normalizeReplyMix(params.replyMix);
  const bucket =
    crypto.createHash('sha256').update(String(params.tweetId || '0')).digest().readUInt16BE(0) % 100;
  if (bucket < mix.shortAdmirationPct) return 'short_admiration';
  if (bucket < mix.shortAdmirationPct + mix.selfBuildPct) return 'self_build';
  return 'builder_take';
}

/**
 * Rejects generic, paste-anywhere replies that could be dropped under almost any tweet.
 * Enforces concrete lexical grounding in the target post's argument/entities plus audit rules,
 * while optionally allowing crisp 2-10 word X-native admiration/reaction replies.
 */
export function validateReplySpecificity(
  replyText: string,
  postText: string,
  parentPostText?: string | null,
  opts?: { allowShortAdmiration?: boolean },
): ReplySpecificityResult {
  const cleaned = sanitizeDraftText(replyText);
  const reasons: string[] = [];
  const wordCount = cleaned ? cleaned.split(/\s+/).filter(Boolean).length : 0;
  const allowShortAdmiration = Boolean(opts?.allowShortAdmiration);
  const isCrispShortAdmiration =
    allowShortAdmiration && wordCount >= 2 && wordCount <= 10 && cleaned.length <= 85;

  if (allowShortAdmiration) {
    if (!cleaned || cleaned.length < 6 || wordCount < 2) {
      reasons.push('reply is too short (need at least 2 words / 6 chars)');
    } else if (SHORT_REACTION_LOW_EFFORT_PATTERN.test(cleaned)) {
      reasons.push('matches ultra-generic 1-word/hype filler reaction');
    }
  } else if (!cleaned || cleaned.length < 14) {
    reasons.push('reply is too short to add substance');
  }
  if (cleaned.length > 220) {
    reasons.push(`reply exceeds 220-char reply target (${cleaned.length} chars)`);
  }

  const audit = auditXDraft(cleaned, 'standard');
  if (audit.status === 'FAIL') {
    reasons.push(`failed draft audit: ${audit.blockers.join('; ')}`);
  }

  for (const rule of GENERIC_PASTE_ANYWHERE_PATTERNS) {
    if (rule.pattern.test(cleaned)) {
      reasons.push(`matches generic paste-anywhere pattern (${rule.reason})`);
    }
  }

  const arg = extractPostArgument(postText, parentPostText);
  const replyLower = cleaned.toLowerCase();
  const replyTokens = new Set(
    replyLower
      .split(/[\s,;:()"'“”‘’[\]{}!?/.]+/)
      .map((t) => normalizeTerm(t))
      .filter((t) => t.length >= 3),
  );

  const overlapTerms: string[] = [];
  const seenOverlap = new Set<string>();

  // Check concrete entities / multi-word phrases first
  for (const ent of arg.entities) {
    const low = ent.toLowerCase();
    if (low.length >= 3 && replyLower.includes(low) && !seenOverlap.has(low)) {
      seenOverlap.add(low);
      overlapTerms.push(ent);
    }
  }
  // Check distinctive content stems (first 5 chars match handles singular/plural & verb forms)
  for (const term of arg.contentTerms) {
    const stem = term.length >= 6 ? term.slice(0, 5) : term;
    const hit =
      replyTokens.has(term) ||
      [...replyTokens].some((rt) => rt.length >= 4 && (rt.startsWith(stem) || term.startsWith(rt.slice(0, 5))));
    if (hit && !seenOverlap.has(term)) {
      seenOverlap.add(term);
      overlapTerms.push(term);
    }
  }

  if (arg.contentTerms.length > 0 && overlapTerms.length === 0 && !isCrispShortAdmiration) {
    reasons.push(
      `no concrete grounding in the post's specific argument (expected reference to terms like: ${arg.contentTerms.slice(0, 4).join(', ')})`,
    );
  }

  return {
    ok: reasons.length === 0,
    reasons,
    overlapTerms,
  };
}

function buildArgumentGroundedFallbackOptions(
  tweet: XTweet,
  account: SocialAccountRecord,
  arg: PostArgument,
  replyMode: ReplyMode = 'builder_take',
): ReplyOption[] {
  const isPersonal = account.accountType === 'personal';
  const primaryEntity = arg.entities[0] ?? arg.contentTerms[0] ?? 'this flow';
  const secondaryEntity = arg.entities[1] ?? arg.contentTerms[1] ?? null;
  const pairLabel = secondaryEntity ? `${primaryEntity} + ${secondaryEntity}` : primaryEntity;

  let rawOptions: Array<{ style: SuggestionStyle; text: string }>;

  if (isPersonal && replyMode === 'short_admiration') {
    const hasNumericMetric = arg.entities.some((e) => /\d/.test(e));
    const reactionLead = hasNumericMetric
      ? `Amazing stats on ${primaryEntity}!`
      : arg.stance === 'shipping'
        ? `super clean ${primaryEntity} launch 🔥`
        : `love how clean ${primaryEntity} looks 🔥`;
    rawOptions = [
      { style: 'insightful', text: reactionLead },
      { style: 'opinionated', text: `${primaryEntity} without too much setup friction 🔥` },
      { style: 'conversational', text: `how fast did ${primaryEntity} come together for you?` },
    ];
  } else if (isPersonal && replyMode === 'self_build') {
    rawOptions = [
      {
        style: 'insightful',
        text: `building around ${primaryEntity} on Base right now too, keeping the user flow super light changes everything`,
      },
      {
        style: 'opinionated',
        text: `${primaryEntity} clicks way faster once users do not have to think about the setup plumbing`,
      },
      {
        style: 'conversational',
        text: `how are you wiring ${primaryEntity} here? been exploring something similar on Setova and BaseTree`,
      },
    ];
  } else if (arg.comparison) {
    const [a, b] = arg.comparison;
    rawOptions = isPersonal
      ? [
          {
            style: 'insightful',
            text: `pairing ${a} with ${b} usually feels cleanest once you isolate retries and state checks at the boundary`,
          },
          {
            style: 'opinionated',
            text: `${a} shines most once users skip the setup tax and feel that speedup right inside ${b}`,
          },
          {
            style: 'conversational',
            text: `did ${a} beat ${b} mostly on day-to-day ergonomics for your workflow, or raw throughput?`,
          },
        ]
      : [
          {
            style: 'insightful',
            text: `Between ${a} and ${b}, consistent execution on live flows tends to compound fastest for returning users.`,
          },
          {
            style: 'opinionated',
            text: `Most builders start with ${a} for speed, then keep ${b} around for predictability.`,
          },
          {
            style: 'conversational',
            text: `What was the biggest win you noticed pairing ${a} and ${b} in live workflows?`,
          },
        ];
  } else if (arg.stance === 'question') {
    rawOptions = isPersonal
      ? [
          {
            style: 'insightful',
            text: `with ${pairLabel}, keeping the surface tight and predictable usually compounds fastest with real users`,
          },
          {
            style: 'opinionated',
            text: `for ${primaryEntity}, clear defaults and fast confirmation almost always unlock way more retention than extra knobs`,
          },
          {
            style: 'conversational',
            text: `for ${primaryEntity}, are you optimizing for lower latency first or simpler UX on the first run?`,
          },
        ]
      : [
          {
            style: 'insightful',
            text: `With ${pairLabel}, tight deterministic checks upfront keep the user flow calm even under load.`,
          },
          {
            style: 'opinionated',
            text: `For ${primaryEntity}, simple defaults beat buried settings whenever new users try it for the first time.`,
          },
          {
            style: 'conversational',
            text: `With ${primaryEntity}, are users asking mostly for faster speed or clearer safeguards right now?`,
          },
        ];
  } else if (arg.stance === 'critique') {
    rawOptions = isPersonal
      ? [
          {
            style: 'insightful',
            text: `catching that ${pairLabel} bottleneck early is huge, making the recovery step transparent changes user trust fast`,
          },
          {
            style: 'opinionated',
            text: `fixing ${primaryEntity} at the state layer usually makes the whole user flow feel ten times lighter`,
          },
          {
            style: 'conversational',
            text: `did ${primaryEntity} hit that friction right away in onboarding or only at higher scale?`,
          },
        ]
      : [
          {
            style: 'insightful',
            text: `Spotting that ${pairLabel} friction early lets teams make recovery clear right inside the main UI.`,
          },
          {
            style: 'opinionated',
            text: `Simplifying ${primaryEntity} upfront pays off fast as real users repeat the loop.`,
          },
          {
            style: 'conversational',
            text: `Where did ${primaryEntity} first unlock an easier win when you refined that flow?`,
          },
        ];
  } else {
    rawOptions = isPersonal
      ? [
          {
            style: 'insightful',
            text: `nailing ${pairLabel} early makes session two feel natural, which is where real retention compounds`,
          },
          {
            style: 'opinionated',
            text: `${primaryEntity} feels like one of those quiet infra pieces that suddenly unlocks a whole wave of consumer apps`,
          },
          {
            style: 'conversational',
            text: `curious how you structured ${primaryEntity} cleanly here, what part unlocked the biggest jump for users?`,
          },
        ]
      : [
          {
            style: 'insightful',
            text: `Getting ${pairLabel} smooth removes a major piece of everyday friction for builders and users alike.`,
          },
          {
            style: 'opinionated',
            text: `${primaryEntity} lands best when powerful rails stay tucked cleanly behind an intuitive flow.`,
          },
          {
            style: 'conversational',
            text: `What was the coolest design decision behind ${primaryEntity} when shipping this live?`,
          },
        ];
  }

  return rawOptions.map((o) => {
    const cleaned = sanitizeDraftText(o.text);
    const audit = auditXDraft(cleaned, 'standard');
    return {
      style: o.style,
      replyMode,
      text: cleaned,
      charCount: audit.charCount,
      auditStatus: audit.status,
    };
  });
}

export function buildReplyGenerationPrompt(params: {
  tweet: Pick<XTweet, 'authorHandle' | 'text'>;
  account: SocialAccountRecord;
  arg: PostArgument;
  parentPostText?: string | null;
  inboundCategory?: InboundCategory | null;
  threadHistory?: ConversationTurnRecord[];
  person?: PersonRecord | null;
  linkedContext?: LinkedPageContext | null;
  threadPeerReplies?: ThreadPeerRepliesRecord | null;
  store?: GrowthStore;
  retryFeedback?: string;
  steering?: RegenerationSteeringInput | null;
  gbrainMemoryBlock?: string;
  replyMode?: ReplyMode;
}): string {
  const vp = params.account.voiceProfile;
  const styleCfg = resolveVoiceStyleSettings(params.account.accountType, vp.styleSettings);
  const isPersonal = params.account.accountType === 'personal';
  const isSupport = params.inboundCategory === 'support_request';
  const customCfg = params.store?.getCustomPromptConfig();
  const replyMix = customCfg?.replyMix ?? DEFAULT_REPLY_MIX;
  const replyMode: ReplyMode = isPersonal ? (params.replyMode ?? 'builder_take') : 'builder_take';
  const maxReplyChars = Math.min(240, Math.max(80, customCfg?.maxReplyChars ?? 165));
  const combinedText = `${params.tweet.text} ${params.parentPostText ?? ''}`.toLowerCase();
  const postExplicitlyMentionsSetova = combinedText.includes('setova');

  const includeProductFacts =
    vp.productKnowledge.length > 0 &&
    (!isPersonal || postExplicitlyMentionsSetova || Boolean(customCfg?.includeProductFactsOnPersonal));

  const styleExamples = params.store?.listReplyStyleExamples(30) ?? [];
  const corpus = analyzeReplyStyleCorpus(styleExamples);

  const priorTurns = params.threadHistory ?? [];
  const threadBlock =
    priorTurns.length > 0
      ? `\nMULTI-TURN CONVERSATION HISTORY (continue naturally — do NOT repeat what we already said):\n${priorTurns
          .slice(-6)
          .map((t) => `  Turn ${t.turnNumber} (${t.speaker === 'us' ? 'us' : `@${t.authorHandle}`}): "${t.text}"`)
          .join('\n')}\n`
      : '';
  const crmLines: string[] = [];
  if (params.person) {
    const p = params.person;
    crmLines.push(
      `RELATIONSHIP & AUTHOR PROFILE CONTEXT (use naturally so you know who they are and what they build — NEVER recite their bio verbatim or sound creepy):`,
    );
    crmLines.push(
      `- Author: @${p.handle}${p.displayName ? ` (${p.displayName})` : ''} · Warmth: ${p.warmthTier}${p.isMutual ? ' (mutual follow)' : ''}${p.followers > 0 ? ` · ${p.followers.toLocaleString()} followers` : ''}${p.location ? ` · ${p.location}` : ''}`,
    );
    if (p.bio) crmLines.push(`- Bio: "${p.bio.replace(/\s+/g, ' ').slice(0, 260)}"`);
    if (p.linkIntel) {
      crmLines.push(
        `- Profile Link [${p.linkIntel.relationshipLabel}]: ${p.linkIntel.finalUrl} — ${p.linkIntel.summary.slice(0, 280)} (${p.linkIntel.relationshipReason})`,
      );
    } else if (p.websiteUrl) {
      crmLines.push(`- Profile Link: ${p.websiteUrl}`);
    }
    if (p.pinnedPostText) {
      crmLines.push(`- Pinned Post: "${p.pinnedPostText.replace(/\s+/g, ' ').slice(0, 280)}"`);
    }
    if (p.topics.length > 0) crmLines.push(`- Prior topics: ${p.topics.join(', ')}`);
    if (p.notes) crmLines.push(`- Notes: ${p.notes}`);
  }
  const crmBlock = crmLines.length > 0 ? `\n${crmLines.join('\n')}\n` : '';
  const linkedBlock = params.linkedContext
    ? `\nLINKED ARTICLE / REPO CONTEXT (${params.linkedContext.finalUrl}):\n${params.linkedContext.summaryText}\n`
    : '';

  const productBlock = includeProductFacts
    ? `- Verified product facts (ONLY reference if relevant; NEVER invent capabilities or metrics):\n${vp.productKnowledge.map((f) => `  - ${f}`).join('\n')}`
    : `- NO PRODUCT PITCHING: Never write a sales pitch, promo CTA, or drop links in replies${replyMode === 'self_build' ? ' (only a casual 1-phrase peer mention of what you are building in Self-Build mode below is welcome).' : '. Respond purely as an authentic Web3 & AI builder engaging with the idea.'}`;

  const extraRulesBlock = customCfg?.replyExtraRules?.trim()
    ? `\nCUSTOM BUILDER RULES:\n${customCfg.replyExtraRules.trim()}\n`
    : '';

  const replyModeBlock = isPersonal
    ? replyMode === 'short_admiration'
      ? `\nREPLY MODE & CALIBRATION (SHORT ADMIRATION / CASUAL REACTION — ${replyMix.shortAdmirationPct}% MIX BUCKET):
- THIS POST IS IN SHORT ADMIRATION MODE: Do NOT force an opinion, critique, or technical take. Give a crisp, warm, human 2-6 word reaction tailored to the specific post!
- REAL @samywalters EXAMPLES (match this natural brevity, rhythm, and human reaction):
  • "already burning though 🔥 in a good way" (reacting to fast usage / burn)
  • "social growth without too much time spending" (reacting to a builder workflow / goal)
  • "Amazing stats!" (reacting to impressive metrics / traction)
- Emoji policy: ${styleCfg.allowEmojis !== 'none' ? '0-1 natural emoji like 🔥 is welcome when it feels genuinely human.' : 'Zero emojis; clean text only.'}
- Still FORBIDDEN: robotic AI praise ("Great point!", "100% agree", "Totally agree", "Love seeing this", "Solid breakdown", "Important reminder"). Make the short reaction feel written by a real human friend reacting to THAT specific post.\n`
      : replyMode === 'self_build'
        ? `\nREPLY MODE & CALIBRATION (WHAT I'M BUILDING PEER SHARE — ${replyMix.selfBuildPct}% MIX BUCKET):
- THIS POST IS IN SELF-BUILD PEER MENTION MODE: Alongside engaging naturally with their post, casually mention in first person what you are building right now (${replyMix.whatImBuilding}).
- Pick whichever of your active projects relates most naturally to their post. Frame it as warm peer-builder reciprocity ("also building...", "noticed the same thing building...", "working on X right now too...").
- ZERO sales pitch, ZERO promo hype, ZERO links, ZERO CTAs — just a real builder sharing what they are working on.\n`
        : ''
    : '';

  const playbooksBlock = params.store
    ? formatPlaybooksForPrompt(
        getActivePlaybooksForAccount(params.store, params.account.handle, combinedText),
        'reply',
      )
    : '';
  const voiceRagBlock = params.store
    ? buildVoiceCloningRagBlock(params.store, params.account.handle, `${params.tweet.text} ${params.parentPostText ?? ''}`, 'reply')
    : '';
  const learningBlock = params.store
    ? buildLearningPromptBlock(params.store, params.account.id, params.tweet.text, 'reply')
    : '';
  const peerRepliesBlock = buildPeerRepliesPromptBlock(params.threadPeerReplies);
  const steeringBlock = buildRegenerationSteeringPromptBlock(params.steering);
  const steeringPrefix = steeringBlock ? `${steeringBlock}\n\n` : '';

  if (customCfg?.customReplyPromptOverride?.trim()) {
    return (
      steeringPrefix +
      renderDynamicTemplate(customCfg.customReplyPromptOverride.trim(), {
        account_handle: `@${params.account.handle}`,
        account_type: params.account.accountType,
        voice_role: vp.role,
        voice_tone: vp.tone.join('; '),
        vocab_rules: vp.vocabularyRules.join('; '),
        topics_to_avoid: vp.topicsToAvoid.join('; '),
        product_block: productBlock,
        pattern_block: corpus.promptGuidelines,
        voice_rag_block: voiceRagBlock,
        learning_block: learningBlock,
        playbook_block: playbooksBlock,
        extra_rules: customCfg.replyExtraRules,
        crm_block: crmBlock,
        thread_block: threadBlock,
        linked_block: linkedBlock,
        parent_post: params.parentPostText ?? '',
        author_handle: `@${params.tweet.authorHandle}`,
        target_post: params.tweet.text,
        core_claim: params.arg.coreClaim,
        entities: params.arg.entities.join(', '),
        question: params.arg.question ?? 'none',
        stance: params.arg.stance,
        max_chars: String(maxReplyChars),
        retry_feedback: params.retryFeedback ?? '',
      })
    );
  }

  const lengthRuleLine =
    replyMode === 'short_admiration'
      ? `- Keep option 1 ("insightful") and option 2 ("opinionated") ultra-short (2-7 words, crisp human reaction, no essay!), strictly <= ${maxReplyChars} characters.`
      : `- Keep each reply short and punchy (ideally ${styleCfg.targetReplyWords.min}-${styleCfg.targetReplyWords.max} words, strictly <= ${maxReplyChars} characters, 1 sentence).`;

  const optionsSpecBlock =
    replyMode === 'short_admiration'
      ? `Generate 3 distinct X-native growth suggestions (Option 1 is PRIMARY for Short Admiration Mode):
1. "insightful": PRIMARY — 2-6 word casual, warm human admiration or punchy reaction tailored to this exact post (e.g. "Amazing stats!", "already burning though 🔥 in a good way", "social growth without too much time spending"). Do NOT force an opinion or technical take.
2. "opinionated": 3-8 word alternative casual human reaction from a slightly different angle (still punchy, natural, zero AI clichés).
3. "conversational": a brief, warm 1-line follow-up question in case Sam wants a slightly longer reply.`
      : replyMode === 'self_build'
        ? `Generate 3 distinct X-native growth suggestions (Option 1 is PRIMARY for Self-Build Peer Mention Mode):
1. "insightful": PRIMARY — responds directly to their post AND naturally mentions in first person what Sam is building (${replyMix.whatImBuilding}) as peer-builder reciprocity (zero sales pitch, zero links).
2. "opinionated": a short, upbeat builder perspective connecting their point to a real lesson from what Sam is building.
3. "conversational": a warm peer-builder question about their post while lightly mentioning what Sam is exploring/building.`
        : `Generate 3 distinct X-native growth suggestions:
1. "conversational": one warm, genuinely curious engineer-to-engineer question about how they built it or what they're unlocking next.
2. "insightful": one optimistic, concrete technical observation highlighting why a mechanism, infra choice, or UX detail works cleanly.
3. "opinionated": ${isPersonal ? 'one upbeat, forward-looking technical builder take ("this makes X way cleaner for...", "the underrated upside here is...") — constructive and energized, NEVER critical or contrarian.' : 'one crisp, forward-looking trade-off or builder perspective — constructive and engaging, never snarky or dismissive.'}`;

  return `${steeringPrefix}You are drafting 3 distinct, natural X replies for @${params.account.handle} (${params.account.accountType} account).

ACCOUNT VOICE PROFILE (NEVER mix personal and brand styles):
- Role: ${vp.role}
- Tone: ${vp.tone.join('; ')}
- Vocabulary rules: ${vp.vocabularyRules.join('; ')}
- Topics to avoid: ${vp.topicsToAvoid.join('; ')}
${productBlock}

${corpus.promptGuidelines}
${voiceRagBlock ? `\n${voiceRagBlock}\n` : ''}${learningBlock ? `\n${learningBlock}\n` : ''}${params.gbrainMemoryBlock ? `\n${params.gbrainMemoryBlock}\n` : ''}${peerRepliesBlock ? `\n${peerRepliesBlock}\n` : ''}${playbooksBlock ? `\n${playbooksBlock}\n` : ''}${extraRulesBlock}${replyModeBlock}${crmBlock}${threadBlock}${linkedBlock}
${params.parentPostText ? `ORIGINAL POST CONTEXT:\n"${params.parentPostText}"\n` : ''}
TARGET POST BY @${params.tweet.authorHandle}:
"${params.tweet.text}"

EXTRACTED ARGUMENT TO RESPOND TO (do NOT reply only to the broad topic):
- Core claim: ${params.arg.coreClaim}
- Specific entities/claims/terms: ${params.arg.entities.length > 0 ? params.arg.entities.join(', ') : params.arg.contentTerms.slice(0, 6).join(', ')}
- Specific question asked: ${params.arg.question ?? 'none'}
- Stance: ${params.arg.stance}
${isSupport ? '\nCRITICAL SUPPORT GUARDRAIL: This is a support request. Be helpful and concrete using ONLY verified product facts. Never fabricate features or promise unconfirmed timelines.\n' : ''}

STRICT X-NATIVE HUMAN QUALITY & GROWTH ENGAGEMENT TEST (MANDATORY — must score >= 2/3):
- GOAL: Earn genuine author reply-backs (+75 Phoenix weight), mutual follows, and builder goodwill while keeping @${params.account.handle}'s authentic technical builder voice.
- ${isPersonal ? 'OPTIMISTIC TECHNICAL BUILDER TONE (CRITICAL FOR @' + params.account.handle + '): Be optimistic, curious, energized, and technically sharp. Less critical and less opinionated — build on what is working or exciting about their engineering/product instead of poking holes, being contrarian, or lecturing. Even when discussing hard engineering constraints, frame them around what is cool to solve.' : 'CONSTRUCTIVE PEER TONE (CRITICAL): Act like a sharp, friendly fellow founder/engineer. Build on their insight, add helpful nuance, or ask a curious question.'}
- NEVER condescend, mock someone's launch ("just another app", "redundant bloat", "wild"), trash ecosystems like Base, or default to cynical "looks great until [failure]" put-downs unless the post itself explicitly asks for critical risk analysis.
- Zero empty flattery ("great point", "100% agree", "solid point on", "your callout on"), zero dead closers ("Thoughts?", "Agree?"), zero fabricated stats. Instead show genuine enthusiasm through sharp specificity or warm human brevity.
- Respond directly to ONE specific detail, claim, number, or moment in the target post.
${lengthRuleLine}
- Sound like a real Web3/AI builder on X, NOT an AI assistant or LinkedIn commentator.
- Zero em dashes, zero semicolons, ${styleCfg.allowHashtags ? 'max 1 relevant hashtag if truly natural' : 'zero hashtags'}, zero links.
${params.retryFeedback ? `\nPREVIOUS ATTEMPT REJECTED — FIX THESE ISSUES:\n${params.retryFeedback}\n` : ''}

${optionsSpecBlock}

Return STRICT JSON:
{
  "options": [
    { "style": "insightful", "text": "..." },
    { "style": "opinionated", "text": "..." },
    { "style": "conversational", "text": "..." }
  ]
}
`.trim();
}

export async function generateThreeReplyOptions(params: {
  tweet: XTweet;
  account: SocialAccountRecord;
  topic: string;
  parentPostText?: string | null;
  inboundCategory?: InboundCategory | null;
  threadHistory?: ConversationTurnRecord[];
  person?: PersonRecord | null;
  linkedContext?: LinkedPageContext | null;
  threadPeerReplies?: ThreadPeerRepliesRecord | null;
  store?: GrowthStore;
  steering?: RegenerationSteeringInput | null;
  replyMode?: ReplyMode;
  generatedSource?: string;
  geminiApiKey?: string;
  openRouterApiKey?: string;
  draftModel?: string;
  geminiJson?: typeof callGeminiJson;
}): Promise<ReplyOption[]> {
  const combinedParentContext = [
    params.parentPostText ?? '',
    params.linkedContext?.summaryText ?? '',
  ]
    .filter(Boolean)
    .join('\n') || null;
  const arg = extractPostArgument(params.tweet.text, combinedParentContext);
  const priorTurns = params.threadHistory ?? [];
  const customCfg = params.store?.getCustomPromptConfig();
  const generatedSource = params.generatedSource?.trim() || null;
  const resolvedReplyMode: ReplyMode =
    params.replyMode ??
    (params.store || hasRegenerationSteering(params.steering)
      ? selectReplyModeForPost({
          tweetId: params.tweet.id,
          accountType: params.account.accountType,
          inboundCategory: params.inboundCategory,
          replyMix: customCfg?.replyMix,
          steering: params.steering,
        })
      : 'builder_take');
  const isAdmirationMode = resolvedReplyMode === 'short_admiration';

  const attachGroxGrade = (opt: ReplyOption, idx: number): ReplyOption => {
    const allowShortAdmiration = isAdmirationMode && idx < 2;
    const grade = gradeReplyGroxStyle({
      replyText: opt.text,
      postText: params.tweet.text,
      parentPostText: combinedParentContext,
      priorTurns,
      allowShortAdmiration,
    });
    return {
      ...opt,
      replyMode: resolvedReplyMode,
      groxScore: grade.score,
      groxReason: grade.reason,
      generatedByModel: 'fallback:deterministic',
      generatedSource,
    };
  };

  const fallbackOptions = buildArgumentGroundedFallbackOptions(
    params.tweet,
    params.account,
    arg,
    resolvedReplyMode,
  ).map(attachGroxGrade);
  const apiKey = params.geminiApiKey?.trim() ?? '';
  const openRouterKey = (params.openRouterApiKey ?? process.env.OPENROUTER_API_KEY ?? '').trim();
  if (!apiKey && !openRouterKey) {
    return fallbackOptions.sort((a, b) => (b.groxScore ?? 0) - (a.groxScore ?? 0));
  }

  let gbrainMemoryBlock = '';
  if (params.store && process.env.GBRAIN_ENABLED !== '0') {
    const gq = await queryGbrainMemory(
      `${params.tweet.authorHandle} ${params.topic} ${arg.coreClaim.slice(0, 120)}`,
      { limit: 3 },
    ).catch(() => ({ ok: false, hits: [] }));
    if (gq.ok && gq.hits.length > 0) {
      gbrainMemoryBlock = formatGbrainMemoryPromptBlock(gq.hits);
    }
  }

  const buildPrompt = (retryFeedback?: string) =>
    buildReplyGenerationPrompt({
      tweet: params.tweet,
      account: params.account,
      arg,
      parentPostText: params.parentPostText,
      inboundCategory: params.inboundCategory,
      threadHistory: priorTurns,
      person: params.person,
      linkedContext: params.linkedContext,
      threadPeerReplies: params.threadPeerReplies,
      store: params.store,
      retryFeedback,
      steering: params.steering,
      gbrainMemoryBlock,
      replyMode: resolvedReplyMode,
    });

  const styles: SuggestionStyle[] = ['insightful', 'opinionated', 'conversational'];
  const accepted = new Map<SuggestionStyle, ReplyOption>();
  let lastUsedModel: string | null = null;

  const parseAndValidate = (parsed: { options?: Array<{ style?: string; text?: string }> }) => {
    const rejections: string[] = [];
    styles.forEach((style, idx) => {
      if (accepted.has(style)) return;
      const hit = parsed.options?.find((o) => o.style === style) ?? parsed.options?.[idx];
      const text = sanitizeDraftText(hit?.text ?? '');
      if (!text) {
        rejections.push(`${style}: empty text`);
        return;
      }
      const allowShortAdmiration = isAdmirationMode && (style === 'insightful' || style === 'opinionated');
      const spec = validateReplySpecificity(text, params.tweet.text, combinedParentContext, {
        allowShortAdmiration,
      });
      const echo = checkPeerReplyEcho(text, params.threadPeerReplies?.peerReplies);
      if (echo.isEcho) {
        rejections.push(
          `${style}: too similar (${Math.round(echo.maxSimilarity * 100)}%) to existing peer reply by ${echo.matchedHandle ?? 'another user'} — pick a fresh technical angle`,
        );
        return;
      }
      const grade = gradeReplyGroxStyle({
        replyText: text,
        postText: params.tweet.text,
        parentPostText: combinedParentContext,
        priorTurns,
        specificity: spec,
        allowShortAdmiration,
      });
      const userSteered = hasRegenerationSteering(params.steering);
      if ((!userSteered && (!spec.ok || grade.score < 2)) || (userSteered && grade.score < 1)) {
        rejections.push(`${style}: rejected (${grade.reason})`);
        return;
      }
      const audit = auditXDraft(text, 'standard');
      accepted.set(style, {
        style,
        replyMode: resolvedReplyMode,
        text,
        charCount: audit.charCount,
        auditStatus: audit.status,
        groxScore: grade.score,
        groxReason: grade.reason,
        generatedByModel: lastUsedModel,
        generatedSource,
      });
    });
    return rejections;
  };

  const invokeDrafter = (promptText: string) =>
    callRoutedLlmJson<{ options?: Array<{ style?: string; text?: string }> }>({
      role: 'draft',
      prompt: promptText,
      geminiApiKey: apiKey,
      openRouterApiKey: openRouterKey || undefined,
      draftModel: params.draftModel,
      geminiJson: params.geminiJson,
      onModelUsed: ({ provider, model }) => {
        lastUsedModel = `${provider}:${model}`;
      },
    });

  try {
    const first = await invokeDrafter(buildPrompt());
    const rejections = parseAndValidate(first);

    // One targeted retry if any reply was rejected as generic or Grox < 2/3
    if (accepted.size < styles.length && rejections.length > 0) {
      const retry = await invokeDrafter(buildPrompt(rejections.join('\n')));
      parseAndValidate(retry);
    }
  } catch {
    // Graceful degradation: fill missing slots with argument-grounded fallback
  }

  return styles
    .map((style, idx) => accepted.get(style) ?? fallbackOptions[idx]!)
    .sort((a, b) => (b.groxScore ?? 0) - (a.groxScore ?? 0));
}

/**
 * Discovers, ranks (5-signal configurable weights), deduplicates, and enqueues
 * outbound reply opportunities toward the 100-conversation queue.
 */
export async function discoverOutboundOpportunities(params: {
  store: GrowthStore;
  provider: XDataProvider;
  accountHandle: string;
  topics?: string[];
  targetAddCount?: number;
  hoursBack?: number;
  minScore?: number;
  weights?: Partial<RankingWeights>;
  useGemini?: boolean;
  geminiApiKey?: string;
  geminiJson?: typeof callGeminiJson;
  fetchLinkedUrls?: boolean;
  linkFetchImpl?: typeof fetch;
  scanThreadReplies?: boolean;
  maxThreadScans?: number;
  generatedSource?: string;
  now?: Date;
}): Promise<{
  account: string;
  scannedCount: number;
  insertedCount: number;
  duplicateCount: number;
  cooldownSkippedCount: number;
  botSkippedCount: number;
  mutedSkippedCount: number;
  languageSkippedCount: number;
  lowGroxSkippedCount: number;
  queueTotalPending: number;
  added: ConversationRecord[];
}> {
  const now = params.now ?? new Date();
  params.store.archiveExpiredOutboundConversations(24, now);
  const account =
    params.store.getAccountByHandle(params.accountHandle) ??
    params.store.upsertAccount({ handle: params.accountHandle, accountType: 'personal' });

  const ownHandlesLower = new Set(params.store.listAccounts().map((a) => a.handle.toLowerCase()));
  const weights: RankingWeights = { ...params.store.getRankingWeights(), ...(params.weights ?? {}) };
  const hoursBack = Math.min(24, Math.max(6, params.hoursBack ?? 24));
  const targetAdd = Math.min(35, Math.max(1, params.targetAddCount ?? 12));
  const minScore = params.minScore ?? 45;

  const sinceDate = new Date(now.getTime() - hoursBack * 3_600_000);
  const cursorKey = `outbound:${account.handle.toLowerCase()}`;

  const configuredTopics = params.store.getOutboundTopics();
  const activePlaybooks = getActivePlaybooksForAccount(params.store, account.handle);
  const playbookKeywords = activePlaybooks.flatMap((pb) => pb.tagsKeywords).slice(0, 4);
  const playbookWatchlist = activePlaybooks.flatMap((pb) => pb.communityWatchlist);
  const mergedWatchlist = Array.from(new Set([...account.watchlist, ...playbookWatchlist]));
  const baseTopics =
    configuredTopics && configuredTopics.length > 0
      ? configuredTopics
      : [...DEFAULT_OUTBOUND_TOPICS];
  const activeTopics =
    params.topics && params.topics.length > 0
      ? params.topics
      : Array.from(new Set([...baseTopics, ...playbookKeywords])).slice(0, 10);

  const allowedLangs = params.store.getCustomPromptConfig().allowedLanguages ?? ['en'];
  const langSuffix = buildSearchLanguageSuffix(allowedLangs);
  const queries: string[] = [`${buildDynamicDebatesQuery(activeTopics, sinceDate, 12)}${langSuffix}`];
  if (mergedWatchlist.length > 0) {
    queries.push(`${buildReplyRadarQuery(mergedWatchlist.slice(0, 14), sinceDate)}${langSuffix}`);
  }

  let rawTweets: XTweet[];
  try {
    const batches = await Promise.all(
      queries.map((q) =>
        params.provider.searchTweets({
          searchTerms: [q],
          queryType: 'Latest',
          maxItems: 25,
          timeoutSec: 45,
        }),
      ),
    );
    rawTweets = batches.flat();
    params.store.markCursorSuccess(cursorKey, now.toISOString(), rawTweets[0]?.id ?? null);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    params.store.markCursorFailure(cursorKey, msg);
    throw new Error(`Outbound discovery failed (cursor preserved): ${msg}`);
  }

  // Deduplicate within batch and filter noise, cooldowns, suspected bots, and learned skip signals
  const seenIds = new Set<string>();
  const scored: Array<ScoredCandidate & { person: PersonRecord | null }> = [];
  let cooldownSkippedCount = 0;
  let botSkippedCount = 0;
  let mutedSkippedCount = 0;
  let languageSkippedCount = 0;
  for (const t of rawTweets) {
    if (seenIds.has(t.id)) continue;
    seenIds.add(t.id);
    const postMs =
      Number.isFinite(t.createdAtMs) && t.createdAtMs > 0
        ? t.createdAtMs
        : t.createdAt
          ? Date.parse(t.createdAt)
          : NaN;
    if (Number.isFinite(postMs) && now.getTime() - postMs > 24 * 3_600_000) continue;
    if (!matchesAllowedLanguages(t.text, allowedLangs)) {
      languageSkippedCount += 1;
      continue;
    }
    if (isLowQualityOutboundNoise(t, ownHandlesLower)) continue;
    const botCheck = detectSuspectedBot(t);
    if (botCheck.isBot) {
      botSkippedCount += 1;
      continue;
    }
    const skipEval = evaluateNegativeSkipPenalty(params.store, account.id, t.text, t.authorHandle);
    if (skipEval.skipImmediately) {
      mutedSkippedCount += 1;
      continue;
    }
    const person = params.store.getPerson(t.authorHandle);
    if (isPersonOnCooldown(person, now.getTime())) {
      cooldownSkippedCount += 1;
      continue;
    }
    const candidate = scoreOutboundCandidate(t, account, weights, now.getTime(), person);
    if (skipEval.penalty > 0) {
      candidate.totalScore = Math.max(0, Math.round((candidate.totalScore - skipEval.penalty) * 10) / 10);
      if (skipEval.reason) {
        candidate.whyRelevant = `${candidate.whyRelevant} (${skipEval.reason})`;
      }
    }
    if (candidate.totalScore >= minScore) {
      scored.push({ ...candidate, person });
    }
  }
  scored.sort((a, b) => b.totalScore - a.totalScore);

  const added: ConversationRecord[] = [];
  let duplicateCount = 0;
  let lowGroxSkippedCount = 0;
  let threadScansRun = 0;
  const maxThreadScans = Math.max(0, Math.min(15, params.maxThreadScans ?? 6));
  const shouldScanThreads =
    params.scanThreadReplies !== false &&
    maxThreadScans > 0 &&
    Boolean(resolveAuthenticatedBrowserSession(params.store, account.handle));

  for (const cand of scored) {
    if (added.length >= targetAdd) break;
    const decision = decideEngagementAction(cand.tweet, cand, cand.person);
    if (decision.action === 'skip') continue;

    const { record, inserted } = params.store.upsertConversation({
      socialAccountId: account.id,
      sourcePostId: cand.tweet.id,
      authorHandle: cand.tweet.authorHandle,
      authorFollowers: cand.tweet.authorFollowers,
      originalPostUrl: cand.tweet.url,
      originalPostText: cand.tweet.text,
      conversationType: 'outbound',
      recommendedAction: decision.action,
      priority: cand.totalScore >= 72 ? 'high' : 'normal',
      topic: cand.topic,
      relevanceScore: cand.totalScore,
      scoreBreakdown: cand.breakdown,
      whyRelevant: `${decision.action === 'quote_tweet' ? '[QUOTE-TWEET] ' : ''}${cand.whyRelevant}`,
      postCreatedAt:
        Number.isFinite(cand.tweet.createdAtMs) && cand.tweet.createdAtMs > 0
          ? new Date(cand.tweet.createdAtMs).toISOString()
          : cand.tweet.createdAt && Number.isFinite(Date.parse(cand.tweet.createdAt))
            ? new Date(Date.parse(cand.tweet.createdAt)).toISOString()
            : null,
    });

    if (!inserted) {
      duplicateCount += 1;
      continue;
    }

    const linkedContext =
      params.fetchLinkedUrls !== false
        ? await fetchLinkedContext(cand.tweet.text, { fetchImpl: params.linkFetchImpl })
        : null;

    let threadPeerReplies = params.store.getThreadPeerReplies(cand.tweet.id, 12);
    if (!threadPeerReplies && shouldScanThreads && threadScansRun < maxThreadScans) {
      if (threadScansRun > 0) {
        await new Promise((r) => setTimeout(r, 1_500 + Math.floor(Math.random() * 1_000)));
      }
      const scanned = await fetchThreadPeerRepliesViaBrowser({
        store: params.store,
        postUrl: cand.tweet.url,
        postId: cand.tweet.id,
        authorHandle: cand.tweet.authorHandle,
        focalPostText: cand.tweet.text,
        sessionHandle: account.handle,
      });
      threadPeerReplies = scanned.record;
      threadScansRun += 1;
    }

    const sourceTag = params.generatedSource?.trim() || 'outbound_scan';
    const options = await generateThreeReplyOptions({
      tweet: cand.tweet,
      account,
      topic: cand.topic,
      person: cand.person,
      linkedContext,
      threadPeerReplies,
      store: params.store,
      generatedSource: sourceTag,
      geminiApiKey: params.useGemini ? params.geminiApiKey : undefined,
      geminiJson: params.geminiJson,
    });

    const bestGrox = Math.max(...options.map((o) => o.groxScore ?? 0), 0);
    if (bestGrox < 2) {
      lowGroxSkippedCount += 1;
      params.store.updateConversationStatus(record.id, 'skipped');
      continue;
    }

    // Track author in CRM and seed turn #1 in conversation_turns
    params.store.upsertPerson({
      handle: cand.tweet.authorHandle,
      displayName: cand.tweet.authorName,
      followers: cand.tweet.authorFollowers,
      topics: [cand.topic],
    });
    params.store.appendConversationTurn({
      conversationId: record.id,
      threadRootPostId: cand.tweet.id,
      speaker: 'them',
      postId: cand.tweet.id,
      authorHandle: cand.tweet.authorHandle,
      text: cand.tweet.text,
    });

    params.store.upsertReplySuggestion({
      conversationId: record.id,
      socialAccountId: account.id,
      suggestedText: options[0]?.text ?? '',
      alternativeSuggestions: options,
      generatedByModel: options[0]?.generatedByModel ?? null,
      generatedSource: sourceTag,
      status: 'pending',
    });

    added.push(params.store.getConversation(record.id)!);
  }

  const queueTotalPending = params.store.listConversations({
    conversationType: 'outbound',
    status: ['new', 'saved', 'remind_later'],
    excludeArchived: true,
    limit: 200,
  }).length;

  return {
    account: `@${account.handle}`,
    scannedCount: rawTweets.length,
    insertedCount: added.length,
    duplicateCount,
    cooldownSkippedCount,
    botSkippedCount,
    mutedSkippedCount,
    languageSkippedCount,
    lowGroxSkippedCount,
    queueTotalPending,
    added,
  };
}

export interface InboundClassification {
  relevanceClass: InboundRelevanceClass;
  category: InboundCategory;
  priority: 'high' | 'normal' | 'low';
  shouldAlert: boolean;
  shouldSuggestReply: boolean;
  why: string;
}

const INBOUND_SPAM_PATTERN =
  /\b(airdrop|free money|dm me for (?:promo|marketing|collab|paid)|whatsapp|telegram signal group|100x gem|send \d+ eth|claim now|presale live|whitelist spot|drop your (?:wallet|address)|guaranteed \d+x|minting live now|click the link in bio)\b/i;

const INBOUND_UNRELATED_CONTEST_PATTERN =
  /\b(giveaway|rt to win|retweet & follow|follow everyone|tag \d+ friends|follow train|free nft|bonus code|referral code|promo code)\b/i;

const INBOUND_DOMAIN_SIGNAL_PATTERN =
  /\b(setova|wallet|defi|portfolio|onchain|on-chain|base|solana|hyperliquid|perps?|limit order|auto.?buy|dca|yield|lending|swap|token|tokenized|stock|xstocks|nvdax|antx|mcp|chatgpt|claude|cursor|self.?custody|non.?custodial|session key|smart wallet|gas|fee|bridge|tx|transaction|app|product|ui|ux|feature|bug|ship|build|founder|demo|review|sign|signing|trade|trading|crypto|stablecoin|usdc|eth|btc|sol)\b/i;

/**
 * Strict 5-class inbound relevance filter + 8-category intent classifier.
 * Explicitly separates:
 * - direct_reply: direct reply to one of our accounts with real substance
 * - meaningful_mention: substantive mention/quote addressing or discussing our account/product/niche
 * - tag_only: drive-by tag, reaction-only tag, or mass-tag list (>=4 handles without substantive context)
 * - spam: promotional bots, airdrops, signal groups, phishing, DM-for-promo blasts
 * - unrelated_mention: incidental/off-topic mention, contests/giveaways, or zero-relevance name-drop
 */
export function classifyInboundInteraction(
  tweet: XTweet,
  monitoredHandles: string[] = ['samywalters', 'setova_xyz'],
): InboundClassification {
  const monitoredSet = new Set(monitoredHandles.map((h) => cleanXHandle(h).toLowerCase()).filter(Boolean));
  const rawClean = stripUrlsForLengthCheck(tweet.text);
  const bodyWithoutMentions = stripMentionsAndUrls(tweet.text);
  const lowerRaw = rawClean.toLowerCase();
  const lowerBody = bodyWithoutMentions.toLowerCase();

  const mentionedHandles = [
    ...new Set(
      (rawClean.match(/@([a-zA-Z0-9_]{1,30})/g) ?? []).map((m) => m.slice(1).toLowerCase()),
    ),
  ];
  const leadingMentionsMatch = rawClean.match(/^(?:@[a-zA-Z0-9_]{1,30}\s+)+/);
  const leadingMentions = leadingMentionsMatch
    ? (leadingMentionsMatch[0].match(/@([a-zA-Z0-9_]{1,30})/g) ?? []).map((m) =>
        m.slice(1).toLowerCase(),
      )
    : [];

  const inReplyToLower = tweet.inReplyToHandle ? cleanXHandle(tweet.inReplyToHandle).toLowerCase() : null;
  const quotedAuthorLower = tweet.quotedAuthor ? cleanXHandle(tweet.quotedAuthor).toLowerCase() : null;
  const directlyRepliesToUs =
    tweet.isReply &&
    ((inReplyToLower !== null && monitoredSet.has(inReplyToLower)) ||
      leadingMentions.some((h) => monitoredSet.has(h)) ||
      (inReplyToLower === null && mentionedHandles.some((h) => monitoredSet.has(h))));

  const quotesUs = Boolean(tweet.isQuote && quotedAuthorLower && monitoredSet.has(quotedAuthorLower));
  const mentionsUs = mentionedHandles.some((h) => monitoredSet.has(h));

  // 1. Spam check (highest precedence)
  if (
    INBOUND_SPAM_PATTERN.test(lowerRaw) ||
    (/\b0x[a-f0-9]{40}\b/i.test(rawClean) && /🚀|💎|🔥|pump|moon|gem/i.test(rawClean))
  ) {
    return {
      relevanceClass: 'spam',
      category: 'spam',
      priority: 'low',
      shouldAlert: false,
      shouldSuggestReply: false,
      why: 'Filtered as spam or promotional bot pattern',
    };
  }

  // 2. Unrelated contest / giveaway / follow-train noise
  if (INBOUND_UNRELATED_CONTEST_PATTERN.test(lowerRaw)) {
    return {
      relevanceClass: 'unrelated_mention',
      category: 'irrelevant',
      priority: 'low',
      shouldAlert: false,
      shouldSuggestReply: false,
      why: 'Filtered as unrelated giveaway, contest, or follow-train mention',
    };
  }

  // 3. Tag-only & mass-tag pile-on filter
  const strippedAlpha = bodyWithoutMentions.replace(/[^a-zA-Z0-9?]+/g, ' ').trim();
  const isReactionOrDriveByTag =
    strippedAlpha.length < 15 ||
    /^(gm|gn|nice|cool|lol|lmao|facts|this|yes|yep|agreed|same|wow|cc|via|hat tip|h\/t|look|check this|look at this|thoughts|fire|based|clean|w|l)[.!?\s]*$/i.test(
      strippedAlpha,
    );
  const isMassTagPileOn = mentionedHandles.length >= 4 && !directlyRepliesToUs;
  if (isMassTagPileOn) {
    return {
      relevanceClass: 'tag_only',
      category: 'irrelevant',
      priority: 'low',
      shouldAlert: false,
      shouldSuggestReply: false,
      why: `Filtered as mass-tag list (${mentionedHandles.length} accounts tagged)`,
    };
  }
  if (isReactionOrDriveByTag) {
    return {
      relevanceClass: 'tag_only',
      category: 'irrelevant',
      priority: 'low',
      shouldAlert: false,
      shouldSuggestReply: false,
      why: 'Filtered as low-substance tag or short reaction',
    };
  }

  // 4. Intent detection on substantive text
  let category: InboundCategory | null = null;
  let priority: 'high' | 'normal' | 'low' = 'normal';
  let intentWhy = '';

  if (
    /\b(bug|error|broken|stuck|failed|can'?t connect|not working|help|issue|support|crash|lost)\b/i.test(
      lowerBody,
    )
  ) {
    category = 'support_request';
    priority = 'high';
    intentWhy = 'User reporting an issue or asking for support';
  } else if (
    /\b(partner|collab|integrate|integration|listing|sponsor|bd\b|podcast|interview|investor|grant)\b/i.test(
      lowerBody,
    )
  ) {
    category = 'partnership';
    priority = 'high';
    intentWhy = 'Potential partnership, integration, or press opportunity';
  } else if (
    /\b(scam|rug|terrible|worst|garbage|doesn'?t make sense|unsafe|risky|skeptical|why would anyone)\b/i.test(
      lowerBody,
    )
  ) {
    category = 'criticism';
    priority = 'high';
    intentWhy = 'Skeptical pushback or criticism worth addressing calmly';
  } else if (/\b(feature|wish|would love|should add|ux|ui|feedback|suggest|could you add)\b/i.test(lowerBody)) {
    category = 'product_feedback';
    priority = 'high';
    intentWhy = 'Direct product feedback';
  } else if (
    bodyWithoutMentions.includes('?') ||
    /\b(how does|how do|does it|can it|what chain|what fee|is it|which chain|when will)\b/i.test(lowerBody)
  ) {
    category = 'question';
    priority = 'high';
    intentWhy = 'Direct question from a reader';
  } else if (
    /\b(love|awesome|clean|sick|smart|great|bookmark|trying this|just tried|impressive|using setova|tried setova)\b/i.test(
      lowerBody,
    )
  ) {
    category = 'positive_feedback';
    priority = 'normal';
    intentWhy = 'Positive response worth a human reply-back';
  }

  const hasDomainSignal =
    INBOUND_DOMAIN_SIGNAL_PATTERN.test(lowerBody) ||
    (tweet.quotedText ? INBOUND_DOMAIN_SIGNAL_PATTERN.test(tweet.quotedText.toLowerCase()) : false);

  // 5. Direct reply vs meaningful mention vs unrelated mention
  if (directlyRepliesToUs) {
    // If replying directly to our thread with multiple tagged accounts and zero intent/domain overlap, treat as tag_only/unrelated
    if (mentionedHandles.length >= 4 && !category && !hasDomainSignal) {
      return {
        relevanceClass: 'unrelated_mention',
        category: 'irrelevant',
        priority: 'low',
        shouldAlert: false,
        shouldSuggestReply: false,
        why: 'Filtered as off-topic reply thread with many tagged handles',
      };
    }
    const finalCat = category ?? 'question';
    return {
      relevanceClass: 'direct_reply',
      category: finalCat,
      priority,
      shouldAlert: priority === 'high',
      shouldSuggestReply: true,
      why: intentWhy ? `Direct reply · ${intentWhy}` : 'Direct reply to your post',
    };
  }

  // Non-reply mention or quote-tweet: require genuine relevance (quotes us, OR clear intent + mentions us cleanly, OR domain signal + mentions us cleanly)
  const isCleanMention = (mentionsUs || quotesUs) && mentionedHandles.length <= 3;
  const isSubstantiveMention =
    isCleanMention &&
    (quotesUs ||
      Boolean(category && (hasDomainSignal || bodyWithoutMentions.length >= 25)) ||
      (hasDomainSignal && bodyWithoutMentions.length >= 30));

  if (!isSubstantiveMention) {
    return {
      relevanceClass: 'unrelated_mention',
      category: 'irrelevant',
      priority: 'low',
      shouldAlert: false,
      shouldSuggestReply: false,
      why: 'Filtered as unrelated or incidental mention without actionable context',
    };
  }

  const finalCat = category ?? 'question';
  return {
    relevanceClass: 'meaningful_mention',
    category: finalCat,
    priority,
    shouldAlert: priority === 'high',
    shouldSuggestReply: true,
    why: intentWhy
      ? `Meaningful mention · ${intentWhy}`
      : quotesUs
        ? 'Meaningful quote-tweet referencing your post'
        : 'Meaningful mention in relevant niche conversation',
  };
}

/**
 * Monitors replies and mentions across @samywalters and @setova_xyz using a persisted
 * checkpoint cursor so errors are never mistaken for empty results and events never duplicate.
 */
export async function scanInboundInteractions(params: {
  store: GrowthStore;
  provider: XDataProvider;
  handles?: string[];
  lookbackHours?: number;
  maxThreadTurns?: number;
  useGemini?: boolean;
  geminiApiKey?: string;
  geminiJson?: typeof callGeminiJson;
  fetchLinkedUrls?: boolean;
  linkFetchImpl?: typeof fetch;
  scanThreadReplies?: boolean;
  maxThreadScans?: number;
  generatedSource?: string;
  now?: Date;
}): Promise<{
  scannedHandles: string[];
  fetchedCount: number;
  newCount: number;
  actionableCount: number;
  filteredOutCount: number;
  botFilteredCount: number;
  threadCappedCount: number;
  filteredCounts: Record<InboundRelevanceClass, number>;
  duplicateCount: number;
  highPriorityCount: number;
  items: ConversationRecord[];
}> {
  const now = params.now ?? new Date();
  const accounts = params.handles?.length
    ? params.handles
        .map((h) => params.store.getAccountByHandle(h))
        .filter((a): a is SocialAccountRecord => Boolean(a))
    : params.store.listAccounts();

  if (accounts.length === 0) {
    throw new Error('No configured social accounts found to monitor.');
  }

  const cursorKey = `inbound:${accounts
    .map((a) => a.handle.toLowerCase())
    .sort()
    .join(',')}`;
  const cursor = params.store.getCursor(cursorKey);
  const fallbackSince = new Date(now.getTime() - (params.lookbackHours ?? 24) * 3_600_000);
  const sinceDate =
    !params.lookbackHours && cursor?.lastSeenAt ? new Date(cursor.lastSeenAt) : fallbackSince;

  let rawTweets: XTweet[];
  try {
    rawTweets = await params.provider.fetchInboundInteractions(
      accounts.map((a) => a.handle),
      sinceDate,
      35,
    );
    // Advance cursor ONLY on successful fetch
    params.store.markCursorSuccess(cursorKey, now.toISOString(), rawTweets[0]?.id ?? null);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    params.store.markCursorFailure(cursorKey, msg);
    throw new Error(`Inbound monitoring failed (cursor NOT advanced): ${msg}`);
  }

  const monitoredHandles = accounts.map((a) => a.handle);
  const ownSet = new Set(accounts.map((a) => a.handle.toLowerCase()));
  const newItems: ConversationRecord[] = [];
  const filteredCounts: Record<InboundRelevanceClass, number> = {
    direct_reply: 0,
    meaningful_mention: 0,
    tag_only: 0,
    spam: 0,
    unrelated_mention: 0,
  };
  let duplicateCount = 0;
  let botFilteredCount = 0;
  let threadCappedCount = 0;
  const maxTurns = params.maxThreadTurns ?? DEFAULT_MAX_THREAD_TURNS;

  for (const t of rawTweets) {
    if (t.isRetweet || ownSet.has(t.authorHandle.toLowerCase())) continue;

    // Determine which monitored account received the reply/mention
    const lowerText = t.text.toLowerCase();
    const inReplyLower = t.inReplyToHandle?.toLowerCase() ?? '';
    const quotedLower = t.quotedAuthor?.toLowerCase() ?? '';
    const matchedAccounts = accounts.filter((a) => {
      const h = a.handle.toLowerCase();
      return lowerText.includes(`@${h}`) || inReplyLower === h || quotedLower === h;
    });
    const targetAccounts = matchedAccounts.length > 0 ? matchedAccounts : [accounts[0]!];

    const priorTurns = params.store.findPriorThreadContext(t.authorHandle, t.inReplyToId);
    const botCheck = detectSuspectedBot(t, priorTurns);
    const threadCheck = shouldContinueThread(priorTurns, maxTurns);

    let classification = classifyInboundInteraction(t, monitoredHandles);
    if (botCheck.isBot) {
      classification = {
        relevanceClass: 'spam',
        category: 'spam',
        priority: 'low',
        shouldAlert: false,
        shouldSuggestReply: false,
        why: `Filtered as suspected bot (${botCheck.reason})`,
      };
    } else if (classification.shouldSuggestReply && !threadCheck.allow) {
      classification = {
        ...classification,
        priority: 'low',
        shouldAlert: false,
        shouldSuggestReply: false,
        why: threadCheck.reason ?? 'Thread turn limit reached',
      };
    }

    const convType =
      classification.relevanceClass === 'direct_reply' || t.isReply
        ? 'inbound_reply'
        : 'inbound_mention';

    for (const target of targetAccounts) {
      const { record, inserted } = params.store.upsertConversation({
        socialAccountId: target.id,
        sourcePostId: t.id,
        parentPostId: t.inReplyToId ?? null,
        parentPostText: t.quotedText ?? priorTurns.at(-1)?.text ?? null,
        authorHandle: t.authorHandle,
        authorFollowers: t.authorFollowers,
        originalPostUrl: t.url,
        originalPostText: t.text,
        conversationType: convType,
        inboundCategory: classification.category,
        inboundRelevance: classification.relevanceClass,
        priority: classification.priority,
        topic: classification.category.replace('_', ' '),
        relevanceScore:
          classification.priority === 'high' ? 90 : classification.priority === 'normal' ? 65 : 15,
        whyRelevant:
          priorTurns.length > 0 && classification.shouldSuggestReply
            ? `Turn #${threadCheck.nextTurnNumber} · ${classification.why}`
            : classification.why,
      });

      if (!inserted) {
        duplicateCount += 1;
        continue;
      }

      if (botCheck.isBot) botFilteredCount += 1;
      if (!botCheck.isBot && !threadCheck.allow) threadCappedCount += 1;
      filteredCounts[classification.relevanceClass] += 1;

      if (classification.shouldSuggestReply) {
        // Update CRM (inbound reply clears 48h cooldown & boosts warmth!) + record their turn
        const person = params.store.recordPersonInteraction({
          handle: t.authorHandle,
          displayName: t.authorName,
          followers: t.authorFollowers,
          direction: 'inbound_received',
          topic: classification.category.replace('_', ' '),
          now,
        });

        const threadRoot =
          priorTurns[0]?.threadRootPostId ?? t.inReplyToId ?? t.id;
        params.store.appendConversationTurn({
          conversationId: record.id,
          threadRootPostId: threadRoot,
          speaker: 'them',
          postId: t.id,
          authorHandle: t.authorHandle,
          text: t.text,
        });

        const options = await generateThreeReplyOptions({
          tweet: t,
          account: target,
          topic: classification.category.replace('_', ' '),
          parentPostText: t.quotedText ?? priorTurns.at(-1)?.text ?? null,
          inboundCategory: classification.category,
          threadHistory: priorTurns,
          person,
          store: params.store,
          generatedSource: 'inbound_scan',
          geminiApiKey: params.useGemini ? params.geminiApiKey : undefined,
          geminiJson: params.geminiJson,
        });
        params.store.upsertReplySuggestion({
          conversationId: record.id,
          socialAccountId: target.id,
          suggestedText: options[0]?.text ?? '',
          alternativeSuggestions: options,
          generatedByModel: options[0]?.generatedByModel ?? null,
          generatedSource: 'inbound_scan',
          status: 'pending',
        });
      } else {
        params.store.updateConversationStatus(record.id, 'skipped');
      }

      newItems.push(params.store.getConversation(record.id)!);
    }
  }

  const actionableCount = newItems.filter((i) => i.status !== 'skipped').length;
  const filteredOutCount = newItems.filter((i) => i.status === 'skipped').length;

  return {
    scannedHandles: accounts.map((a) => `@${a.handle}`),
    fetchedCount: rawTweets.length,
    newCount: newItems.length,
    actionableCount,
    filteredOutCount,
    botFilteredCount,
    threadCappedCount,
    filteredCounts,
    duplicateCount,
    highPriorityCount: newItems.filter((i) => i.priority === 'high' && i.status !== 'skipped').length,
    items: newItems,
  };
}
