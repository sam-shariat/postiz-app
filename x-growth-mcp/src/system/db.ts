import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { cleanXHandle } from '../apify.js';
import { DEFAULT_REPLY_LIST_HANDLES } from '../config.js';
import type { AccountVoiceFingerprint } from '../mcp/profile.js';

const X_SNOWFLAKE_EPOCH_MS = 1288834974657n;
const MIN_PLAUSIBLE_TWEET_MS = Date.UTC(2012, 0, 1);
const MAX_PLAUSIBLE_TWEET_MS = Date.UTC(2040, 0, 1);

/**
 * Decodes the creation timestamp embedded in an X (Twitter) 64-bit Snowflake ID.
 * Returns null for synthetic/short IDs so callers can fall back to discovered_at.
 */
export function extractTweetTimestampIso(tweetId: string): string | null {
  const clean = tweetId.trim();
  if (!/^\d{15,20}$/.test(clean)) return null;
  try {
    const ms = Number((BigInt(clean) >> 22n) + X_SNOWFLAKE_EPOCH_MS);
    if (!Number.isFinite(ms) || ms < MIN_PLAUSIBLE_TWEET_MS || ms > MAX_PLAUSIBLE_TWEET_MS) {
      return null;
    }
    return new Date(ms).toISOString();
  } catch {
    return null;
  }
}

export type AccountType = 'personal' | 'brand';
export type CampaignStatus = 'draft' | 'active' | 'paused' | 'completed' | 'archived';
export type CampaignPostStatus =
  | 'idea'
  | 'draft'
  | 'needs_review'
  | 'approved'
  | 'scheduled'
  | 'published'
  | 'failed'
  | 'archived';

export type ContentPillar =
  | 'defi_education'
  | 'product_demo'
  | 'opinion_contrarian'
  | 'market_commentary'
  | 'founder_update'
  | 'christmas';

export type ConversationType = 'outbound' | 'inbound_reply' | 'inbound_mention';
export type ConversationStatus =
  | 'new'
  | 'saved'
  | 'copied'
  | 'published'
  | 'skipped'
  | 'remind_later';

export type InboundRelevanceClass =
  | 'direct_reply'
  | 'meaningful_mention'
  | 'tag_only'
  | 'spam'
  | 'unrelated_mention';

export type InboundCategory =
  | 'question'
  | 'product_feedback'
  | 'support_request'
  | 'positive_feedback'
  | 'criticism'
  | 'partnership'
  | 'spam'
  | 'irrelevant';

export type SuggestionStyle = 'insightful' | 'opinionated' | 'conversational';
export type ReplyMode = 'short_admiration' | 'self_build' | 'builder_take';

export interface ReplyMixConfig {
  shortAdmirationPct: number;
  selfBuildPct: number;
  builderTakePct: number;
  whatImBuilding: string;
}

export const DEFAULT_REPLY_MIX: ReplyMixConfig = {
  shortAdmirationPct: 50,
  selfBuildPct: 10,
  builderTakePct: 40,
  whatImBuilding:
    'Setova (non-custodial AI crypto portfolio & AutoBuy on Base), BaseTree (Base builder link hub), and an early-stage AI social growth tool',
};

export function normalizeReplyMix(partial?: Partial<ReplyMixConfig> | null): ReplyMixConfig {
  const rawAdm =
    typeof partial?.shortAdmirationPct === 'number' && Number.isFinite(partial.shortAdmirationPct)
      ? Math.round(partial.shortAdmirationPct)
      : DEFAULT_REPLY_MIX.shortAdmirationPct;
  const shortAdmirationPct = Math.max(0, Math.min(100, rawAdm));

  const rawSelf =
    typeof partial?.selfBuildPct === 'number' && Number.isFinite(partial.selfBuildPct)
      ? Math.round(partial.selfBuildPct)
      : DEFAULT_REPLY_MIX.selfBuildPct;
  const selfBuildPct = Math.max(0, Math.min(100 - shortAdmirationPct, rawSelf));
  const builderTakePct = Math.max(0, 100 - shortAdmirationPct - selfBuildPct);
  const whatImBuilding =
    typeof partial?.whatImBuilding === 'string' && partial.whatImBuilding.trim().length > 0
      ? partial.whatImBuilding.trim().slice(0, 400)
      : DEFAULT_REPLY_MIX.whatImBuilding;

  return {
    shortAdmirationPct,
    selfBuildPct,
    builderTakePct,
    whatImBuilding,
  };
}

export type WarmthTier = 'stranger' | 'engaged' | 'warm' | 'mutual' | 'advocate' | 'vip';

export type PersonLinkRelationship =
  | 'built_project'
  | 'founder_company'
  | 'personal_site'
  | 'social_profile'
  | 'github_profile'
  | 'newsletter_blog'
  | 'community_link'
  | 'other';

export interface PersonLinkIntel {
  url: string;
  finalUrl: string;
  title: string;
  description: string;
  summary: string;
  relationship: PersonLinkRelationship;
  relationshipLabel: string;
  relationshipReason: string;
  fetchedAt: string;
}

export interface PersonRecord {
  handle: string;
  displayName: string;
  followers: number;
  followingCount: number;
  verified: boolean;
  bio: string;
  websiteUrl: string | null;
  bioLinks: string[];
  location: string | null;
  joinedAt: string | null;
  pinnedPostId: string | null;
  pinnedPostText: string | null;
  pinnedPostUrl: string | null;
  profileFetchedAt: string | null;
  linkIntel: PersonLinkIntel | null;
  isMutual: boolean;
  warmthTier: WarmthTier;
  ourRepliesCount: number;
  theirRepliesCount: number;
  replyBackRate: number; // 0..1
  topics: string[];
  notes: string;
  lastInteractedAt: string | null;
  cooldownUntil: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ConversationTurnRecord {
  id: string;
  conversationId: string;
  threadRootPostId: string | null;
  turnNumber: number;
  speaker: 'them' | 'us';
  postId: string | null;
  authorHandle: string;
  text: string;
  createdAt: string;
}

export type DispatchActionType = 'reply' | 'quote_tweet';
export type DispatchStatus = 'queued' | 'sending' | 'sent' | 'failed' | 'cancelled' | 'needs_manual_post';

export interface DispatchQueueRecord {
  id: string;
  conversationId: string;
  socialAccountId: string;
  accountHandle: string;
  actionType: DispatchActionType;
  targetPostId: string;
  targetPostUrl: string;
  replyText: string;
  approvedBy: 'telegram' | 'mcp';
  approvedAt: string;
  scheduledSendAt: string;
  sentAt: string | null;
  sentPostId: string | null;
  status: DispatchStatus;
  lastError: string | null;
  createdAt: string;
  updatedAt: string;
}

export type FeedbackSourceType = 'campaign_post' | 'outbound_reply' | 'inbound_reply';

export interface PerformanceFeedbackRecord {
  id: string;
  socialAccountId: string;
  accountHandle: string;
  sourceType: FeedbackSourceType;
  sourceId: string;
  postId: string | null;
  hookCode: string | null;
  contentPillar: string | null;
  targetAuthorHandle: string | null;
  authorRepliedBack: boolean;
  bookmarks: number;
  replies: number;
  quotes: number;
  impressions: number;
  profileClicks: number;
  phoenixScore: number;
  measuredAt: string;
}

export type VoiceReplyPosture =
  | 'peer_builder'
  | 'product_educator'
  | 'contrarian_analyst'
  | 'supportive_founder';

export interface VoiceBlendEntry {
  handle: string;
  role: 'owner' | 'reference';
  weightPct: number;
  note?: string;
}

export interface VoiceStyleSettings {
  replyPosture: VoiceReplyPosture;
  targetReplyWords: { min: number; max: number };
  lowercaseRepliesMode: 'auto' | 'always' | 'never';
  trailingPeriodMode: 'auto' | 'omit' | 'keep';
  allowHashtags: boolean;
  allowEmojis: 'none' | 'sparingly' | 'moderate';
  customVoiceNotes: string;
}

export interface PersistentVoiceProfile {
  role: string;
  tone: string[];
  preferredTopics: string[];
  topicsToAvoid: string[];
  typicalLengthChars: { min: number; max: number };
  vocabularyRules: string[];
  productKnowledge: string[];
  audienceProfile: string;
  engagementGoals: string[];
  historicalWinners: Array<{ url: string; text: string; phoenixScore: number }>;
  analyzedFingerprint?: AccountVoiceFingerprint;
  lastAnalyzedAt?: string;
  inspirationMix?: VoiceBlendEntry[];
  styleSettings?: VoiceStyleSettings;
}

export interface SocialAccountRecord {
  id: string;
  platform: 'x';
  handle: string;
  accountType: AccountType;
  displayName: string;
  voiceProfile: PersistentVoiceProfile;
  watchlist: string[];
  connectedIntegrationId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CampaignRecord {
  id: string;
  name: string;
  projectName: string | null;
  projectUrl: string | null;
  description: string | null;
  startDate: string;
  endDate: string;
  status: CampaignStatus;
  createdAt: string;
  updatedAt: string;
}

export interface ReplyStyleExampleRecord {
  id: string;
  authorHandle: string;
  targetContext: string;
  replyText: string;
  likes: number;
  replies: number;
  patternTag: string;
  source: 'seed' | 'harvested' | 'manual';
  createdAt: string;
}

export interface CustomPromptConfig {
  replyExtraRules: string;
  postExtraRules: string;
  includeProductFactsOnPersonal: boolean;
  maxReplyChars: number;
  allowedLanguages: string[];
  replyMix: ReplyMixConfig;
  customReplyPromptOverride: string;
  customGitHubPromptOverride: string;
  customPlaybookPromptOverride: string;
}

export interface EcosystemPlaybookRecord {
  id: string;
  slug: string;
  name: string;
  enabled: boolean;
  description: string;
  targetAccounts: string[];
  mentionHandles: string[];
  tagsKeywords: string[];
  communityWatchlist: string[];
  contentAngles: string[];
  promptRules: string;
  maxMentionsPerPost: number;
  includeInReplies: boolean;
  includeInGithub: boolean;
  createdAt: string;
  updatedAt: string;
}

export type SkipReasonCode =
  | 'off_topic'
  | 'too_ai_or_wrong_tone'
  | 'low_value_author'
  | 'non_english'
  | 'already_covered'
  | 'too_late_stale'
  | 'not_worth_replying'
  | 'other';

export type PreferenceEventType = 'skip' | 'edit' | 'approve' | 'publish';

export interface PreferenceEventRecord {
  id: string;
  workspaceId: string;
  socialAccountId: string;
  accountHandle: string;
  eventType: PreferenceEventType;
  conversationId: string | null;
  targetAuthorHandle: string | null;
  targetPostText: string | null;
  targetTopic: string | null;
  originalAiText: string | null;
  finalHumanText: string | null;
  editDistancePct: number;
  skipReasonCode: SkipReasonCode | null;
  skipNote: string | null;
  createdAt: string;
}

export interface AuthorSignalRecord {
  workspaceId: string;
  handle: string;
  skipStrikes: number;
  autoMuted: boolean;
  lastSkipReason: SkipReasonCode | null;
  lastSkipNote: string | null;
  updatedAt: string;
}

export type AccountPostType = 'original' | 'reply' | 'quote' | 'thread_part';
export type AccountCorpusRole = 'own' | 'reference';

export interface AccountPostRecord {
  id: string;
  workspaceId: string;
  accountHandle: string;
  socialAccountId: string | null;
  corpusRole: AccountCorpusRole;
  xPostId: string;
  postType: AccountPostType;
  inReplyToHandle: string | null;
  inReplyToText: string | null;
  url: string;
  text: string;
  cleanText: string;
  charCount: number;
  wordCount: number;
  likes: number;
  replies: number;
  reposts: number;
  quotes: number;
  bookmarks: number;
  views: number;
  phoenixScore: number;
  postedAt: string;
  collectedAt: string;
}

export interface GitHubRepoRecord {
  id: string;
  owner: string;
  repo: string;
  fullName: string;
  branch: string;
  projectName: string;
  projectUrl: string | null;
  accountHandle: string;
  campaignId: string | null;
  minFilesChanged: number;
  minLinesChanged: number;
  minCommits: number;
  autoPushPostizDraft: boolean;
  enabled: boolean;
  lastCommitSha: string | null;
  lastCheckedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export type GitHubPushEventStatus = 'draft_ready' | 'scheduled' | 'posted' | 'ignored' | 'skipped';

export interface GitHubPushEventRecord {
  id: string;
  repoId: string | null;
  repoFullName: string;
  branch: string;
  headSha: string;
  compareUrl: string | null;
  commitCount: number;
  filesChanged: number;
  additions: number;
  deletions: number;
  commitMessages: string[];
  changedFiles: string[];
  isMajor: boolean;
  majorReason: string;
  generatedPostText: string | null;
  accountHandle: string;
  campaignPostId: string | null;
  postizPostId: string | null;
  status: GitHubPushEventStatus;
  createdAt: string;
  updatedAt: string;
}

export const DEFAULT_CUSTOM_PROMPT_CONFIG: CustomPromptConfig = {
  replyExtraRules:
    'Write like a warm, real indie Web3 & AI builder chatting on X. Keep ~50% of replies ultra-short 2-6 word casual admiration/reactions (e.g. "Amazing stats!", "already burning though 🔥 in a good way"), ~10% natural peer mentions of what I am building (Setova, BaseTree, or my AI social growth tool — zero sales pitch or links), and ~40% warm builder takes/questions.',
  postExtraRules:
    'Lead with a sharp concrete observation, metric, or builder lesson in under 12 words. Zero AI clichés, zero hashtags, zero links in tweet 1.',
  includeProductFactsOnPersonal: false,
  maxReplyChars: 165,
  allowedLanguages: ['en'],
  replyMix: DEFAULT_REPLY_MIX,
  customReplyPromptOverride: '',
  customGitHubPromptOverride: '',
  customPlaybookPromptOverride: '',
};

export interface CampaignPostRecord {
  id: string;
  campaignId: string;
  socialAccountId: string;
  accountHandle: string;
  accountType: AccountType;
  dayNumber: number;
  title: string;
  content: string;
  contentPillar: ContentPillar;
  hookCode: string | null;
  flexibleTiming: boolean;
  mediaUrls: string[];
  scheduledAt: string | null;
  publishedAt: string | null;
  postizPostId: string | null;
  status: CampaignPostStatus;
  auditStatus: string | null;
  lastError: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ReplyOption {
  style: SuggestionStyle;
  replyMode?: ReplyMode;
  text: string;
  charCount: number;
  auditStatus: string;
  groxScore?: 0 | 1 | 2 | 3;
  groxReason?: string;
  generatedByModel?: string | null;
  generatedSource?: string | null;
}

export interface ConversationRecord {
  id: string;
  socialAccountId: string;
  accountHandle: string;
  sourcePostId: string;
  parentPostId: string | null;
  parentPostText: string | null;
  authorHandle: string;
  authorFollowers: number;
  originalPostUrl: string;
  originalPostText: string;
  conversationType: ConversationType;
  inboundCategory: InboundCategory | null;
  inboundRelevance: InboundRelevanceClass | null;
  recommendedAction: 'reply' | 'quote_tweet' | 'skip' | null;
  priority: 'high' | 'normal' | 'low';
  topic: string | null;
  relevanceScore: number;
  scoreBreakdown: Record<string, number>;
  whyRelevant: string | null;
  status: ConversationStatus;
  remindAt: string | null;
  postCreatedAt: string | null;
  archivedAt: string | null;
  discoveredAt: string;
  updatedAt: string;
  suggestion?: ReplySuggestionRecord | null;
}

export interface ReplySuggestionRecord {
  id: string;
  conversationId: string;
  socialAccountId: string;
  suggestedText: string;
  alternativeSuggestions: ReplyOption[];
  generatedByModel?: string | null;
  generatedSource?: string | null;
  status: 'pending' | 'approved' | 'copied' | 'published' | 'skipped';
  createdAt: string;
  updatedAt: string;
}

export interface NotificationRecord {
  id: string;
  conversationId: string;
  telegramMessageId: string | null;
  notificationType: string;
  status: 'sent' | 'acknowledged' | 'failed';
  sentAt: string;
}

export interface EngagementMetricRecord {
  id: string;
  socialAccountId: string;
  postId: string;
  impressions: number;
  likes: number;
  replies: number;
  reposts: number;
  quotes: number;
  bookmarks: number;
  profileVisits: number;
  followersCount: number;
  collectedAt: string;
}

export interface SyncCursorRecord {
  cursorKey: string;
  lastSeenAt: string | null;
  lastSeenId: string | null;
  lastSuccessAt: string | null;
  lastError: string | null;
  consecutiveFailures: number;
}

export interface MediaAssetRecord {
  id: string;
  path: string;
  name: string;
  sourceUrl: string | null;
  createdAt: string;
}

export type RegenerationSteerSurface = 'reply' | 'github' | 'playbook';

export interface RegenerationSteerRecord {
  id: string;
  workspaceId: string;
  socialAccountId: string;
  surface: RegenerationSteerSurface;
  targetId: string | null;
  presets: string[];
  customNote: string | null;
  targetSnippet: string | null;
  createdAt: string;
}

export interface RankingWeights {
  topicRelevance: number;
  conversationPotential: number;
  freshness: number;
  audienceRelevance: number;
  engagementPotential: number;
}

export const DEFAULT_RANKING_WEIGHTS: RankingWeights = {
  topicRelevance: 0.30,
  conversationPotential: 0.25,
  freshness: 0.20,
  audienceRelevance: 0.15,
  engagementPotential: 0.10,
};

const VERIFIED_SETOVA_PRODUCT_FACTS = [
  'Setova is a consumer non-custodial portfolio app: users keep control of their own smart wallet keys; Setova never takes custody.',
  'Users can buy multi-token Sets (crypto + tokenized stocks like BTC/ETH on Base and NVDAx/ANTx on Solana, $0.20 minimum) in one tap.',
  'Supports AutoBuy (DCA via user-signed bounded ZeroDev Kernel session keys), spot limit orders / TP-SL, Hyperliquid perps with deterministic preflight sizing, and AI risk checks.',
  'Setova Connect MCP lets users connect their crypto wallet to ChatGPT, Claude, Cursor, or any MCP client to read live portfolios and stage crypto, tokenized stock, limit-order, and perp trade reviews. AI prepares the review; only the user wallet signs.',
  'Never fabricate user counts, volume, TVL, APY, returns, or unshipped features.',
];

export interface PeerReplySample {
  id: string;
  authorHandle: string;
  text: string;
  likes: number;
  replies: number;
  wordCount: number;
  humanityScore: number;
  authorEngaged: boolean;
}

export interface ThreadVibeSummary {
  medianWords: number;
  lowercasePct: number;
  questionPct: number;
  avgLikes: number;
  dominantTone: string;
}

export interface ThreadPeerRepliesRecord {
  sourcePostId: string;
  postUrl: string;
  authorHandle: string;
  scannedCount: number;
  peerReplies: PeerReplySample[];
  vibeSummary: ThreadVibeSummary;
  fetchedAt: string;
}

export type BrowserLikeStatus =
  | 'disabled_blocked'
  | 'liked'
  | 'already_liked'
  | 'rate_limited'
  | 'failed';

export interface BrowserLikeRecord {
  id: string;
  accountHandle: string;
  conversationId: string | null;
  tweetId: string;
  postUrl: string;
  status: BrowserLikeStatus;
  error: string | null;
  createdAt: string;
}

export type BrowserReplyStatus =
  | 'disabled_blocked'
  | 'replied'
  | 'already_replied'
  | 'rate_limited'
  | 'failed';

export interface BrowserReplyRecord {
  id: string;
  accountHandle: string;
  conversationId: string | null;
  tweetId: string;
  postUrl: string;
  replyText: string;
  replyTweetId: string | null;
  status: BrowserReplyStatus;
  error: string | null;
  createdAt: string;
}

export const DEFAULT_PERSONAL_VOICE: PersistentVoiceProfile = {
  role: 'Web3 & AI builder (@samywalters) — shipping consumer crypto apps, AI agent workflows, and developer tools in public. Optimistic, curious, and technically grounded on X, never cynical or preachy.',
  tone: [
    'optimistic, energized, and curious about what builders are shipping',
    'technically grounded (real architecture, infra, UX, and protocol mechanics) without sounding cynical or critical',
    'short, punchy, and casual like a real builder on X (1 crisp thought, never a 2-sentence essay)',
    'constructive and supportive by default — celebrate clever engineering through specificity, never empty praise',
    'lowercase starts and natural contractions; zero corporate marketing or unsolicited pitching',
  ],
  preferredTopics: [
    'AI agents, MCP tooling, and LLM reliability in production',
    'Web3 UX, smart wallets, Base, and Solana builder infra',
    'DeFi mechanics, onchain markets, and consumer crypto apps',
    'shipping side projects, indie dev workflows, and product design',
    'open-source tools, API design, and real engineering tradeoffs',
  ],
  topicsToAvoid: [
    'cynical nitpicking, contrarian hot-takes for shock value, or dunking on builders',
    'salesy pitching or dropping links in replies (casual peer mentions of what I am building ~10% of the time are fine)',
    'generic hype or wagmi/lfg bro-slang',
    'speculative price calls or financial advice',
    'fabricated revenue or user metrics',
    'politics or unrelated drama',
  ],
  typicalLengthChars: { min: 15, max: 185 },
  vocabularyRules: [
    'Keep replies short (2-6 words for quick admiration/reactions, 7-18 words for builder takes/questions)',
    'No em dashes, en dashes, or semicolons',
    'Never use "It\'s not X, it\'s Y", "Stop X. Start Y.", "The real bottleneck is", "What most teams miss"',
    'No AI clichés: unlock, seamless, game-changer, elevate, leverage, deep dive, solid point, great callout',
    'No dead closers: Thoughts?, Agree?, What do you think?',
    'Zero hashtags, zero links in replies or tweet 1',
  ],
  productKnowledge: [],
  audienceProfile: 'Web3 & AI engineers, indie builders, crypto UX designers, and technical founders on Base, Solana, and AI dev-tool Twitter.',
  engagementGoals: ['real peer-to-peer conversations', 'mutual builder relationships', 'bookmarks', 'authentic technical voice'],
  historicalWinners: [],
};

const SEED_BASE_ECOSYSTEM_PLAYBOOK = {
  slug: 'base',
  name: 'Base Builders',
  enabled: true,
  description:
    'Grow with the Base onchain builder community: ship real demos, smart-wallet UX breakthroughs, BaseScan tx proofs, and thoughtful takes that @base and Base builders naturally amplify.',
  targetAccounts: ['samywalters', 'setova_xyz'],
  mentionHandles: ['@base', '@jessepollak', '@baseapp', '@buildonbase'],
  tagsKeywords: ['Base', 'onchain', 'smart wallet', 'BaseScan', 'miniapps', 'consumer crypto', 'BaseTree'],
  communityWatchlist: [
    'jessepollak',
    'base',
    'buildonbase',
    'wilsoncusack',
    '0xAneri',
    'kabir',
    'brian_armstrong',
  ],
  contentAngles: [
    'Ship real Base demos with a 15-sec clip + put the BaseScan receipt or live link in the +15m self-reply',
    'Break down one real engineering tradeoff building on Base (gas sponsorship, smart wallets, session keys, UX)',
    'Build-in-public milestones for BaseTree & Setova showing concrete before/after user flow',
    'Sharp builder replies & quote-tweets on @base / @jessepollak threads adding real shipping data',
  ],
  promptRules:
    'Write in authentic Base builder culture: optimistic, concrete, shipping-first, zero cringe shill. Mention @base (and @jessepollak ONLY on major shipped demos/milestones, max 1-2 mentions total, never spam-tag). Zero hashtags unless explicitly requested. Put URLs/BaseScan links in the self-reply note, never in tweet 1.',
  maxMentionsPerPost: 2,
  includeInReplies: true,
  includeInGithub: true,
};

const SEED_X_NATIVE_REPLY_EXAMPLES: ReadonlyArray<{
  authorHandle: string;
  targetContext: string;
  replyText: string;
  likes: number;
  replies: number;
  patternTag: string;
}> = [
  {
    authorHandle: 'x_builder_pattern',
    targetContext: 'Shipping AI agents that execute onchain actions',
    replyText: 'the hard part is never the tool call, it is recovering cleanly when the rpc drops mid-flow',
    likes: 64,
    replies: 9,
    patternTag: 'sharp_mechanism',
  },
  {
    authorHandle: 'x_builder_pattern',
    targetContext: 'Debating whether MCP replaces REST APIs for agents',
    replyText: 'mcp is great for discovery, still ends up wrapping a boring typed rest endpoint underneath',
    likes: 92,
    replies: 14,
    patternTag: 'casual_contrarian',
  },
  {
    authorHandle: 'x_builder_pattern',
    targetContext: 'New Base consumer app launch demo video',
    replyText: 'wait how are you handling gas sponsorship on the first tx before they have eth?',
    likes: 41,
    replies: 7,
    patternTag: 'curious_engineer_q',
  },
  {
    authorHandle: 'x_builder_pattern',
    targetContext: 'LLM evaluation benchmark thread',
    replyText: 'evals look clean until real users paste broken json and hit a 429 on step 3',
    likes: 78,
    replies: 11,
    patternTag: 'dry_reality_check',
  },
  {
    authorHandle: 'x_builder_pattern',
    targetContext: 'Comparing Solana vs Base onboarding latency',
    replyText: 'sub-second confirms feel awesome until you have to debug why a blockhash expired silently',
    likes: 53,
    replies: 8,
    patternTag: 'builder_war_story',
  },
  {
    authorHandle: 'x_builder_pattern',
    targetContext: 'Founder debating building custom infra vs using managed SDK',
    replyText: 'managed sdk until it breaks at 2am on a sunday, then you end up writing a thin wrapper anyway',
    likes: 112,
    replies: 16,
    patternTag: 'relatable_builder_take',
  },
  {
    authorHandle: 'x_builder_pattern',
    targetContext: 'Thread about autonomous coding agents',
    replyText: 'honestly the 10x unlock for us was shrinking the tool surface, not upgrading the model',
    likes: 85,
    replies: 12,
    patternTag: 'concrete_counterpoint',
  },
  {
    authorHandle: 'x_builder_pattern',
    targetContext: 'Post on DeFi yield aggregator UX',
    replyText: 'does it auto-exit if the underlying borrow utilization spikes or just alert the user?',
    likes: 34,
    replies: 6,
    patternTag: 'specific_edge_case_q',
  },
  {
    authorHandle: 'x_builder_pattern',
    targetContext: 'Post on crypto consumer retention',
    replyText: 'most apps optimize the launch tweet and forget what day 4 looks like when nobody is watching',
    likes: 71,
    replies: 10,
    patternTag: 'punchy_one_liner',
  },
  {
    authorHandle: 'x_builder_pattern',
    targetContext: 'Discussion about prompt caching & model routing',
    replyText: 'routing cheap models for classification + a big model only for final generation cut our bill ~70%',
    likes: 96,
    replies: 15,
    patternTag: 'tactical_number',
  },
];

export const DEFAULT_BRAND_VOICE: PersistentVoiceProfile = {
  role: 'Brand account (@setova_xyz) — product credibility, educational breakdowns, crisp demos, and announcements.',
  tone: [
    'professional but approachable',
    'product-oriented and concrete',
    'clear, concise, and educational rather than promotional',
    'consistent terminology (non-custodial, smart wallet, Sets, Setova MCP)',
    'standard sentence casing',
  ],
  preferredTopics: [
    'Setova features, demos, and product updates',
    'Setova MCP (ChatGPT, Claude, Cursor wallet workflows)',
    'crypto and tokenized stock Sets (Base & Solana)',
    'DeFi and portfolio management education',
    'limit orders, AutoBuy, perps risk guardrails',
    'non-custodial wallet safety',
  ],
  topicsToAvoid: [
    'unverified product claims or unsupported promises',
    'personal rants or dunking on individuals',
    'speculative market predictions stated as fact',
    'promotional spam or engagement bait',
  ],
  typicalLengthChars: { min: 130, max: 260 },
  vocabularyRules: [
    'No em dashes or en dashes',
    'Never use "It\'s not X, it\'s Y" or "Stop X. Start Y."',
    'No AI clichés: unlock, seamless, game-changer, elevate, leverage, deep dive',
    'Put app.setova.xyz in +15m self-reply, never in tweet 1',
    'Zero hashtags, 0-1 emoji max',
  ],
  productKnowledge: VERIFIED_SETOVA_PRODUCT_FACTS,
  audienceProfile: 'Individual crypto and stock investors, AI power users, and DeFi portfolio managers.',
  engagementGoals: ['product clarity', 'bookmarks', 'profile clicks', 'trust in non-custodial flow'],
  historicalWinners: [],
};

export function resolveDefaultDbPath(): string {
  const fromEnv = process.env.X_GROWTH_DB_PATH?.trim();
  if (fromEnv) return fromEnv;
  const here = path.dirname(fileURLToPath(import.meta.url));
  return path.resolve(here, '../../.state/growth.db');
}

function nowIso(): string {
  return new Date().toISOString();
}

function newId(prefix: string): string {
  return `${prefix}_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
}

function safeJsonParse<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export class GrowthStore {
  readonly db: DatabaseSync;
  readonly dbPath: string;

  constructor(dbPath = resolveDefaultDbPath()) {
    this.dbPath = dbPath;
    if (dbPath !== ':memory:') {
      fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    }
    this.db = new DatabaseSync(dbPath);
    this.db.exec('PRAGMA foreign_keys = ON;');
    if (dbPath !== ':memory:') {
      this.db.exec('PRAGMA journal_mode = WAL;');
    }
    this.migrate();
    this.ensureDefaultAccounts();
  }

  close(): void {
    this.db.close();
  }

  private migrate(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS social_accounts (
        id TEXT PRIMARY KEY,
        platform TEXT NOT NULL DEFAULT 'x',
        handle TEXT NOT NULL UNIQUE COLLATE NOCASE,
        account_type TEXT NOT NULL CHECK(account_type IN ('personal', 'brand')),
        display_name TEXT NOT NULL,
        voice_profile_json TEXT NOT NULL,
        watchlist_json TEXT NOT NULL DEFAULT '[]',
        connected_integration_id TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS campaigns (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        start_date TEXT NOT NULL,
        end_date TEXT NOT NULL,
        status TEXT NOT NULL CHECK(status IN ('draft', 'active', 'paused', 'completed', 'archived')),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS campaign_posts (
        id TEXT PRIMARY KEY,
        campaign_id TEXT NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
        social_account_id TEXT NOT NULL REFERENCES social_accounts(id) ON DELETE CASCADE,
        day_number INTEGER NOT NULL,
        title TEXT NOT NULL,
        content TEXT NOT NULL,
        content_pillar TEXT NOT NULL,
        hook_code TEXT,
        flexible_timing INTEGER NOT NULL DEFAULT 0,
        media_urls_json TEXT NOT NULL DEFAULT '[]',
        scheduled_at TEXT,
        published_at TEXT,
        postiz_post_id TEXT,
        status TEXT NOT NULL CHECK(status IN ('idea', 'draft', 'needs_review', 'approved', 'scheduled', 'published', 'failed', 'archived')),
        audit_status TEXT,
        last_error TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_campaign_posts_campaign ON campaign_posts(campaign_id, day_number);
      CREATE INDEX IF NOT EXISTS idx_campaign_posts_status ON campaign_posts(status);

      CREATE TABLE IF NOT EXISTS conversations (
        id TEXT PRIMARY KEY,
        social_account_id TEXT NOT NULL REFERENCES social_accounts(id) ON DELETE CASCADE,
        source_post_id TEXT NOT NULL,
        parent_post_id TEXT,
        parent_post_text TEXT,
        author_handle TEXT NOT NULL,
        author_followers INTEGER NOT NULL DEFAULT 0,
        original_post_url TEXT NOT NULL,
        original_post_text TEXT NOT NULL,
        conversation_type TEXT NOT NULL CHECK(conversation_type IN ('outbound', 'inbound_reply', 'inbound_mention')),
        inbound_category TEXT,
        inbound_relevance TEXT,
        priority TEXT NOT NULL DEFAULT 'normal' CHECK(priority IN ('high', 'normal', 'low')),
        topic TEXT,
        relevance_score REAL NOT NULL DEFAULT 0,
        score_breakdown_json TEXT NOT NULL DEFAULT '{}',
        why_relevant TEXT,
        status TEXT NOT NULL DEFAULT 'new' CHECK(status IN ('new', 'saved', 'copied', 'published', 'skipped', 'remind_later')),
        remind_at TEXT,
        post_created_at TEXT,
        archived_at TEXT,
        discovered_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(social_account_id, source_post_id, conversation_type)
      );

      CREATE INDEX IF NOT EXISTS idx_conversations_type_status ON conversations(conversation_type, status, relevance_score DESC);

      CREATE TABLE IF NOT EXISTS reply_suggestions (
        id TEXT PRIMARY KEY,
        conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
        social_account_id TEXT NOT NULL REFERENCES social_accounts(id) ON DELETE CASCADE,
        suggested_text TEXT NOT NULL,
        alternative_suggestions_json TEXT NOT NULL DEFAULT '[]',
        generated_by_model TEXT,
        generated_source TEXT,
        status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending', 'approved', 'copied', 'published', 'skipped')),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(conversation_id)
      );

      CREATE TABLE IF NOT EXISTS notifications (
        id TEXT PRIMARY KEY,
        conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
        telegram_message_id TEXT,
        notification_type TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'sent' CHECK(status IN ('sent', 'acknowledged', 'failed')),
        sent_at TEXT NOT NULL,
        UNIQUE(conversation_id, notification_type)
      );

      CREATE TABLE IF NOT EXISTS engagement_metrics (
        id TEXT PRIMARY KEY,
        social_account_id TEXT NOT NULL REFERENCES social_accounts(id) ON DELETE CASCADE,
        post_id TEXT NOT NULL,
        impressions INTEGER NOT NULL DEFAULT 0,
        likes INTEGER NOT NULL DEFAULT 0,
        replies INTEGER NOT NULL DEFAULT 0,
        reposts INTEGER NOT NULL DEFAULT 0,
        quotes INTEGER NOT NULL DEFAULT 0,
        bookmarks INTEGER NOT NULL DEFAULT 0,
        profile_visits INTEGER NOT NULL DEFAULT 0,
        followers_count INTEGER NOT NULL DEFAULT 0,
        collected_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_metrics_account_collected ON engagement_metrics(social_account_id, collected_at DESC);

      CREATE TABLE IF NOT EXISTS sync_cursors (
        cursor_key TEXT PRIMARY KEY,
        last_seen_at TEXT,
        last_seen_id TEXT,
        last_success_at TEXT,
        last_error TEXT,
        consecutive_failures INTEGER NOT NULL DEFAULT 0
      );

      CREATE TABLE IF NOT EXISTS system_settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS media_assets (
        id TEXT PRIMARY KEY,
        path TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        source_url TEXT,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS people (
        handle TEXT PRIMARY KEY,
        display_name TEXT NOT NULL DEFAULT '',
        followers INTEGER NOT NULL DEFAULT 0,
        is_mutual INTEGER NOT NULL DEFAULT 0,
        warmth_tier TEXT NOT NULL DEFAULT 'stranger' CHECK(warmth_tier IN ('stranger', 'engaged', 'warm', 'mutual', 'advocate', 'vip')),
        our_replies_count INTEGER NOT NULL DEFAULT 0,
        their_replies_count INTEGER NOT NULL DEFAULT 0,
        reply_back_rate REAL NOT NULL DEFAULT 0,
        topics_json TEXT NOT NULL DEFAULT '[]',
        notes TEXT NOT NULL DEFAULT '',
        last_interacted_at TEXT,
        cooldown_until TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_people_warmth ON people(warmth_tier, reply_back_rate DESC, last_interacted_at DESC);

      CREATE TABLE IF NOT EXISTS conversation_turns (
        id TEXT PRIMARY KEY,
        conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
        thread_root_post_id TEXT,
        turn_number INTEGER NOT NULL,
        speaker TEXT NOT NULL CHECK(speaker IN ('them', 'us')),
        post_id TEXT,
        author_handle TEXT NOT NULL,
        text TEXT NOT NULL,
        created_at TEXT NOT NULL,
        UNIQUE(conversation_id, turn_number)
      );

      CREATE INDEX IF NOT EXISTS idx_turns_conv ON conversation_turns(conversation_id, turn_number ASC);
      CREATE INDEX IF NOT EXISTS idx_turns_root ON conversation_turns(thread_root_post_id, turn_number ASC);
      CREATE INDEX IF NOT EXISTS idx_turns_author ON conversation_turns(author_handle, created_at DESC);

      CREATE TABLE IF NOT EXISTS dispatch_queue (
        id TEXT PRIMARY KEY,
        conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
        social_account_id TEXT NOT NULL REFERENCES social_accounts(id) ON DELETE CASCADE,
        action_type TEXT NOT NULL CHECK(action_type IN ('reply', 'quote_tweet')),
        target_post_id TEXT NOT NULL,
        target_post_url TEXT NOT NULL,
        reply_text TEXT NOT NULL,
        approved_by TEXT NOT NULL CHECK(approved_by IN ('telegram', 'mcp')),
        approved_at TEXT NOT NULL,
        scheduled_send_at TEXT NOT NULL,
        sent_at TEXT,
        sent_post_id TEXT,
        status TEXT NOT NULL DEFAULT 'queued' CHECK(status IN ('queued', 'sending', 'sent', 'failed', 'cancelled', 'needs_manual_post')),
        last_error TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(conversation_id, action_type)
      );

      CREATE INDEX IF NOT EXISTS idx_dispatch_status_due ON dispatch_queue(status, scheduled_send_at ASC);
      CREATE INDEX IF NOT EXISTS idx_dispatch_account_sent ON dispatch_queue(social_account_id, sent_at DESC);

      CREATE TABLE IF NOT EXISTS performance_feedback (
        id TEXT PRIMARY KEY,
        social_account_id TEXT NOT NULL REFERENCES social_accounts(id) ON DELETE CASCADE,
        source_type TEXT NOT NULL CHECK(source_type IN ('campaign_post', 'outbound_reply', 'inbound_reply')),
        source_id TEXT NOT NULL,
        post_id TEXT,
        hook_code TEXT,
        content_pillar TEXT,
        target_author_handle TEXT,
        author_replied_back INTEGER NOT NULL DEFAULT 0,
        bookmarks INTEGER NOT NULL DEFAULT 0,
        replies INTEGER NOT NULL DEFAULT 0,
        quotes INTEGER NOT NULL DEFAULT 0,
        impressions INTEGER NOT NULL DEFAULT 0,
        profile_clicks INTEGER NOT NULL DEFAULT 0,
        phoenix_score REAL NOT NULL DEFAULT 0,
        measured_at TEXT NOT NULL,
        UNIQUE(social_account_id, source_type, source_id)
      );

      CREATE INDEX IF NOT EXISTS idx_feedback_account_score ON performance_feedback(social_account_id, phoenix_score DESC);

      CREATE TABLE IF NOT EXISTS reply_style_examples (
        id TEXT PRIMARY KEY,
        author_handle TEXT NOT NULL,
        target_context TEXT NOT NULL DEFAULT '',
        reply_text TEXT NOT NULL UNIQUE,
        likes INTEGER NOT NULL DEFAULT 0,
        replies INTEGER NOT NULL DEFAULT 0,
        pattern_tag TEXT NOT NULL DEFAULT 'x_native',
        source TEXT NOT NULL DEFAULT 'seed' CHECK(source IN ('seed', 'harvested', 'manual')),
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS github_repos (
        id TEXT PRIMARY KEY,
        owner TEXT NOT NULL,
        repo TEXT NOT NULL,
        branch TEXT NOT NULL DEFAULT 'main',
        project_name TEXT NOT NULL,
        project_url TEXT,
        account_handle TEXT NOT NULL DEFAULT 'samywalters',
        campaign_id TEXT,
        min_files_changed INTEGER NOT NULL DEFAULT 3,
        min_lines_changed INTEGER NOT NULL DEFAULT 80,
        min_commits INTEGER NOT NULL DEFAULT 1,
        auto_push_postiz_draft INTEGER NOT NULL DEFAULT 0,
        enabled INTEGER NOT NULL DEFAULT 1,
        last_commit_sha TEXT,
        last_checked_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(owner, repo)
      );

      CREATE TABLE IF NOT EXISTS github_push_events (
        id TEXT PRIMARY KEY,
        repo_id TEXT REFERENCES github_repos(id) ON DELETE SET NULL,
        repo_full_name TEXT NOT NULL,
        branch TEXT NOT NULL,
        head_sha TEXT NOT NULL,
        compare_url TEXT,
        commit_count INTEGER NOT NULL DEFAULT 1,
        files_changed INTEGER NOT NULL DEFAULT 0,
        additions INTEGER NOT NULL DEFAULT 0,
        deletions INTEGER NOT NULL DEFAULT 0,
        commit_messages_json TEXT NOT NULL DEFAULT '[]',
        changed_files_json TEXT NOT NULL DEFAULT '[]',
        is_major INTEGER NOT NULL DEFAULT 0,
        major_reason TEXT NOT NULL DEFAULT '',
        generated_post_text TEXT,
        account_handle TEXT NOT NULL DEFAULT 'samywalters',
        campaign_post_id TEXT,
        postiz_post_id TEXT,
        status TEXT NOT NULL DEFAULT 'draft_ready' CHECK(status IN ('draft_ready', 'scheduled', 'posted', 'ignored', 'skipped')),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(repo_full_name, head_sha)
      );

      CREATE INDEX IF NOT EXISTS idx_gh_events_created ON github_push_events(created_at DESC);

      CREATE TABLE IF NOT EXISTS ecosystem_playbooks (
        id TEXT PRIMARY KEY,
        slug TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        enabled INTEGER NOT NULL DEFAULT 1,
        description TEXT NOT NULL DEFAULT '',
        target_accounts_json TEXT NOT NULL DEFAULT '["samywalters"]',
        mention_handles_json TEXT NOT NULL DEFAULT '[]',
        tags_keywords_json TEXT NOT NULL DEFAULT '[]',
        community_watchlist_json TEXT NOT NULL DEFAULT '[]',
        content_angles_json TEXT NOT NULL DEFAULT '[]',
        prompt_rules TEXT NOT NULL DEFAULT '',
        max_mentions_per_post INTEGER NOT NULL DEFAULT 2,
        include_in_replies INTEGER NOT NULL DEFAULT 1,
        include_in_github INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS preference_events (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL DEFAULT 'default',
        social_account_id TEXT NOT NULL REFERENCES social_accounts(id) ON DELETE CASCADE,
        event_type TEXT NOT NULL CHECK(event_type IN ('skip', 'edit', 'approve', 'publish')),
        conversation_id TEXT,
        target_author_handle TEXT,
        target_post_text TEXT,
        target_topic TEXT,
        original_ai_text TEXT,
        final_human_text TEXT,
        edit_distance_pct REAL NOT NULL DEFAULT 0,
        skip_reason_code TEXT,
        skip_note TEXT,
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_pref_events_acct_type ON preference_events(social_account_id, event_type, created_at DESC);

      CREATE TABLE IF NOT EXISTS author_signals (
        workspace_id TEXT NOT NULL DEFAULT 'default',
        handle TEXT NOT NULL,
        skip_strikes INTEGER NOT NULL DEFAULT 0,
        auto_muted INTEGER NOT NULL DEFAULT 0,
        last_skip_reason TEXT,
        last_skip_note TEXT,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (workspace_id, handle)
      );

      CREATE TABLE IF NOT EXISTS account_posts (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL DEFAULT 'default',
        account_handle TEXT NOT NULL,
        social_account_id TEXT,
        corpus_role TEXT NOT NULL DEFAULT 'own' CHECK(corpus_role IN ('own', 'reference')),
        x_post_id TEXT NOT NULL,
        post_type TEXT NOT NULL CHECK(post_type IN ('original', 'reply', 'quote', 'thread_part')),
        in_reply_to_handle TEXT,
        in_reply_to_text TEXT,
        url TEXT NOT NULL,
        text TEXT NOT NULL,
        clean_text TEXT NOT NULL,
        char_count INTEGER NOT NULL DEFAULT 0,
        word_count INTEGER NOT NULL DEFAULT 0,
        likes INTEGER NOT NULL DEFAULT 0,
        replies INTEGER NOT NULL DEFAULT 0,
        reposts INTEGER NOT NULL DEFAULT 0,
        quotes INTEGER NOT NULL DEFAULT 0,
        bookmarks INTEGER NOT NULL DEFAULT 0,
        views INTEGER NOT NULL DEFAULT 0,
        phoenix_score REAL NOT NULL DEFAULT 0,
        posted_at TEXT NOT NULL,
        collected_at TEXT NOT NULL,
        UNIQUE(workspace_id, account_handle, x_post_id)
      );

      CREATE INDEX IF NOT EXISTS idx_acct_posts_handle_phoenix ON account_posts(account_handle, post_type, phoenix_score DESC);
      CREATE INDEX IF NOT EXISTS idx_acct_posts_handle_posted ON account_posts(account_handle, posted_at DESC);

      CREATE TABLE IF NOT EXISTS thread_peer_replies (
        source_post_id TEXT PRIMARY KEY,
        post_url TEXT NOT NULL,
        author_handle TEXT NOT NULL,
        scanned_count INTEGER NOT NULL DEFAULT 0,
        peer_replies_json TEXT NOT NULL DEFAULT '[]',
        vibe_summary_json TEXT NOT NULL DEFAULT '{}',
        fetched_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS browser_likes (
        id TEXT PRIMARY KEY,
        account_handle TEXT NOT NULL,
        conversation_id TEXT,
        tweet_id TEXT NOT NULL,
        post_url TEXT NOT NULL,
        status TEXT NOT NULL,
        error TEXT,
        created_at TEXT NOT NULL,
        UNIQUE(account_handle, tweet_id)
      );

      CREATE INDEX IF NOT EXISTS idx_browser_likes_acct_created ON browser_likes(account_handle, status, created_at DESC);

      CREATE TABLE IF NOT EXISTS browser_replies (
        id TEXT PRIMARY KEY,
        account_handle TEXT NOT NULL,
        conversation_id TEXT,
        tweet_id TEXT NOT NULL,
        post_url TEXT NOT NULL,
        reply_text TEXT NOT NULL DEFAULT '',
        reply_tweet_id TEXT,
        status TEXT NOT NULL,
        error TEXT,
        created_at TEXT NOT NULL,
        UNIQUE(account_handle, tweet_id)
      );

      CREATE INDEX IF NOT EXISTS idx_browser_replies_acct_created ON browser_replies(account_handle, status, created_at DESC);

      CREATE TABLE IF NOT EXISTS regeneration_steers (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL DEFAULT 'default',
        social_account_id TEXT NOT NULL REFERENCES social_accounts(id) ON DELETE CASCADE,
        surface TEXT NOT NULL CHECK(surface IN ('reply', 'github', 'playbook')),
        target_id TEXT,
        presets_json TEXT NOT NULL DEFAULT '[]',
        custom_note TEXT,
        target_snippet TEXT,
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_regen_steers_acct_created ON regeneration_steers(social_account_id, created_at DESC);
    `);

    // Safe additive column migrations for existing SQLite volumes
    const convCols = this.db
      .prepare('PRAGMA table_info(conversations)')
      .all() as Array<{ name?: string }>;
    if (!convCols.some((c) => c.name === 'inbound_relevance')) {
      this.db.exec('ALTER TABLE conversations ADD COLUMN inbound_relevance TEXT');
    }
    if (!convCols.some((c) => c.name === 'recommended_action')) {
      this.db.exec('ALTER TABLE conversations ADD COLUMN recommended_action TEXT');
    }
    if (!convCols.some((c) => c.name === 'post_created_at')) {
      this.db.exec('ALTER TABLE conversations ADD COLUMN post_created_at TEXT');
    }
    if (!convCols.some((c) => c.name === 'archived_at')) {
      this.db.exec('ALTER TABLE conversations ADD COLUMN archived_at TEXT');
    }

    const sugCols = this.db
      .prepare('PRAGMA table_info(reply_suggestions)')
      .all() as Array<{ name?: string }>;
    if (!sugCols.some((c) => c.name === 'generated_by_model')) {
      this.db.exec('ALTER TABLE reply_suggestions ADD COLUMN generated_by_model TEXT');
    }
    if (!sugCols.some((c) => c.name === 'generated_source')) {
      this.db.exec('ALTER TABLE reply_suggestions ADD COLUMN generated_source TEXT');
    }

    const campCols = this.db
      .prepare('PRAGMA table_info(campaigns)')
      .all() as Array<{ name?: string }>;
    if (!campCols.some((c) => c.name === 'project_name')) {
      this.db.exec('ALTER TABLE campaigns ADD COLUMN project_name TEXT');
    }
    if (!campCols.some((c) => c.name === 'project_url')) {
      this.db.exec('ALTER TABLE campaigns ADD COLUMN project_url TEXT');
    }
    if (!campCols.some((c) => c.name === 'description')) {
      this.db.exec('ALTER TABLE campaigns ADD COLUMN description TEXT');
    }

    const peopleCols = this.db
      .prepare('PRAGMA table_info(people)')
      .all() as Array<{ name?: string }>;
    const addPeopleCol = (name: string, ddl: string) => {
      if (!peopleCols.some((c) => c.name === name)) {
        this.db.exec(`ALTER TABLE people ADD COLUMN ${name} ${ddl}`);
      }
    };
    addPeopleCol('bio', "TEXT NOT NULL DEFAULT ''");
    addPeopleCol('website_url', 'TEXT');
    addPeopleCol('bio_links_json', "TEXT NOT NULL DEFAULT '[]'");
    addPeopleCol('location', 'TEXT');
    addPeopleCol('following_count', 'INTEGER NOT NULL DEFAULT 0');
    addPeopleCol('verified', 'INTEGER NOT NULL DEFAULT 0');
    addPeopleCol('joined_at', 'TEXT');
    addPeopleCol('pinned_post_id', 'TEXT');
    addPeopleCol('pinned_post_text', 'TEXT');
    addPeopleCol('pinned_post_url', 'TEXT');
    addPeopleCol('profile_fetched_at', 'TEXT');
    addPeopleCol('link_intel_json', 'TEXT');

    // Seed X-native human reply examples if empty
    const exCount = this.db.prepare('SELECT COUNT(*) AS c FROM reply_style_examples').get() as { c?: number };
    if ((Number(exCount?.c) || 0) === 0) {
      for (const seed of SEED_X_NATIVE_REPLY_EXAMPLES) {
        this.upsertReplyStyleExample({ ...seed, source: 'seed' });
      }
    }

    // Seed Base Builders ecosystem playbook if none exist yet
    const pbCount = this.db.prepare('SELECT COUNT(*) AS c FROM ecosystem_playbooks').get() as { c?: number };
    if ((Number(pbCount?.c) || 0) === 0) {
      this.upsertPlaybook(SEED_BASE_ECOSYSTEM_PLAYBOOK);
    }
  }

  private ensureDefaultAccounts(): void {
    const existing = this.listAccounts();
    const byHandle = new Map(existing.map((a) => [a.handle.toLowerCase(), a]));
    const existingPersonal = byHandle.get('samywalters');
    if (!existingPersonal) {
      this.upsertAccount({
        handle: 'samywalters',
        accountType: 'personal',
        displayName: 'Sam Shariat (@samywalters)',
        voiceProfile: DEFAULT_PERSONAL_VOICE,
        watchlist: [...DEFAULT_REPLY_LIST_HANDLES],
      });
    } else if (
      existingPersonal.voiceProfile.role.startsWith('Founder voice (@samywalters)') &&
      this.getSetting('personal_voice_v2_migrated') !== '1'
    ) {
      // Upgrade untouched v1 Setova-heavy personal default to Web3/AI builder voice while preserving integrations & watchlist
      this.upsertAccount({
        handle: 'samywalters',
        voiceProfile: {
          ...DEFAULT_PERSONAL_VOICE,
          analyzedFingerprint: existingPersonal.voiceProfile.analyzedFingerprint,
          lastAnalyzedAt: existingPersonal.voiceProfile.lastAnalyzedAt,
          historicalWinners: existingPersonal.voiceProfile.historicalWinners,
        },
      });
      this.setSetting('personal_voice_v2_migrated', '1');
    } else if (this.getSetting('personal_voice_v3_optimistic_migrated') !== '1') {
      // Shift @samywalters personal default toward optimistic, less critical, still-technical builder voice
      this.upsertAccount({
        handle: 'samywalters',
        voiceProfile: {
          ...existingPersonal.voiceProfile,
          role: DEFAULT_PERSONAL_VOICE.role,
          tone: [...DEFAULT_PERSONAL_VOICE.tone],
          topicsToAvoid: Array.from(
            new Set([
              ...DEFAULT_PERSONAL_VOICE.topicsToAvoid,
              ...existingPersonal.voiceProfile.topicsToAvoid,
            ]),
          ),
        },
      });
      this.setSetting('personal_voice_v3_optimistic_migrated', '1');
    }
    if (!byHandle.has('setova_xyz')) {
      this.upsertAccount({
        handle: 'setova_xyz',
        accountType: 'brand',
        displayName: 'Setova (@setova_xyz)',
        voiceProfile: DEFAULT_BRAND_VOICE,
        watchlist: [...DEFAULT_REPLY_LIST_HANDLES],
      });
    }
  }

  // ---- System settings ----

  getSetting(key: string): string | null {
    const row = this.db
      .prepare('SELECT value FROM system_settings WHERE key = ?')
      .get(key) as { value?: string } | undefined;
    return row?.value ?? null;
  }

  setSetting(key: string, value: string): void {
    const ts = nowIso();
    this.db
      .prepare(
        `INSERT INTO system_settings (key, value, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
      )
      .run(key, value, ts);
  }

  isNotificationsPaused(): boolean {
    return this.getSetting('notifications_paused') === '1';
  }

  setNotificationsPaused(paused: boolean): void {
    this.setSetting('notifications_paused', paused ? '1' : '0');
  }

  getRankingWeights(): RankingWeights {
    const raw = this.getSetting('ranking_weights');
    return { ...DEFAULT_RANKING_WEIGHTS, ...safeJsonParse<Partial<RankingWeights>>(raw, {}) };
  }

  setRankingWeights(weights: Partial<RankingWeights>): RankingWeights {
    const merged: RankingWeights = { ...this.getRankingWeights(), ...weights };
    this.setSetting('ranking_weights', JSON.stringify(merged));
    return merged;
  }

  getCustomPromptConfig(): CustomPromptConfig {
    const raw = this.getSetting('custom_prompt_config');
    const parsed = safeJsonParse<Partial<CustomPromptConfig>>(raw, {});
    return {
      ...DEFAULT_CUSTOM_PROMPT_CONFIG,
      ...parsed,
      replyMix: normalizeReplyMix(parsed.replyMix),
    };
  }

  setCustomPromptConfig(patch: Partial<CustomPromptConfig>): CustomPromptConfig {
    const current = this.getCustomPromptConfig();
    const cleanPatch: Partial<CustomPromptConfig> = { ...patch };
    if (patch.allowedLanguages !== undefined) {
      const norm = Array.from(
        new Set(
          patch.allowedLanguages
            .map((l) => l.trim().toLowerCase().slice(0, 8))
            .filter(Boolean),
        ),
      );
      cleanPatch.allowedLanguages = norm.length > 0 ? norm : ['en'];
    }
    if (patch.replyMix !== undefined) {
      cleanPatch.replyMix = normalizeReplyMix({ ...current.replyMix, ...patch.replyMix });
    }
    const merged: CustomPromptConfig = {
      ...current,
      ...cleanPatch,
      replyMix: normalizeReplyMix(cleanPatch.replyMix ?? current.replyMix),
    };
    this.setSetting('custom_prompt_config', JSON.stringify(merged));
    return merged;
  }

  getOutboundTopics(): string[] | null {
    const raw = this.getSetting('outbound_topics');
    if (!raw) return null;
    const parsed = safeJsonParse<string[]>(raw, []);
    return parsed.length > 0 ? parsed : null;
  }

  setOutboundTopics(topics: string[]): string[] {
    const clean = Array.from(new Set(topics.map((t) => t.trim()).filter(Boolean))).slice(0, 25);
    this.setSetting('outbound_topics', JSON.stringify(clean));
    return clean;
  }

  // ---- Reply Style Examples (X-native human pattern bank) ----

  upsertReplyStyleExample(input: {
    authorHandle: string;
    targetContext?: string;
    replyText: string;
    likes?: number;
    replies?: number;
    patternTag?: string;
    source?: 'seed' | 'harvested' | 'manual';
  }): ReplyStyleExampleRecord {
    const cleanReply = input.replyText.trim();
    const handle = cleanXHandle(input.authorHandle || 'x_user').toLowerCase() || 'x_user';
    const ts = nowIso();
    const id = newId('rpat');
    this.db
      .prepare(
        `INSERT INTO reply_style_examples
         (id, author_handle, target_context, reply_text, likes, replies, pattern_tag, source, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(reply_text) DO UPDATE SET
           likes = MAX(reply_style_examples.likes, excluded.likes),
           replies = MAX(reply_style_examples.replies, excluded.replies),
           pattern_tag = excluded.pattern_tag`,
      )
      .run(
        id,
        handle,
        (input.targetContext ?? '').trim().slice(0, 220),
        cleanReply,
        Math.max(0, Number(input.likes) || 0),
        Math.max(0, Number(input.replies) || 0),
        (input.patternTag ?? 'x_native').trim() || 'x_native',
        input.source ?? 'manual',
        ts,
      );
    const row = this.db
      .prepare('SELECT * FROM reply_style_examples WHERE reply_text = ?')
      .get(cleanReply) as Record<string, unknown>;
    return {
      id: String(row.id),
      authorHandle: String(row.author_handle),
      targetContext: String(row.target_context ?? ''),
      replyText: String(row.reply_text),
      likes: Number(row.likes) || 0,
      replies: Number(row.replies) || 0,
      patternTag: String(row.pattern_tag ?? 'x_native'),
      source: (row.source as ReplyStyleExampleRecord['source']) ?? 'manual',
      createdAt: String(row.created_at),
    };
  }

  listReplyStyleExamples(limit = 40): ReplyStyleExampleRecord[] {
    const capped = Math.min(100, Math.max(1, limit));
    const rows = this.db
      .prepare(
        `SELECT * FROM reply_style_examples
         ORDER BY CASE source WHEN 'manual' THEN 0 WHEN 'harvested' THEN 1 ELSE 2 END ASC,
                  likes DESC, created_at DESC
         LIMIT ?`,
      )
      .all(capped) as Array<Record<string, unknown>>;
    return rows.map((row) => ({
      id: String(row.id),
      authorHandle: String(row.author_handle),
      targetContext: String(row.target_context ?? ''),
      replyText: String(row.reply_text),
      likes: Number(row.likes) || 0,
      replies: Number(row.replies) || 0,
      patternTag: String(row.pattern_tag ?? 'x_native'),
      source: (row.source as ReplyStyleExampleRecord['source']) ?? 'seed',
      createdAt: String(row.created_at),
    }));
  }

  deleteReplyStyleExample(id: string): boolean {
    const res = this.db.prepare('DELETE FROM reply_style_examples WHERE id = ?').run(id);
    return (Number(res.changes) || 0) > 0;
  }

  // ---- Social Accounts ----

  private mapAccountRow(row: Record<string, unknown>): SocialAccountRecord {
    return {
      id: String(row.id),
      platform: 'x',
      handle: String(row.handle),
      accountType: row.account_type as AccountType,
      displayName: String(row.display_name),
      voiceProfile: safeJsonParse<PersistentVoiceProfile>(
        String(row.voice_profile_json),
        row.account_type === 'brand' ? DEFAULT_BRAND_VOICE : DEFAULT_PERSONAL_VOICE,
      ),
      watchlist: safeJsonParse<string[]>(String(row.watchlist_json), []),
      connectedIntegrationId: row.connected_integration_id ? String(row.connected_integration_id) : null,
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  }

  listAccounts(): SocialAccountRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM social_accounts ORDER BY account_type ASC, handle ASC')
      .all() as Record<string, unknown>[];
    return rows.map((r) => this.mapAccountRow(r));
  }

  getAccountByHandle(rawHandle: string): SocialAccountRecord | null {
    const handle = cleanXHandle(rawHandle);
    const row = this.db
      .prepare('SELECT * FROM social_accounts WHERE LOWER(handle) = LOWER(?)')
      .get(handle) as Record<string, unknown> | undefined;
    return row ? this.mapAccountRow(row) : null;
  }

  getAccountById(id: string): SocialAccountRecord | null {
    const row = this.db
      .prepare('SELECT * FROM social_accounts WHERE id = ?')
      .get(id) as Record<string, unknown> | undefined;
    return row ? this.mapAccountRow(row) : null;
  }

  upsertAccount(input: {
    handle: string;
    accountType?: AccountType;
    displayName?: string;
    voiceProfile?: Partial<PersistentVoiceProfile>;
    watchlist?: string[];
    connectedIntegrationId?: string | null;
  }): SocialAccountRecord {
    const handle = cleanXHandle(input.handle);
    const existing = this.getAccountByHandle(handle);
    const ts = nowIso();

    if (existing) {
      const accountType = input.accountType ?? existing.accountType;
      const mergedVoice: PersistentVoiceProfile = {
        ...existing.voiceProfile,
        ...(input.voiceProfile ?? {}),
      };
      const watchlist = input.watchlist
        ? Array.from(new Set(input.watchlist.map(cleanXHandle).filter(Boolean)))
        : existing.watchlist;
      const integrationId =
        input.connectedIntegrationId !== undefined
          ? input.connectedIntegrationId
          : existing.connectedIntegrationId;

      this.db
        .prepare(
          `UPDATE social_accounts
           SET account_type = ?, display_name = ?, voice_profile_json = ?, watchlist_json = ?,
               connected_integration_id = ?, updated_at = ?
           WHERE id = ?`,
        )
        .run(
          accountType,
          input.displayName ?? existing.displayName,
          JSON.stringify(mergedVoice),
          JSON.stringify(watchlist),
          integrationId,
          ts,
          existing.id,
        );
      return this.getAccountById(existing.id)!;
    }

    const accountType = input.accountType ?? 'personal';
    const baseVoice = accountType === 'brand' ? DEFAULT_BRAND_VOICE : DEFAULT_PERSONAL_VOICE;
    const id = newId('acct');
    const watchlist = Array.from(
      new Set((input.watchlist ?? [...DEFAULT_REPLY_LIST_HANDLES]).map(cleanXHandle).filter(Boolean)),
    );
    this.db
      .prepare(
        `INSERT INTO social_accounts
         (id, platform, handle, account_type, display_name, voice_profile_json, watchlist_json, connected_integration_id, created_at, updated_at)
         VALUES (?, 'x', ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        handle,
        accountType,
        input.displayName ?? `@${handle}`,
        JSON.stringify({ ...baseVoice, ...(input.voiceProfile ?? {}) }),
        JSON.stringify(watchlist),
        input.connectedIntegrationId ?? null,
        ts,
        ts,
      );
    return this.getAccountById(id)!;
  }

  // ---- Campaigns & Campaign Posts ----

  createCampaign(input: {
    name: string;
    projectName?: string | null;
    projectUrl?: string | null;
    description?: string | null;
    startDate: string;
    endDate: string;
    status?: CampaignStatus;
  }): CampaignRecord {
    const id = newId('camp');
    const ts = nowIso();
    this.db
      .prepare(
        `INSERT INTO campaigns (id, name, project_name, project_url, description, start_date, end_date, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        input.name,
        input.projectName ?? null,
        input.projectUrl ?? null,
        input.description ?? null,
        input.startDate,
        input.endDate,
        input.status ?? 'draft',
        ts,
        ts,
      );
    return this.getCampaign(id)!;
  }

  getCampaign(id: string): CampaignRecord | null {
    const row = this.db.prepare('SELECT * FROM campaigns WHERE id = ?').get(id) as
      | Record<string, unknown>
      | undefined;
    if (!row) return null;
    return {
      id: String(row.id),
      name: String(row.name),
      projectName: row.project_name ? String(row.project_name) : null,
      projectUrl: row.project_url ? String(row.project_url) : null,
      description: row.description ? String(row.description) : null,
      startDate: String(row.start_date),
      endDate: String(row.end_date),
      status: row.status as CampaignStatus,
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  }

  listCampaigns(): CampaignRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM campaigns ORDER BY created_at DESC')
      .all() as Record<string, unknown>[];
    return rows.map((row) => ({
      id: String(row.id),
      name: String(row.name),
      projectName: row.project_name ? String(row.project_name) : null,
      projectUrl: row.project_url ? String(row.project_url) : null,
      description: row.description ? String(row.description) : null,
      startDate: String(row.start_date),
      endDate: String(row.end_date),
      status: row.status as CampaignStatus,
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    }));
  }

  deleteCampaign(id: string): boolean {
    const res = this.db.prepare('DELETE FROM campaigns WHERE id = ?').run(id);
    return (Number(res.changes) || 0) > 0;
  }

  private mapCampaignPostRow(row: Record<string, unknown>): CampaignPostRecord {
    return {
      id: String(row.id),
      campaignId: String(row.campaign_id),
      socialAccountId: String(row.social_account_id),
      accountHandle: `@${String(row.handle)}`,
      accountType: row.account_type as AccountType,
      dayNumber: Number(row.day_number),
      title: String(row.title),
      content: String(row.content),
      contentPillar: row.content_pillar as ContentPillar,
      hookCode: row.hook_code ? String(row.hook_code) : null,
      flexibleTiming: Number(row.flexible_timing) === 1,
      mediaUrls: safeJsonParse<string[]>(String(row.media_urls_json), []),
      scheduledAt: row.scheduled_at ? String(row.scheduled_at) : null,
      publishedAt: row.published_at ? String(row.published_at) : null,
      postizPostId: row.postiz_post_id ? String(row.postiz_post_id) : null,
      status: row.status as CampaignPostStatus,
      auditStatus: row.audit_status ? String(row.audit_status) : null,
      lastError: row.last_error ? String(row.last_error) : null,
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  }

  insertCampaignPost(input: {
    campaignId: string;
    socialAccountId: string;
    dayNumber: number;
    title: string;
    content: string;
    contentPillar: ContentPillar;
    hookCode?: string | null;
    flexibleTiming?: boolean;
    mediaUrls?: string[];
    scheduledAt?: string | null;
    status?: CampaignPostStatus;
    auditStatus?: string | null;
  }): CampaignPostRecord {
    const id = newId('cpost');
    const ts = nowIso();
    this.db
      .prepare(
        `INSERT INTO campaign_posts
         (id, campaign_id, social_account_id, day_number, title, content, content_pillar, hook_code, flexible_timing, media_urls_json, scheduled_at, status, audit_status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        input.campaignId,
        input.socialAccountId,
        input.dayNumber,
        input.title,
        input.content,
        input.contentPillar,
        input.hookCode ?? null,
        input.flexibleTiming ? 1 : 0,
        JSON.stringify(input.mediaUrls ?? []),
        input.scheduledAt ?? null,
        input.status ?? 'idea',
        input.auditStatus ?? null,
        ts,
        ts,
      );
    return this.getCampaignPost(id)!;
  }

  getCampaignPost(id: string): CampaignPostRecord | null {
    const row = this.db
      .prepare(
        `SELECT cp.*, sa.handle, sa.account_type
         FROM campaign_posts cp
         JOIN social_accounts sa ON sa.id = cp.social_account_id
         WHERE cp.id = ?`,
      )
      .get(id) as Record<string, unknown> | undefined;
    return row ? this.mapCampaignPostRow(row) : null;
  }

  listCampaignPosts(filter?: {
    campaignId?: string;
    handle?: string;
    status?: CampaignPostStatus;
    pillar?: ContentPillar;
  }): CampaignPostRecord[] {
    const where: string[] = [];
    const args: Array<string | number> = [];
    if (filter?.campaignId) {
      where.push('cp.campaign_id = ?');
      args.push(filter.campaignId);
    }
    if (filter?.handle) {
      where.push('LOWER(sa.handle) = LOWER(?)');
      args.push(cleanXHandle(filter.handle));
    }
    if (filter?.status) {
      where.push('cp.status = ?');
      args.push(filter.status);
    }
    if (filter?.pillar) {
      where.push('cp.content_pillar = ?');
      args.push(filter.pillar);
    }
    const sql = `
      SELECT cp.*, sa.handle, sa.account_type
      FROM campaign_posts cp
      JOIN social_accounts sa ON sa.id = cp.social_account_id
      ${where.length > 0 ? `WHERE ${where.join(' AND ')}` : ''}
      ORDER BY cp.day_number ASC, cp.created_at ASC
    `;
    const rows = this.db.prepare(sql).all(...args) as Record<string, unknown>[];
    return rows.map((r) => this.mapCampaignPostRow(r));
  }

  updateCampaignPost(
    id: string,
    patch: {
      title?: string;
      content?: string;
      hookCode?: string | null;
      mediaUrls?: string[];
      scheduledAt?: string | null;
      publishedAt?: string | null;
      postizPostId?: string | null;
      status?: CampaignPostStatus;
      auditStatus?: string | null;
      lastError?: string | null;
    },
  ): CampaignPostRecord | null {
    const existing = this.getCampaignPost(id);
    if (!existing) return null;
    const ts = nowIso();
    this.db
      .prepare(
        `UPDATE campaign_posts
         SET title = ?, content = ?, hook_code = ?, media_urls_json = ?, scheduled_at = ?,
             published_at = ?, postiz_post_id = ?, status = ?, audit_status = ?, last_error = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(
        patch.title ?? existing.title,
        patch.content ?? existing.content,
        patch.hookCode !== undefined ? patch.hookCode : existing.hookCode,
        JSON.stringify(patch.mediaUrls ?? existing.mediaUrls),
        patch.scheduledAt !== undefined ? patch.scheduledAt : existing.scheduledAt,
        patch.publishedAt !== undefined ? patch.publishedAt : existing.publishedAt,
        patch.postizPostId !== undefined ? patch.postizPostId : existing.postizPostId,
        patch.status ?? existing.status,
        patch.auditStatus !== undefined ? patch.auditStatus : existing.auditStatus,
        patch.lastError !== undefined ? patch.lastError : existing.lastError,
        ts,
        id,
      );
    return this.getCampaignPost(id);
  }

  // ---- Conversations & Reply Suggestions ----

  private mapSuggestionRow(row: Record<string, unknown>): ReplySuggestionRecord {
    return {
      id: String(row.id),
      conversationId: String(row.conversation_id),
      socialAccountId: String(row.social_account_id),
      suggestedText: String(row.suggested_text),
      alternativeSuggestions: safeJsonParse<ReplyOption[]>(
        String(row.alternative_suggestions_json),
        [],
      ),
      generatedByModel: row.generated_by_model ? String(row.generated_by_model) : null,
      generatedSource: row.generated_source ? String(row.generated_source) : null,
      status: row.status as ReplySuggestionRecord['status'],
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  }

  private mapConversationRow(row: Record<string, unknown>): ConversationRecord {
    return {
      id: String(row.id),
      socialAccountId: String(row.social_account_id),
      accountHandle: `@${String(row.account_handle)}`,
      sourcePostId: String(row.source_post_id),
      parentPostId: row.parent_post_id ? String(row.parent_post_id) : null,
      parentPostText: row.parent_post_text ? String(row.parent_post_text) : null,
      authorHandle: String(row.author_handle),
      authorFollowers: Number(row.author_followers) || 0,
      originalPostUrl: String(row.original_post_url),
      originalPostText: String(row.original_post_text),
      conversationType: row.conversation_type as ConversationType,
      inboundCategory: row.inbound_category ? (row.inbound_category as InboundCategory) : null,
      inboundRelevance: row.inbound_relevance
        ? (row.inbound_relevance as InboundRelevanceClass)
        : null,
      recommendedAction: row.recommended_action
        ? (row.recommended_action as 'reply' | 'quote_tweet' | 'skip')
        : null,
      priority: (row.priority as ConversationRecord['priority']) ?? 'normal',
      topic: row.topic ? String(row.topic) : null,
      relevanceScore: Number(row.relevance_score) || 0,
      scoreBreakdown: safeJsonParse<Record<string, number>>(String(row.score_breakdown_json), {}),
      whyRelevant: row.why_relevant ? String(row.why_relevant) : null,
      status: row.status as ConversationStatus,
      remindAt: row.remind_at ? String(row.remind_at) : null,
      postCreatedAt: row.post_created_at
        ? String(row.post_created_at)
        : extractTweetTimestampIso(String(row.source_post_id)),
      archivedAt: row.archived_at ? String(row.archived_at) : null,
      discoveredAt: String(row.discovered_at),
      updatedAt: String(row.updated_at),
    };
  }

  upsertConversation(input: {
    socialAccountId: string;
    sourcePostId: string;
    parentPostId?: string | null;
    parentPostText?: string | null;
    authorHandle: string;
    authorFollowers?: number;
    originalPostUrl: string;
    originalPostText: string;
    conversationType: ConversationType;
    inboundCategory?: InboundCategory | null;
    inboundRelevance?: InboundRelevanceClass | null;
    recommendedAction?: 'reply' | 'quote_tweet' | 'skip' | null;
    priority?: 'high' | 'normal' | 'low';
    topic?: string | null;
    relevanceScore: number;
    scoreBreakdown?: Record<string, number>;
    whyRelevant?: string | null;
    postCreatedAt?: string | null;
  }): { record: ConversationRecord; inserted: boolean } {
    const existing = this.db
      .prepare(
        `SELECT id FROM conversations
         WHERE social_account_id = ? AND source_post_id = ? AND conversation_type = ?`,
      )
      .get(input.socialAccountId, input.sourcePostId, input.conversationType) as
      | { id?: string }
      | undefined;

    if (existing?.id) {
      return { record: this.getConversation(existing.id)!, inserted: false };
    }

    const id = newId('conv');
    const ts = nowIso();
    const postCreatedAt = input.postCreatedAt ?? extractTweetTimestampIso(input.sourcePostId);
    this.db
      .prepare(
        `INSERT INTO conversations
         (id, social_account_id, source_post_id, parent_post_id, parent_post_text, author_handle, author_followers,
          original_post_url, original_post_text, conversation_type, inbound_category, inbound_relevance, recommended_action, priority, topic, relevance_score,
          score_breakdown_json, why_relevant, status, post_created_at, discovered_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'new', ?, ?, ?)`,
      )
      .run(
        id,
        input.socialAccountId,
        input.sourcePostId,
        input.parentPostId ?? null,
        input.parentPostText ?? null,
        cleanXHandle(input.authorHandle),
        input.authorFollowers ?? 0,
        input.originalPostUrl,
        input.originalPostText,
        input.conversationType,
        input.inboundCategory ?? null,
        input.inboundRelevance ?? null,
        input.recommendedAction ?? null,
        input.priority ?? 'normal',
        input.topic ?? null,
        input.relevanceScore,
        JSON.stringify(input.scoreBreakdown ?? {}),
        input.whyRelevant ?? null,
        postCreatedAt ?? null,
        ts,
        ts,
      );
    return { record: this.getConversation(id)!, inserted: true };
  }

  getConversation(id: string): ConversationRecord | null {
    const row = this.db
      .prepare(
        `SELECT c.*, sa.handle AS account_handle
         FROM conversations c
         JOIN social_accounts sa ON sa.id = c.social_account_id
         WHERE c.id = ?`,
      )
      .get(id) as Record<string, unknown> | undefined;
    if (!row) return null;
    const conv = this.mapConversationRow(row);
    const sugRow = this.db
      .prepare('SELECT * FROM reply_suggestions WHERE conversation_id = ?')
      .get(id) as Record<string, unknown> | undefined;
    conv.suggestion = sugRow ? this.mapSuggestionRow(sugRow) : null;
    return conv;
  }

  upsertReplySuggestion(input: {
    conversationId: string;
    socialAccountId: string;
    suggestedText: string;
    alternativeSuggestions: ReplyOption[];
    generatedByModel?: string | null;
    generatedSource?: string | null;
    status?: ReplySuggestionRecord['status'];
  }): ReplySuggestionRecord {
    const ts = nowIso();
    const resolvedModel =
      (input.generatedByModel ?? input.alternativeSuggestions[0]?.generatedByModel ?? null)?.trim() || null;
    const resolvedSource =
      (input.generatedSource ?? input.alternativeSuggestions[0]?.generatedSource ?? null)?.trim() || null;
    const existing = this.db
      .prepare('SELECT id FROM reply_suggestions WHERE conversation_id = ?')
      .get(input.conversationId) as { id?: string } | undefined;

    if (existing?.id) {
      this.db
        .prepare(
          `UPDATE reply_suggestions
           SET suggested_text = ?, alternative_suggestions_json = ?, generated_by_model = ?, generated_source = ?, status = ?, updated_at = ?
           WHERE id = ?`,
        )
        .run(
          input.suggestedText,
          JSON.stringify(input.alternativeSuggestions),
          resolvedModel,
          resolvedSource,
          input.status ?? 'pending',
          ts,
          existing.id,
        );
      const row = this.db
        .prepare('SELECT * FROM reply_suggestions WHERE id = ?')
        .get(existing.id) as Record<string, unknown>;
      return this.mapSuggestionRow(row);
    }

    const id = newId('rsug');
    this.db
      .prepare(
        `INSERT INTO reply_suggestions
         (id, conversation_id, social_account_id, suggested_text, alternative_suggestions_json, generated_by_model, generated_source, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        input.conversationId,
        input.socialAccountId,
        input.suggestedText,
        JSON.stringify(input.alternativeSuggestions),
        resolvedModel,
        resolvedSource,
        input.status ?? 'pending',
        ts,
        ts,
      );
    const row = this.db
      .prepare('SELECT * FROM reply_suggestions WHERE id = ?')
      .get(id) as Record<string, unknown>;
    return this.mapSuggestionRow(row);
  }

  listConversations(filter?: {
    conversationType?: ConversationType | ConversationType[];
    handle?: string;
    status?: ConversationStatus | ConversationStatus[];
    priority?: 'high' | 'normal' | 'low';
    excludeArchived?: boolean;
    limit?: number;
  }): ConversationRecord[] {
    const where: string[] = [];
    const args: Array<string | number> = [];

    if (filter?.conversationType) {
      const types = Array.isArray(filter.conversationType)
        ? filter.conversationType
        : [filter.conversationType];
      where.push(`c.conversation_type IN (${types.map(() => '?').join(', ')})`);
      args.push(...types);
    }
    if (filter?.handle) {
      where.push('LOWER(sa.handle) = LOWER(?)');
      args.push(cleanXHandle(filter.handle));
    }
    if (filter?.status) {
      const statuses = Array.isArray(filter.status) ? filter.status : [filter.status];
      where.push(`c.status IN (${statuses.map(() => '?').join(', ')})`);
      args.push(...statuses);
    }
    if (filter?.priority) {
      where.push('c.priority = ?');
      args.push(filter.priority);
    }
    if (filter?.excludeArchived) {
      where.push('c.archived_at IS NULL');
    }

    const limit = Math.min(200, Math.max(1, filter?.limit ?? 30));
    const sql = `
      SELECT c.*, sa.handle AS account_handle
      FROM conversations c
      JOIN social_accounts sa ON sa.id = c.social_account_id
      ${where.length > 0 ? `WHERE ${where.join(' AND ')}` : ''}
      ORDER BY
        CASE c.priority WHEN 'high' THEN 0 WHEN 'normal' THEN 1 ELSE 2 END ASC,
        c.relevance_score DESC,
        c.discovered_at DESC
      LIMIT ?
    `;
    const rows = this.db.prepare(sql).all(...args, limit) as Record<string, unknown>[];
    return rows.map((r) => {
      const conv = this.mapConversationRow(r);
      const sugRow = this.db
        .prepare('SELECT * FROM reply_suggestions WHERE conversation_id = ?')
        .get(conv.id) as Record<string, unknown> | undefined;
      conv.suggestion = sugRow ? this.mapSuggestionRow(sugRow) : null;
      return conv;
    });
  }

  updateConversationStatus(
    id: string,
    status: ConversationStatus,
    options?: {
      remindAt?: string | null;
      editedSuggestionText?: string;
      generatedByModel?: string | null;
      generatedSource?: string | null;
      skipReasonCode?: SkipReasonCode;
      skipNote?: string;
    },
  ): ConversationRecord | null {
    const existing = this.getConversation(id);
    if (!existing) return null;
    const ts = nowIso();
    const origSuggested = existing.suggestion?.suggestedText ?? '';
    const editedText = options?.editedSuggestionText?.trim();

    this.db
      .prepare('UPDATE conversations SET status = ?, remind_at = ?, updated_at = ? WHERE id = ?')
      .run(status, options?.remindAt ?? existing.remindAt, ts, id);

    if (editedText && existing.suggestion) {
      const nextModel =
        options?.generatedByModel !== undefined
          ? (options.generatedByModel?.trim() || null)
          : (existing.suggestion.generatedByModel ?? null);
      const nextSource =
        options?.generatedSource !== undefined
          ? (options.generatedSource?.trim() || null)
          : (existing.suggestion.generatedSource ?? null);
      this.db
        .prepare(
          'UPDATE reply_suggestions SET suggested_text = ?, generated_by_model = ?, generated_source = ?, updated_at = ? WHERE conversation_id = ?',
        )
        .run(editedText, nextModel, nextSource, ts, id);
    }
    if (status === 'copied' || status === 'published' || status === 'skipped') {
      this.db
        .prepare('UPDATE reply_suggestions SET status = ?, updated_at = ? WHERE conversation_id = ?')
        .run(status, ts, id);
    }

    // Phase 1 Learning Loop: record explicit skip feedback + author strikes
    if (status === 'skipped' && existing.status !== 'skipped') {
      const hasExplicitReason = Boolean(options?.skipReasonCode || options?.skipNote?.trim());
      if (hasExplicitReason) {
        const reasonCode = options?.skipReasonCode ?? 'other';
        const skipNote = options?.skipNote?.trim() || null;
        this.recordPreferenceEvent({
          socialAccountId: existing.socialAccountId,
          eventType: 'skip',
          conversationId: existing.id,
          targetAuthorHandle: existing.authorHandle,
          targetPostText: existing.originalPostText,
          targetTopic: existing.topic,
          originalAiText: origSuggested || null,
          skipReasonCode: reasonCode,
          skipNote,
        });
        this.recordAuthorSkipStrike(existing.authorHandle, reasonCode, skipNote);
      }
    }

    // Phase 1 Learning Loop: record AI->Human edit diffs + approval/publish telemetry
    if ((status === 'published' || status === 'copied') && existing.status !== status) {
      const finalText = editedText ?? origSuggested;
      const changedSignificantly =
        Boolean(origSuggested) &&
        Boolean(finalText) &&
        finalText.trim().toLowerCase() !== origSuggested.trim().toLowerCase();
      if (changedSignificantly) {
        const distPct = computeNormalizedEditDistancePct(origSuggested, finalText);
        if (distPct >= 5) {
          this.recordPreferenceEvent({
            socialAccountId: existing.socialAccountId,
            eventType: 'edit',
            conversationId: existing.id,
            targetAuthorHandle: existing.authorHandle,
            targetPostText: existing.originalPostText,
            targetTopic: existing.topic,
            originalAiText: origSuggested,
            finalHumanText: finalText,
            editDistancePct: distPct,
          });
        }
      }
      if (status === 'published') {
        this.recordPreferenceEvent({
          socialAccountId: existing.socialAccountId,
          eventType: 'publish',
          conversationId: existing.id,
          targetAuthorHandle: existing.authorHandle,
          targetPostText: existing.originalPostText,
          targetTopic: existing.topic,
          originalAiText: origSuggested || null,
          finalHumanText: finalText || null,
        });
      } else {
        this.recordPreferenceEvent({
          socialAccountId: existing.socialAccountId,
          eventType: 'approve',
          conversationId: existing.id,
          targetAuthorHandle: existing.authorHandle,
          targetPostText: existing.originalPostText,
          targetTopic: existing.topic,
          originalAiText: origSuggested || null,
          finalHumanText: finalText || null,
        });
      }
    }

    // Record CRM + multi-turn history whenever Sam marks a reply as published manually
    if (status === 'published' && existing.status !== 'published') {
      const sentText = editedText ?? existing.suggestion?.suggestedText ?? '';
      if (sentText) {
        this.appendConversationTurn({
          conversationId: existing.id,
          threadRootPostId: existing.parentPostId ?? existing.sourcePostId,
          speaker: 'us',
          postId: null,
          authorHandle: cleanXHandle(existing.accountHandle),
          text: sentText,
        });
      }
      this.recordPersonInteraction({
        handle: existing.authorHandle,
        followers: existing.authorFollowers,
        direction: 'outbound_sent',
        topic: existing.topic ?? undefined,
        cooldownHours: 48,
      });
    }
    return this.getConversation(id);
  }

  /**
   * Archives open outbound posts older than `maxAgeHours` (default 24h) using stored
   * `post_created_at`, decoded X Snowflake timestamp, or `discovered_at`.
   * Preserves items that are already queued or sending in `dispatch_queue`.
   */
  archiveExpiredOutboundConversations(maxAgeHours = 24, now = new Date()): number {
    const rows = this.db
      .prepare(
        `SELECT id, source_post_id, post_created_at, discovered_at
         FROM conversations
         WHERE conversation_type = 'outbound'
           AND archived_at IS NULL
           AND status IN ('new', 'saved', 'remind_later')`,
      )
      .all() as Array<{
      id: string;
      source_post_id: string;
      post_created_at: string | null;
      discovered_at: string;
    }>;
    if (rows.length === 0) return 0;

    const queuedRows = this.db
      .prepare(
        `SELECT DISTINCT conversation_id
         FROM dispatch_queue
         WHERE status IN ('queued', 'sending')`,
      )
      .all() as Array<{ conversation_id: string }>;
    const protectedIds = new Set(queuedRows.map((r) => String(r.conversation_id)));

    const maxAgeMs = Math.max(1, maxAgeHours) * 3_600_000;
    const nowMs = now.getTime();
    const ts = now.toISOString();
    const upd = this.db.prepare(
      `UPDATE conversations
       SET archived_at = ?, post_created_at = COALESCE(post_created_at, ?), updated_at = ?
       WHERE id = ?`,
    );

    let archivedCount = 0;
    for (const row of rows) {
      if (protectedIds.has(String(row.id))) continue;
      const decodedIso = row.post_created_at || extractTweetTimestampIso(String(row.source_post_id));
      const effectiveIso = decodedIso || String(row.discovered_at);
      const effectiveMs = Date.parse(effectiveIso);
      if (!Number.isFinite(effectiveMs)) continue;
      if (nowMs - effectiveMs > maxAgeMs) {
        upd.run(ts, decodedIso ?? null, ts, row.id);
        archivedCount += 1;
      }
    }
    return archivedCount;
  }

  // ---- Notifications & Dedup ----

  hasNotificationBeenSent(conversationId: string, notificationType: string): boolean {
    const row = this.db
      .prepare('SELECT id FROM notifications WHERE conversation_id = ? AND notification_type = ?')
      .get(conversationId, notificationType) as { id?: string } | undefined;
    return Boolean(row?.id);
  }

  recordNotification(input: {
    conversationId: string;
    telegramMessageId?: string | null;
    notificationType: string;
    status?: NotificationRecord['status'];
  }): NotificationRecord {
    const id = newId('notif');
    const ts = nowIso();
    this.db
      .prepare(
        `INSERT INTO notifications (id, conversation_id, telegram_message_id, notification_type, status, sent_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(conversation_id, notification_type)
         DO UPDATE SET telegram_message_id = excluded.telegram_message_id, status = excluded.status, sent_at = excluded.sent_at`,
      )
      .run(
        id,
        input.conversationId,
        input.telegramMessageId ?? null,
        input.notificationType,
        input.status ?? 'sent',
        ts,
      );
    const row = this.db
      .prepare('SELECT * FROM notifications WHERE conversation_id = ? AND notification_type = ?')
      .get(input.conversationId, input.notificationType) as Record<string, unknown>;
    return {
      id: String(row.id),
      conversationId: String(row.conversation_id),
      telegramMessageId: row.telegram_message_id ? String(row.telegram_message_id) : null,
      notificationType: String(row.notification_type),
      status: row.status as NotificationRecord['status'],
      sentAt: String(row.sent_at),
    };
  }

  listRecentNotifications(limit = 25): Array<
    NotificationRecord & { authorHandle: string; accountHandle: string; originalPostUrl: string }
  > {
    const capped = Math.min(100, Math.max(1, limit));
    const rows = this.db
      .prepare(
        `SELECT n.*, c.author_handle, c.original_post_url, sa.handle AS account_handle
         FROM notifications n
         JOIN conversations c ON c.id = n.conversation_id
         JOIN social_accounts sa ON sa.id = c.social_account_id
         ORDER BY n.sent_at DESC
         LIMIT ?`,
      )
      .all(capped) as Array<Record<string, unknown>>;
    return rows.map((row) => ({
      id: String(row.id),
      conversationId: String(row.conversation_id),
      telegramMessageId: row.telegram_message_id ? String(row.telegram_message_id) : null,
      notificationType: String(row.notification_type),
      status: row.status as NotificationRecord['status'],
      sentAt: String(row.sent_at),
      authorHandle: String(row.author_handle),
      accountHandle: `@${String(row.account_handle)}`,
      originalPostUrl: String(row.original_post_url),
    }));
  }

  // ---- Engagement Metrics ----

  recordEngagementMetric(input: {
    socialAccountId: string;
    postId: string;
    impressions?: number;
    likes?: number;
    replies?: number;
    reposts?: number;
    quotes?: number;
    bookmarks?: number;
    profileVisits?: number;
    followersCount?: number;
    collectedAt?: string;
  }): EngagementMetricRecord {
    const id = newId('met');
    const ts = input.collectedAt ?? nowIso();
    this.db
      .prepare(
        `INSERT INTO engagement_metrics
         (id, social_account_id, post_id, impressions, likes, replies, reposts, quotes, bookmarks, profile_visits, followers_count, collected_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        input.socialAccountId,
        input.postId,
        input.impressions ?? 0,
        input.likes ?? 0,
        input.replies ?? 0,
        input.reposts ?? 0,
        input.quotes ?? 0,
        input.bookmarks ?? 0,
        input.profileVisits ?? 0,
        input.followersCount ?? 0,
        ts,
      );
    return {
      id,
      socialAccountId: input.socialAccountId,
      postId: input.postId,
      impressions: input.impressions ?? 0,
      likes: input.likes ?? 0,
      replies: input.replies ?? 0,
      reposts: input.reposts ?? 0,
      quotes: input.quotes ?? 0,
      bookmarks: input.bookmarks ?? 0,
      profileVisits: input.profileVisits ?? 0,
      followersCount: input.followersCount ?? 0,
      collectedAt: ts,
    };
  }

  listLatestMetricsByAccount(socialAccountId: string): EngagementMetricRecord[] {
    const rows = this.db
      .prepare(
        `SELECT em.*
         FROM engagement_metrics em
         INNER JOIN (
           SELECT post_id, MAX(collected_at) AS max_ts
           FROM engagement_metrics
           WHERE social_account_id = ?
           GROUP BY post_id
         ) latest ON latest.post_id = em.post_id AND latest.max_ts = em.collected_at
         WHERE em.social_account_id = ?
         ORDER BY em.collected_at DESC`,
      )
      .all(socialAccountId, socialAccountId) as Record<string, unknown>[];

    return rows.map((r) => ({
      id: String(r.id),
      socialAccountId: String(r.social_account_id),
      postId: String(r.post_id),
      impressions: Number(r.impressions) || 0,
      likes: Number(r.likes) || 0,
      replies: Number(r.replies) || 0,
      reposts: Number(r.reposts) || 0,
      quotes: Number(r.quotes) || 0,
      bookmarks: Number(r.bookmarks) || 0,
      profileVisits: Number(r.profile_visits) || 0,
      followersCount: Number(r.followers_count) || 0,
      collectedAt: String(r.collected_at),
    }));
  }

  // ---- Sync Cursors & Failure Tracking (never confuse error with empty result) ----

  getCursor(cursorKey: string): SyncCursorRecord | null {
    const row = this.db
      .prepare('SELECT * FROM sync_cursors WHERE cursor_key = ?')
      .get(cursorKey) as Record<string, unknown> | undefined;
    if (!row) return null;
    return {
      cursorKey: String(row.cursor_key),
      lastSeenAt: row.last_seen_at ? String(row.last_seen_at) : null,
      lastSeenId: row.last_seen_id ? String(row.last_seen_id) : null,
      lastSuccessAt: row.last_success_at ? String(row.last_success_at) : null,
      lastError: row.last_error ? String(row.last_error) : null,
      consecutiveFailures: Number(row.consecutive_failures) || 0,
    };
  }

  markCursorSuccess(cursorKey: string, lastSeenAt: string, lastSeenId?: string | null): void {
    const ts = nowIso();
    this.db
      .prepare(
        `INSERT INTO sync_cursors (cursor_key, last_seen_at, last_seen_id, last_success_at, last_error, consecutive_failures)
         VALUES (?, ?, ?, ?, NULL, 0)
         ON CONFLICT(cursor_key)
         DO UPDATE SET last_seen_at = excluded.last_seen_at,
                       last_seen_id = COALESCE(excluded.last_seen_id, sync_cursors.last_seen_id),
                       last_success_at = excluded.last_success_at,
                       last_error = NULL,
                       consecutive_failures = 0`,
      )
      .run(cursorKey, lastSeenAt, lastSeenId ?? null, ts);
  }

  markCursorFailure(cursorKey: string, errorMessage: string): void {
    const existing = this.getCursor(cursorKey);
    const failures = (existing?.consecutiveFailures ?? 0) + 1;
    this.db
      .prepare(
        `INSERT INTO sync_cursors (cursor_key, last_seen_at, last_seen_id, last_success_at, last_error, consecutive_failures)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(cursor_key)
         DO UPDATE SET last_error = excluded.last_error,
                       consecutive_failures = excluded.consecutive_failures`,
      )
      .run(
        cursorKey,
        existing?.lastSeenAt ?? null,
        existing?.lastSeenId ?? null,
        existing?.lastSuccessAt ?? null,
        errorMessage.slice(0, 400),
        failures,
      );
  }

  listCursors(): SyncCursorRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM sync_cursors ORDER BY cursor_key ASC')
      .all() as Array<Record<string, unknown>>;
    return rows.map((row) => ({
      cursorKey: String(row.cursor_key),
      lastSeenAt: row.last_seen_at ? String(row.last_seen_at) : null,
      lastSeenId: row.last_seen_id ? String(row.last_seen_id) : null,
      lastSuccessAt: row.last_success_at ? String(row.last_success_at) : null,
      lastError: row.last_error ? String(row.last_error) : null,
      consecutiveFailures: Number(row.consecutive_failures) || 0,
    }));
  }

  // ---------------------------------------------------------------------------
  // Uploaded Postiz Media Assets (tracks Postiz {id, path} for MediaDto)
  // ---------------------------------------------------------------------------
  upsertMediaAsset(input: {
    id: string;
    path: string;
    name: string;
    sourceUrl?: string | null;
  }): MediaAssetRecord {
    const ts = nowIso();
    this.db
      .prepare(
        `INSERT INTO media_assets (id, path, name, source_url, created_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(path)
         DO UPDATE SET id = excluded.id,
                       name = excluded.name,
                       source_url = COALESCE(excluded.source_url, media_assets.source_url)`,
      )
      .run(input.id, input.path, input.name, input.sourceUrl ?? null, ts);
    return this.getMediaAssetByPath(input.path)!;
  }

  getMediaAssetByPath(mediaPath: string): MediaAssetRecord | null {
    const row = this.db
      .prepare('SELECT * FROM media_assets WHERE path = ?')
      .get(mediaPath) as Record<string, unknown> | undefined;
    if (!row) return null;
    return {
      id: String(row.id),
      path: String(row.path),
      name: String(row.name),
      sourceUrl: row.source_url ? String(row.source_url) : null,
      createdAt: String(row.created_at),
    };
  }

  listMediaAssets(limit = 50): MediaAssetRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM media_assets ORDER BY created_at DESC LIMIT ?')
      .all(limit) as Array<Record<string, unknown>>;
    return rows.map((row) => ({
      id: String(row.id),
      path: String(row.path),
      name: String(row.name),
      sourceUrl: row.source_url ? String(row.source_url) : null,
      createdAt: String(row.created_at),
    }));
  }

  // ---------------------------------------------------------------------------
  // Relationship CRM (`people`) & Multi-Turn Thread History (`conversation_turns`)
  // ---------------------------------------------------------------------------

  private mapPersonRow(row: Record<string, unknown>): PersonRecord {
    return {
      handle: String(row.handle),
      displayName: String(row.display_name ?? ''),
      followers: Number(row.followers) || 0,
      followingCount: Number(row.following_count) || 0,
      verified: Boolean(row.verified),
      bio: String(row.bio ?? ''),
      websiteUrl: row.website_url ? String(row.website_url) : null,
      bioLinks: safeJsonParse<string[]>(typeof row.bio_links_json === 'string' ? row.bio_links_json : '[]', []),
      location: row.location ? String(row.location) : null,
      joinedAt: row.joined_at ? String(row.joined_at) : null,
      pinnedPostId: row.pinned_post_id ? String(row.pinned_post_id) : null,
      pinnedPostText: row.pinned_post_text ? String(row.pinned_post_text) : null,
      pinnedPostUrl: row.pinned_post_url ? String(row.pinned_post_url) : null,
      profileFetchedAt: row.profile_fetched_at ? String(row.profile_fetched_at) : null,
      linkIntel: row.link_intel_json
        ? safeJsonParse<PersonLinkIntel | null>(String(row.link_intel_json), null)
        : null,
      isMutual: Boolean(row.is_mutual),
      warmthTier: (row.warmth_tier as WarmthTier) ?? 'stranger',
      ourRepliesCount: Number(row.our_replies_count) || 0,
      theirRepliesCount: Number(row.their_replies_count) || 0,
      replyBackRate: Number(row.reply_back_rate) || 0,
      topics: safeJsonParse<string[]>(String(row.topics_json ?? '[]'), []),
      notes: String(row.notes ?? ''),
      lastInteractedAt: row.last_interacted_at ? String(row.last_interacted_at) : null,
      cooldownUntil: row.cooldown_until ? String(row.cooldown_until) : null,
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  }

  private computeWarmthTier(params: {
    existingTier?: WarmthTier;
    explicitTier?: WarmthTier;
    isMutual: boolean;
    ourReplies: number;
    theirReplies: number;
  }): WarmthTier {
    if (params.explicitTier) return params.explicitTier;
    if (params.existingTier === 'vip') return 'vip';
    if (params.theirReplies >= 3 && params.isMutual) return 'advocate';
    if (params.isMutual) return 'mutual';
    if (params.theirReplies >= 1 && params.ourReplies >= 1) return 'warm';
    if (params.theirReplies >= 1 || params.ourReplies >= 1) return 'engaged';
    return 'stranger';
  }

  getPerson(handle: string): PersonRecord | null {
    const clean = cleanXHandle(handle).toLowerCase();
    if (!clean) return null;
    const row = this.db.prepare('SELECT * FROM people WHERE handle = ?').get(clean) as
      | Record<string, unknown>
      | undefined;
    return row ? this.mapPersonRow(row) : null;
  }

  upsertPerson(input: {
    handle: string;
    displayName?: string;
    followers?: number;
    followingCount?: number;
    verified?: boolean;
    bio?: string;
    websiteUrl?: string | null;
    bioLinks?: string[];
    location?: string | null;
    joinedAt?: string | null;
    pinnedPostId?: string | null;
    pinnedPostText?: string | null;
    pinnedPostUrl?: string | null;
    profileFetchedAt?: string | null;
    linkIntel?: PersonLinkIntel | null;
    isMutual?: boolean;
    warmthTier?: WarmthTier;
    ourRepliesCount?: number;
    theirRepliesCount?: number;
    topics?: string[];
    notes?: string;
    lastInteractedAt?: string | null;
    cooldownUntil?: string | null;
  }): PersonRecord {
    const handle = cleanXHandle(input.handle).toLowerCase();
    if (!handle) throw new Error('Invalid handle for CRM person.');
    const existing = this.getPerson(handle);
    const ts = nowIso();

    const displayName = input.displayName !== undefined && input.displayName !== ''
      ? input.displayName
      : (existing?.displayName ?? input.displayName ?? '');
    const followers = input.followers !== undefined && input.followers > 0
      ? input.followers
      : (existing?.followers ?? 0);
    const followingCount = input.followingCount !== undefined && input.followingCount >= 0
      ? input.followingCount
      : (existing?.followingCount ?? 0);
    const verified = input.verified !== undefined ? input.verified : (existing?.verified ?? false);
    const bio = input.bio !== undefined ? input.bio : (existing?.bio ?? '');
    const websiteUrl = input.websiteUrl !== undefined ? input.websiteUrl : (existing?.websiteUrl ?? null);
    const bioLinks = input.bioLinks !== undefined
      ? Array.from(new Set(input.bioLinks.map((u) => u.trim()).filter(Boolean))).slice(0, 6)
      : (existing?.bioLinks ?? []);
    const location = input.location !== undefined ? input.location : (existing?.location ?? null);
    const joinedAt = input.joinedAt !== undefined ? input.joinedAt : (existing?.joinedAt ?? null);
    const pinnedPostId = input.pinnedPostId !== undefined ? input.pinnedPostId : (existing?.pinnedPostId ?? null);
    const pinnedPostText = input.pinnedPostText !== undefined ? input.pinnedPostText : (existing?.pinnedPostText ?? null);
    const pinnedPostUrl = input.pinnedPostUrl !== undefined ? input.pinnedPostUrl : (existing?.pinnedPostUrl ?? null);
    const profileFetchedAt = input.profileFetchedAt !== undefined ? input.profileFetchedAt : (existing?.profileFetchedAt ?? null);
    const linkIntel = input.linkIntel !== undefined ? input.linkIntel : (existing?.linkIntel ?? null);
    const isMutual = input.isMutual !== undefined ? input.isMutual : (existing?.isMutual ?? false);
    const ourReplies = input.ourRepliesCount !== undefined ? input.ourRepliesCount : (existing?.ourRepliesCount ?? 0);
    const theirReplies =
      input.theirRepliesCount !== undefined ? input.theirRepliesCount : (existing?.theirRepliesCount ?? 0);
    const replyBackRate =
      ourReplies > 0
        ? Math.min(1, Math.round((theirReplies / ourReplies) * 100) / 100)
        : theirReplies > 0
          ? 1
          : 0;
    const warmthTier = this.computeWarmthTier({
      existingTier: existing?.warmthTier,
      explicitTier: input.warmthTier,
      isMutual,
      ourReplies,
      theirReplies,
    });
    const mergedTopics = [
      ...new Set([...(existing?.topics ?? []), ...(input.topics ?? [])].map((t) => t.trim()).filter(Boolean)),
    ].slice(0, 12);
    const notes = input.notes !== undefined ? input.notes : (existing?.notes ?? '');
    const lastInteractedAt =
      input.lastInteractedAt !== undefined ? input.lastInteractedAt : (existing?.lastInteractedAt ?? null);
    const cooldownUntil =
      input.cooldownUntil !== undefined ? input.cooldownUntil : (existing?.cooldownUntil ?? null);

    this.db
      .prepare(
        `INSERT INTO people
         (handle, display_name, followers, following_count, verified, bio, website_url, bio_links_json, location,
          joined_at, pinned_post_id, pinned_post_text, pinned_post_url, profile_fetched_at, link_intel_json,
          is_mutual, warmth_tier, our_replies_count, their_replies_count,
          reply_back_rate, topics_json, notes, last_interacted_at, cooldown_until, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(handle)
         DO UPDATE SET display_name = excluded.display_name,
                       followers = excluded.followers,
                       following_count = excluded.following_count,
                       verified = excluded.verified,
                       bio = excluded.bio,
                       website_url = excluded.website_url,
                       bio_links_json = excluded.bio_links_json,
                       location = excluded.location,
                       joined_at = excluded.joined_at,
                       pinned_post_id = excluded.pinned_post_id,
                       pinned_post_text = excluded.pinned_post_text,
                       pinned_post_url = excluded.pinned_post_url,
                       profile_fetched_at = excluded.profile_fetched_at,
                       link_intel_json = excluded.link_intel_json,
                       is_mutual = excluded.is_mutual,
                       warmth_tier = excluded.warmth_tier,
                       our_replies_count = excluded.our_replies_count,
                       their_replies_count = excluded.their_replies_count,
                       reply_back_rate = excluded.reply_back_rate,
                       topics_json = excluded.topics_json,
                       notes = excluded.notes,
                       last_interacted_at = excluded.last_interacted_at,
                       cooldown_until = excluded.cooldown_until,
                       updated_at = excluded.updated_at`,
      )
      .run(
        handle,
        displayName,
        followers,
        followingCount,
        verified ? 1 : 0,
        bio,
        websiteUrl,
        JSON.stringify(bioLinks),
        location,
        joinedAt,
        pinnedPostId,
        pinnedPostText,
        pinnedPostUrl,
        profileFetchedAt,
        linkIntel ? JSON.stringify(linkIntel) : null,
        isMutual ? 1 : 0,
        warmthTier,
        ourReplies,
        theirReplies,
        replyBackRate,
        JSON.stringify(mergedTopics),
        notes,
        lastInteractedAt,
        cooldownUntil,
        existing?.createdAt ?? ts,
        ts,
      );

    return this.getPerson(handle)!;
  }

  recordPersonInteraction(input: {
    handle: string;
    displayName?: string;
    followers?: number;
    direction: 'outbound_sent' | 'inbound_received';
    topic?: string;
    cooldownHours?: number;
    now?: Date;
  }): PersonRecord {
    const clean = cleanXHandle(input.handle).toLowerCase();
    const existing = this.getPerson(clean);
    const now = input.now ?? new Date();
    const ourReplies = (existing?.ourRepliesCount ?? 0) + (input.direction === 'outbound_sent' ? 1 : 0);
    const theirReplies = (existing?.theirRepliesCount ?? 0) + (input.direction === 'inbound_received' ? 1 : 0);
    // Outbound reply sets 48h cooldown; inbound reply from them clears cooldown immediately so we can answer!
    const cooldownUntil =
      input.direction === 'outbound_sent'
        ? new Date(now.getTime() + (input.cooldownHours ?? 48) * 3_600_000).toISOString()
        : null;

    return this.upsertPerson({
      handle: clean,
      displayName: input.displayName,
      followers: input.followers,
      ourRepliesCount: ourReplies,
      theirRepliesCount: theirReplies,
      topics: input.topic ? [input.topic] : undefined,
      lastInteractedAt: now.toISOString(),
      cooldownUntil,
    });
  }

  listPeople(filter?: {
    warmthTier?: WarmthTier;
    mutualOnly?: boolean;
    search?: string;
    limit?: number;
  }): PersonRecord[] {
    const where: string[] = [];
    const args: Array<string | number> = [];
    if (filter?.warmthTier) {
      where.push('warmth_tier = ?');
      args.push(filter.warmthTier);
    }
    if (filter?.mutualOnly) {
      where.push('is_mutual = 1');
    }
    if (filter?.search?.trim()) {
      const q = `%${filter.search.trim().toLowerCase()}%`;
      where.push('(LOWER(handle) LIKE ? OR LOWER(display_name) LIKE ? OR LOWER(notes) LIKE ? OR LOWER(topics_json) LIKE ?)');
      args.push(q, q, q, q);
    }
    const whereSql = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
    const limit = Math.min(200, Math.max(1, filter?.limit ?? 40));
    const rows = this.db
      .prepare(
        `SELECT * FROM people
         ${whereSql}
         ORDER BY
           CASE warmth_tier
             WHEN 'vip' THEN 6
             WHEN 'advocate' THEN 5
             WHEN 'mutual' THEN 4
             WHEN 'warm' THEN 3
             WHEN 'engaged' THEN 2
             ELSE 1
           END DESC,
           their_replies_count DESC,
           COALESCE(last_interacted_at, updated_at) DESC
         LIMIT ?`,
      )
      .all(...args, limit) as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapPersonRow(r));
  }

  private mapTurnRow(row: Record<string, unknown>): ConversationTurnRecord {
    return {
      id: String(row.id),
      conversationId: String(row.conversation_id),
      threadRootPostId: row.thread_root_post_id ? String(row.thread_root_post_id) : null,
      turnNumber: Number(row.turn_number) || 1,
      speaker: row.speaker === 'us' ? 'us' : 'them',
      postId: row.post_id ? String(row.post_id) : null,
      authorHandle: String(row.author_handle),
      text: String(row.text),
      createdAt: String(row.created_at),
    };
  }

  appendConversationTurn(input: {
    conversationId: string;
    threadRootPostId?: string | null;
    speaker: 'them' | 'us';
    postId?: string | null;
    authorHandle: string;
    text: string;
    createdAt?: string;
  }): ConversationTurnRecord {
    // Deduplicate if same postId already recorded for this conversation
    if (input.postId) {
      const dup = this.db
        .prepare('SELECT * FROM conversation_turns WHERE conversation_id = ? AND post_id = ?')
        .get(input.conversationId, input.postId) as Record<string, unknown> | undefined;
      if (dup) return this.mapTurnRow(dup);
    }
    const maxRow = this.db
      .prepare('SELECT COALESCE(MAX(turn_number), 0) AS max_turn FROM conversation_turns WHERE conversation_id = ?')
      .get(input.conversationId) as { max_turn?: number };
    const nextTurn = (Number(maxRow?.max_turn) || 0) + 1;
    const id = newId('turn');
    const ts = input.createdAt ?? nowIso();

    this.db
      .prepare(
        `INSERT INTO conversation_turns
         (id, conversation_id, thread_root_post_id, turn_number, speaker, post_id, author_handle, text, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        input.conversationId,
        input.threadRootPostId ?? null,
        nextTurn,
        input.speaker,
        input.postId ?? null,
        cleanXHandle(input.authorHandle).toLowerCase(),
        input.text,
        ts,
      );

    const inserted = this.db.prepare('SELECT * FROM conversation_turns WHERE id = ?').get(id) as Record<string, unknown>;
    return this.mapTurnRow(inserted);
  }

  listConversationTurns(filter: {
    conversationId?: string;
    threadRootPostId?: string;
    authorHandle?: string;
    limit?: number;
  }): ConversationTurnRecord[] {
    const where: string[] = [];
    const args: Array<string | number> = [];
    if (filter.conversationId) {
      where.push('conversation_id = ?');
      args.push(filter.conversationId);
    }
    if (filter.threadRootPostId) {
      where.push('thread_root_post_id = ?');
      args.push(filter.threadRootPostId);
    }
    if (filter.authorHandle) {
      where.push('LOWER(author_handle) = ?');
      args.push(cleanXHandle(filter.authorHandle).toLowerCase());
    }
    const whereSql = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
    const limit = Math.min(100, Math.max(1, filter.limit ?? 30));
    const rows = this.db
      .prepare(
        `SELECT * FROM conversation_turns
         ${whereSql}
         ORDER BY created_at ASC, turn_number ASC
         LIMIT ?`,
      )
      .all(...args, limit) as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapTurnRow(r));
  }

  /**
   * Finds recent thread turns involving a handle (or parent post ID) so multi-turn
   * back-and-forth replies carry full context from previous turns.
   */
  findPriorThreadContext(handle: string, parentPostId?: string | null, limit = 8): ConversationTurnRecord[] {
    if (parentPostId) {
      const byRoot = this.db
        .prepare(
          `SELECT * FROM conversation_turns
           WHERE thread_root_post_id = ? OR post_id = ?
           ORDER BY created_at ASC, turn_number ASC
           LIMIT ?`,
        )
        .all(parentPostId, parentPostId, limit) as Array<Record<string, unknown>>;
      if (byRoot.length > 0) return byRoot.map((r) => this.mapTurnRow(r));
    }
    const clean = cleanXHandle(handle).toLowerCase();
    if (!clean) return [];
    const recentConv = this.db
      .prepare(
        `SELECT id FROM conversations
         WHERE LOWER(author_handle) = ? AND status IN ('published', 'copied', 'new', 'saved')
         ORDER BY updated_at DESC
         LIMIT 1`,
      )
      .get(clean) as { id?: string } | undefined;
    if (!recentConv?.id) return [];
    return this.listConversationTurns({ conversationId: recentConv.id, limit });
  }

  // ---------------------------------------------------------------------------
  // Human-Approved Jittered Dispatch Queue (`dispatch_queue`, Phase C)
  // ---------------------------------------------------------------------------

  private mapDispatchRow(row: Record<string, unknown>): DispatchQueueRecord {
    return {
      id: String(row.id),
      conversationId: String(row.conversation_id),
      socialAccountId: String(row.social_account_id),
      accountHandle: `@${String(row.account_handle ?? '')}`,
      actionType: row.action_type === 'quote_tweet' ? 'quote_tweet' : 'reply',
      targetPostId: String(row.target_post_id),
      targetPostUrl: String(row.target_post_url),
      replyText: String(row.reply_text),
      approvedBy: row.approved_by === 'mcp' ? 'mcp' : 'telegram',
      approvedAt: String(row.approved_at),
      scheduledSendAt: String(row.scheduled_send_at),
      sentAt: row.sent_at ? String(row.sent_at) : null,
      sentPostId: row.sent_post_id ? String(row.sent_post_id) : null,
      status: (row.status as DispatchStatus) ?? 'queued',
      lastError: row.last_error ? String(row.last_error) : null,
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  }

  enqueueDispatch(input: {
    conversationId: string;
    socialAccountId: string;
    actionType: DispatchActionType;
    targetPostId: string;
    targetPostUrl: string;
    replyText: string;
    approvedBy: 'telegram' | 'mcp';
    scheduledSendAt: string;
    approvedAt?: string;
  }): DispatchQueueRecord {
    const existing = this.db
      .prepare('SELECT id FROM dispatch_queue WHERE conversation_id = ? AND action_type = ?')
      .get(input.conversationId, input.actionType) as { id?: string } | undefined;
    const ts = nowIso();
    const approvedAt = input.approvedAt ?? ts;

    if (existing?.id) {
      this.db
        .prepare(
          `UPDATE dispatch_queue
           SET reply_text = ?, approved_by = ?, approved_at = ?, scheduled_send_at = ?,
               status = 'queued', last_error = NULL, updated_at = ?
           WHERE id = ?`,
        )
        .run(input.replyText, input.approvedBy, approvedAt, input.scheduledSendAt, ts, existing.id);
      return this.getDispatchItem(existing.id)!;
    }

    const id = newId('disp');
    this.db
      .prepare(
        `INSERT INTO dispatch_queue
         (id, conversation_id, social_account_id, action_type, target_post_id, target_post_url,
          reply_text, approved_by, approved_at, scheduled_send_at, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'queued', ?, ?)`,
      )
      .run(
        id,
        input.conversationId,
        input.socialAccountId,
        input.actionType,
        input.targetPostId,
        input.targetPostUrl,
        input.replyText,
        input.approvedBy,
        approvedAt,
        input.scheduledSendAt,
        ts,
        ts,
      );
    return this.getDispatchItem(id)!;
  }

  getDispatchItem(id: string): DispatchQueueRecord | null {
    const row = this.db
      .prepare(
        `SELECT dq.*, sa.handle AS account_handle
         FROM dispatch_queue dq
         JOIN social_accounts sa ON sa.id = dq.social_account_id
         WHERE dq.id = ?`,
      )
      .get(id) as Record<string, unknown> | undefined;
    return row ? this.mapDispatchRow(row) : null;
  }

  listDispatchQueue(filter?: {
    status?: DispatchStatus | DispatchStatus[];
    socialAccountId?: string;
    dueBeforeIso?: string;
    limit?: number;
  }): DispatchQueueRecord[] {
    const where: string[] = [];
    const args: Array<string | number> = [];
    if (filter?.status) {
      const list = Array.isArray(filter.status) ? filter.status : [filter.status];
      where.push(`dq.status IN (${list.map(() => '?').join(',')})`);
      args.push(...list);
    }
    if (filter?.socialAccountId) {
      where.push('dq.social_account_id = ?');
      args.push(filter.socialAccountId);
    }
    if (filter?.dueBeforeIso) {
      where.push('dq.scheduled_send_at <= ?');
      args.push(filter.dueBeforeIso);
    }
    const whereSql = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
    const limit = Math.min(100, Math.max(1, filter?.limit ?? 30));
    const rows = this.db
      .prepare(
        `SELECT dq.*, sa.handle AS account_handle
         FROM dispatch_queue dq
         JOIN social_accounts sa ON sa.id = dq.social_account_id
         ${whereSql}
         ORDER BY dq.scheduled_send_at ASC
         LIMIT ?`,
      )
      .all(...args, limit) as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapDispatchRow(r));
  }

  updateDispatchItem(
    id: string,
    patch: {
      status?: DispatchStatus;
      replyText?: string;
      scheduledSendAt?: string;
      sentAt?: string | null;
      sentPostId?: string | null;
      lastError?: string | null;
    },
  ): DispatchQueueRecord | null {
    const existing = this.getDispatchItem(id);
    if (!existing) return null;
    const ts = nowIso();
    this.db
      .prepare(
        `UPDATE dispatch_queue
         SET status = ?, reply_text = ?, scheduled_send_at = ?, sent_at = ?, sent_post_id = ?, last_error = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(
        patch.status ?? existing.status,
        patch.replyText !== undefined ? patch.replyText : existing.replyText,
        patch.scheduledSendAt ?? existing.scheduledSendAt,
        patch.sentAt !== undefined ? patch.sentAt : existing.sentAt,
        patch.sentPostId !== undefined ? patch.sentPostId : existing.sentPostId,
        patch.lastError !== undefined ? patch.lastError : existing.lastError,
        ts,
        id,
      );
    return this.getDispatchItem(id);
  }

  countSentDispatchesSince(socialAccountId: string, sinceIso: string): number {
    const row = this.db
      .prepare(
        `SELECT COUNT(*) AS c FROM dispatch_queue
         WHERE social_account_id = ? AND status = 'sent' AND sent_at >= ?`,
      )
      .get(socialAccountId, sinceIso) as { c?: number };
    return Number(row?.c) || 0;
  }

  cancelQueuedDispatches(id?: string): number {
    const ts = nowIso();
    if (id) {
      const res = this.db
        .prepare(`UPDATE dispatch_queue SET status = 'cancelled', updated_at = ? WHERE id = ? AND status = 'queued'`)
        .run(ts, id);
      return Number(res.changes) || 0;
    }
    const res = this.db
      .prepare(`UPDATE dispatch_queue SET status = 'cancelled', updated_at = ? WHERE status = 'queued'`)
      .run(ts);
    return Number(res.changes) || 0;
  }

  deleteDispatchItem(id: string): boolean {
    const res = this.db
      .prepare(`DELETE FROM dispatch_queue WHERE id = ? AND status != 'sent'`)
      .run(id.trim());
    return (Number(res.changes) || 0) > 0;
  }

  // ---------------------------------------------------------------------------
  // 48h Phoenix Closed-Loop Feedback (`performance_feedback`, Phase D)
  // ---------------------------------------------------------------------------

  private mapFeedbackRow(row: Record<string, unknown>): PerformanceFeedbackRecord {
    return {
      id: String(row.id),
      socialAccountId: String(row.social_account_id),
      accountHandle: `@${String(row.account_handle ?? '')}`,
      sourceType: row.source_type as FeedbackSourceType,
      sourceId: String(row.source_id),
      postId: row.post_id ? String(row.post_id) : null,
      hookCode: row.hook_code ? String(row.hook_code) : null,
      contentPillar: row.content_pillar ? String(row.content_pillar) : null,
      targetAuthorHandle: row.target_author_handle ? String(row.target_author_handle) : null,
      authorRepliedBack: Boolean(row.author_replied_back),
      bookmarks: Number(row.bookmarks) || 0,
      replies: Number(row.replies) || 0,
      quotes: Number(row.quotes) || 0,
      impressions: Number(row.impressions) || 0,
      profileClicks: Number(row.profile_clicks) || 0,
      phoenixScore: Number(row.phoenix_score) || 0,
      measuredAt: String(row.measured_at),
    };
  }

  upsertPerformanceFeedback(input: {
    socialAccountId: string;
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
    phoenixScore: number;
    measuredAt?: string;
  }): PerformanceFeedbackRecord {
    const id = newId('fbk');
    const measuredAt = input.measuredAt ?? nowIso();
    const targetAuthor = input.targetAuthorHandle
      ? cleanXHandle(input.targetAuthorHandle).toLowerCase()
      : null;

    this.db
      .prepare(
        `INSERT INTO performance_feedback
         (id, social_account_id, source_type, source_id, post_id, hook_code, content_pillar,
          target_author_handle, author_replied_back, bookmarks, replies, quotes, impressions,
          profile_clicks, phoenix_score, measured_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(social_account_id, source_type, source_id)
         DO UPDATE SET post_id = COALESCE(excluded.post_id, performance_feedback.post_id),
                       hook_code = COALESCE(excluded.hook_code, performance_feedback.hook_code),
                       content_pillar = COALESCE(excluded.content_pillar, performance_feedback.content_pillar),
                       target_author_handle = COALESCE(excluded.target_author_handle, performance_feedback.target_author_handle),
                       author_replied_back = MAX(performance_feedback.author_replied_back, excluded.author_replied_back),
                       bookmarks = excluded.bookmarks,
                       replies = excluded.replies,
                       quotes = excluded.quotes,
                       impressions = excluded.impressions,
                       profile_clicks = excluded.profile_clicks,
                       phoenix_score = excluded.phoenix_score,
                       measured_at = excluded.measured_at`,
      )
      .run(
        id,
        input.socialAccountId,
        input.sourceType,
        input.sourceId,
        input.postId ?? null,
        input.hookCode ?? null,
        input.contentPillar ?? null,
        targetAuthor,
        input.authorRepliedBack ? 1 : 0,
        input.bookmarks ?? 0,
        input.replies ?? 0,
        input.quotes ?? 0,
        input.impressions ?? 0,
        input.profileClicks ?? 0,
        input.phoenixScore,
        measuredAt,
      );

    const row = this.db
      .prepare(
        `SELECT pf.*, sa.handle AS account_handle
         FROM performance_feedback pf
         JOIN social_accounts sa ON sa.id = pf.social_account_id
         WHERE pf.social_account_id = ? AND pf.source_type = ? AND pf.source_id = ?`,
      )
      .get(input.socialAccountId, input.sourceType, input.sourceId) as Record<string, unknown>;
    return this.mapFeedbackRow(row);
  }

  listPerformanceFeedback(filter?: {
    socialAccountId?: string;
    sourceType?: FeedbackSourceType;
    limit?: number;
  }): PerformanceFeedbackRecord[] {
    const where: string[] = [];
    const args: Array<string | number> = [];
    if (filter?.socialAccountId) {
      where.push('pf.social_account_id = ?');
      args.push(filter.socialAccountId);
    }
    if (filter?.sourceType) {
      where.push('pf.source_type = ?');
      args.push(filter.sourceType);
    }
    const whereSql = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
    const limit = Math.min(200, Math.max(1, filter?.limit ?? 100));
    const rows = this.db
      .prepare(
        `SELECT pf.*, sa.handle AS account_handle
         FROM performance_feedback pf
         JOIN social_accounts sa ON sa.id = pf.social_account_id
         ${whereSql}
         ORDER BY pf.phoenix_score DESC, pf.measured_at DESC
         LIMIT ?`,
      )
      .all(...args, limit) as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapFeedbackRow(r));
  }

  // ---------------------------------------------------------------------------
  // GitHub Build-in-Public Repositories & Push Events
  // ---------------------------------------------------------------------------

  private mapGitHubRepoRow(row: Record<string, unknown>): GitHubRepoRecord {
    const owner = String(row.owner);
    const repo = String(row.repo);
    return {
      id: String(row.id),
      owner,
      repo,
      fullName: `${owner}/${repo}`,
      branch: String(row.branch || 'main'),
      projectName: String(row.project_name || repo),
      projectUrl: row.project_url ? String(row.project_url) : null,
      accountHandle: cleanXHandle(String(row.account_handle || 'samywalters')) || 'samywalters',
      campaignId: row.campaign_id ? String(row.campaign_id) : null,
      minFilesChanged: Number(row.min_files_changed) || 3,
      minLinesChanged: Number(row.min_lines_changed) || 80,
      minCommits: Number(row.min_commits) || 1,
      autoPushPostizDraft: Number(row.auto_push_postiz_draft) === 1,
      enabled: Number(row.enabled) !== 0,
      lastCommitSha: row.last_commit_sha ? String(row.last_commit_sha) : null,
      lastCheckedAt: row.last_checked_at ? String(row.last_checked_at) : null,
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  }

  upsertGitHubRepo(input: {
    owner: string;
    repo: string;
    branch?: string;
    projectName?: string;
    projectUrl?: string | null;
    accountHandle?: string;
    campaignId?: string | null;
    minFilesChanged?: number;
    minLinesChanged?: number;
    minCommits?: number;
    autoPushPostizDraft?: boolean;
    enabled?: boolean;
    lastCommitSha?: string | null;
    lastCheckedAt?: string | null;
  }): GitHubRepoRecord {
    const owner = input.owner.trim().toLowerCase();
    const repo = input.repo.trim().toLowerCase();
    if (!owner || !repo) throw new Error('Valid GitHub owner and repo are required.');
    const existing = this.getGitHubRepoByFullName(`${owner}/${repo}`);
    const ts = nowIso();
    const id = existing?.id ?? newId('ghrepo');
    const branch = input.branch?.trim() || existing?.branch || 'main';
    const projectName = input.projectName?.trim() || existing?.projectName || repo;
    const projectUrl = input.projectUrl !== undefined ? (input.projectUrl?.trim() || null) : (existing?.projectUrl ?? null);
    const accountHandle = cleanXHandle(input.accountHandle ?? existing?.accountHandle ?? 'samywalters') || 'samywalters';
    const campaignId = input.campaignId !== undefined ? (input.campaignId?.trim() || null) : (existing?.campaignId ?? null);
    const minFiles = Math.max(1, Number(input.minFilesChanged ?? existing?.minFilesChanged ?? 3) || 3);
    const minLines = Math.max(10, Number(input.minLinesChanged ?? existing?.minLinesChanged ?? 80) || 80);
    const minCommits = Math.max(1, Number(input.minCommits ?? existing?.minCommits ?? 1) || 1);
    const autoPush = input.autoPushPostizDraft !== undefined ? input.autoPushPostizDraft : (existing?.autoPushPostizDraft ?? false);
    const enabled = input.enabled !== undefined ? input.enabled : (existing?.enabled ?? true);
    const lastSha = input.lastCommitSha !== undefined ? input.lastCommitSha : (existing?.lastCommitSha ?? null);
    const lastChecked = input.lastCheckedAt !== undefined ? input.lastCheckedAt : (existing?.lastCheckedAt ?? null);

    this.db
      .prepare(
        `INSERT INTO github_repos
         (id, owner, repo, branch, project_name, project_url, account_handle, campaign_id,
          min_files_changed, min_lines_changed, min_commits, auto_push_postiz_draft, enabled,
          last_commit_sha, last_checked_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(owner, repo) DO UPDATE SET
           branch = excluded.branch,
           project_name = excluded.project_name,
           project_url = excluded.project_url,
           account_handle = excluded.account_handle,
           campaign_id = excluded.campaign_id,
           min_files_changed = excluded.min_files_changed,
           min_lines_changed = excluded.min_lines_changed,
           min_commits = excluded.min_commits,
           auto_push_postiz_draft = excluded.auto_push_postiz_draft,
           enabled = excluded.enabled,
           last_commit_sha = excluded.last_commit_sha,
           last_checked_at = excluded.last_checked_at,
           updated_at = excluded.updated_at`,
      )
      .run(
        id, owner, repo, branch, projectName, projectUrl, accountHandle, campaignId,
        minFiles, minLines, minCommits, autoPush ? 1 : 0, enabled ? 1 : 0,
        lastSha, lastChecked, existing?.createdAt ?? ts, ts,
      );
    return this.getGitHubRepoByFullName(`${owner}/${repo}`)!;
  }

  getGitHubRepoById(id: string): GitHubRepoRecord | null {
    const row = this.db.prepare('SELECT * FROM github_repos WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    return row ? this.mapGitHubRepoRow(row) : null;
  }

  getGitHubRepoByFullName(fullName: string): GitHubRepoRecord | null {
    const [rawOwner, rawRepo] = fullName.trim().split('/');
    if (!rawOwner || !rawRepo) return null;
    const row = this.db
      .prepare('SELECT * FROM github_repos WHERE LOWER(owner) = LOWER(?) AND LOWER(repo) = LOWER(?)')
      .get(rawOwner.trim(), rawRepo.trim()) as Record<string, unknown> | undefined;
    return row ? this.mapGitHubRepoRow(row) : null;
  }

  listGitHubRepos(onlyEnabled = false): GitHubRepoRecord[] {
    const rows = this.db
      .prepare(`SELECT * FROM github_repos ${onlyEnabled ? 'WHERE enabled = 1' : ''} ORDER BY created_at DESC`)
      .all() as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapGitHubRepoRow(r));
  }

  deleteGitHubRepo(id: string): boolean {
    const res = this.db.prepare('DELETE FROM github_repos WHERE id = ?').run(id);
    return (Number(res.changes) || 0) > 0;
  }

  private mapGitHubPushEventRow(row: Record<string, unknown>): GitHubPushEventRecord {
    return {
      id: String(row.id),
      repoId: row.repo_id ? String(row.repo_id) : null,
      repoFullName: String(row.repo_full_name),
      branch: String(row.branch),
      headSha: String(row.head_sha),
      compareUrl: row.compare_url ? String(row.compare_url) : null,
      commitCount: Number(row.commit_count) || 1,
      filesChanged: Number(row.files_changed) || 0,
      additions: Number(row.additions) || 0,
      deletions: Number(row.deletions) || 0,
      commitMessages: safeJsonParse<string[]>(String(row.commit_messages_json), []),
      changedFiles: safeJsonParse<string[]>(String(row.changed_files_json), []),
      isMajor: Number(row.is_major) === 1,
      majorReason: String(row.major_reason ?? ''),
      generatedPostText: row.generated_post_text ? String(row.generated_post_text) : null,
      accountHandle: cleanXHandle(String(row.account_handle || 'samywalters')) || 'samywalters',
      campaignPostId: row.campaign_post_id ? String(row.campaign_post_id) : null,
      postizPostId: row.postiz_post_id ? String(row.postiz_post_id) : null,
      status: (row.status as GitHubPushEventStatus) ?? 'draft_ready',
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  }

  upsertGitHubPushEvent(input: {
    repoId?: string | null;
    repoFullName: string;
    branch: string;
    headSha: string;
    compareUrl?: string | null;
    commitCount: number;
    filesChanged: number;
    additions: number;
    deletions: number;
    commitMessages: string[];
    changedFiles: string[];
    isMajor: boolean;
    majorReason: string;
    generatedPostText?: string | null;
    accountHandle: string;
    campaignPostId?: string | null;
    postizPostId?: string | null;
    status: GitHubPushEventStatus;
  }): { record: GitHubPushEventRecord; inserted: boolean } {
    const existing = this.db
      .prepare('SELECT id FROM github_push_events WHERE LOWER(repo_full_name) = LOWER(?) AND head_sha = ?')
      .get(input.repoFullName, input.headSha) as { id?: string } | undefined;
    if (existing?.id) {
      return { record: this.getGitHubPushEvent(existing.id)!, inserted: false };
    }
    const id = newId('ghevt');
    const ts = nowIso();
    this.db
      .prepare(
        `INSERT INTO github_push_events
         (id, repo_id, repo_full_name, branch, head_sha, compare_url, commit_count, files_changed,
          additions, deletions, commit_messages_json, changed_files_json, is_major, major_reason,
          generated_post_text, account_handle, campaign_post_id, postiz_post_id, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        input.repoId ?? null,
        input.repoFullName.toLowerCase(),
        input.branch,
        input.headSha,
        input.compareUrl ?? null,
        input.commitCount,
        input.filesChanged,
        input.additions,
        input.deletions,
        JSON.stringify(input.commitMessages.slice(0, 20)),
        JSON.stringify(input.changedFiles.slice(0, 40)),
        input.isMajor ? 1 : 0,
        input.majorReason,
        input.generatedPostText ?? null,
        cleanXHandle(input.accountHandle) || 'samywalters',
        input.campaignPostId ?? null,
        input.postizPostId ?? null,
        input.status,
        ts,
        ts,
      );
    return { record: this.getGitHubPushEvent(id)!, inserted: true };
  }

  getGitHubPushEvent(id: string): GitHubPushEventRecord | null {
    const row = this.db.prepare('SELECT * FROM github_push_events WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    return row ? this.mapGitHubPushEventRow(row) : null;
  }

  listGitHubPushEvents(limit = 40): GitHubPushEventRecord[] {
    const capped = Math.min(100, Math.max(1, limit));
    const rows = this.db
      .prepare('SELECT * FROM github_push_events ORDER BY created_at DESC LIMIT ?')
      .all(capped) as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapGitHubPushEventRow(r));
  }

  updateGitHubPushEvent(
    id: string,
    patch: {
      generatedPostText?: string | null;
      campaignPostId?: string | null;
      postizPostId?: string | null;
      status?: GitHubPushEventStatus;
      isMajor?: boolean;
      majorReason?: string;
    },
  ): GitHubPushEventRecord | null {
    const existing = this.getGitHubPushEvent(id);
    if (!existing) return null;
    const ts = nowIso();
    this.db
      .prepare(
        `UPDATE github_push_events
         SET generated_post_text = ?, campaign_post_id = ?, postiz_post_id = ?,
             status = ?, is_major = ?, major_reason = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(
        patch.generatedPostText !== undefined ? patch.generatedPostText : existing.generatedPostText,
        patch.campaignPostId !== undefined ? patch.campaignPostId : existing.campaignPostId,
        patch.postizPostId !== undefined ? patch.postizPostId : existing.postizPostId,
        patch.status ?? existing.status,
        patch.isMajor !== undefined ? (patch.isMajor ? 1 : 0) : (existing.isMajor ? 1 : 0),
        patch.majorReason ?? existing.majorReason,
        ts,
        id,
      );
    return this.getGitHubPushEvent(id);
  }

  // ---------------------------------------------------------------------------
  // Dynamic Ecosystem / Community Playbooks (Base Builders, Solana, AI, etc.)
  // ---------------------------------------------------------------------------

  private mapPlaybookRow(row: Record<string, unknown>): EcosystemPlaybookRecord {
    return {
      id: String(row.id),
      slug: String(row.slug),
      name: String(row.name),
      enabled: Number(row.enabled) !== 0,
      description: String(row.description ?? ''),
      targetAccounts: safeJsonParse<string[]>(String(row.target_accounts_json), ['samywalters']),
      mentionHandles: safeJsonParse<string[]>(String(row.mention_handles_json), []),
      tagsKeywords: safeJsonParse<string[]>(String(row.tags_keywords_json), []),
      communityWatchlist: safeJsonParse<string[]>(String(row.community_watchlist_json), []),
      contentAngles: safeJsonParse<string[]>(String(row.content_angles_json), []),
      promptRules: String(row.prompt_rules ?? ''),
      maxMentionsPerPost: Number(row.max_mentions_per_post) || 2,
      includeInReplies: Number(row.include_in_replies) !== 0,
      includeInGithub: Number(row.include_in_github) !== 0,
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  }

  upsertPlaybook(input: {
    id?: string;
    slug?: string;
    name: string;
    enabled?: boolean;
    description?: string;
    targetAccounts?: string[];
    mentionHandles?: string[];
    tagsKeywords?: string[];
    communityWatchlist?: string[];
    contentAngles?: string[];
    promptRules?: string;
    maxMentionsPerPost?: number;
    includeInReplies?: boolean;
    includeInGithub?: boolean;
  }): EcosystemPlaybookRecord {
    const cleanSlug = (input.slug?.trim() || input.name)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40) || `pb-${Date.now()}`;
    const existing =
      (input.id ? this.getPlaybookById(input.id) : null) ?? this.getPlaybookBySlug(cleanSlug);
    const id = existing?.id ?? newId('pbook');
    const ts = nowIso();

    const targetAccounts = (input.targetAccounts ?? existing?.targetAccounts ?? ['samywalters'])
      .map(cleanXHandle)
      .filter(Boolean);
    const mentionHandles = Array.from(
      new Set(
        (input.mentionHandles ?? existing?.mentionHandles ?? [])
          .map((h) => h.trim())
          .filter(Boolean)
          .map((h) => (h.startsWith('@') ? h : `@${h}`)),
      ),
    );
    const tagsKeywords = Array.from(
      new Set((input.tagsKeywords ?? existing?.tagsKeywords ?? []).map((t) => t.trim()).filter(Boolean)),
    );
    const communityWatchlist = Array.from(
      new Set(
        (input.communityWatchlist ?? existing?.communityWatchlist ?? [])
          .map(cleanXHandle)
          .filter(Boolean),
      ),
    );
    const contentAngles = (input.contentAngles ?? existing?.contentAngles ?? [])
      .map((a) => a.trim())
      .filter(Boolean);

    this.db
      .prepare(
        `INSERT INTO ecosystem_playbooks
         (id, slug, name, enabled, description, target_accounts_json, mention_handles_json,
          tags_keywords_json, community_watchlist_json, content_angles_json, prompt_rules,
          max_mentions_per_post, include_in_replies, include_in_github, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(slug) DO UPDATE SET
           name = excluded.name,
           enabled = excluded.enabled,
           description = excluded.description,
           target_accounts_json = excluded.target_accounts_json,
           mention_handles_json = excluded.mention_handles_json,
           tags_keywords_json = excluded.tags_keywords_json,
           community_watchlist_json = excluded.community_watchlist_json,
           content_angles_json = excluded.content_angles_json,
           prompt_rules = excluded.prompt_rules,
           max_mentions_per_post = excluded.max_mentions_per_post,
           include_in_replies = excluded.include_in_replies,
           include_in_github = excluded.include_in_github,
           updated_at = excluded.updated_at`,
      )
      .run(
        id,
        cleanSlug,
        input.name.trim(),
        (input.enabled ?? existing?.enabled ?? true) ? 1 : 0,
        (input.description ?? existing?.description ?? '').trim(),
        JSON.stringify(targetAccounts.length > 0 ? targetAccounts : ['samywalters']),
        JSON.stringify(mentionHandles),
        JSON.stringify(tagsKeywords),
        JSON.stringify(communityWatchlist),
        JSON.stringify(contentAngles),
        (input.promptRules ?? existing?.promptRules ?? '').trim(),
        Math.max(0, Math.min(5, Number(input.maxMentionsPerPost ?? existing?.maxMentionsPerPost ?? 2))),
        (input.includeInReplies ?? existing?.includeInReplies ?? true) ? 1 : 0,
        (input.includeInGithub ?? existing?.includeInGithub ?? true) ? 1 : 0,
        existing?.createdAt ?? ts,
        ts,
      );
    return this.getPlaybookBySlug(cleanSlug)!;
  }

  getPlaybookById(id: string): EcosystemPlaybookRecord | null {
    const row = this.db.prepare('SELECT * FROM ecosystem_playbooks WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    return row ? this.mapPlaybookRow(row) : null;
  }

  getPlaybookBySlug(slug: string): EcosystemPlaybookRecord | null {
    const row = this.db
      .prepare('SELECT * FROM ecosystem_playbooks WHERE LOWER(slug) = LOWER(?)')
      .get(slug.trim()) as Record<string, unknown> | undefined;
    return row ? this.mapPlaybookRow(row) : null;
  }

  listPlaybooks(onlyEnabled = false): EcosystemPlaybookRecord[] {
    const rows = this.db
      .prepare(`SELECT * FROM ecosystem_playbooks ${onlyEnabled ? 'WHERE enabled = 1' : ''} ORDER BY created_at ASC`)
      .all() as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapPlaybookRow(r));
  }

  deletePlaybook(id: string): boolean {
    const res = this.db.prepare('DELETE FROM ecosystem_playbooks WHERE id = ?').run(id);
    return (Number(res.changes) || 0) > 0;
  }

  // ---------------------------------------------------------------------------
  // Phase 1: Preference Learning Events (`preference_events`) & Author Signals
  // ---------------------------------------------------------------------------

  private mapPreferenceEventRow(row: Record<string, unknown>): PreferenceEventRecord {
    return {
      id: String(row.id),
      workspaceId: String(row.workspace_id || 'default'),
      socialAccountId: String(row.social_account_id),
      accountHandle: row.account_handle ? `@${String(row.account_handle)}` : '',
      eventType: row.event_type as PreferenceEventType,
      conversationId: row.conversation_id ? String(row.conversation_id) : null,
      targetAuthorHandle: row.target_author_handle ? String(row.target_author_handle) : null,
      targetPostText: row.target_post_text ? String(row.target_post_text) : null,
      targetTopic: row.target_topic ? String(row.target_topic) : null,
      originalAiText: row.original_ai_text ? String(row.original_ai_text) : null,
      finalHumanText: row.final_human_text ? String(row.final_human_text) : null,
      editDistancePct: Number(row.edit_distance_pct) || 0,
      skipReasonCode: row.skip_reason_code ? (row.skip_reason_code as SkipReasonCode) : null,
      skipNote: row.skip_note ? String(row.skip_note) : null,
      createdAt: String(row.created_at),
    };
  }

  recordPreferenceEvent(input: {
    workspaceId?: string;
    socialAccountId: string;
    eventType: PreferenceEventType;
    conversationId?: string | null;
    targetAuthorHandle?: string | null;
    targetPostText?: string | null;
    targetTopic?: string | null;
    originalAiText?: string | null;
    finalHumanText?: string | null;
    editDistancePct?: number;
    skipReasonCode?: SkipReasonCode | null;
    skipNote?: string | null;
  }): PreferenceEventRecord {
    const id = newId('pref');
    const ts = nowIso();
    const workspaceId = input.workspaceId?.trim() || 'default';
    const targetAuthor = input.targetAuthorHandle
      ? cleanXHandle(input.targetAuthorHandle).toLowerCase()
      : null;

    this.db
      .prepare(
        `INSERT INTO preference_events
         (id, workspace_id, social_account_id, event_type, conversation_id, target_author_handle,
          target_post_text, target_topic, original_ai_text, final_human_text, edit_distance_pct,
          skip_reason_code, skip_note, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        workspaceId,
        input.socialAccountId,
        input.eventType,
        input.conversationId ?? null,
        targetAuthor,
        input.targetPostText ? input.targetPostText.slice(0, 1000) : null,
        input.targetTopic ?? null,
        input.originalAiText ?? null,
        input.finalHumanText ?? null,
        Math.min(100, Math.max(0, Number(input.editDistancePct) || 0)),
        input.skipReasonCode ?? null,
        input.skipNote ? input.skipNote.slice(0, 500) : null,
        ts,
      );

    const row = this.db
      .prepare(
        `SELECT pe.*, sa.handle AS account_handle
         FROM preference_events pe
         LEFT JOIN social_accounts sa ON sa.id = pe.social_account_id
         WHERE pe.id = ?`,
      )
      .get(id) as Record<string, unknown>;
    return this.mapPreferenceEventRow(row);
  }

  listPreferenceEvents(filter?: {
    workspaceId?: string;
    socialAccountId?: string;
    eventType?: PreferenceEventType | PreferenceEventType[];
    limit?: number;
  }): PreferenceEventRecord[] {
    const where: string[] = [];
    const args: Array<string | number> = [];
    if (filter?.workspaceId) {
      where.push('pe.workspace_id = ?');
      args.push(filter.workspaceId);
    }
    if (filter?.socialAccountId) {
      where.push('pe.social_account_id = ?');
      args.push(filter.socialAccountId);
    }
    if (filter?.eventType) {
      const types = Array.isArray(filter.eventType) ? filter.eventType : [filter.eventType];
      where.push(`pe.event_type IN (${types.map(() => '?').join(',')})`);
      args.push(...types);
    }
    const whereSql = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
    const limit = Math.min(300, Math.max(1, filter?.limit ?? 60));
    const rows = this.db
      .prepare(
        `SELECT pe.*, sa.handle AS account_handle
         FROM preference_events pe
         LEFT JOIN social_accounts sa ON sa.id = pe.social_account_id
         ${whereSql}
         ORDER BY pe.created_at DESC
         LIMIT ?`,
      )
      .all(...args, limit) as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapPreferenceEventRow(r));
  }

  private mapAuthorSignalRow(row: Record<string, unknown>): AuthorSignalRecord {
    return {
      workspaceId: String(row.workspace_id || 'default'),
      handle: String(row.handle),
      skipStrikes: Number(row.skip_strikes) || 0,
      autoMuted: Number(row.auto_muted) === 1,
      lastSkipReason: row.last_skip_reason ? (String(row.last_skip_reason) as SkipReasonCode) : null,
      lastSkipNote: row.last_skip_note ? String(row.last_skip_note) : null,
      updatedAt: String(row.updated_at),
    };
  }

  getAuthorSignal(rawHandle: string, workspaceId = 'default'): AuthorSignalRecord | null {
    const handle = cleanXHandle(rawHandle).toLowerCase();
    if (!handle) return null;
    const row = this.db
      .prepare('SELECT * FROM author_signals WHERE workspace_id = ? AND handle = ?')
      .get(workspaceId, handle) as Record<string, unknown> | undefined;
    return row ? this.mapAuthorSignalRow(row) : null;
  }

  recordAuthorSkipStrike(
    rawHandle: string,
    reasonCode: SkipReasonCode,
    note?: string | null,
    workspaceId = 'default',
  ): AuthorSignalRecord | null {
    const handle = cleanXHandle(rawHandle).toLowerCase();
    if (!handle) return null;
    const existing = this.getAuthorSignal(handle, workspaceId);
    const strikes = (existing?.skipStrikes ?? 0) + 1;
    // Auto-mute on 2 `low_value_author` skips or 4 total skips across any reason
    const shouldMute =
      Boolean(existing?.autoMuted) ||
      (reasonCode === 'low_value_author' && strikes >= 2) ||
      strikes >= 4;
    const ts = nowIso();

    this.db
      .prepare(
        `INSERT INTO author_signals
         (workspace_id, handle, skip_strikes, auto_muted, last_skip_reason, last_skip_note, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(workspace_id, handle) DO UPDATE SET
           skip_strikes = excluded.skip_strikes,
           auto_muted = excluded.auto_muted,
           last_skip_reason = excluded.last_skip_reason,
           last_skip_note = excluded.last_skip_note,
           updated_at = excluded.updated_at`,
      )
      .run(
        workspaceId,
        handle,
        strikes,
        shouldMute ? 1 : 0,
        reasonCode,
        note ? note.slice(0, 300) : existing?.lastSkipNote ?? null,
        ts,
      );
    return this.getAuthorSignal(handle, workspaceId);
  }

  setAuthorMuted(rawHandle: string, muted: boolean, workspaceId = 'default'): AuthorSignalRecord | null {
    const handle = cleanXHandle(rawHandle).toLowerCase();
    if (!handle) return null;
    const existing = this.getAuthorSignal(handle, workspaceId);
    const ts = nowIso();
    if (!existing) {
      this.db
        .prepare(
          `INSERT INTO author_signals
           (workspace_id, handle, skip_strikes, auto_muted, last_skip_reason, last_skip_note, updated_at)
           VALUES (?, ?, 0, ?, NULL, NULL, ?)`,
        )
        .run(workspaceId, handle, muted ? 1 : 0, ts);
    } else {
      this.db
        .prepare(
          `UPDATE author_signals SET auto_muted = ?, skip_strikes = ?, updated_at = ? WHERE workspace_id = ? AND handle = ?`,
        )
        .run(muted ? 1 : 0, muted ? existing.skipStrikes : 0, ts, workspaceId, handle);
    }
    return this.getAuthorSignal(handle, workspaceId);
  }

  listAuthorSignals(onlyMuted = false, limit = 50, workspaceId = 'default'): AuthorSignalRecord[] {
    const capped = Math.min(200, Math.max(1, limit));
    const rows = this.db
      .prepare(
        `SELECT * FROM author_signals
         WHERE workspace_id = ? ${onlyMuted ? 'AND auto_muted = 1' : ''}
         ORDER BY auto_muted DESC, skip_strikes DESC, updated_at DESC
         LIMIT ?`,
      )
      .all(workspaceId, capped) as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapAuthorSignalRow(r));
  }

  // ---------------------------------------------------------------------------
  // Phase 2: Historical Account Posts & Replies Corpus (`account_posts`)
  // ---------------------------------------------------------------------------

  private mapAccountPostRow(row: Record<string, unknown>): AccountPostRecord {
    return {
      id: String(row.id),
      workspaceId: String(row.workspace_id || 'default'),
      accountHandle: `@${String(row.account_handle)}`,
      socialAccountId: row.social_account_id ? String(row.social_account_id) : null,
      corpusRole: row.corpus_role === 'reference' ? 'reference' : 'own',
      xPostId: String(row.x_post_id),
      postType: (row.post_type as AccountPostType) ?? 'original',
      inReplyToHandle: row.in_reply_to_handle ? String(row.in_reply_to_handle) : null,
      inReplyToText: row.in_reply_to_text ? String(row.in_reply_to_text) : null,
      url: String(row.url),
      text: String(row.text),
      cleanText: String(row.clean_text),
      charCount: Number(row.char_count) || 0,
      wordCount: Number(row.word_count) || 0,
      likes: Number(row.likes) || 0,
      replies: Number(row.replies) || 0,
      reposts: Number(row.reposts) || 0,
      quotes: Number(row.quotes) || 0,
      bookmarks: Number(row.bookmarks) || 0,
      views: Number(row.views) || 0,
      phoenixScore: Number(row.phoenix_score) || 0,
      postedAt: String(row.posted_at),
      collectedAt: String(row.collected_at),
    };
  }

  upsertAccountPost(input: {
    workspaceId?: string;
    accountHandle: string;
    socialAccountId?: string | null;
    corpusRole?: AccountCorpusRole;
    xPostId: string;
    postType: AccountPostType;
    inReplyToHandle?: string | null;
    inReplyToText?: string | null;
    url: string;
    text: string;
    cleanText: string;
    likes?: number;
    replies?: number;
    reposts?: number;
    quotes?: number;
    bookmarks?: number;
    views?: number;
    phoenixScore?: number;
    postedAt: string;
  }): { record: AccountPostRecord; inserted: boolean } {
    const workspaceId = input.workspaceId?.trim() || 'default';
    const handle = cleanXHandle(input.accountHandle).toLowerCase();
    if (!handle || !input.xPostId.trim()) {
      throw new Error('accountHandle and xPostId are required for account_posts.');
    }
    const existing = this.db
      .prepare('SELECT id FROM account_posts WHERE workspace_id = ? AND account_handle = ? AND x_post_id = ?')
      .get(workspaceId, handle, input.xPostId.trim()) as { id?: string } | undefined;

    const ts = nowIso();
    const cleanText = input.cleanText.trim();
    const charCount = cleanText.length;
    const wordCount = cleanText ? cleanText.split(/\s+/).length : 0;
    const likes = Math.max(0, Number(input.likes) || 0);
    const replies = Math.max(0, Number(input.replies) || 0);
    const reposts = Math.max(0, Number(input.reposts) || 0);
    const quotes = Math.max(0, Number(input.quotes) || 0);
    const bookmarks = Math.max(0, Number(input.bookmarks) || 0);
    const views = Math.max(0, Number(input.views) || 0);
    const phoenixScore =
      input.phoenixScore ??
      Math.round((bookmarks * 15 + replies * 10 + quotes * 10 + reposts * 2 + likes) * 10) / 10;

    if (existing?.id) {
      this.db
        .prepare(
          `UPDATE account_posts
           SET likes = MAX(likes, ?),
               replies = MAX(replies, ?),
               reposts = MAX(reposts, ?),
               quotes = MAX(quotes, ?),
               bookmarks = MAX(bookmarks, ?),
               views = MAX(views, ?),
               phoenix_score = MAX(phoenix_score, ?),
               collected_at = ?
           WHERE id = ?`,
        )
        .run(likes, replies, reposts, quotes, bookmarks, views, phoenixScore, ts, existing.id);
      const row = this.db.prepare('SELECT * FROM account_posts WHERE id = ?').get(existing.id) as Record<string, unknown>;
      return { record: this.mapAccountPostRow(row), inserted: false };
    }

    const id = newId('apost');
    const resolvedAcct = input.socialAccountId ?? this.getAccountByHandle(handle)?.id ?? null;
    this.db
      .prepare(
        `INSERT INTO account_posts
         (id, workspace_id, account_handle, social_account_id, corpus_role, x_post_id, post_type,
          in_reply_to_handle, in_reply_to_text, url, text, clean_text, char_count, word_count,
          likes, replies, reposts, quotes, bookmarks, views, phoenix_score, posted_at, collected_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        workspaceId,
        handle,
        resolvedAcct,
        input.corpusRole ?? 'own',
        input.xPostId.trim(),
        input.postType,
        input.inReplyToHandle ? cleanXHandle(input.inReplyToHandle).toLowerCase() : null,
        input.inReplyToText ?? null,
        input.url,
        input.text,
        cleanText,
        charCount,
        wordCount,
        likes,
        replies,
        reposts,
        quotes,
        bookmarks,
        views,
        phoenixScore,
        input.postedAt,
        ts,
      );
    const row = this.db.prepare('SELECT * FROM account_posts WHERE id = ?').get(id) as Record<string, unknown>;
    return { record: this.mapAccountPostRow(row), inserted: true };
  }

  listAccountPosts(filter?: {
    workspaceId?: string;
    accountHandle?: string;
    postType?: AccountPostType;
    corpusRole?: AccountCorpusRole;
    search?: string;
    orderBy?: 'recent' | 'phoenix';
    limit?: number;
  }): AccountPostRecord[] {
    const where: string[] = [];
    const args: Array<string | number> = [];
    if (filter?.workspaceId) {
      where.push('workspace_id = ?');
      args.push(filter.workspaceId);
    }
    if (filter?.accountHandle) {
      where.push('LOWER(account_handle) = LOWER(?)');
      args.push(cleanXHandle(filter.accountHandle));
    }
    if (filter?.postType) {
      where.push('post_type = ?');
      args.push(filter.postType);
    }
    if (filter?.corpusRole) {
      where.push('corpus_role = ?');
      args.push(filter.corpusRole);
    }
    if (filter?.search?.trim()) {
      where.push('LOWER(clean_text) LIKE ?');
      args.push(`%${filter.search.trim().toLowerCase()}%`);
    }
    const whereSql = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
    const orderSql =
      filter?.orderBy === 'phoenix'
        ? 'ORDER BY phoenix_score DESC, posted_at DESC'
        : 'ORDER BY posted_at DESC, collected_at DESC';
    const limit = Math.min(500, Math.max(1, filter?.limit ?? 80));
    const rows = this.db
      .prepare(`SELECT * FROM account_posts ${whereSql} ${orderSql} LIMIT ?`)
      .all(...args, limit) as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapAccountPostRow(r));
  }

  getAccountPostDateBounds(
    accountHandle: string,
    workspaceId = 'default',
  ): { total: number; oldestPostedAt: string | null; latestPostedAt: string | null } {
    const clean = cleanXHandle(accountHandle);
    const row = this.db
      .prepare(
        `SELECT COUNT(*) AS total,
                MIN(posted_at) AS oldest_posted_at,
                MAX(posted_at) AS latest_posted_at
         FROM account_posts
         WHERE workspace_id = ? AND LOWER(account_handle) = LOWER(?)`,
      )
      .get(workspaceId, clean) as Record<string, unknown> | undefined;
    return {
      total: Number(row?.total ?? 0) || 0,
      oldestPostedAt: row?.oldest_posted_at ? String(row.oldest_posted_at) : null,
      latestPostedAt: row?.latest_posted_at ? String(row.latest_posted_at) : null,
    };
  }

  countAccountPostsByHandle(workspaceId = 'default'): Array<{
    handle: string;
    corpusRole: AccountCorpusRole;
    total: number;
    originals: number;
    replies: number;
    quotes: number;
    oldestPostedAt: string | null;
    latestPostedAt: string | null;
  }> {
    const rows = this.db
      .prepare(
        `SELECT account_handle,
                MAX(corpus_role) AS corpus_role,
                COUNT(*) AS total,
                SUM(CASE WHEN post_type IN ('original', 'thread_part') THEN 1 ELSE 0 END) AS originals,
                SUM(CASE WHEN post_type = 'reply' THEN 1 ELSE 0 END) AS replies,
                SUM(CASE WHEN post_type = 'quote' THEN 1 ELSE 0 END) AS quotes,
                MIN(posted_at) AS oldest_posted_at,
                MAX(posted_at) AS latest_posted_at
         FROM account_posts
         WHERE workspace_id = ?
         GROUP BY account_handle
         ORDER BY total DESC`,
      )
      .all(workspaceId) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      handle: `@${String(r.account_handle)}`,
      corpusRole: r.corpus_role === 'reference' ? 'reference' : 'own',
      total: Number(r.total) || 0,
      originals: Number(r.originals) || 0,
      replies: Number(r.replies) || 0,
      quotes: Number(r.quotes) || 0,
      oldestPostedAt: r.oldest_posted_at ? String(r.oldest_posted_at) : null,
      latestPostedAt: r.latest_posted_at ? String(r.latest_posted_at) : null,
    }));
  }

  // ---- Thread Peer Replies Cache (Browser Vibe Analysis) ----

  getThreadPeerReplies(sourcePostId: string, maxAgeHours = 12): ThreadPeerRepliesRecord | null {
    const cleanId = sourcePostId.trim();
    if (!cleanId) return null;
    const row = this.db
      .prepare('SELECT * FROM thread_peer_replies WHERE source_post_id = ?')
      .get(cleanId) as Record<string, unknown> | undefined;
    if (!row) return null;
    const fetchedAt = String(row.fetched_at ?? '');
    if (maxAgeHours > 0) {
      const ms = Date.parse(fetchedAt);
      if (Number.isFinite(ms) && Date.now() - ms > maxAgeHours * 3_600_000) {
        return null;
      }
    }
    return {
      sourcePostId: String(row.source_post_id),
      postUrl: String(row.post_url ?? ''),
      authorHandle: String(row.author_handle ?? ''),
      scannedCount: Number(row.scanned_count) || 0,
      peerReplies: safeJsonParse<PeerReplySample[]>(row.peer_replies_json as string | null, []),
      vibeSummary: safeJsonParse<ThreadVibeSummary>(row.vibe_summary_json as string | null, {
        medianWords: 12,
        lowercasePct: 50,
        questionPct: 25,
        avgLikes: 0,
        dominantTone: 'casual technical',
      }),
      fetchedAt,
    };
  }

  upsertThreadPeerReplies(input: {
    sourcePostId: string;
    postUrl: string;
    authorHandle: string;
    scannedCount: number;
    peerReplies: PeerReplySample[];
    vibeSummary: ThreadVibeSummary;
    fetchedAt?: string;
  }): ThreadPeerRepliesRecord {
    const fetchedAt = input.fetchedAt ?? nowIso();
    const author = cleanXHandle(input.authorHandle);
    this.db
      .prepare(
        `INSERT INTO thread_peer_replies
          (source_post_id, post_url, author_handle, scanned_count, peer_replies_json, vibe_summary_json, fetched_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(source_post_id) DO UPDATE SET
          post_url = excluded.post_url,
          author_handle = excluded.author_handle,
          scanned_count = excluded.scanned_count,
          peer_replies_json = excluded.peer_replies_json,
          vibe_summary_json = excluded.vibe_summary_json,
          fetched_at = excluded.fetched_at`,
      )
      .run(
        input.sourcePostId.trim(),
        input.postUrl,
        author,
        Math.max(0, Math.round(input.scannedCount)),
        JSON.stringify(input.peerReplies),
        JSON.stringify(input.vibeSummary),
        fetchedAt,
      );
    return {
      sourcePostId: input.sourcePostId.trim(),
      postUrl: input.postUrl,
      authorHandle: author,
      scannedCount: Math.max(0, Math.round(input.scannedCount)),
      peerReplies: input.peerReplies,
      vibeSummary: input.vibeSummary,
      fetchedAt,
    };
  }

  listThreadPeerRepliesMap(sourcePostIds: string[]): Record<string, ThreadPeerRepliesRecord> {
    const out: Record<string, ThreadPeerRepliesRecord> = {};
    const ids = Array.from(new Set(sourcePostIds.map((s) => s.trim()).filter(Boolean)));
    if (ids.length === 0) return out;
    const placeholders = ids.map(() => '?').join(', ');
    const rows = this.db
      .prepare(`SELECT * FROM thread_peer_replies WHERE source_post_id IN (${placeholders})`)
      .all(...ids) as Array<Record<string, unknown>>;
    for (const row of rows) {
      const sid = String(row.source_post_id);
      out[sid] = {
        sourcePostId: sid,
        postUrl: String(row.post_url ?? ''),
        authorHandle: String(row.author_handle ?? ''),
        scannedCount: Number(row.scanned_count) || 0,
        peerReplies: safeJsonParse<PeerReplySample[]>(row.peer_replies_json as string | null, []),
        vibeSummary: safeJsonParse<ThreadVibeSummary>(row.vibe_summary_json as string | null, {
          medianWords: 12,
          lowercasePct: 50,
          questionPct: 25,
          avgLikes: 0,
          dominantTone: 'casual technical',
        }),
        fetchedAt: String(row.fetched_at ?? ''),
      };
    }
    return out;
  }

  // ---- Browser Likes Audit Log & Safety Lock ----

  isBrowserLikeSettingEnabled(): boolean {
    return this.getSetting('browser_like_enabled') === '1';
  }

  setBrowserLikeSettingEnabled(enabled: boolean): void {
    this.setSetting('browser_like_enabled', enabled ? '1' : '0');
  }

  getBrowserLike(accountHandle: string, tweetId: string): BrowserLikeRecord | null {
    const clean = cleanXHandle(accountHandle).toLowerCase();
    const row = this.db
      .prepare('SELECT * FROM browser_likes WHERE account_handle = ? AND tweet_id = ?')
      .get(clean, tweetId.trim()) as Record<string, unknown> | undefined;
    if (!row) return null;
    return {
      id: String(row.id),
      accountHandle: String(row.account_handle),
      conversationId: row.conversation_id ? String(row.conversation_id) : null,
      tweetId: String(row.tweet_id),
      postUrl: String(row.post_url),
      status: String(row.status) as BrowserLikeStatus,
      error: row.error ? String(row.error) : null,
      createdAt: String(row.created_at),
    };
  }

  recordBrowserLike(input: {
    accountHandle: string;
    conversationId?: string | null;
    tweetId: string;
    postUrl: string;
    status: BrowserLikeStatus;
    error?: string | null;
    createdAt?: string;
  }): BrowserLikeRecord {
    const clean = cleanXHandle(input.accountHandle).toLowerCase();
    const id = `blike_${crypto.randomBytes(8).toString('hex')}`;
    const ts = input.createdAt ?? nowIso();
    this.db
      .prepare(
        `INSERT INTO browser_likes (id, account_handle, conversation_id, tweet_id, post_url, status, error, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(account_handle, tweet_id) DO UPDATE SET
           conversation_id = COALESCE(excluded.conversation_id, browser_likes.conversation_id),
           status = excluded.status,
           error = excluded.error,
           created_at = excluded.created_at`,
      )
      .run(
        id,
        clean,
        input.conversationId ?? null,
        input.tweetId.trim(),
        input.postUrl,
        input.status,
        input.error ?? null,
        ts,
      );
    return this.getBrowserLike(clean, input.tweetId)!;
  }

  listBrowserLikes(options?: { accountHandle?: string; limit?: number }): BrowserLikeRecord[] {
    const limit = Math.min(200, Math.max(1, options?.limit ?? 40));
    const rows = options?.accountHandle
      ? (this.db
          .prepare('SELECT * FROM browser_likes WHERE account_handle = ? ORDER BY created_at DESC LIMIT ?')
          .all(cleanXHandle(options.accountHandle).toLowerCase(), limit) as Array<Record<string, unknown>>)
      : (this.db
          .prepare('SELECT * FROM browser_likes ORDER BY created_at DESC LIMIT ?')
          .all(limit) as Array<Record<string, unknown>>);
    return rows.map((row) => ({
      id: String(row.id),
      accountHandle: String(row.account_handle),
      conversationId: row.conversation_id ? String(row.conversation_id) : null,
      tweetId: String(row.tweet_id),
      postUrl: String(row.post_url),
      status: String(row.status) as BrowserLikeStatus,
      error: row.error ? String(row.error) : null,
      createdAt: String(row.created_at),
    }));
  }

  countBrowserLikesSince(accountHandle: string, sinceIso: string): number {
    const clean = cleanXHandle(accountHandle).toLowerCase();
    const row = this.db
      .prepare(
        `SELECT COUNT(*) AS c FROM browser_likes
         WHERE account_handle = ? AND status = 'liked' AND created_at >= ?`,
      )
      .get(clean, sinceIso) as { c?: number } | undefined;
    return Number(row?.c) || 0;
  }

  // ---- Browser Replies Audit Log & Safety Lock ----

  isBrowserReplySettingEnabled(): boolean {
    return this.getSetting('browser_reply_enabled') === '1';
  }

  setBrowserReplySettingEnabled(enabled: boolean): void {
    this.setSetting('browser_reply_enabled', enabled ? '1' : '0');
  }

  getBrowserReply(accountHandle: string, tweetId: string): BrowserReplyRecord | null {
    const clean = cleanXHandle(accountHandle).toLowerCase();
    const row = this.db
      .prepare('SELECT * FROM browser_replies WHERE account_handle = ? AND tweet_id = ?')
      .get(clean, tweetId.trim()) as Record<string, unknown> | undefined;
    if (!row) return null;
    return {
      id: String(row.id),
      accountHandle: String(row.account_handle),
      conversationId: row.conversation_id ? String(row.conversation_id) : null,
      tweetId: String(row.tweet_id),
      postUrl: String(row.post_url),
      replyText: String(row.reply_text ?? ''),
      replyTweetId: row.reply_tweet_id ? String(row.reply_tweet_id) : null,
      status: String(row.status) as BrowserReplyStatus,
      error: row.error ? String(row.error) : null,
      createdAt: String(row.created_at),
    };
  }

  recordBrowserReply(input: {
    accountHandle: string;
    conversationId?: string | null;
    tweetId: string;
    postUrl: string;
    replyText: string;
    replyTweetId?: string | null;
    status: BrowserReplyStatus;
    error?: string | null;
    createdAt?: string;
  }): BrowserReplyRecord {
    const clean = cleanXHandle(input.accountHandle).toLowerCase();
    const id = `breply_${crypto.randomBytes(8).toString('hex')}`;
    const ts = input.createdAt ?? nowIso();
    this.db
      .prepare(
        `INSERT INTO browser_replies (id, account_handle, conversation_id, tweet_id, post_url, reply_text, reply_tweet_id, status, error, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(account_handle, tweet_id) DO UPDATE SET
           conversation_id = COALESCE(excluded.conversation_id, browser_replies.conversation_id),
           reply_text = excluded.reply_text,
           reply_tweet_id = COALESCE(excluded.reply_tweet_id, browser_replies.reply_tweet_id),
           status = excluded.status,
           error = excluded.error,
           created_at = excluded.created_at`,
      )
      .run(
        id,
        clean,
        input.conversationId ?? null,
        input.tweetId.trim(),
        input.postUrl,
        input.replyText,
        input.replyTweetId ?? null,
        input.status,
        input.error ?? null,
        ts,
      );
    return this.getBrowserReply(clean, input.tweetId)!;
  }

  listBrowserReplies(options?: { accountHandle?: string; limit?: number }): BrowserReplyRecord[] {
    const limit = Math.min(200, Math.max(1, options?.limit ?? 40));
    const rows = options?.accountHandle
      ? (this.db
          .prepare('SELECT * FROM browser_replies WHERE account_handle = ? ORDER BY created_at DESC LIMIT ?')
          .all(cleanXHandle(options.accountHandle).toLowerCase(), limit) as Array<Record<string, unknown>>)
      : (this.db
          .prepare('SELECT * FROM browser_replies ORDER BY created_at DESC LIMIT ?')
          .all(limit) as Array<Record<string, unknown>>);
    return rows.map((row) => ({
      id: String(row.id),
      accountHandle: String(row.account_handle),
      conversationId: row.conversation_id ? String(row.conversation_id) : null,
      tweetId: String(row.tweet_id),
      postUrl: String(row.post_url),
      replyText: String(row.reply_text ?? ''),
      replyTweetId: row.reply_tweet_id ? String(row.reply_tweet_id) : null,
      status: String(row.status) as BrowserReplyStatus,
      error: row.error ? String(row.error) : null,
      createdAt: String(row.created_at),
    }));
  }

  countBrowserRepliesSince(accountHandle: string, sinceIso: string): number {
    const clean = cleanXHandle(accountHandle).toLowerCase();
    const row = this.db
      .prepare(
        `SELECT COUNT(*) AS c FROM browser_replies
         WHERE account_handle = ? AND status = 'replied' AND created_at >= ?`,
      )
      .get(clean, sinceIso) as { c?: number } | undefined;
    return Number(row?.c) || 0;
  }

  recordRegenerationSteer(input: {
    workspaceId?: string;
    socialAccountId: string;
    surface: RegenerationSteerSurface;
    targetId?: string | null;
    presets?: string[];
    customNote?: string | null;
    targetSnippet?: string | null;
    createdAt?: string;
  }): RegenerationSteerRecord {
    const id = `steer_${crypto.randomBytes(8).toString('hex')}`;
    const workspaceId = input.workspaceId ?? 'default';
    const presets = Array.from(
      new Set((input.presets ?? []).map((p) => String(p).trim()).filter(Boolean)),
    ).slice(0, 8);
    const customNote = input.customNote?.trim() ? input.customNote.trim().slice(0, 500) : null;
    const targetSnippet = input.targetSnippet?.trim()
      ? input.targetSnippet.replace(/\s+/g, ' ').trim().slice(0, 220)
      : null;
    const createdAt = input.createdAt ?? nowIso();
    this.db
      .prepare(
        `INSERT INTO regeneration_steers (
          id, workspace_id, social_account_id, surface, target_id, presets_json, custom_note, target_snippet, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        workspaceId,
        input.socialAccountId,
        input.surface,
        input.targetId ?? null,
        JSON.stringify(presets),
        customNote,
        targetSnippet,
        createdAt,
      );
    return {
      id,
      workspaceId,
      socialAccountId: input.socialAccountId,
      surface: input.surface,
      targetId: input.targetId ?? null,
      presets,
      customNote,
      targetSnippet,
      createdAt,
    };
  }

  listRegenerationSteers(options?: {
    socialAccountId?: string;
    surface?: RegenerationSteerSurface;
    limit?: number;
  }): RegenerationSteerRecord[] {
    const limit = Math.min(200, Math.max(1, options?.limit ?? 30));
    const clauses: string[] = [];
    const args: Array<string | number | null> = [];
    if (options?.socialAccountId) {
      clauses.push('social_account_id = ?');
      args.push(options.socialAccountId);
    }
    if (options?.surface) {
      clauses.push('surface = ?');
      args.push(options.surface);
    }
    const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    const rows = this.db
      .prepare(`SELECT * FROM regeneration_steers ${where} ORDER BY created_at DESC LIMIT ?`)
      .all(...args, limit) as Array<Record<string, unknown>>;
    return rows.map((row) => ({
      id: String(row.id),
      workspaceId: String(row.workspace_id ?? 'default'),
      socialAccountId: String(row.social_account_id),
      surface: String(row.surface) as RegenerationSteerSurface,
      targetId: row.target_id ? String(row.target_id) : null,
      presets: safeJsonParse<string[]>(typeof row.presets_json === 'string' ? row.presets_json : null, []),
      customNote: row.custom_note ? String(row.custom_note) : null,
      targetSnippet: row.target_snippet ? String(row.target_snippet) : null,
      createdAt: String(row.created_at),
    }));
  }
}

export function computeNormalizedEditDistancePct(a: string, b: string): number {
  const norm = (s: string) =>
    s
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter(Boolean);
  const wordsA = norm(a);
  const wordsB = norm(b);
  if (wordsA.length === 0 && wordsB.length === 0) return 0;
  if (wordsA.length === 0 || wordsB.length === 0) return 100;
  const setA = new Set(wordsA);
  const setB = new Set(wordsB);
  let overlap = 0;
  for (const w of setA) {
    if (setB.has(w)) overlap += 1;
  }
  const union = new Set([...setA, ...setB]).size;
  const jaccardSim = union > 0 ? overlap / union : 1;
  return Math.round((1 - jaccardSim) * 1000) / 10;
}
