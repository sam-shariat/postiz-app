import { cleanXHandle, stripUrlsForLengthCheck, type XTweet } from '../apify.js';
import type {
  AccountCorpusRole,
  AccountPostRecord,
  AccountPostType,
  GrowthStore,
} from './db.js';
import type { XDataProvider } from './provider.js';

export interface AccountVoiceDna {
  handle: string;
  totalStored: number;
  originalsCount: number;
  repliesCount: number;
  quotesCount: number;
  medianOriginalChars: number;
  medianReplyWords: number;
  medianReplyChars: number;
  replyLowercasePct: number;
  replyNoPeriodPct: number;
  replyQuestionPct: number;
  originalLineBreakPct: number;
  topVocabularyTerms: string[];
  topWinners: Array<{
    url: string;
    postType: AccountPostType;
    text: string;
    phoenixScore: number;
    bookmarks: number;
    replies: number;
    likes: number;
  }>;
}

export interface HistoricalOverlapWarning {
  postId: string;
  xPostId: string;
  url: string;
  postedAt: string;
  text: string;
  similarityPct: number;
}

export interface RelevantCorpusMatchResult {
  similarPosts: Array<AccountPostRecord & { similarity: number; combinedRank: number }>;
  recentOverlapWarning: HistoricalOverlapWarning | null;
}

const CORPUS_STOPWORDS = new Set([
  'about', 'after', 'again', 'also', 'always', 'another', 'around', 'because', 'before', 'being',
  'between', 'could', 'doing', 'every', 'everyone', 'first', 'from', 'going', 'good', 'great',
  'have', 'here', 'into', 'just', 'know', 'like', 'look', 'make', 'making', 'many', 'more',
  'most', 'much', 'need', 'never', 'next', 'only', 'other', 'over', 'people', 'really', 'right',
  'same', 'should', 'since', 'some', 'something', 'still', 'such', 'sure', 'take', 'than',
  'that', 'their', 'them', 'then', 'there', 'these', 'they', 'thing', 'things', 'think', 'this',
  'those', 'though', 'through', 'time', 'today', 'true', 'under', 'user', 'users', 'very',
  'want', 'well', 'what', 'when', 'where', 'which', 'while', 'will', 'with', 'without', 'work',
  'working', 'would', 'year', 'years', 'your', 'youre', 'http', 'https',
]);

function median(nums: number[]): number {
  if (nums.length === 0) return 0;
  const s = [...nums].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? s[mid]! : Math.round((s[mid - 1]! + s[mid]!) / 2);
}

function pct(count: number, total: number): number {
  return total > 0 ? Math.round((count / total) * 100) : 0;
}

function cleanCorpusText(tweet: XTweet): string {
  let clean = stripUrlsForLengthCheck(tweet.text);
  if (tweet.isReply) {
    clean = clean.replace(/^(?:@[a-zA-Z0-9_]{1,30}\s+)+/, '').trim();
  }
  return clean.replace(/\s+/g, ' ').trim();
}

function extractStems(text: string): Set<string> {
  const normalized = text
    .toLowerCase()
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/@[a-z0-9_]+/g, ' ')
    .replace(/[^a-z0-9\s]/g, ' ');
  const out = new Set<string>();
  for (const tok of normalized.split(/\s+/)) {
    if (tok.length < 4 || CORPUS_STOPWORDS.has(tok)) continue;
    out.add(tok.length >= 6 ? tok.slice(0, 5) : tok);
  }
  return out;
}

/**
 * Computes quantitative Stylometric Voice DNA separately for `originals` vs `replies`
 * across all historical posts stored in `account_posts` for a handle.
 */
export function computeAccountVoiceDna(
  handle: string,
  posts: AccountPostRecord[],
): AccountVoiceDna {
  const clean = cleanXHandle(handle);
  const originals = posts.filter((p) => p.postType === 'original' || p.postType === 'thread_part');
  const replies = posts.filter((p) => p.postType === 'reply');
  const quotes = posts.filter((p) => p.postType === 'quote');

  const replyLowercase = replies.filter((r) => /^[a-z]/.test(r.cleanText)).length;
  const replyNoPeriod = replies.filter((r) => r.cleanText && !/\.$/.test(r.cleanText)).length;
  const replyQuestion = replies.filter((r) => r.cleanText.includes('?')).length;
  const origLineBreaks = originals.filter((o) => o.text.includes('\n')).length;

  const termCounts = new Map<string, number>();
  for (const p of posts) {
    const words = p.cleanText
      .toLowerCase()
      .replace(/[^a-z0-9$\s]/g, ' ')
      .split(/\s+/);
    for (const w of words) {
      if (w.length < 4 || CORPUS_STOPWORDS.has(w)) continue;
      termCounts.set(w, (termCounts.get(w) ?? 0) + 1);
    }
  }
  const topVocabularyTerms = [...termCounts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 12)
    .map(([w]) => w);

  const topWinners = [...posts]
    .sort((a, b) => b.phoenixScore - a.phoenixScore || b.likes - a.likes)
    .slice(0, 5)
    .map((p) => ({
      url: p.url,
      postType: p.postType,
      text: p.cleanText.slice(0, 200),
      phoenixScore: p.phoenixScore,
      bookmarks: p.bookmarks,
      replies: p.replies,
      likes: p.likes,
    }));

  return {
    handle: `@${clean}`,
    totalStored: posts.length,
    originalsCount: originals.length,
    repliesCount: replies.length,
    quotesCount: quotes.length,
    medianOriginalChars: median(originals.map((o) => o.charCount)),
    medianReplyWords: median(replies.map((r) => r.wordCount)),
    medianReplyChars: median(replies.map((r) => r.charCount)),
    replyLowercasePct: pct(replyLowercase, replies.length),
    replyNoPeriodPct: pct(replyNoPeriod, replies.length),
    replyQuestionPct: pct(replyQuestion, replies.length),
    originalLineBreakPct: pct(origLineBreaks, originals.length),
    topVocabularyTerms,
    topWinners,
  };
}

/**
 * Ingests historical originals, quotes, AND replies for any X account (`own` or `reference`)
 * using $0 Apify queries (or any XDataProvider), deduplicates into `account_posts`,
 * and refreshes the account's quantitative Voice DNA & historicalWinners when `corpusRole === 'own'`.
 */
export async function ingestAccountCorpus(params: {
  store: GrowthStore;
  provider: XDataProvider;
  handle: string;
  corpusRole?: AccountCorpusRole;
  maxPosts?: number;
  includeReplies?: boolean;
}): Promise<{
  handle: string;
  corpusRole: AccountCorpusRole;
  fetchedCount: number;
  insertedCount: number;
  updatedCount: number;
  originalsCount: number;
  repliesCount: number;
  quotesCount: number;
  voiceDna: AccountVoiceDna;
}> {
  const clean = cleanXHandle(params.handle);
  if (!clean) throw new Error(`Invalid X handle: "${params.handle}"`);
  const corpusRole: AccountCorpusRole = params.corpusRole ?? 'own';
  const maxPerQuery = Math.min(100, Math.max(15, Math.floor((params.maxPosts ?? 100) / (params.includeReplies !== false ? 1.5 : 1))));

  const queries = [`from:${clean} -filter:replies -filter:retweets`];
  if (params.includeReplies !== false) {
    queries.push(`from:${clean} filter:replies -filter:retweets`);
  }

  const batches = await Promise.all(
    queries.map((q) =>
      params.provider.searchTweets({
        searchTerms: [q],
        queryType: 'Latest',
        maxItems: maxPerQuery,
        timeoutSec: 55,
      }),
    ),
  );

  const byId = new Map<string, XTweet>();
  for (const t of batches.flat()) {
    if (t.isRetweet) continue;
    if (t.authorHandle && cleanXHandle(t.authorHandle).toLowerCase() !== clean.toLowerCase()) continue;
    if (!byId.has(t.id)) byId.set(t.id, t);
  }

  const acct = corpusRole === 'own' ? params.store.getAccountByHandle(clean) : null;
  let insertedCount = 0;
  let updatedCount = 0;

  for (const t of byId.values()) {
    const cleanText = cleanCorpusText(t);
    if (!cleanText || cleanText.length < 4) continue;
    const postType: AccountPostType = t.isReply ? 'reply' : t.isQuote ? 'quote' : 'original';
    const postedAt =
      t.createdAtMs > 0
        ? new Date(t.createdAtMs).toISOString()
        : t.createdAt || new Date().toISOString();

    const res = params.store.upsertAccountPost({
      accountHandle: clean,
      socialAccountId: acct?.id ?? null,
      corpusRole,
      xPostId: t.id,
      postType,
      inReplyToHandle: t.inReplyToHandle ?? null,
      inReplyToText: t.quotedText ?? null,
      url: t.url || `https://x.com/${clean}/status/${t.id}`,
      text: t.text,
      cleanText,
      likes: t.likes,
      replies: t.replies,
      reposts: t.reposts,
      quotes: t.quotes,
      bookmarks: t.bookmarks,
      views: t.views,
      postedAt,
    });
    if (res.inserted) insertedCount += 1;
    else updatedCount += 1;
  }

  const allPosts = params.store.listAccountPosts({ accountHandle: clean, limit: 500 });
  const voiceDna = computeAccountVoiceDna(clean, allPosts);

  // Automatically sync Voice DNA winners back onto own connected account
  if (acct && voiceDna.topWinners.length > 0) {
    params.store.upsertAccount({
      handle: acct.handle,
      voiceProfile: {
        historicalWinners: voiceDna.topWinners.slice(0, 5).map((w) => ({
          url: w.url,
          text: w.text,
          phoenixScore: w.phoenixScore,
        })),
        lastAnalyzedAt: new Date().toISOString(),
      },
    });
  }

  return {
    handle: `@${clean}`,
    corpusRole,
    fetchedCount: byId.size,
    insertedCount,
    updatedCount,
    originalsCount: voiceDna.originalsCount,
    repliesCount: voiceDna.repliesCount,
    quotesCount: voiceDna.quotesCount,
    voiceDna,
  };
}

/**
 * Lexical + Phoenix hybrid retrieval across `account_posts` (Phase 2).
 * Phase 3 replaces the lexical similarity step cleanly with `pgvector` HNSW cosine distance
 * while preserving the exact return contract.
 */
export function findRelevantHistoricalPosts(
  store: GrowthStore,
  accountHandle: string,
  queryText: string,
  options?: { postType?: AccountPostType | 'any'; limit?: number; overlapDays?: number; nowMs?: number },
): RelevantCorpusMatchResult {
  const clean = cleanXHandle(accountHandle);
  const posts = store.listAccountPosts({
    accountHandle: clean,
    postType: options?.postType && options.postType !== 'any' ? options.postType : undefined,
    limit: 300,
  });
  if (posts.length === 0) {
    return { similarPosts: [], recentOverlapWarning: null };
  }

  const qStems = extractStems(queryText);
  const maxPhoenix = Math.max(1, ...posts.map((p) => p.phoenixScore));
  const nowMs = options?.nowMs ?? Date.now();
  const overlapCutoffMs = nowMs - (options?.overlapDays ?? 45) * 86_400_000;

  let bestRecentOverlap: HistoricalOverlapWarning | null = null;
  let bestOverlapRatio = 0;

  const scored = posts.map((p) => {
    const pStems = extractStems(p.cleanText);
    let inter = 0;
    for (const s of qStems) {
      if (pStems.has(s)) inter += 1;
    }
    const union = qStems.size + pStems.size - inter;
    const jaccard = union > 0 ? inter / union : 0;
    // Coverage relative to the shorter text catches exact repeated angles on longer posts
    const minSize = Math.min(qStems.size, pStems.size);
    const containment = minSize >= 3 ? inter / minSize : 0;
    const similarity = Math.round(Math.max(jaccard, containment * 0.85) * 1000) / 1000;

    const postedMs = Date.parse(p.postedAt);
    if (
      qStems.size >= 3 &&
      Number.isFinite(postedMs) &&
      postedMs >= overlapCutoffMs &&
      similarity >= 0.42 &&
      similarity > bestOverlapRatio
    ) {
      bestOverlapRatio = similarity;
      bestRecentOverlap = {
        postId: p.id,
        xPostId: p.xPostId,
        url: p.url,
        postedAt: p.postedAt,
        text: p.cleanText,
        similarityPct: Math.min(100, Math.round(similarity * 100)),
      };
    }

    const normPhoenix = p.phoenixScore / maxPhoenix;
    const combinedRank = similarity * 0.65 + normPhoenix * 0.35;
    return { ...p, similarity, combinedRank };
  });

  scored.sort((a, b) => b.combinedRank - a.combinedRank);
  return {
    similarPosts: scored.slice(0, options?.limit ?? 4),
    recentOverlapWarning: bestRecentOverlap,
  };
}

/**
 * Formats quantitative Voice DNA + top relevant historical posts + anti-repetition alert
 * for injection into reply or post prompts so generation clones & improves the account's real voice.
 */
export function buildVoiceCloningRagBlock(
  store: GrowthStore,
  accountHandle: string,
  queryText: string,
  mode: 'reply' | 'post',
): string {
  const clean = cleanXHandle(accountHandle);
  const allPosts = store.listAccountPosts({ accountHandle: clean, limit: 400 });
  if (allPosts.length === 0) {
    return '';
  }

  const dna = computeAccountVoiceDna(clean, allPosts);
  const { similarPosts, recentOverlapWarning } = findRelevantHistoricalPosts(
    store,
    clean,
    queryText,
    { postType: mode === 'reply' ? 'reply' : 'original', limit: 4 },
  );
  // If account only has originals stored (e.g. brand account) when drafting a reply, fall back to 'any'
  const examples =
    similarPosts.length > 0
      ? similarPosts
      : findRelevantHistoricalPosts(store, clean, queryText, { postType: 'any', limit: 4 }).similarPosts;

  const lines: string[] = [
    `ACCOUNT HISTORICAL VOICE CLONE (@${clean} — measured from ${dna.totalStored} real stored posts/replies):`,
  ];

  if (mode === 'reply' && dna.repliesCount > 0) {
    lines.push(
      `- Real reply fingerprint: median ${dna.medianReplyWords} words (${dna.medianReplyChars} chars), ${dna.replyLowercasePct}% lowercase starts, ${dna.replyNoPeriodPct}% no trailing period, ${dna.replyQuestionPct}% questions.`,
    );
  } else if (dna.originalsCount > 0) {
    lines.push(
      `- Real post fingerprint: median ${dna.medianOriginalChars} chars, ${dna.originalLineBreakPct}% multi-line spacing.`,
    );
  }

  if (dna.topVocabularyTerms.length > 0) {
    lines.push(`- Signature vocabulary frequently used: ${dna.topVocabularyTerms.slice(0, 8).join(', ')}`);
  }

  if (recentOverlapWarning) {
    lines.push(
      `- ANTI-REPETITION ALERT (${recentOverlapWarning.similarityPct}% overlap with recent post on ${recentOverlapWarning.postedAt.slice(0, 10)}): "${recentOverlapWarning.text.slice(0, 140)}". DO NOT repeat this same point — bring a fresh angle or concrete new detail.`,
    );
  }

  if (examples.length > 0) {
    lines.push(`Real past ${mode === 'reply' ? 'replies' : 'posts'} by @${clean} (clone this exact cadence & specificity):`);
    for (const ex of examples) {
      lines.push(
        `  - [${ex.postType}, Phoenix ${ex.phoenixScore}] "${ex.cleanText.replace(/\s+/g, ' ').slice(0, 180)}"`,
      );
    }
  }

  return lines.join('\n');
}
