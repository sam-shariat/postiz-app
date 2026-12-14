import { cleanXHandle, rankScoreForTweet, stripUrlsForLengthCheck, type XTweet } from '../apify.js';

export type ProfileConfidence = 'high' | 'medium' | 'low';

export interface AccountVoiceFingerprint {
  avgChars: number;
  medianChars: number;
  avgLinesPerPost: number;
  lowercaseStartRatio: number;
  questionRate: number;
  usesBulletsRate: number;
  emojiUsageRate: number;
  hashtagUsageRate: number;
  linkInBodyRate: number;
  styleSummary: string;
}

export interface CompactPostSummary {
  id: string;
  url: string;
  createdAt: string;
  text: string;
  views: number;
  likes: number;
  replies: number;
  reposts: number;
  quotes: number;
  bookmarks: number;
  phoenixScore: number;
}

export interface AccountProfile {
  handle: string;
  displayName: string;
  followers: number;
  analyzedPostCount: number;
  profileConfidence: ProfileConfidence;
  cachedAt: string;
  voiceFingerprint: AccountVoiceFingerprint;
  inferredTopics: string[];
  mentionedHandles: string[];
  topPerformingPosts: CompactPostSummary[];
  recentPosts: CompactPostSummary[];
}

const STOPWORDS = new Set([
  'about', 'after', 'again', 'against', 'almost', 'already', 'always', 'another', 'around',
  'because', 'before', 'being', 'between', 'built', 'build', 'building', 'cannot', 'could',
  'doing', 'every', 'first', 'found', 'getting', 'going', 'great', 'heres', 'https', 'instead',
  'into', 'just', 'keep', 'know', 'last', 'later', 'like', 'little', 'made', 'make', 'making',
  'many', 'more', 'most', 'much', 'need', 'never', 'next', 'nothing', 'only', 'other', 'over',
  'people', 'post', 'posts', 'really', 'right', 'same', 'should', 'since', 'some', 'something',
  'start', 'still', 'stop', 'take', 'than', 'that', 'their', 'them', 'then', 'there', 'these',
  'they', 'thing', 'things', 'think', 'this', 'those', 'through', 'time', 'today', 'tomorrow',
  'trying', 'under', 'until', 'using', 'very', 'want', 'week', 'weeks', 'were', 'what', 'when',
  'where', 'which', 'while', 'with', 'without', 'work', 'working', 'works', 'would', 'year',
  'years', 'your', 'youre', 'yours', 'from', 'have', 'here', 'been', 'will', 'dont', 'doesnt',
  'cant', 'wont', 'isnt', 'arent', 'didnt', 'thats', 'youve', 'weve', 'theyre',
]);

const EMOJI_RE = /\p{Extended_Pictographic}/u;

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? Math.round(((sorted[mid - 1]! + sorted[mid]!) / 2))
    : sorted[mid]!;
}

export function toCompactPostSummary(t: XTweet): CompactPostSummary {
  return {
    id: t.id,
    url: t.url,
    createdAt: t.createdAt,
    text: t.text,
    views: t.views,
    likes: t.likes,
    replies: t.replies,
    reposts: t.reposts,
    quotes: t.quotes,
    bookmarks: t.bookmarks,
    phoenixScore: rankScoreForTweet(t),
  };
}

function extractTopicsAndMentions(
  tweets: XTweet[],
  ownHandleLower: string,
): { topics: string[]; mentions: string[] } {
  const tokenCounts = new Map<string, number>();
  const displayCase = new Map<string, string>();
  const mentionCounts = new Map<string, number>();

  for (const t of tweets) {
    const clean = stripUrlsForLengthCheck(t.text);

    // Track @mentions (other accounts they interact with / reference)
    for (const m of clean.matchAll(/@([A-Za-z0-9_]{2,15})/g)) {
      const h = m[1]!;
      const lower = h.toLowerCase();
      if (lower === ownHandleLower) continue;
      mentionCounts.set(lower, (mentionCounts.get(lower) ?? 0) + 1);
      if (!displayCase.has(`@${lower}`)) displayCase.set(`@${lower}`, `@${h}`);
    }

    // Track cashtags ($BTC, $SOL) and domain words
    const seenInTweet = new Set<string>();
    const rawTokens = clean.match(/\$[A-Za-z]{2,8}|[A-Za-z][A-Za-z0-9+/.-]{2,24}/g) ?? [];
    for (const rawTok of rawTokens) {
      const tok = rawTok.replace(/^[.,!?;:]+|[.,!?;:]+$/g, '');
      if (!tok || tok.length < 2) continue;
      const lower = tok.toLowerCase();
      if (lower === ownHandleLower) continue;
      if (!tok.startsWith('$') && (STOPWORDS.has(lower) || tok.length < 3)) continue;
      if (seenInTweet.has(lower)) continue;
      seenInTweet.add(lower);

      // Weight cashtags & uppercase acronyms slightly higher (BTC, MCP, AI, USDC)
      const weight = tok.startsWith('$') || /^[A-Z]{2,6}$/.test(tok) ? 1.5 : 1;
      tokenCounts.set(lower, (tokenCounts.get(lower) ?? 0) + weight);
      if (!displayCase.has(lower)) displayCase.set(lower, tok);
    }
  }

  const topics = Array.from(tokenCounts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 10)
    .map(([k]) => displayCase.get(k) ?? k);

  const mentions = Array.from(mentionCounts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8)
    .map(([k]) => displayCase.get(`@${k}`) ?? `@${k}`);

  return { topics, mentions };
}

/**
 * Deterministically infers an X account's writing voice, formatting patterns,
 * product/niche topics, and top-performing posts from 10-20 recent original tweets.
 */
export function analyzeAccountFromTweets(
  rawHandle: string,
  tweets: XTweet[],
  now = new Date(),
): AccountProfile {
  const handle = cleanXHandle(rawHandle);
  const handleLower = handle.toLowerCase();

  const originals = tweets
    .filter((t) => !t.isRetweet && !t.isReply && t.authorHandle.toLowerCase() === handleLower)
    .sort((a, b) => b.createdAtMs - a.createdAtMs);

  const count = originals.length;
  const profileConfidence: ProfileConfidence =
    count >= 10 ? 'high' : count >= 4 ? 'medium' : 'low';

  const lengths = originals.map((t) => stripUrlsForLengthCheck(t.text).length);
  const avgChars = count > 0 ? Math.round(lengths.reduce((a, b) => a + b, 0) / count) : 0;
  const medianChars = median(lengths);

  let lowercaseStarts = 0;
  let totalLines = 0;
  let questions = 0;
  let bullets = 0;
  let emojis = 0;
  let hashtags = 0;
  let links = 0;

  for (const t of originals) {
    const clean = stripUrlsForLengthCheck(t.text);
    const firstLetter = clean.match(/[A-Za-z]/)?.[0];
    if (firstLetter && firstLetter === firstLetter.toLowerCase()) lowercaseStarts++;
    totalLines += t.text.split('\n').filter((l) => l.trim().length > 0).length;
    if (clean.includes('?')) questions++;
    if (/^\s*[-•*]\s+/m.test(t.text)) bullets++;
    if (EMOJI_RE.test(t.text)) emojis++;
    if (/#[A-Za-z0-9_]+/.test(t.text)) hashtags++;
    if (/https?:\/\/\S+/.test(t.text)) links++;
  }

  const ratio = (n: number) => (count > 0 ? round2(n / count) : 0);
  const lowercaseStartRatio = ratio(lowercaseStarts);
  const avgLinesPerPost = count > 0 ? round2(totalLines / count) : 0;
  const questionRate = ratio(questions);
  const usesBulletsRate = ratio(bullets);
  const emojiUsageRate = ratio(emojis);
  const hashtagUsageRate = ratio(hashtags);
  const linkInBodyRate = ratio(links);

  const styleBits: string[] = [];
  if (count === 0) {
    styleBits.push('No recent original posts found; ask 1 short question about the product before drafting.');
  } else {
    styleBits.push(
      avgChars < 130 ? 'tight punchy posts' : avgChars <= 240 ? 'concise single-tweet length' : 'longer detailed posts',
    );
    styleBits.push(
      lowercaseStartRatio >= 0.55
        ? 'casual lowercase starts'
        : lowercaseStartRatio <= 0.15
          ? 'standard sentence casing'
          : 'mixed casing',
    );
    if (usesBulletsRate >= 0.25) styleBits.push('frequent scannable bullet lists');
    if (questionRate >= 0.35) styleBits.push('often closes with a direct question');
    if (emojiUsageRate <= 0.1) styleBits.push('almost zero emojis');
    if (hashtagUsageRate <= 0.1) styleBits.push('zero hashtags');
  }

  const { topics, mentions } = extractTopicsAndMentions(originals, handleLower);
  const topPerformingPosts = [...originals]
    .sort((a, b) => rankScoreForTweet(b) - rankScoreForTweet(a))
    .slice(0, 5)
    .map(toCompactPostSummary);

  const latest = originals[0];

  return {
    handle: `@${handle}`,
    displayName: latest?.authorName ?? handle,
    followers: latest?.authorFollowers ?? 0,
    analyzedPostCount: count,
    profileConfidence,
    cachedAt: now.toISOString(),
    voiceFingerprint: {
      avgChars,
      medianChars,
      avgLinesPerPost,
      lowercaseStartRatio,
      questionRate,
      usesBulletsRate,
      emojiUsageRate,
      hashtagUsageRate,
      linkInBodyRate,
      styleSummary: styleBits.join(', '),
    },
    inferredTopics: topics,
    mentionedHandles: mentions,
    topPerformingPosts,
    recentPosts: originals.slice(0, 15).map(toCompactPostSummary),
  };
}

/**
 * Lightweight bounded in-memory cache so repeated MCP calls for the same X handle
 * don't re-hit Apify within the TTL window.
 */
export class AccountProfileCache {
  private readonly store = new Map<string, { profile: AccountProfile; expiresAt: number }>();

  constructor(
    private readonly ttlMs = 15 * 60_000,
    private readonly maxEntries = 50,
  ) {}

  get(rawHandle: string, nowMs = Date.now()): AccountProfile | null {
    const key = cleanXHandle(rawHandle).toLowerCase();
    const entry = this.store.get(key);
    if (!entry) return null;
    if (entry.expiresAt <= nowMs) {
      this.store.delete(key);
      return null;
    }
    return entry.profile;
  }

  set(rawHandle: string, profile: AccountProfile, nowMs = Date.now()): void {
    const key = cleanXHandle(rawHandle).toLowerCase();
    if (this.store.has(key)) {
      this.store.delete(key);
    } else if (this.store.size >= this.maxEntries) {
      const oldestKey = this.store.keys().next().value;
      if (oldestKey) this.store.delete(oldestKey);
    }
    this.store.set(key, { profile, expiresAt: nowMs + this.ttlMs });
  }

  clear(): void {
    this.store.clear();
  }
}
