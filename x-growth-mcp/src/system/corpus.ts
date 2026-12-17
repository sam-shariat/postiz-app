import { cleanXHandle, formatXUtcTimestamp, stripUrlsForLengthCheck, type XTweet } from '../apify.js';
import type {
  AccountCorpusRole,
  AccountPostRecord,
  AccountPostType,
  AccountType,
  GrowthStore,
  SocialAccountRecord,
  VoiceBlendEntry,
  VoiceReplyPosture,
  VoiceStyleSettings,
} from './db.js';
import { harvestAccountTimelineViaBrowser, type BrowserHarvestProgress } from './browser-harvester.js';
import type { XDataProvider } from './provider.js';
import { hashVectorText, type PgVectorStore } from './vectors.js';
import { embedTextsWithVertex, resolveVertexConfig, type VertexConfig } from './vertex.js';

export type BackfillMode = 'deep' | 'latest' | 'older';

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

export interface IngestCorpusResult {
  handle: string;
  corpusRole: AccountCorpusRole;
  backfillMode: BackfillMode;
  slicesRun: number;
  fetchedCount: number;
  insertedCount: number;
  updatedCount: number;
  skippedFilteredCount: number;
  originalsCount: number;
  repliesCount: number;
  quotesCount: number;
  vectorsIndexedCount: number;
  oldestPostedAt: string | null;
  newestPostedAt: string | null;
  voiceDna: AccountVoiceDna;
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

const POSTURE_DESCRIPTIONS: Record<VoiceReplyPosture, string> = {
  peer_builder: 'Peer Web3/AI builder: practical, specific, technical edge cases, zero hype',
  product_educator: 'Product educator: crystal-clear, helpful, grounded strictly in verified capabilities',
  contrarian_analyst: 'Contrarian analyst: crisp challenge to consensus assumptions backed by concrete mechanics',
  supportive_founder: 'Supportive founder: warm, fast, concise recognition of builders + sharp insight',
};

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

export function resolveVoiceStyleSettings(
  accountType: AccountType,
  partial?: Partial<VoiceStyleSettings> | null,
): VoiceStyleSettings {
  const isPersonal = accountType === 'personal';
  const minW = Math.max(2, Math.min(40, Math.round(partial?.targetReplyWords?.min ?? (isPersonal ? 2 : 10))));
  const maxW = Math.max(minW + 2, Math.min(60, Math.round(partial?.targetReplyWords?.max ?? (isPersonal ? 18 : 28))));
  const validPosture: VoiceReplyPosture =
    partial?.replyPosture === 'product_educator' ||
    partial?.replyPosture === 'contrarian_analyst' ||
    partial?.replyPosture === 'supportive_founder' ||
    partial?.replyPosture === 'peer_builder'
      ? partial.replyPosture
      : isPersonal
        ? 'peer_builder'
        : 'product_educator';

  return {
    replyPosture: validPosture,
    targetReplyWords: { min: minW, max: maxW },
    lowercaseRepliesMode:
      partial?.lowercaseRepliesMode === 'always' || partial?.lowercaseRepliesMode === 'never'
        ? partial.lowercaseRepliesMode
        : 'auto',
    trailingPeriodMode:
      partial?.trailingPeriodMode === 'omit' || partial?.trailingPeriodMode === 'keep'
        ? partial.trailingPeriodMode
        : isPersonal
          ? 'auto'
          : 'keep',
    allowHashtags: Boolean(partial?.allowHashtags ?? false),
    allowEmojis:
      partial?.allowEmojis === 'sparingly' ||
      partial?.allowEmojis === 'moderate' ||
      partial?.allowEmojis === 'none'
        ? partial.allowEmojis
        : isPersonal
          ? 'sparingly'
          : 'none',
    customVoiceNotes: typeof partial?.customVoiceNotes === 'string' ? partial.customVoiceNotes.trim() : '',
  };
}

/**
 * Normalizes a voice inspiration mix so handles are deduplicated, roles match owner vs reference,
 * and integer percentages sum strictly to 100.
 */
export function normalizeInspirationMix(
  ownerHandle: string,
  entries?: Array<Partial<VoiceBlendEntry> & { handle?: string }> | null,
): VoiceBlendEntry[] {
  const cleanOwner = cleanXHandle(ownerHandle);
  if (!entries || entries.length === 0) {
    return cleanOwner
      ? [{ handle: cleanOwner, role: 'owner', weightPct: 100 }]
      : [];
  }

  const deduped = new Map<string, VoiceBlendEntry>();
  for (const item of entries) {
    const clean = cleanXHandle(String(item.handle ?? ''));
    if (!clean) continue;
    const rawWeight = Math.max(0, Math.min(100, Number(item.weightPct) || 0));
    const key = clean.toLowerCase();
    const role: 'owner' | 'reference' =
      key === cleanOwner.toLowerCase() ? 'owner' : 'reference';
    const existing = deduped.get(key);
    if (existing) {
      existing.weightPct += rawWeight;
      if (item.note && !existing.note) existing.note = String(item.note).trim();
    } else {
      deduped.set(key, {
        handle: clean,
        role,
        weightPct: rawWeight,
        ...(item.note ? { note: String(item.note).trim() } : {}),
      });
    }
  }

  const positive = [...deduped.values()].filter((e) => e.weightPct > 0);
  if (positive.length === 0) {
    return cleanOwner
      ? [{ handle: cleanOwner, role: 'owner', weightPct: 100 }]
      : [];
  }

  const rawSum = positive.reduce((s, e) => s + e.weightPct, 0);
  const scaled = positive.map((e) => {
    const exact = (e.weightPct / rawSum) * 100;
    return { entry: e, floor: Math.floor(exact), rem: exact - Math.floor(exact) };
  });

  let remaining = 100 - scaled.reduce((s, x) => s + x.floor, 0);
  const byRem = [...scaled].sort((a, b) => b.rem - a.rem);
  for (let i = 0; i < byRem.length && remaining > 0; i++) {
    byRem[i]!.floor += 1;
    remaining -= 1;
  }

  return scaled
    .map((x) => ({ ...x.entry, weightPct: x.floor }))
    .filter((x) => x.weightPct > 0)
    .sort((a, b) => {
      if (a.role !== b.role) return a.role === 'owner' ? -1 : 1;
      return b.weightPct - a.weightPct;
    });
}

function allocateSlotsByWeight(
  items: Array<{ handle: string; weightPct: number }>,
  totalSlots: number,
): Map<string, number> {
  const out = new Map<string, number>();
  if (items.length === 0 || totalSlots <= 0) return out;
  const totalWeight = items.reduce((s, i) => s + i.weightPct, 0) || 1;
  const allocs = items.map((i) => {
    const exact = (i.weightPct / totalWeight) * totalSlots;
    // Guarantee every active contributor with stored corpus gets at least 1 slot when budget allows
    const base = items.length <= totalSlots ? Math.max(1, Math.floor(exact)) : Math.floor(exact);
    return { handle: i.handle, count: base, rem: exact - Math.floor(exact) };
  });

  let current = allocs.reduce((s, a) => s + a.count, 0);
  if (current > totalSlots) {
    const trimOrder = [...allocs].sort((a, b) => a.rem - b.rem);
    for (const a of trimOrder) {
      while (current > totalSlots && a.count > 1) {
        a.count -= 1;
        current -= 1;
      }
    }
  } else if (current < totalSlots) {
    const addOrder = [...allocs].sort((a, b) => b.rem - a.rem);
    let idx = 0;
    while (current < totalSlots && addOrder.length > 0) {
      addOrder[idx % addOrder.length]!.count += 1;
      current += 1;
      idx += 1;
    }
  }

  for (const a of allocs) {
    if (a.count > 0) out.set(a.handle.toLowerCase(), a.count);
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

async function finalizeCorpusSyncAndVectors(params: {
  store: GrowthStore;
  cleanHandle: string;
  acct: SocialAccountRecord | null;
  vectorStore?: PgVectorStore | null;
  vertexConfig?: VertexConfig;
}) {
  const allPosts = params.store.listAccountPosts({ accountHandle: params.cleanHandle, limit: 1000 });
  const voiceDna = computeAccountVoiceDna(params.cleanHandle, allPosts);
  const finalBounds = params.store.getAccountPostDateBounds(params.cleanHandle);

  if (params.acct && voiceDna.topWinners.length > 0) {
    params.store.upsertAccount({
      handle: params.acct.handle,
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

  let vectorsIndexedCount = 0;
  const vertexCfg = params.vertexConfig ?? resolveVertexConfig();
  if (params.vectorStore && vertexCfg.enabled && allPosts.length > 0) {
    try {
      const existingHashes = await params.vectorStore.getExistingHashes('account_post');
      const unindexed = allPosts.filter((p) => existingHashes.get(p.id) !== hashVectorText(p.cleanText));
      if (unindexed.length > 0) {
        const vecs = await embedTextsWithVertex(
          unindexed.map((p) => p.cleanText),
          { config: vertexCfg, taskType: 'RETRIEVAL_DOCUMENT', dimensionality: 768 },
        );
        vectorsIndexedCount = await params.vectorStore.upsertVectors(
          unindexed.map((p, idx) => ({
            id: `vec_post_${p.id}`,
            sourceKind: 'account_post' as const,
            sourceId: p.id,
            accountHandle: p.accountHandle,
            postType: p.postType,
            postedAt: p.postedAt,
            phoenixScore: p.phoenixScore,
            textPreview: p.cleanText,
            textHash: hashVectorText(p.cleanText),
            embedding: vecs[idx]!,
          })),
        );
      }
    } catch {
      // Vector indexing is best-effort
    }
  }

  return { voiceDna, finalBounds, vectorsIndexedCount };
}

/**
 * Ingests historical originals, quotes, AND replies for any X account (`own` or `reference`)
 * using multi-window backwards `until:` pagination so repeating an ingest reaches deeper into history
 * rather than re-scraping only the newest ~20-60 posts.
 */
export async function ingestAccountCorpus(params: {
  store: GrowthStore;
  provider: XDataProvider;
  handle: string;
  corpusRole?: AccountCorpusRole;
  maxPosts?: number;
  includeReplies?: boolean;
  backfillMode?: BackfillMode;
  vectorStore?: PgVectorStore | null;
  vertexConfig?: VertexConfig;
}): Promise<IngestCorpusResult> {
  const clean = cleanXHandle(params.handle);
  if (!clean) throw new Error(`Invalid X handle: "${params.handle}"`);

  const corpusRole: AccountCorpusRole = params.corpusRole ?? 'own';
  const targetNewPosts = Math.min(500, Math.max(15, Math.round(params.maxPosts ?? 100)));
  const includeReplies = params.includeReplies !== false;
  const backfillMode: BackfillMode = params.backfillMode ?? 'deep';
  const maxSlices = backfillMode === 'latest' ? 1 : 4;
  const perQueryMax = Math.min(120, Math.max(40, targetNewPosts));

  const initialBounds = params.store.getAccountPostDateBounds(clean);
  const initialOldestMs = initialBounds.oldestPostedAt ? Date.parse(initialBounds.oldestPostedAt) : NaN;

  let cursorUntilMs: number | null =
    backfillMode === 'older' && Number.isFinite(initialOldestMs)
      ? initialOldestMs - 1_000
      : null;

  const seenTweetIds = new Set<string>();
  let slicesRun = 0;
  let fetchedCount = 0;
  let insertedCount = 0;
  let updatedCount = 0;
  let skippedFilteredCount = 0;

  const acct = corpusRole === 'own' ? params.store.getAccountByHandle(clean) : null;

  const ingestTweetsBatch = (tweets: XTweet[]): { batchInserted: number; minMsInBatch: number } => {
    let batchInserted = 0;
    let minMsInBatch = Number.POSITIVE_INFINITY;

    for (const t of tweets) {
      if (t.isRetweet) {
        skippedFilteredCount += 1;
        continue;
      }
      if (t.authorHandle && cleanXHandle(t.authorHandle).toLowerCase() !== clean.toLowerCase()) {
        skippedFilteredCount += 1;
        continue;
      }
      if (seenTweetIds.has(t.id)) continue;
      seenTweetIds.add(t.id);
      fetchedCount += 1;

      const tMs = t.createdAtMs > 0 ? t.createdAtMs : Date.parse(t.createdAt);
      if (Number.isFinite(tMs) && tMs > 0 && tMs < minMsInBatch) {
        minMsInBatch = tMs;
      }

      const cleanText = cleanCorpusText(t);
      if (!cleanText || cleanText.length < 4) {
        skippedFilteredCount += 1;
        continue;
      }
      const postType: AccountPostType = t.isReply ? 'reply' : t.isQuote ? 'quote' : 'original';
      const postedAt =
        Number.isFinite(tMs) && tMs > 0
          ? new Date(tMs).toISOString()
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
      if (res.inserted) {
        insertedCount += 1;
        batchInserted += 1;
      } else {
        updatedCount += 1;
      }
    }

    return { batchInserted, minMsInBatch };
  };

  for (let slice = 0; slice < maxSlices; slice++) {
    slicesRun += 1;
    const untilSuffix = cursorUntilMs !== null ? ` until:${formatXUtcTimestamp(new Date(cursorUntilMs))}` : '';
    const queries: Array<{ query: string; queryType: 'Latest' | 'Top'; maxItems: number }> = [
      {
        query: `from:${clean} -filter:replies -filter:retweets${untilSuffix}`,
        queryType: 'Latest',
        maxItems: perQueryMax,
      },
    ];
    if (includeReplies) {
      queries.push({
        query: `from:${clean} filter:replies -filter:retweets${untilSuffix}`,
        queryType: 'Latest',
        maxItems: perQueryMax,
      });
    }
    // In deep mode on slice 0, also pull evergreen historical Top winners for Phoenix DNA
    if (backfillMode === 'deep' && slice === 0) {
      queries.push({
        query: `from:${clean} -filter:replies -filter:retweets`,
        queryType: 'Top',
        maxItems: Math.min(60, perQueryMax),
      });
    }

    const batches = await Promise.all(
      queries.map((q) =>
        params.provider
          .searchTweets({
            searchTerms: [q.query],
            queryType: q.queryType,
            maxItems: q.maxItems,
            timeoutSec: 65,
          })
          .catch(() => [] as XTweet[]),
      ),
    );

    const flat = batches.flat();
    if (flat.length === 0) break;

    const prevFetchedCount = fetchedCount;
    const { batchInserted, minMsInBatch } = ingestTweetsBatch(flat);
    const newlySeenCount = fetchedCount - prevFetchedCount;

    if (insertedCount >= targetNewPosts) break;
    if (slice + 1 >= maxSlices) break;

    // Step `until:` strictly older so next slice never re-scrapes the same recent window.
    // If most tweets in slice 0 already existed in DB (e.g. re-running ingest on same account),
    // jump backwards past the oldest post already stored in SQLite!
    const refreshedBounds = params.store.getAccountPostDateBounds(clean);
    const storedOldestMs = refreshedBounds.oldestPostedAt ? Date.parse(refreshedBounds.oldestPostedAt) : NaN;
    const candidates = [minMsInBatch, storedOldestMs].filter((ms) => Number.isFinite(ms) && ms > 0);
    if (candidates.length === 0) break;

    const nextUntilMs = Math.min(...candidates) - 1_000;
    if (cursorUntilMs !== null && nextUntilMs >= cursorUntilMs - 1_000) {
      break;
    }
    if (newlySeenCount === 0 && batchInserted === 0 && cursorUntilMs !== null) {
      break;
    }
    cursorUntilMs = nextUntilMs;
  }

  const { voiceDna, finalBounds, vectorsIndexedCount } = await finalizeCorpusSyncAndVectors({
    store: params.store,
    cleanHandle: clean,
    acct,
    vectorStore: params.vectorStore,
    vertexConfig: params.vertexConfig,
  });

  return {
    handle: `@${clean}`,
    corpusRole,
    backfillMode,
    slicesRun,
    fetchedCount,
    insertedCount,
    updatedCount,
    skippedFilteredCount,
    originalsCount: voiceDna.originalsCount,
    repliesCount: voiceDna.repliesCount,
    quotesCount: voiceDna.quotesCount,
    vectorsIndexedCount,
    oldestPostedAt: finalBounds.oldestPostedAt,
    newestPostedAt: finalBounds.latestPostedAt,
    voiceDna,
  };
}

/**
 * Ingests an explicit array of XTweet items (used by VM Playwright Browser Harvester or external feeders)
 * through the exact same deduplication, Voice DNA calculation, and 768d pgvector pipeline.
 */
export async function ingestTweetsIntoCorpus(params: {
  store: GrowthStore;
  handle: string;
  corpusRole?: AccountCorpusRole;
  tweets: XTweet[];
  backfillMode?: BackfillMode;
  slicesRun?: number;
  vectorStore?: PgVectorStore | null;
  vertexConfig?: VertexConfig;
}): Promise<IngestCorpusResult> {
  const clean = cleanXHandle(params.handle);
  if (!clean) throw new Error(`Invalid X handle: "${params.handle}"`);
  const corpusRole: AccountCorpusRole = params.corpusRole ?? 'own';
  const acct = corpusRole === 'own' ? params.store.getAccountByHandle(clean) : null;

  let fetchedCount = 0;
  let insertedCount = 0;
  let updatedCount = 0;
  let skippedFilteredCount = 0;
  const seen = new Set<string>();

  for (const t of params.tweets) {
    if (t.isRetweet || seen.has(t.id)) {
      skippedFilteredCount += 1;
      continue;
    }
    if (t.authorHandle && cleanXHandle(t.authorHandle).toLowerCase() !== clean.toLowerCase()) {
      skippedFilteredCount += 1;
      continue;
    }
    seen.add(t.id);
    fetchedCount += 1;

    const cleanText = cleanCorpusText(t);
    if (!cleanText || cleanText.length < 4) {
      skippedFilteredCount += 1;
      continue;
    }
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

  const { voiceDna, finalBounds, vectorsIndexedCount } = await finalizeCorpusSyncAndVectors({
    store: params.store,
    cleanHandle: clean,
    acct,
    vectorStore: params.vectorStore,
    vertexConfig: params.vertexConfig,
  });

  return {
    handle: `@${clean}`,
    corpusRole,
    backfillMode: params.backfillMode ?? 'deep',
    slicesRun: params.slicesRun ?? 1,
    fetchedCount,
    insertedCount,
    updatedCount,
    skippedFilteredCount,
    originalsCount: voiceDna.originalsCount,
    repliesCount: voiceDna.repliesCount,
    quotesCount: voiceDna.quotesCount,
    vectorsIndexedCount,
    oldestPostedAt: finalBounds.oldestPostedAt,
    newestPostedAt: finalBounds.latestPostedAt,
    voiceDna,
  };
}

export async function ingestAccountCorpusFromBrowser(params: {
  store: GrowthStore;
  handle: string;
  sessionHandle?: string;
  corpusRole?: AccountCorpusRole;
  maxPosts?: number;
  includeReplies?: boolean;
  maxScrollStepsPerTab?: number;
  onProgress?: (progress: BrowserHarvestProgress) => void;
  vectorStore?: PgVectorStore | null;
  vertexConfig?: VertexConfig;
}): Promise<
  IngestCorpusResult & {
    graphqlResponsesCaptured: number;
    skippedRetweetsCount: number;
    scrollStepsExecuted: number;
    urlsVisited: string[];
  }
> {
  const targetClean = cleanXHandle(params.handle);
  if (!targetClean) throw new Error(`Invalid handle: "${params.handle}"`);
  const sessionOwner = params.sessionHandle
    ? cleanXHandle(params.sessionHandle)
    : targetClean;
  const harvested = await harvestAccountTimelineViaBrowser({
    store: params.store,
    handle: targetClean,
    includeReplies: params.includeReplies,
    maxPosts: params.maxPosts ?? 500,
    maxScrollStepsPerTab: params.maxScrollStepsPerTab,
    onProgress: params.onProgress,
  });
  const ingested = await ingestTweetsIntoCorpus({
    store: params.store,
    handle: targetClean,
    corpusRole: params.corpusRole ?? (sessionOwner.toLowerCase() === targetClean.toLowerCase() ? 'own' : 'reference'),
    tweets: harvested.tweets,
    backfillMode: 'deep',
    slicesRun: harvested.scrollStepsExecuted,
    vectorStore: params.vectorStore,
    vertexConfig: params.vertexConfig,
  });
  return {
    ...ingested,
    graphqlResponsesCaptured: harvested.graphqlResponsesCaptured,
    skippedRetweetsCount: harvested.skippedRetweetsCount,
    scrollStepsExecuted: harvested.scrollStepsExecuted,
    urlsVisited: harvested.urlsVisited,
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
    limit: 400,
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
 * Formats quantitative Voice DNA + weighted Inspiration Blend (e.g. 50% owner + 30% @jessepollak + 20% @elonmusk)
 * + Style Settings + Anti-Repetition guard for injection into reply or post prompts.
 */
export function buildVoiceCloningRagBlock(
  store: GrowthStore,
  accountHandle: string,
  queryText: string,
  mode: 'reply' | 'post',
): string {
  const clean = cleanXHandle(accountHandle);
  const acct = store.getAccountByHandle(clean);
  const mix = normalizeInspirationMix(clean, acct?.voiceProfile.inspirationMix);
  const hasReferences = mix.some((m) => m.role === 'reference' && m.weightPct > 0);
  const styleSettings = resolveVoiceStyleSettings(
    acct?.accountType ?? 'personal',
    acct?.voiceProfile.styleSettings,
  );

  // Load corpus per blend source
  const sourceData = mix.map((m) => {
    const posts = store.listAccountPosts({ accountHandle: m.handle, limit: 400 });
    const dna = posts.length > 0 ? computeAccountVoiceDna(m.handle, posts) : null;
    return { blend: m, posts, dna };
  });

  const ownerEntry = sourceData.find((s) => s.blend.role === 'owner') ?? sourceData[0];
  const ownerPosts = ownerEntry?.posts ?? [];
  const totalStoredAcrossBlend = sourceData.reduce((s, d) => s + d.posts.length, 0);

  // Even if no corpus posts exist yet, still emit explicit style settings / blend recipe when customized
  const hasCustomStyle = Boolean(acct?.voiceProfile.styleSettings);
  if (totalStoredAcrossBlend === 0 && !hasReferences && !hasCustomStyle) {
    return '';
  }

  const lines: string[] = [];

  if (ownerPosts.length > 0 && ownerEntry?.dna) {
    const dna = ownerEntry.dna;
    lines.push(
      `ACCOUNT HISTORICAL VOICE CLONE (@${clean} — measured from ${dna.totalStored} real stored posts/replies):`,
    );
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
  } else {
    lines.push(`VOICE CONFIGURATION FOR @${clean}:`);
  }

  // Weighted Voice Inspiration Blend
  if (hasReferences) {
    lines.push('VOICE INSPIRATION BLEND RECIPE (follow these exact stylistic influence weights):');
    for (const s of sourceData) {
      const dnaNote = s.dna
        ? mode === 'reply' && s.dna.repliesCount > 0
          ? ` — median ${s.dna.medianReplyWords}w replies, ${s.dna.replyLowercasePct}% lowercase, ${s.dna.replyNoPeriodPct}% no period`
          : ` — median ${s.dna.medianOriginalChars}c posts, ${s.dna.originalLineBreakPct}% multi-line`
        : ' — (no corpus backfilled yet; borrow public archetype cadence cleanly)';
      lines.push(
        `  - ${s.blend.weightPct}% @${s.blend.handle} (${s.blend.role === 'owner' ? 'Primary Owner Identity' : 'Reference Cadence Inspiration'}${s.blend.note ? `; note: ${s.blend.note}` : ''})${dnaNote}`,
      );
    }
    lines.push(
      `  - BLEND GUARDRAIL: Borrow sentence rhythm, hook punch, and brevity proportionally from reference voices, but ALWAYS write strictly as @${clean} (NEVER copy someone else's bio, company, or personal claims).`,
    );
  }

  // Explicit Voice Studio style controls
  if (hasCustomStyle || hasReferences) {
    const lowerRule =
      styleSettings.lowercaseRepliesMode === 'always'
        ? 'start replies lowercase'
        : styleSettings.lowercaseRepliesMode === 'never'
          ? 'use standard capitalization'
          : 'match natural DNA lowercase ratio';
    const periodRule =
      styleSettings.trailingPeriodMode === 'omit'
        ? 'omit trailing period on crisp 1-liners'
        : styleSettings.trailingPeriodMode === 'keep'
          ? 'keep proper punctuation'
          : 'match natural DNA period ratio';
    lines.push(
      `VOICE STYLE CONTROLS: Posture=${POSTURE_DESCRIPTIONS[styleSettings.replyPosture]} | Target reply=${styleSettings.targetReplyWords.min}-${styleSettings.targetReplyWords.max} words (${lowerRule}; ${periodRule}) | Hashtags=${styleSettings.allowHashtags ? 'sparingly max 1' : 'NONE'} | Emojis=${styleSettings.allowEmojis}.`,
    );
    if (styleSettings.customVoiceNotes) {
      lines.push(`- Custom voice notes for @${clean}: ${styleSettings.customVoiceNotes}`);
    }
  }

  // Anti-repetition strictly against owner's own past posts
  const ownerLookup = findRelevantHistoricalPosts(store, clean, queryText, {
    postType: mode === 'reply' ? 'reply' : 'original',
    limit: 4,
  });
  if (ownerLookup.recentOverlapWarning) {
    const w = ownerLookup.recentOverlapWarning;
    lines.push(
      `- ANTI-REPETITION ALERT (${w.similarityPct}% overlap with recent post on ${w.postedAt.slice(0, 10)}): "${w.text.slice(0, 140)}". DO NOT repeat this same point — bring a fresh angle or concrete new detail.`,
    );
  }

  // Select few-shot examples proportionally across active corpus contributors
  const contributorsWithPosts = sourceData.filter((d) => d.posts.length > 0);
  if (contributorsWithPosts.length === 1 && contributorsWithPosts[0]!.blend.role === 'owner') {
    const examples =
      ownerLookup.similarPosts.length > 0
        ? ownerLookup.similarPosts
        : findRelevantHistoricalPosts(store, clean, queryText, { postType: 'any', limit: 4 }).similarPosts;
    if (examples.length > 0) {
      lines.push(`Real past ${mode === 'reply' ? 'replies' : 'posts'} by @${clean} (clone this exact cadence & specificity):`);
      for (const ex of examples) {
        lines.push(
          `  - [${ex.postType}, Phoenix ${ex.phoenixScore}] "${ex.cleanText.replace(/\s+/g, ' ').slice(0, 180)}"`,
        );
      }
    }
  } else if (contributorsWithPosts.length > 0) {
    const totalExampleBudget = Math.min(6, contributorsWithPosts.length * 2 + 2);
    const slotMap = allocateSlotsByWeight(
      contributorsWithPosts.map((c) => ({ handle: c.blend.handle, weightPct: c.blend.weightPct })),
      totalExampleBudget,
    );
    lines.push(
      `Weighted voice calibration examples (${contributorsWithPosts.map((c) => `${c.blend.weightPct}% @${c.blend.handle}`).join(' + ')}):`,
    );
    for (const c of contributorsWithPosts) {
      const k = slotMap.get(c.blend.handle.toLowerCase()) ?? 0;
      if (k <= 0) continue;
      let matches = findRelevantHistoricalPosts(store, c.blend.handle, queryText, {
        postType: mode === 'reply' ? 'reply' : 'original',
        limit: k,
      }).similarPosts;
      if (matches.length === 0) {
        matches = findRelevantHistoricalPosts(store, c.blend.handle, queryText, {
          postType: 'any',
          limit: k,
        }).similarPosts;
      }
      for (const ex of matches) {
        lines.push(
          `  - [@${c.blend.handle} · ${c.blend.weightPct}% | ${ex.postType}, Phoenix ${ex.phoenixScore}] "${ex.cleanText.replace(/\s+/g, ' ').slice(0, 175)}"`,
        );
      }
    }
  }

  return lines.join('\n');
}

export async function buildSemanticVoiceCloningRagBlock(params: {
  store: GrowthStore;
  vectorStore?: PgVectorStore | null;
  accountHandle: string;
  queryText: string;
  mode: 'reply' | 'post';
  vertexConfig?: VertexConfig;
  embedFn?: typeof embedTextsWithVertex;
}): Promise<{
  ragBlock: string;
  mode: 'semantic_pgvector' | 'lexical_fallback';
  semanticHits: number;
  semanticOverlapPct: number | null;
}> {
  const clean = cleanXHandle(params.accountHandle);
  const vCfg = params.vertexConfig ?? resolveVertexConfig();
  if (!params.vectorStore || !vCfg.enabled) {
    return {
      ragBlock: buildVoiceCloningRagBlock(params.store, clean, params.queryText, params.mode),
      mode: 'lexical_fallback',
      semanticHits: 0,
      semanticOverlapPct: null,
    };
  }

  const embedFn = params.embedFn ?? embedTextsWithVertex;
  try {
    const [qVec] = await embedFn([params.queryText], {
      config: vCfg,
      taskType: 'RETRIEVAL_QUERY',
      dimensionality: 768,
    });
    if (!qVec) {
      return {
        ragBlock: buildVoiceCloningRagBlock(params.store, clean, params.queryText, params.mode),
        mode: 'lexical_fallback',
        semanticHits: 0,
        semanticOverlapPct: null,
      };
    }

    const acct = params.store.getAccountByHandle(clean);
    const mix = normalizeInspirationMix(clean, acct?.voiceProfile.inspirationMix);
    const baseBlock = buildVoiceCloningRagBlock(params.store, clean, params.queryText, params.mode);

    // Semantic anti-repetition check across owner's last 45 days in pgvector
    const cutoffIso = new Date(Date.now() - 45 * 86_400_000).toISOString();
    const ownerSemanticHits = await params.vectorStore.searchSimilar({
      queryEmbedding: qVec,
      sourceKind: 'account_post',
      accountHandle: clean,
      minPostedAtIso: cutoffIso,
      limit: 3,
    });
    const topDup = ownerSemanticHits[0];
    const semanticOverlapPct =
      topDup && topDup.cosineSimilarity >= 0.78 ? Math.round(topDup.cosineSimilarity * 100) : null;

    // Pull weighted HNSW cosine neighbors across mix contributors
    const slotMap = allocateSlotsByWeight(
      mix.map((m) => ({ handle: m.handle, weightPct: m.weightPct })),
      Math.min(6, mix.length * 2 + 2),
    );
    const semanticLines: string[] = [];
    for (const m of mix) {
      const k = slotMap.get(m.handle.toLowerCase()) ?? 1;
      const hits = await params.vectorStore.searchSimilar({
        queryEmbedding: qVec,
        sourceKind: 'account_post',
        accountHandle: m.handle,
        postType: params.mode === 'reply' ? 'reply' : 'original',
        limit: k,
      });
      const fallbackHits =
        hits.length > 0
          ? hits
          : await params.vectorStore.searchSimilar({
              queryEmbedding: qVec,
              sourceKind: 'account_post',
              accountHandle: m.handle,
              postType: 'any',
              limit: k,
            });
      for (const h of fallbackHits) {
        semanticLines.push(
          `  - [@${m.handle} · ${m.weightPct}% | cos=${Math.round(h.cosineSimilarity * 100)}% | Phoenix ${h.phoenixScore}] "${h.textPreview.replace(/\s+/g, ' ').slice(0, 175)}"`,
        );
      }
    }

    if (semanticLines.length === 0) {
      return {
        ragBlock: baseBlock,
        mode: 'lexical_fallback',
        semanticHits: 0,
        semanticOverlapPct,
      };
    }

    const extra: string[] = [];
    if (semanticOverlapPct !== null && topDup) {
      extra.push(
        `SEMANTIC ANTI-REPETITION GUARD (${semanticOverlapPct}% Vertex 768d vector similarity with recent post ${topDup.postedAt?.slice(0, 10) ?? ''}): "${topDup.textPreview.slice(0, 140)}"`,
      );
    }
    extra.push('SEMANTIC PGVECTOR VOICE MATCHES (Vertex AI 768d cosine + Phoenix weighted):');
    extra.push(...semanticLines);

    return {
      ragBlock: baseBlock ? `${baseBlock}\n\n${extra.join('\n')}` : extra.join('\n'),
      mode: 'semantic_pgvector',
      semanticHits: semanticLines.length,
      semanticOverlapPct,
    };
  } catch {
    return {
      ragBlock: buildVoiceCloningRagBlock(params.store, clean, params.queryText, params.mode),
      mode: 'lexical_fallback',
      semanticHits: 0,
      semanticOverlapPct: null,
    };
  }
}

export function buildVoiceProfileSummary(
  store: GrowthStore,
  account: SocialAccountRecord,
): {
  handle: string;
  accountType: AccountType;
  displayName: string;
  inspirationMix: VoiceBlendEntry[];
  styleSettings: VoiceStyleSettings;
  ownDna: AccountVoiceDna | null;
  referenceDnas: Record<string, AccountVoiceDna>;
} {
  const mix = normalizeInspirationMix(account.handle, account.voiceProfile.inspirationMix);
  const styleSettings = resolveVoiceStyleSettings(account.accountType, account.voiceProfile.styleSettings);
  const ownPosts = store.listAccountPosts({ accountHandle: account.handle, limit: 500 });
  const ownDna = ownPosts.length > 0 ? computeAccountVoiceDna(account.handle, ownPosts) : null;
  const referenceDnas: Record<string, AccountVoiceDna> = {};
  for (const m of mix) {
    if (m.role !== 'reference') continue;
    const posts = store.listAccountPosts({ accountHandle: m.handle, limit: 500 });
    if (posts.length > 0) {
      referenceDnas[`@${m.handle}`] = computeAccountVoiceDna(m.handle, posts);
    }
  }
  return {
    handle: `@${account.handle}`,
    accountType: account.accountType,
    displayName: account.displayName,
    inspirationMix: mix,
    styleSettings,
    ownDna,
    referenceDnas,
  };
}
