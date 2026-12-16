import { cleanXHandle, stripUrlsForLengthCheck, type XTweet } from '../apify.js';
import type { PeerReplySample, ThreadPeerRepliesRecord, ThreadVibeSummary } from './db.js';

const PEER_STOPWORDS = new Set([
  'about', 'after', 'again', 'also', 'always', 'another', 'around', 'because', 'before', 'being',
  'between', 'could', 'doing', 'every', 'everyone', 'first', 'from', 'going', 'great', 'have',
  'here', 'into', 'just', 'know', 'like', 'make', 'making', 'many', 'more', 'most', 'much',
  'need', 'never', 'next', 'only', 'other', 'over', 'people', 'really', 'right', 'same',
  'should', 'since', 'some', 'something', 'still', 'such', 'sure', 'take', 'than', 'that',
  'their', 'them', 'then', 'there', 'these', 'they', 'thing', 'things', 'think', 'this',
  'those', 'though', 'through', 'time', 'today', 'under', 'very', 'want', 'well', 'what',
  'when', 'where', 'which', 'while', 'will', 'with', 'without', 'work', 'would', 'your',
]);

const SPAM_OR_BAIT_PEER_RE =
  /\b(dm me|check my bio|check bio|airdrop|giveaway|100x|whitelist|presale|t\.me\/|telegram|whatsapp|ca:\s*0x|0x[a-f0-9]{32,}|join our discord|follow back|f4f)\b/i;

const FILLER_ONLY_RE =
  /^(?:@[a-z0-9_]+\s*)*(gm|gn|lfg|wagmi|based|this|facts|true|real|fire|huge|nice|agreed|100%|100% agree|great post|love this|so true|spot on|well said|bullish|congrats|congratulations|w|ws|goat|yes|yep|yeah|indeed)[.!?\s🔥🚀💯🙌👏👀❤️]*$/i;

const AI_ESSAY_PEER_RE =
  /\b(it'?s not .{2,35}, it'?s |delve|seamless|seamlessly|game[- ]changer|massive unlock|let'?s unpack|here'?s the thing|furthermore|moreover|in conclusion)\b|[—–]/i;

const CASUAL_HUMAN_CUES_RE =
  /\b(tbh|ngl|imo|i'm|it's|that's|we're|don't|can't|won't|isn't|didn't|pretty|actually|super|curious|wonder|feels|looks|love|clean|cool|nice)\b/i;

function extractStems(text: string): Set<string> {
  const cleaned = stripUrlsForLengthCheck(text)
    .replace(/(^|\s)@[a-z0-9_]{1,30}\b/gi, ' ')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ');
  const out = new Set<string>();
  for (const w of cleaned.split(/\s+/)) {
    if (w.length < 4 || PEER_STOPWORDS.has(w)) continue;
    out.add(w.length >= 6 ? w.slice(0, 5) : w);
  }
  return out;
}

function jaccard(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let inter = 0;
  for (const x of a) {
    if (b.has(x)) inter += 1;
  }
  const union = a.size + b.size - inter;
  return union > 0 ? inter / union : 0;
}

function stripLeadingMentions(text: string): string {
  return text
    .replace(/^(?:@[a-z0-9_]+\s+)+/i, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export interface PeerReplyScoreResult {
  accepted: boolean;
  rejectReason: string | null;
  score: number;
  cleanText: string;
  wordCount: number;
  authorEngaged: boolean;
}

/**
 * Evaluates a peer reply inside a tweet's thread for authentic human signal,
 * rejecting bots, promo spam, @grok summons, empty filler, and stiff AI essays.
 */
export function scorePeerReplyHumanity(
  reply: Pick<XTweet, 'id' | 'text' | 'likes' | 'replies' | 'authorHandle'>,
  focalPostText: string,
  authorRepliedToIds: Set<string>,
): PeerReplyScoreResult {
  const raw = reply.text.trim();
  const cleanText = stripLeadingMentions(stripUrlsForLengthCheck(raw));
  const words = cleanText.split(/\s+/).filter(Boolean);
  const wordCount = words.length;
  const authorEngaged = authorRepliedToIds.has(reply.id);

  if (/\B@grok\b/i.test(raw)) {
    return { accepted: false, rejectReason: 'grok_summon', score: 0, cleanText, wordCount, authorEngaged };
  }
  if (/https?:\/\//i.test(raw)) {
    return { accepted: false, rejectReason: 'contains_link', score: 0, cleanText, wordCount, authorEngaged };
  }
  if (SPAM_OR_BAIT_PEER_RE.test(raw)) {
    return { accepted: false, rejectReason: 'spam_or_promo', score: 0, cleanText, wordCount, authorEngaged };
  }
  if (wordCount < 4 || cleanText.length < 18 || FILLER_ONLY_RE.test(cleanText)) {
    return { accepted: false, rejectReason: 'too_short_or_filler', score: 0, cleanText, wordCount, authorEngaged };
  }
  if (cleanText.length > 240 || wordCount > 45 || AI_ESSAY_PEER_RE.test(cleanText)) {
    return { accepted: false, rejectReason: 'ai_essay_or_too_long', score: 0, cleanText, wordCount, authorEngaged };
  }
  if ((cleanText.match(/#[a-z0-9_]+/gi) ?? []).length >= 2) {
    return { accepted: false, rejectReason: 'hashtag_spam', score: 0, cleanText, wordCount, authorEngaged };
  }

  let score = 0;

  // 1. Concise human length (0..25)
  if (wordCount >= 6 && wordCount <= 24) score += 25;
  else if (wordCount >= 4 && wordCount <= 32) score += 16;
  else score += 8;

  // 2. Real engagement signal (0..25)
  const engagement = Math.max(0, reply.likes) + Math.max(0, reply.replies) * 3;
  score += Math.min(25, Math.round(Math.log10(engagement + 1) * 14));

  // 3. Author replied back directly to this peer (+20 gold signal)
  if (authorEngaged) score += 20;

  // 4. Natural human X cadence (0..15)
  let cadence = 0;
  if (CASUAL_HUMAN_CUES_RE.test(cleanText)) cadence += 7;
  if (/^[a-z]/.test(cleanText)) cadence += 4;
  if (cleanText.includes('?')) cadence += 4;
  score += Math.min(15, cadence);

  // 5. Grounded overlap with focal post (0..15)
  const focalStems = extractStems(focalPostText);
  const replyStems = extractStems(cleanText);
  let shared = 0;
  for (const s of replyStems) {
    if (focalStems.has(s)) shared += 1;
  }
  score += Math.min(15, shared * 6);

  return {
    accepted: true,
    rejectReason: null,
    score: Math.min(100, score),
    cleanText,
    wordCount,
    authorEngaged,
  };
}

/**
 * Ranks raw tweets extracted from a TweetDetail page to return the 3-5 most human peer replies
 * plus a compact ThreadVibeSummary.
 */
export function analyzeThreadPeerReplies(params: {
  rawTweets: XTweet[];
  focalPostId: string;
  focalAuthorHandle: string;
  focalPostText: string;
  ownHandles?: string[];
  maxTopPeers?: number;
}): {
  scannedCount: number;
  peerReplies: PeerReplySample[];
  vibeSummary: ThreadVibeSummary;
} {
  const focalAuthorLower = cleanXHandle(params.focalAuthorHandle).toLowerCase();
  const ownSet = new Set(
    [...(params.ownHandles ?? ['samywalters', 'setova_xyz']), 'grok', 'chatgpt', 'perplexity_ai'].map((h) =>
      cleanXHandle(h).toLowerCase(),
    ),
  );
  const maxTop = Math.min(8, Math.max(3, params.maxTopPeers ?? 5));

  // Identify peer reply IDs that the focal author directly replied back to!
  const authorRepliedToIds = new Set<string>();
  for (const t of params.rawTweets) {
    if (t.authorHandle.toLowerCase() === focalAuthorLower && t.inReplyToId && t.inReplyToId !== params.focalPostId) {
      authorRepliedToIds.add(t.inReplyToId);
    }
  }

  const candidates = params.rawTweets.filter((t) => {
    if (t.id === params.focalPostId) return false;
    const authorLow = t.authorHandle.toLowerCase();
    if (authorLow === focalAuthorLower || ownSet.has(authorLow)) return false;
    if (t.isRetweet) return false;
    // Keep direct replies to the focal post or replies mentioning/addressing the focal author
    if (t.inReplyToId && t.inReplyToId !== params.focalPostId && t.inReplyToHandle?.toLowerCase() !== focalAuthorLower) {
      return false;
    }
    return true;
  });

  const ranked: PeerReplySample[] = [];
  const seenAuthors = new Set<string>();

  for (const t of candidates) {
    const res = scorePeerReplyHumanity(t, params.focalPostText, authorRepliedToIds);
    if (!res.accepted) continue;
    const low = t.authorHandle.toLowerCase();
    if (seenAuthors.has(low)) continue;
    seenAuthors.add(low);
    ranked.push({
      id: t.id,
      authorHandle: t.authorHandle,
      text: res.cleanText,
      likes: t.likes,
      replies: t.replies,
      wordCount: res.wordCount,
      humanityScore: res.score,
      authorEngaged: res.authorEngaged,
    });
  }

  ranked.sort((a, b) => b.humanityScore - a.humanityScore || b.likes - a.likes);
  const top = ranked.slice(0, maxTop);

  if (top.length === 0) {
    return {
      scannedCount: candidates.length,
      peerReplies: [],
      vibeSummary: {
        medianWords: 12,
        lowercasePct: 50,
        questionPct: 30,
        avgLikes: 0,
        dominantTone: 'casual technical',
      },
    };
  }

  const sortedWords = [...top.map((r) => r.wordCount)].sort((a, b) => a - b);
  const medianWords = sortedWords[Math.floor(sortedWords.length / 2)] ?? 12;
  const lowercasePct = Math.round((top.filter((r) => /^[a-z]/.test(r.text)).length / top.length) * 100);
  const questionPct = Math.round((top.filter((r) => r.text.includes('?')).length / top.length) * 100);
  const avgLikes = Math.round((top.reduce((s, r) => s + r.likes, 0) / top.length) * 10) / 10;

  let dominantTone = 'casual technical';
  if (questionPct >= 50) dominantTone = 'curious & conversational';
  else if (medianWords <= 12) dominantTone = 'ultra-concise casual builder';
  else if (lowercasePct >= 60) dominantTone = 'relaxed lowercase peer chat';

  return {
    scannedCount: candidates.length,
    peerReplies: top,
    vibeSummary: {
      medianWords,
      lowercasePct,
      questionPct,
      avgLikes,
      dominantTone,
    },
  };
}

/**
 * Formats scanned human peer replies into a compact prompt block with explicit anti-echo guidance.
 */
export function buildPeerRepliesPromptBlock(record: ThreadPeerRepliesRecord | null | undefined): string {
  if (!record || record.peerReplies.length === 0) return '';
  const v = record.vibeSummary;
  const lines = [
    `LIVE HUMAN REPLIES IN THIS THREAD (${record.peerReplies.length} most human out of ${record.scannedCount} scanned):`,
    `- Room vibe: ~${v.medianWords} words median, ${v.lowercasePct}% lowercase starts, ${v.questionPct}% questions (${v.dominantTone}).`,
    ...record.peerReplies.slice(0, 5).map((p) => {
      const badge = p.authorEngaged ? ' · AUTHOR REPLIED' : '';
      return `  - @${p.authorHandle} (${p.likes} likes${badge}): "${p.text.slice(0, 160)}"`;
    }),
    '- SIMILAR VIBE, FRESH ANGLE (ANTI-ECHO RULE): Match the natural human brevity, warmth, and conversational register of these replies, but NEVER copy, paraphrase, or repeat an angle already raised by a peer above. Bring a fresh optimistic technical observation or a distinct question.',
  ];
  return lines.join('\n');
}

/**
 * Rejects generated drafts that echo or closely paraphrase an existing human reply in the thread.
 */
export function checkPeerReplyEcho(
  draftText: string,
  peerReplies: PeerReplySample[] | undefined,
  threshold = 0.55,
): {
  isEcho: boolean;
  maxSimilarity: number;
  matchedHandle: string | null;
  matchedSnippet: string | null;
} {
  if (!peerReplies || peerReplies.length === 0) {
    return { isEcho: false, maxSimilarity: 0, matchedHandle: null, matchedSnippet: null };
  }
  const draftStems = extractStems(draftText);
  if (draftStems.size < 3) {
    return { isEcho: false, maxSimilarity: 0, matchedHandle: null, matchedSnippet: null };
  }

  let bestSim = 0;
  let bestPeer: PeerReplySample | null = null;
  for (const peer of peerReplies) {
    const peerStems = extractStems(peer.text);
    const sim = jaccard(draftStems, peerStems);
    if (sim > bestSim) {
      bestSim = sim;
      bestPeer = peer;
    }
  }

  return {
    isEcho: bestSim >= threshold,
    maxSimilarity: Math.round(bestSim * 100) / 100,
    matchedHandle: bestPeer ? `@${bestPeer.authorHandle}` : null,
    matchedSnippet: bestPeer ? bestPeer.text.slice(0, 100) : null,
  };
}
