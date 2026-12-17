import { stripUrlsForLengthCheck, type XTweet } from '../apify.js';
import { sanitizeDraftText } from '../draft.js';
import { auditXDraft } from '../mcp/audit.js';
import type { ConversationTurnRecord, PersonRecord } from './db.js';
import { validateReplySpecificity, type ReplySpecificityResult } from './engagement.js';

export const DEFAULT_MAX_THREAD_TURNS = 3;

export interface CrmBoostResult {
  bonusPoints: number;
  reason: string | null;
}

export interface BotDetectionResult {
  isBot: boolean;
  reason: string | null;
}

export interface ThreadContinuationCheck {
  allow: boolean;
  ourTurnsSoFar: number;
  nextTurnNumber: number;
  reason?: string;
}

export interface GroxGradeResult {
  score: 0 | 1 | 2 | 3;
  reason: string;
  overlapTerms: string[];
}

/**
 * Returns true if we recently replied to this person (within their 48h cooldown window)
 * and they have not replied back since. Prevents spamming the same author repeatedly.
 */
export function isPersonOnCooldown(person: PersonRecord | null | undefined, nowMs = Date.now()): boolean {
  if (!person?.cooldownUntil) return false;
  const untilMs = Date.parse(person.cooldownUntil);
  return Number.isFinite(untilMs) && untilMs > nowMs;
}

/**
 * Computes Phoenix-aligned priority boost for known relationships:
 * mutual follows and people who actually converse back get top priority.
 */
export function computeCrmPriorityBoost(person: PersonRecord | null | undefined): CrmBoostResult {
  if (!person) return { bonusPoints: 0, reason: null };
  if (person.warmthTier === 'vip') {
    return { bonusPoints: 14, reason: 'VIP relationship' };
  }
  if (person.warmthTier === 'advocate') {
    return { bonusPoints: 12, reason: 'advocate (mutual + high dialogue)' };
  }
  if (person.warmthTier === 'mutual' || person.isMutual) {
    return { bonusPoints: 10, reason: 'mutual follow (Phoenix multiplier)' };
  }
  if (person.warmthTier === 'warm') {
    return {
      bonusPoints: 7,
      reason: `warm relationship (${Math.round(person.replyBackRate * 100)}% reply-back)`,
    };
  }
  if (person.theirRepliesCount > 0) {
    return { bonusPoints: 4, reason: 'previously replied to us' };
  }
  return { bonusPoints: 0, reason: null };
}

const SUSPECTED_BOT_HANDLE_PATTERN =
  /(?:^|_)(?:bot|autobots?|signals?|airdrops?|giveaways?|promo|shill|alerts?)(?:$|_|\d+$)/i;

const SUSPECTED_BOT_TEXT_PATTERN =
  /\b(as an ai language model|great project sir|amazing initiative sir|kindly dm|dm for promo|join our telegram|free signals|check my pinned|guaranteed profit|automated reply)\b/i;

/**
 * Detects obvious automated bots and repetitive bot-to-bot reply loops so our agent
 * never wastes attention or triggers X spam telemetry arguing with another bot.
 */
export function detectSuspectedBot(
  tweet: XTweet,
  priorTurns: ConversationTurnRecord[] = [],
): BotDetectionResult {
  const clean = stripUrlsForLengthCheck(tweet.text);
  const lower = clean.toLowerCase();

  if (SUSPECTED_BOT_TEXT_PATTERN.test(lower)) {
    return { isBot: true, reason: 'Automated bot/shill phrasing detected' };
  }

  if (SUSPECTED_BOT_HANDLE_PATTERN.test(tweet.authorHandle) && tweet.authorFollowers < 2_500) {
    return { isBot: true, reason: `Automated bot-style handle (@${tweet.authorHandle})` };
  }

  // Detect repetitive bot loop: author repeating nearly identical text in the same thread
  const normalizedNow = lower.replace(/[^a-z0-9\s]/g, '').replace(/\s+/g, ' ').trim();
  if (normalizedNow.length >= 20) {
    const priorFromAuthor = priorTurns.filter(
      (t) => t.speaker === 'them' && t.authorHandle.toLowerCase() === tweet.authorHandle.toLowerCase(),
    );
    for (const prev of priorFromAuthor) {
      const normPrev = prev.text.toLowerCase().replace(/[^a-z0-9\s]/g, '').replace(/\s+/g, ' ').trim();
      if (normPrev === normalizedNow) {
        return { isBot: true, reason: 'Repetitive identical message in thread (suspected bot loop)' };
      }
    }
  }

  return { isBot: false, reason: null };
}

/**
 * Caps multi-turn threads at `maxTurns` of our own replies (default 3) so conversations
 * stay natural, high-signal, and never devolve into endless back-and-forth loops.
 */
export function shouldContinueThread(
  priorTurns: ConversationTurnRecord[],
  maxTurns = DEFAULT_MAX_THREAD_TURNS,
): ThreadContinuationCheck {
  const ourTurnsSoFar = priorTurns.filter((t) => t.speaker === 'us').length;
  const nextTurnNumber = priorTurns.length + 1;
  if (ourTurnsSoFar >= maxTurns) {
    return {
      allow: false,
      ourTurnsSoFar,
      nextTurnNumber,
      reason: `Max back-and-forth turns (${maxTurns}) already sent in this thread`,
    };
  }
  return { allow: true, ourTurnsSoFar, nextTurnNumber };
}

const CONCRETE_MECHANISM_PATTERN =
  /\b(cap|caps|limit|limits|bound|bounded|revoke|revoking|latency|slippage|gas|fee|fees|signing|signer|custody|non-custodial|allowance|session|hook|preflight|audit|retention|exit|unwind|spread|liquidity|margin|orderbook|fill|timeout|retry|retries|cursor|webhook|cost|reliability|drop-off|blast radius|state drift|rpc|eval|evals|prompt|prompts|model|models|agent|agents|mcp|sdk|api|cache|reorg|block|blockhash|tx|auth|keys?|infra|prod|rate limit|demo|flow|ui|ux|sqlite|postgres|contract)\b/i;

/**
 * Mirrors X's open-source `grox/` reply grader (`0–3` scale) BEFORE a reply ever reaches Telegram:
 * - 0: spam / generic paste-anywhere / fails specificity or audit blockers
 * - 1: shallow / too short / weak grounding (auto-dropped from outbound queue)
 * - 2: solid argument-grounded reply with concrete point or targeted question
 * - 3: high-conviction reply (multi-term grounding or multi-turn continuity + concrete mechanism/sharp question + clean voice)
 */
export function gradeReplyGroxStyle(params: {
  replyText: string;
  postText: string;
  parentPostText?: string | null;
  priorTurns?: ConversationTurnRecord[];
  specificity?: ReplySpecificityResult;
  allowShortAdmiration?: boolean;
}): GroxGradeResult {
  const cleaned = sanitizeDraftText(params.replyText);
  const spec =
    params.specificity ??
    validateReplySpecificity(cleaned, params.postText, params.parentPostText, {
      allowShortAdmiration: params.allowShortAdmiration,
    });

  if (!spec.ok) {
    return {
      score: 0,
      reason: `Grox 0/3 (spam/generic): ${spec.reasons.join('; ')}`,
      overlapTerms: spec.overlapTerms,
    };
  }

  const audit = auditXDraft(cleaned, 'standard');
  const wordCount = cleaned.split(/\s+/).filter(Boolean).length;
  const cleanReplyVoice =
    audit.status !== 'FAIL' &&
    audit.aiTellCount === 0 &&
    audit.emDashCount === 0 &&
    !audit.hasExternalLink;

  if (params.allowShortAdmiration && wordCount >= 2 && wordCount <= 10 && cleaned.length <= 85) {
    return {
      score: cleanReplyVoice ? 3 : 2,
      reason: cleanReplyVoice
        ? 'Grox 3/3 (crisp X-native short admiration/reaction)'
        : 'Grox 2/3 (short admiration/reaction with minor style warning)',
      overlapTerms: spec.overlapTerms,
    };
  }

  const hasQuestion = cleaned.includes('?');
  const hasMechanism = CONCRETE_MECHANISM_PATTERN.test(cleaned);
  const hasNumberOrMetric = /\b\d+(?:\.\d+)?(?:%|x|k|m|b|h|m|s|\/\d+)?\b/i.test(cleaned);
  const hasCleanLength = cleaned.length >= 28 && cleaned.length <= 185;
  const hasMultiTurnContext = (params.priorTurns?.length ?? 0) > 0;

  // Score 1: barely passed specificity (too short or zero concrete angle/question)
  if (cleaned.length < 24 && !hasQuestion && !hasMechanism) {
    return {
      score: 1,
      reason: 'Grox 1/3 (too shallow — lacks concrete mechanism, example, or targeted question)',
      overlapTerms: spec.overlapTerms,
    };
  }

  // Score 3: strong grounding (>=2 post terms OR multi-turn + entity) + concrete mechanism/question/metric + zero AI tells/em-dashes/links
  const strongGrounding =
    spec.overlapTerms.length >= 2 || (hasMultiTurnContext && spec.overlapTerms.length >= 1);
  const substantiveAngle = hasMechanism || hasQuestion || hasNumberOrMetric;
  if (strongGrounding && substantiveAngle && hasCleanLength && cleanReplyVoice) {
    return {
      score: 3,
      reason: `Grox 3/3 (grounded in ${spec.overlapTerms.slice(0, 3).join(', ')} with concrete angle)`,
      overlapTerms: spec.overlapTerms,
    };
  }

  return {
    score: 2,
    reason: `Grox 2/3 (grounded in ${spec.overlapTerms.slice(0, 2).join(', ') || 'post argument'})`,
    overlapTerms: spec.overlapTerms,
  };
}
