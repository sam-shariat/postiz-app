import { cleanXHandle } from '../apify.js';
import {
  computeNormalizedEditDistancePct,
  type AuthorSignalRecord,
  type GrowthStore,
  type PreferenceEventRecord,
  type RegenerationSteerRecord,
  type RegenerationSteerSurface,
  type SkipReasonCode,
} from './db.js';

export interface RegeneratePresetDefinition {
  key: string;
  label: string;
  surfaces: RegenerationSteerSurface[];
  directive: string;
}

export interface RegenerationSteeringInput {
  presets?: string[];
  customNote?: string;
}

export const REGENERATE_PRESETS: RegeneratePresetDefinition[] = [
  {
    key: 'shorter_punchier',
    label: 'Shorter & punchier',
    surfaces: ['reply', 'github', 'playbook'],
    directive: 'Keep every option super tight and punchy (under 140 chars for replies, 1-2 crisp sentences max). Cut all filler.',
  },
  {
    key: 'more_optimistic',
    label: 'More optimistic',
    surfaces: ['reply', 'github', 'playbook'],
    directive: 'Lean genuinely optimistic, encouraging, and constructive — celebrate progress or build momentum instead of poking holes.',
  },
  {
    key: 'more_technical',
    label: 'More technical',
    surfaces: ['reply', 'github', 'playbook'],
    directive: 'Go deeper on the concrete technical mechanism, architecture, latency, or implementation detail rather than high-level commentary.',
  },
  {
    key: 'sharp_question',
    label: 'Ask a sharp question',
    surfaces: ['reply', 'playbook'],
    directive: 'End with one genuine, specific, curiosity-driven question that invites the author or community to reply back.',
  },
  {
    key: 'casual_human',
    label: 'Casual / lowercase',
    surfaces: ['reply', 'github', 'playbook'],
    directive: 'Write extra casual and natural like a quick real-time X message (lowercase ok, relaxed rhythm, zero polished marketing copy).',
  },
  {
    key: 'builder_story',
    label: 'Builder perspective',
    surfaces: ['reply', 'github', 'playbook'],
    directive: 'Frame from a hands-on builder perspective — what actually breaks, ships, or matters when building in production.',
  },
  {
    key: 'less_critical',
    label: 'Softer / less critical',
    surfaces: ['reply'],
    directive: 'Remove any skeptical, contrarian, or nitpicky edge. Be warm, collaborative, and additive while still sounding smart.',
  },
  {
    key: 'playful_witty',
    label: 'Playful / witty',
    surfaces: ['reply', 'github', 'playbook'],
    directive: 'Add a light, dry, human bit of wit or humor without being cheesy or using cringe meme cliches.',
  },
  {
    key: 'user_benefit',
    label: 'Focus on user benefit',
    surfaces: ['github', 'playbook'],
    directive: 'Lead with why this matters to real users and what they can now do faster/easier, not just internal code changes.',
  },
  {
    key: 'no_hype_raw',
    label: 'Zero hype / raw shipping log',
    surfaces: ['github', 'playbook'],
    directive: 'Write like a raw, honest founder shipping log — concrete facts, zero buzzwords, zero exclamation marks.',
  },
  {
    key: 'short_admiration',
    label: '2-5 word admiration',
    surfaces: ['reply'],
    directive:
      'Keep the primary reply ultra-short (2-6 words) as casual, warm human admiration/reaction — no forced opinion or technical essay (e.g. "Amazing stats!", "already burning though 🔥 in a good way", "social growth without too much time spending"). Zero AI clichés.',
  },
  {
    key: 'mention_my_build',
    label: "Mention what I'm building",
    surfaces: ['reply'],
    directive:
      'Casually mention what Sam is building (Setova, BaseTree, or an early-stage AI social growth tool) as authentic peer-builder reciprocity connecting to the post. Zero sales pitch, zero links, zero CTAs.',
  },
];

export const REGENERATE_PRESET_MAP = new Map<string, RegeneratePresetDefinition>(
  REGENERATE_PRESETS.map((p) => [p.key, p]),
);

export function hasRegenerationSteering(steering?: RegenerationSteeringInput | null): boolean {
  if (!steering) return false;
  const presets = (steering.presets ?? []).filter((p) => String(p).trim().length > 0);
  const note = (steering.customNote ?? '').trim();
  return presets.length > 0 || note.length > 0;
}

/**
 * Top-of-prompt priority override block injected BEFORE all voice/format rules
 * whenever the user regenerates with ready-made presets or a custom note.
 */
export function buildRegenerationSteeringPromptBlock(
  steering?: RegenerationSteeringInput | null,
): string {
  if (!hasRegenerationSteering(steering)) return '';
  const presets = Array.from(
    new Set((steering?.presets ?? []).map((p) => String(p).trim()).filter(Boolean)),
  );
  const customNote = (steering?.customNote ?? '').trim();

  const lines: string[] = [
    '====================================================================',
    'HIGHEST PRIORITY USER DIRECTION (OVERRIDES ALL LOWER INSTRUCTIONS IF THEY CONFLICT):',
    'The user explicitly asked to regenerate with these exact adjustments. Follow these FIRST before any lower voice, tone, length, or style guidelines:',
  ];

  if (customNote) {
    lines.push(`- EXPLICIT USER NOTE (MUST FOLLOW FIRST): ${customNote}`);
  }
  for (const key of presets) {
    const def = REGENERATE_PRESET_MAP.get(key);
    if (def) {
      lines.push(`- PRESET [${def.label}]: ${def.directive}`);
    } else {
      lines.push(`- PRESET [${key}]: Apply this adjustment directly.`);
    }
  }
  lines.push(
    'Every generated option MUST clearly reflect the user direction above while still staying accurate and grounded in the source material.',
    '====================================================================',
  );
  return lines.join('\n');
}

export const SKIP_REASON_LABELS: Record<SkipReasonCode, string> = {
  off_topic: 'Off-topic / wrong niche',
  too_ai_or_wrong_tone: 'Draft too AI / wrong tone',
  low_value_author: 'Low-value / bait / bot author',
  non_english: 'Non-English post',
  already_covered: 'Already covered this angle',
  too_late_stale: 'Thread moved on / stale',
  not_worth_replying: 'Nothing additive to say',
  other: 'Other reason',
};

export const VALID_SKIP_REASON_CODES = new Set<SkipReasonCode>(
  Object.keys(SKIP_REASON_LABELS) as SkipReasonCode[],
);

export function computeEditDistancePct(original: string, edited: string): number {
  return computeNormalizedEditDistancePct(original, edited);
}

const STOPWORDS = new Set([
  'about', 'after', 'again', 'also', 'always', 'another', 'around', 'because', 'before', 'being',
  'between', 'could', 'doing', 'every', 'everyone', 'first', 'from', 'going', 'great', 'have',
  'here', 'into', 'just', 'know', 'like', 'make', 'making', 'many', 'more', 'most', 'much',
  'need', 'never', 'next', 'only', 'other', 'over', 'people', 'really', 'right', 'same',
  'should', 'since', 'some', 'something', 'still', 'such', 'sure', 'take', 'than', 'that',
  'their', 'them', 'then', 'there', 'these', 'they', 'thing', 'things', 'think', 'this',
  'those', 'though', 'through', 'time', 'today', 'under', 'very', 'want', 'well', 'what',
  'when', 'where', 'which', 'while', 'will', 'with', 'without', 'work', 'would', 'your',
]);

function extractContentStems(text: string): Set<string> {
  const cleaned = text
    .toLowerCase()
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/@[a-z0-9_]+/g, ' ')
    .replace(/[^a-z0-9\s]/g, ' ');
  const stems = new Set<string>();
  for (const w of cleaned.split(/\s+/)) {
    if (w.length < 4 || STOPWORDS.has(w)) continue;
    stems.add(w.length >= 6 ? w.slice(0, 5) : w);
  }
  return stems;
}

function jaccardSimilarity(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let inter = 0;
  for (const item of a) {
    if (b.has(item)) inter += 1;
  }
  const union = a.size + b.size - inter;
  return union > 0 ? inter / union : 0;
}

export interface NegativeSkipEvaluation {
  skipImmediately: boolean;
  penalty: number;
  reason: string | null;
}

/**
 * Evaluates a candidate post/author against past explicit skip feedback (`preference_events` + `author_signals`):
 * - Immediately drops authors auto-muted from repeated skips (`low_value_author` x2 or total x4).
 * - Applies a -18..-30 score penalty when candidate content closely resembles previously skipped posts.
 */
export function evaluateNegativeSkipPenalty(
  store: GrowthStore,
  socialAccountId: string,
  candidateText: string,
  authorHandle: string,
): NegativeSkipEvaluation {
  const signal = store.getAuthorSignal(authorHandle);
  if (signal?.autoMuted) {
    return {
      skipImmediately: true,
      penalty: 100,
      reason: `Author @${signal.handle} auto-muted from prior skips (${signal.skipStrikes} strike(s))`,
    };
  }

  const recentSkips = store
    .listPreferenceEvents({ socialAccountId, eventType: 'skip', limit: 40 })
    .filter(
      (ev) =>
        ev.targetPostText &&
        (ev.skipReasonCode === 'off_topic' ||
          ev.skipReasonCode === 'not_worth_replying' ||
          ev.skipReasonCode === 'already_covered' ||
          ev.skipReasonCode === 'low_value_author'),
    );

  if (recentSkips.length === 0) {
    return { skipImmediately: false, penalty: 0, reason: null };
  }

  const candStems = extractContentStems(candidateText);
  let bestSim = 0;
  let bestEvent: PreferenceEventRecord | null = null;
  for (const ev of recentSkips) {
    const sim = jaccardSimilarity(candStems, extractContentStems(ev.targetPostText ?? ''));
    if (sim > bestSim) {
      bestSim = sim;
      bestEvent = ev;
    }
  }

  if (bestSim >= 0.35 && bestEvent) {
    const penalty = bestSim >= 0.55 ? 30 : 20;
    const reasonLabel = bestEvent.skipReasonCode
      ? SKIP_REASON_LABELS[bestEvent.skipReasonCode] ?? bestEvent.skipReasonCode
      : 'prior skip';
    return {
      skipImmediately: false,
      penalty,
      reason: `Similar to skipped post (${reasonLabel}${bestEvent.skipNote ? `: "${bestEvent.skipNote.slice(0, 60)}"` : ''})`,
    };
  }

  return { skipImmediately: false, penalty: 0, reason: null };
}

/**
 * Formats concrete past skip notes, AI->Human rewrite pairs, and past regeneration steering notes
 * for direct injection into prompts so future first drafts learn automatically.
 */
export function buildLearningPromptBlock(
  store: GrowthStore,
  socialAccountId: string,
  targetText = '',
  surface?: RegenerationSteerSurface,
): string {
  const allEdits = store.listPreferenceEvents({ socialAccountId, eventType: 'edit', limit: 25 });
  const targetStems = extractContentStems(targetText);
  const scoredEdits = [...allEdits].sort((a, b) => {
    const simA = jaccardSimilarity(targetStems, extractContentStems(a.targetPostText ?? a.finalHumanText ?? ''));
    const simB = jaccardSimilarity(targetStems, extractContentStems(b.targetPostText ?? b.finalHumanText ?? ''));
    return simB - simA;
  });
  const topEdits = scoredEdits.slice(0, 3);

  const skips = store
    .listPreferenceEvents({ socialAccountId, eventType: 'skip', limit: 20 })
    .filter((s) => s.skipReasonCode || s.skipNote)
    .slice(0, 4);

  const allSteers = store.listRegenerationSteers({
    socialAccountId,
    surface,
    limit: 25,
  });
  const presetFreq = new Map<string, number>();
  for (const st of allSteers) {
    for (const key of st.presets) {
      presetFreq.set(key, (presetFreq.get(key) ?? 0) + 1);
    }
  }
  const topPresets = [...presetFreq.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3);
  const customNoteSteers = allSteers
    .filter((st) => st.customNote && st.customNote.trim().length > 0)
    .sort((a, b) => {
      const simA = jaccardSimilarity(targetStems, extractContentStems(`${a.customNote ?? ''} ${a.targetSnippet ?? ''}`));
      const simB = jaccardSimilarity(targetStems, extractContentStems(`${b.customNote ?? ''} ${b.targetSnippet ?? ''}`));
      return simB - simA;
    })
    .slice(0, 4);

  if (topEdits.length === 0 && skips.length === 0 && topPresets.length === 0 && customNoteSteers.length === 0) {
    return '';
  }

  const lines: string[] = [
    'HUMAN PREFERENCE LEARNING (adapt directly to these real edits, skip reasons & regeneration steering notes):',
  ];

  if (topPresets.length > 0 || customNoteSteers.length > 0) {
    lines.push('User regeneration steering patterns (apply proactively on first drafts unless overridden above):');
    if (topPresets.length > 0) {
      const summary = topPresets
        .map(([key, count]) => {
          const def = REGENERATE_PRESET_MAP.get(key);
          return `${def ? def.label : key} (${count}x)`;
        })
        .join(', ');
      lines.push(`  - Frequently requested adjustments: ${summary}`);
    }
    for (const st of customNoteSteers) {
      const presetLabels = st.presets
        .map((k) => REGENERATE_PRESET_MAP.get(k)?.label ?? k)
        .join(' + ');
      const prefix = presetLabels ? `[${presetLabels}] ` : '';
      lines.push(`  - Past user direction (${st.surface}): ${prefix}"${st.customNote}"`);
    }
  }

  if (skips.length > 0) {
    lines.push('Avoid repeating these skipped patterns/topics:');
    for (const s of skips) {
      const label = s.skipReasonCode ? SKIP_REASON_LABELS[s.skipReasonCode] : 'skipped';
      const note = s.skipNote ? ` — "${s.skipNote}"` : '';
      const snippet = s.targetPostText ? ` [on: "${s.targetPostText.replace(/\s+/g, ' ').slice(0, 90)}"]` : '';
      lines.push(`  - ${label}${note}${snippet}`);
    }
  }

  if (topEdits.length > 0) {
    lines.push('Match how the user actually rewrites AI drafts:');
    for (const e of topEdits) {
      if (!e.originalAiText || !e.finalHumanText) continue;
      lines.push(
        `  - AI wrote: "${e.originalAiText.replace(/\s+/g, ' ').slice(0, 140)}" -> User rewrote: "${e.finalHumanText.replace(/\s+/g, ' ').slice(0, 140)}"`,
      );
    }
  }

  return lines.join('\n');
}

export interface AutonomyReadinessReport {
  generatedAt: string;
  accountFilter: string | null;
  totalDecisions: number;
  approvedOrPublishedCount: number;
  editedCount: number;
  skippedCount: number;
  approvalRatePct: number;
  zeroEditRatePct: number;
  avgEditDistancePct: number;
  skipRatePct: number;
  mutedAuthorsCount: number;
  autonomyLevel: 1 | 2 | 3;
  autonomyLabel: string;
  nextMilestoneHint: string;
  skipBreakdown: Array<{ reasonCode: SkipReasonCode; label: string; count: number }>;
  recentSkips: PreferenceEventRecord[];
  recentEdits: PreferenceEventRecord[];
  mutedAuthors: AuthorSignalRecord[];
  regenerationSteerCount: number;
  steerPresetBreakdown: Array<{ key: string; label: string; count: number }>;
  recentSteers: RegenerationSteerRecord[];
}

export function buildAutonomyReadinessReport(
  store: GrowthStore,
  rawHandle?: string,
): AutonomyReadinessReport {
  const acct = rawHandle ? store.getAccountByHandle(cleanXHandle(rawHandle)) : null;
  const events = store.listPreferenceEvents({
    socialAccountId: acct?.id,
    limit: 300,
  });

  const skips = events.filter((e) => e.eventType === 'skip');
  const edits = events.filter((e) => e.eventType === 'edit');
  const publishes = events.filter((e) => e.eventType === 'publish' || e.eventType === 'approve');

  const approvedOrPublishedCount = publishes.length;
  const skippedCount = skips.length;
  const editedCount = edits.length;
  const totalDecisions = approvedOrPublishedCount + skippedCount;

  const approvalRatePct =
    totalDecisions > 0 ? Math.round((approvedOrPublishedCount / totalDecisions) * 100) : 0;
  const skipRatePct =
    totalDecisions > 0 ? Math.round((skippedCount / totalDecisions) * 100) : 0;
  const zeroEditRatePct =
    approvedOrPublishedCount > 0
      ? Math.max(0, Math.round(((approvedOrPublishedCount - editedCount) / approvedOrPublishedCount) * 100))
      : 0;
  const avgEditDistancePct =
    editedCount > 0
      ? Math.round((edits.reduce((s, e) => s + e.editDistancePct, 0) / editedCount) * 10) / 10
      : 0;

  const reasonCounts = new Map<SkipReasonCode, number>();
  for (const s of skips) {
    const code = s.skipReasonCode ?? 'other';
    reasonCounts.set(code, (reasonCounts.get(code) ?? 0) + 1);
  }
  const skipBreakdown = [...reasonCounts.entries()]
    .map(([reasonCode, count]) => ({
      reasonCode,
      label: SKIP_REASON_LABELS[reasonCode] ?? reasonCode,
      count,
    }))
    .sort((a, b) => b.count - a.count);

  const mutedAuthors = store.listAuthorSignals(true, 50);
  const allSteers = store.listRegenerationSteers({
    socialAccountId: acct?.id,
    limit: 100,
  });
  const steerPresetCounts = new Map<string, number>();
  for (const st of allSteers) {
    for (const key of st.presets) {
      steerPresetCounts.set(key, (steerPresetCounts.get(key) ?? 0) + 1);
    }
  }
  const steerPresetBreakdown = [...steerPresetCounts.entries()]
    .map(([key, count]) => ({
      key,
      label: REGENERATE_PRESET_MAP.get(key)?.label ?? key,
      count,
    }))
    .sort((a, b) => b.count - a.count);

  // Determine Autonomy Level (gated by minimum sample count so 1 click doesn't jump to Level 3!)
  let autonomyLevel: 1 | 2 | 3 = 1;
  let autonomyLabel = 'Level 1 · Copilot (Human reviews every item)';
  let nextMilestoneHint = `Collect at least ${Math.max(0, 20 - totalDecisions)} more approve/skip decisions to evaluate Semi-Auto readiness.`;

  if (totalDecisions >= 20 && approvalRatePct >= 90 && zeroEditRatePct >= 85) {
    autonomyLevel = 3;
    autonomyLabel = 'Level 3 · Auto-Pilot Ready (>90% approval, >85% zero-edit)';
    nextMilestoneHint = 'Model matches your voice & taste reliably. Safe for jittered auto-pilot with daily caps + /pause.';
  } else if (totalDecisions >= 15 && approvalRatePct >= 75) {
    autonomyLevel = 2;
    autonomyLabel = 'Level 2 · Semi-Auto Ready (>75% approval)';
    nextMilestoneHint = 'Ready for 15-min cancel-window auto-queue on Grox 3/3 matches; reach >=90% approval & >=85% zero-edit for Level 3.';
  } else if (totalDecisions >= 10) {
    nextMilestoneHint = `Current approval ${approvalRatePct}% (target >=75% for Level 2, >=90% for Level 3). Keep logging skip reasons & edits.`;
  }

  return {
    generatedAt: new Date().toISOString(),
    accountFilter: acct ? `@${acct.handle}` : null,
    totalDecisions,
    approvedOrPublishedCount,
    editedCount,
    skippedCount,
    approvalRatePct,
    zeroEditRatePct,
    avgEditDistancePct,
    skipRatePct,
    mutedAuthorsCount: mutedAuthors.length,
    autonomyLevel,
    autonomyLabel,
    nextMilestoneHint,
    skipBreakdown,
    recentSkips: skips.slice(0, 15),
    recentEdits: edits.slice(0, 15),
    mutedAuthors,
    regenerationSteerCount: allSteers.length,
    steerPresetBreakdown,
    recentSteers: allSteers.slice(0, 15),
  };
}
