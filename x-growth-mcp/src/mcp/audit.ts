import { countFirstLineWords, sanitizeDraftText } from '../draft.js';

export type XAccountTier = 'standard' | 'premium';
export type AuditStatus = 'PASS' | 'PASS_WITH_WARNINGS' | 'FAIL';

export interface DraftAuditResult {
  status: AuditStatus;
  accountTier: XAccountTier;
  charCount: number;
  charLimit: number;
  firstLineWordCount: number;
  aiTellCount: number;
  emDashCount: number;
  hashtagCount: number;
  emojiCount: number;
  hasExternalLink: boolean;
  blockers: string[];
  warnings: string[];
  cleanedPreview: string;
}

const AI_VOCAB_MARKERS = [
  'significant',
  'crucial',
  'notably',
  'particularly',
  'comprehensive',
  'insights',
  'robust',
  'leverage',
  'foster',
  'landscape',
  'nuanced',
  'streamline',
  'elevate',
  'empower',
  'unlock',
  'seamless',
  'seamlessly',
  'game-changer',
  'deep dive',
  'delve',
  'reimagine',
  'thrilled',
  'excited to share',
] as const;

const BANNED_FRAMES: Array<{ pattern: RegExp; label: string }> = [
  { pattern: /\b(?:it'?s|this is|that'?s)\s+not\s+[^.!?\n]{1,45},\s*(?:it'?s|this is|that'?s)\s+/i, label: 'Negative parallelism ("It\'s not X, it\'s Y")' },
  { pattern: /\bisn'?t\s+[^.!?\n]{1,45},\s*it'?s\s+/i, label: 'Negative parallelism ("isn\'t X, it\'s Y")' },
  { pattern: /(?:^|\n)\s*stop\s+[^.!?\n]{2,40}[.,]\s*start\s+/i, label: 'Banned reveal bridge ("Stop X. Start Y.")' },
  { pattern: /(?:^|\n)\s*here'?s\s+(?:what|how|the thing)\b/i, label: 'Generic reveal opener ("Here\'s what/how/the thing")' },
  { pattern: /\bthe result\?/i, label: 'Banned reveal bridge ("The result?")' },
  { pattern: /\b(?:let me be honest|i'?ll be honest|i'?ll be real|not gonna lie|ngl)\b/i, label: 'Sincerity announcement tell' },
  { pattern: /(?:^|\n)\s*unpopular opinion:/i, label: 'Overused "Unpopular opinion:" opener' },
  { pattern: /\b(?:what do you think\?|thoughts\?|agree\?|let that sink in\.?)\s*$/i, label: 'Dead closer ("Thoughts?" / "What do you think?" / "Agree?")' },
  { pattern: /\b(?:rt if you agree|retweet if you|reply\s+yes\b|like and rt)\b/i, label: 'Spam engagement bait' },
];

const EMOJI_GLOBAL_RE = /\p{Extended_Pictographic}/gu;

/**
 * Computes X-accurate character length (each pictographic emoji counts as 2 characters).
 */
export function countXChars(text: string): { charCount: number; emojiCount: number } {
  const emojis = text.match(EMOJI_GLOBAL_RE) ?? [];
  const withoutEmoji = text.replace(EMOJI_GLOBAL_RE, '');
  const baseChars = Array.from(withoutEmoji).length;
  return {
    charCount: baseChars + emojis.length * 2,
    emojiCount: emojis.length,
  };
}

/**
 * Deterministic <1ms pre-publish audit combining x-humanizer V3 and X Phoenix ranking rules.
 */
export function auditXDraft(text: string, accountTier: XAccountTier = 'standard'): DraftAuditResult {
  const trimmed = text.trim();
  const charLimit = accountTier === 'premium' ? 25_000 : 280;
  const { charCount, emojiCount } = countXChars(trimmed);
  const firstLineWordCount = countFirstLineWords(trimmed);
  const emDashCount = (trimmed.match(/—/g) ?? []).length;
  const enOrDoubleDash = /(?:–|--)/.test(trimmed);
  const hashtagCount = (trimmed.match(/(?:^|\s)#[A-Za-z0-9_]+/g) ?? []).length;
  const hasExternalLink = /https?:\/\/\S+/i.test(trimmed);

  const blockers: string[] = [];
  const warnings: string[] = [];

  if (trimmed.length === 0) {
    blockers.push('Draft text is empty.');
  }

  if (charCount > charLimit) {
    blockers.push(
      `Exceeds ${accountTier} X character limit (${charCount}/${charLimit} chars; emojis count as 2). Tighten or split into a thread.`,
    );
  }

  if (hasExternalLink) {
    blockers.push(
      'External URL detected in main tweet body. X throttles outbound links in tweet 1 — move the link to a +15m self-reply.',
    );
  }

  if (emDashCount > 1) {
    blockers.push(`Found ${emDashCount} em dashes (—). Cap at 0-1 per tweet; replace extras with periods or commas.`);
  } else if (emDashCount === 1) {
    warnings.push('Contains 1 em dash (—). Fine if needed, but replacing it with a period or comma usually reads cleaner on X.');
  }

  if (enOrDoubleDash) {
    blockers.push('Contains en dash (–) or double dash (--). Replace with a comma or period.');
  }

  for (const frame of BANNED_FRAMES) {
    if (frame.pattern.test(trimmed)) {
      blockers.push(`${frame.label}. Rewrite cleanly as a direct statement.`);
    }
  }

  const lower = trimmed.toLowerCase();
  const vocabHits = AI_VOCAB_MARKERS.filter((word) => {
    const escaped = word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`\\b${escaped}\\b`, 'i').test(lower);
  });

  if (vocabHits.length >= 3) {
    blockers.push(`High AI-vocabulary density (${vocabHits.length} markers: ${vocabHits.join(', ')}). Rewrite in plain everyday words.`);
  } else if (vocabHits.length > 0) {
    warnings.push(`Contains ${vocabHits.length} AI-leaning word(s) (${vocabHits.join(', ')}). Consider simpler wording.`);
  }

  if (firstLineWordCount > 12) {
    warnings.push(
      `First line is ${firstLineWordCount} words (target <=12 words so mobile scrollers read the full hook instantly).`,
    );
  }

  if (hashtagCount > 1) {
    warnings.push(`Found ${hashtagCount} hashtags. Keep to 0-1 hashtag max (0 is cleanest on X).`);
  }

  if (emojiCount > 1) {
    warnings.push(`Found ${emojiCount} emojis. Keep to 0-1 max; avoid stacked bullet emojis.`);
  }

  const status: AuditStatus =
    blockers.length > 0 ? 'FAIL' : warnings.length > 0 ? 'PASS_WITH_WARNINGS' : 'PASS';

  return {
    status,
    accountTier,
    charCount,
    charLimit,
    firstLineWordCount,
    aiTellCount: vocabHits.length,
    emDashCount,
    hashtagCount,
    emojiCount,
    hasExternalLink,
    blockers,
    warnings,
    cleanedPreview: sanitizeDraftText(trimmed),
  };
}
