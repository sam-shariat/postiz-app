import { stripUrlsForLengthCheck } from '../apify.js';
import type { GrowthStore, ReplyStyleExampleRecord } from './db.js';
import type { XDataProvider } from './provider.js';

export interface ReplyCorpusAnalysis {
  sampleCount: number;
  medianWords: number;
  medianChars: number;
  lowercaseStartPct: number;
  noTrailingPeriodPct: number;
  questionPct: number;
  oneSentencePct: number;
  contractionPct: number;
  topPatternTags: Array<{ tag: string; count: number }>;
  promptGuidelines: string;
  fewShotExamples: ReplyStyleExampleRecord[];
}

function median(nums: number[]): number {
  if (nums.length === 0) return 0;
  const sorted = [...nums].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : Math.round((sorted[mid - 1]! + sorted[mid]!) / 2);
}

function pct(count: number, total: number): number {
  if (total === 0) return 0;
  return Math.round((count / total) * 100);
}

export function cleanHarvestedReplyText(raw: string): string {
  // Strip leading @handle reply chains X prepends to replies
  let text = stripUrlsForLengthCheck(raw)
    .replace(/^(?:@[a-zA-Z0-9_]{1,30}\s+)+/, '')
    .replace(/\s+/g, ' ')
    .trim();
  // Remove stray surrounding quotes
  text = text.replace(/^["“]|["”]$/g, '').trim();
  return text;
}

const HARVEST_NOISE_PATTERNS = [
  /^(gm|gn|lfg|wagmi|based|real|facts|true|this|fr|lmao|lol|congrats|huge|fire|nice|agreed)[.!?\s]*$/i,
  /\b(airdrop|giveaway|whitelist|dm me|check my bio|check pinned|follow back|100x|presale)\b/i,
  /\b(great point|100% agree|couldn't agree more|well said|spot on|love this take)\b/i,
  /[—–]/,
];

function classifyReplyPatternTag(text: string): string {
  if (text.includes('?')) return 'curious_engineer_q';
  if (/\b(actually|honestly|disagree|not really|still ends up|until|never the|instead of)\b/i.test(text)) {
    return 'casual_contrarian';
  }
  if (/\b(\d+%|\d+x|\d+ms|\d+s|\$\d+)\b/i.test(text)) return 'tactical_number';
  if (/\b(rpc|latency|gas|eval|model|agent|mcp|sdk|wallet|block|tx|api|prompt|token|cache)\b/i.test(text)) {
    return 'sharp_mechanism';
  }
  return 'builder_take';
}

export function analyzeReplyStyleCorpus(examples: ReplyStyleExampleRecord[]): ReplyCorpusAnalysis {
  const usable = examples.filter((e) => e.replyText.trim().length >= 15);
  const wordCounts = usable.map((e) => e.replyText.trim().split(/\s+/).length);
  const charCounts = usable.map((e) => e.replyText.trim().length);

  let lowercaseCount = 0;
  let noPeriodCount = 0;
  let questionCount = 0;
  let oneSentenceCount = 0;
  let contractionCount = 0;
  const tagCounts = new Map<string, number>();

  for (const e of usable) {
    const t = e.replyText.trim();
    if (/^[a-z]/.test(t)) lowercaseCount += 1;
    if (!/\.$/.test(t)) noPeriodCount += 1;
    if (t.includes('?')) questionCount += 1;
    const sentences = t.split(/[.!?]+/).map((s) => s.trim()).filter(Boolean);
    if (sentences.length <= 1) oneSentenceCount += 1;
    if (/\b(don't|doesn't|isn't|aren't|won't|can't|it's|that's|we're|you're|i'm|didn't|wasn't)\b/i.test(t)) {
      contractionCount += 1;
    }
    tagCounts.set(e.patternTag, (tagCounts.get(e.patternTag) ?? 0) + 1);
  }

  const medianWords = median(wordCounts) || 14;
  const medianChars = median(charCounts) || 78;
  const lowercaseStartPct = pct(lowercaseCount, usable.length);
  const noTrailingPeriodPct = pct(noPeriodCount, usable.length);
  const questionPct = pct(questionCount, usable.length);
  const oneSentencePct = pct(oneSentenceCount, usable.length);
  const contractionPct = pct(contractionCount, usable.length);

  const topPatternTags = [...tagCounts.entries()]
    .map(([tag, count]) => ({ tag, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 6);

  // Select diverse top 5 few-shot examples (preferring manual > harvested > seed, diverse pattern tags)
  const chosen: ReplyStyleExampleRecord[] = [];
  const usedTags = new Set<string>();
  for (const ex of usable) {
    if (chosen.length >= 5) break;
    if (!usedTags.has(ex.patternTag) || chosen.length >= 3) {
      usedTags.add(ex.patternTag);
      chosen.push(ex);
    }
  }

  const promptGuidelines = [
    `LEARNED REAL X-NATIVE REPLY PATTERN (measured from ${usable.length} high-signal builder replies):`,
    `- Median length: ~${medianWords} words (${medianChars} chars). Keep replies crisp and punchy — 1 tight thought, NOT a 2-sentence LinkedIn essay.`,
    `- Human X cadence: ${oneSentencePct}% are a single sentence, ${lowercaseStartPct}% start lowercase, ${noTrailingPeriodPct}% skip a stiff trailing period.`,
    `- Talk like a sharp Web3/AI engineer replying from their phone: concrete observation, dry reality check, or 1 specific technical question.`,
    `- NEVER use semicolons (;), NEVER write "The real bottleneck is...", "What most teams miss...", "Solid point on...", "Your callout on...", "Honestly any...", or balanced thesis-counterthesis essays.`,
    chosen.length > 0
      ? `\nREAL X-NATIVE REPLY EXAMPLES (match this rhythm & brevity, NEVER copy content):\n${chosen
          .map((e) => `  - [${e.patternTag}] "${e.replyText}"`)
          .join('\n')}`
      : '',
  ]
    .filter(Boolean)
    .join('\n');

  return {
    sampleCount: usable.length,
    medianWords,
    medianChars,
    lowercaseStartPct,
    noTrailingPeriodPct,
    questionPct,
    oneSentencePct,
    contractionPct,
    topPatternTags,
    promptGuidelines,
    fewShotExamples: chosen,
  };
}

export const DEFAULT_HARVEST_REPLY_QUERY =
  '(("ai agent" OR "mcp" OR "onchain" OR "smart wallet" OR "base" OR "solana" OR "llm" OR "cursor" OR "claude code") filter:replies min_faves:15 -filter:links -is:retweet lang:en)';

/**
 * Harvests real high-engagement Web3 & AI builder replies from live X via Apify,
 * filters out hype/spam/AI-slop, stores the best human patterns in SQLite, and returns
 * the updated style analysis.
 */
export async function harvestGoodXReplies(params: {
  store: GrowthStore;
  provider: XDataProvider;
  query?: string;
  minLikes?: number;
  maxItems?: number;
}): Promise<{
  scanned: number;
  savedCount: number;
  saved: ReplyStyleExampleRecord[];
  analysis: ReplyCorpusAnalysis;
}> {
  const minLikes = Math.max(5, params.minLikes ?? 15);
  const query =
    params.query?.trim() ||
    `(("ai agent" OR "mcp" OR "onchain" OR "base" OR "solana" OR "llm" OR "defi" OR "shipping") filter:replies min_faves:${minLikes} -filter:links -is:retweet lang:en)`;

  const tweets = await params.provider.searchTweets({
    searchTerms: [query],
    queryType: 'Top',
    maxItems: Math.min(50, Math.max(10, params.maxItems ?? 30)),
    timeoutSec: 45,
  });

  const saved: ReplyStyleExampleRecord[] = [];
  for (const t of tweets) {
    if (t.isRetweet) continue;
    const cleaned = cleanHarvestedReplyText(t.text);
    if (cleaned.length < 24 || cleaned.length > 180) continue;
    if (cleaned.includes('http://') || cleaned.includes('https://')) continue;
    if (cleaned.includes('#')) continue;
    if (HARVEST_NOISE_PATTERNS.some((p) => p.test(cleaned))) continue;
    const words = cleaned.split(/\s+/).length;
    if (words < 5 || words > 32) continue;

    const rec = params.store.upsertReplyStyleExample({
      authorHandle: t.authorHandle,
      targetContext: t.inReplyToHandle ? `Reply to @${t.inReplyToHandle}` : 'Live X Web3/AI thread',
      replyText: cleaned,
      likes: t.likes,
      replies: t.replies,
      patternTag: classifyReplyPatternTag(cleaned),
      source: 'harvested',
    });
    saved.push(rec);
    if (saved.length >= 15) break;
  }

  const all = params.store.listReplyStyleExamples(50);
  return {
    scanned: tweets.length,
    savedCount: saved.length,
    saved,
    analysis: analyzeReplyStyleCorpus(all),
  };
}
