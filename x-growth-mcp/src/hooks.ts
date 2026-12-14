export type HookCategory =
  | 'confession_insider'
  | 'contrarian'
  | 'curiosity_story'
  | 'numbers_proof'
  | 'lists_value'
  | 'news_access'
  | 'direct_address';

export type HookSlot =
  | 'big_debate'
  | 'big_contrarian'
  | 'big_buyer'
  | 'light_slot'
  | 'repackage'
  | 'giveaway';

export type HookFit = 'core' | 'situational' | 'avoid';

export interface ViralHook {
  /** 1..50 matching the swipe-file reference */
  id: number;
  /** Short badge printed in Telegram & prompts, e.g. "H12*" */
  code: string;
  category: HookCategory;
  template: string;
  mechanism: string;
  /** True for the 10 top-performing hooks marked with a star on the swipe sheet */
  starred: boolean;
  /** Setova / Sam voice-filter classification */
  fit: HookFit;
  /** Why excluded when fit === 'avoid' */
  avoidReason?: string;
  /** Which growth-monitor slots this hook is eligible for */
  slots: HookSlot[];
}

/**
 * Full 50-hook swipe library (transcribed from @ryangrowthh's ~1,450-post dataset),
 * filtered through Setova's anti-AI voice guardrails so banned AI tells
 * ("Stop X. Start Y.", "isn't X, it's Y", "I'll be honest:", engagement-bait)
 * are never injected into daily posts.
 */
export const VIRAL_HOOKS: readonly ViralHook[] = [
  // --- CONFESSION & INSIDER (1-6) ---
  {
    id: 1,
    code: 'H01',
    category: 'confession_insider',
    template: "I probably shouldn't share this, but [valuable thing].",
    mechanism: 'forbidden knowledge',
    starred: false,
    fit: 'situational',
    slots: ['big_buyer', 'repackage'],
  },
  {
    id: 2,
    code: 'H02',
    category: 'confession_insider',
    template: 'I was going to charge for this, but here it is free: [Thing].',
    mechanism: 'withheld value, given away (cleaned tone for brand safety)',
    starred: false,
    fit: 'core',
    slots: ['giveaway'],
  },
  {
    id: 3,
    code: 'H03',
    category: 'confession_insider',
    template: "I'll be honest: I thought [belief]. I was wrong.",
    mechanism: 'admission builds trust',
    starred: false,
    fit: 'avoid',
    avoidReason: 'Sincerity announcement opener ("I\'ll be honest:") is a flagged 2026 AI tell.',
    slots: [],
  },
  {
    id: 4,
    code: 'H04',
    category: 'confession_insider',
    template: "I never thought I'd say this, but I [costly mistake]. Here are N lessons:",
    mechanism: 'expensive failure + payoff',
    starred: false,
    fit: 'core',
    slots: ['big_buyer', 'repackage'],
  },
  {
    id: 5,
    code: 'H05',
    category: 'confession_insider',
    template: "Today is my [milestone]. Here's a truth you may not know:",
    mechanism: 'moment + regret',
    starred: false,
    fit: 'situational',
    slots: ['big_buyer'],
  },
  {
    id: 6,
    code: 'H06',
    category: 'confession_insider',
    template: "They don't want you to know that [simple habit] will [big outcome].",
    mechanism: 'us vs. gatekeepers',
    starred: false,
    fit: 'avoid',
    avoidReason: 'Clickbait conspiracy framing conflicts with plain builder voice.',
    slots: [],
  },

  // --- CONTRARIAN (7-16) ---
  {
    id: 7,
    code: 'H07',
    category: 'contrarian',
    template: 'Hot take: [short claim most people half-agree with].',
    mechanism: 'primes agree/disagree',
    starred: false,
    fit: 'core',
    slots: ['big_contrarian', 'light_slot'],
  },
  {
    id: 8,
    code: 'H08',
    category: 'contrarian',
    template: 'Unpopular opinion: [claim against consensus]. [1-3 lines why.]',
    mechanism: 'invites quote posts',
    starred: false,
    fit: 'avoid',
    avoidReason: 'Often backfires as an AI tell unless genuinely against consensus.',
    slots: [],
  },
  {
    id: 9,
    code: 'H09',
    category: 'contrarian',
    template: 'PSA: you do NOT need to [common assumption]. Instead, [better option].',
    mechanism: 'protective = saved',
    starred: false,
    fit: 'core',
    slots: ['big_contrarian', 'big_buyer', 'repackage'],
  },
  {
    id: 10,
    code: 'H10',
    category: 'contrarian',
    template: 'Stop [common behavior]. Start [better one].',
    mechanism: 'clear ban + swap',
    starred: false,
    fit: 'avoid',
    avoidReason: 'Banned reveal-bridge opener under x-humanizer V3.',
    slots: [],
  },
  {
    id: 11,
    code: 'H11',
    category: 'contrarian',
    template: "The difference between [A] and [B] isn't [obvious], it's [reframe].",
    mechanism: 'reframe beats the obvious',
    starred: false,
    fit: 'avoid',
    avoidReason: 'Banned negative parallelism ("isn\'t X, it\'s Y") under Setova voice rules.',
    slots: [],
  },
  {
    id: 12,
    code: 'H12*',
    category: 'contrarian',
    template: 'The fastest way to [goal] is [counterintuitive action].',
    mechanism: 'superlative + surprise',
    starred: true,
    fit: 'core',
    slots: ['big_contrarian', 'repackage'],
  },
  {
    id: 13,
    code: 'H13',
    category: 'contrarian',
    template: "If you aren't [doing X], you're doing it wrong.",
    mechanism: 'status threat',
    starred: false,
    fit: 'core',
    slots: ['big_contrarian', 'light_slot'],
  },
  {
    id: 14,
    code: 'H14',
    category: 'contrarian',
    template: '[Thing] is cooked.',
    mechanism: 'obituary for a trend',
    starred: false,
    fit: 'core',
    slots: ['big_debate', 'light_slot'],
  },
  {
    id: 15,
    code: 'H15',
    category: 'contrarian',
    template: "You'll beat 99% of people with [habit], not [talent].",
    mechanism: 'effort over luck',
    starred: false,
    fit: 'avoid',
    avoidReason: 'Generic hustle framing + soft negative parallelism.',
    slots: [],
  },
  {
    id: 16,
    code: 'H16',
    category: 'contrarian',
    template: 'How to [absurd result] in N days: [satire steps]',
    mechanism: 'parody, works best with proof',
    starred: false,
    fit: 'situational',
    slots: ['light_slot'],
  },

  // --- CURIOSITY & STORY (17-24) ---
  {
    id: 17,
    code: 'H17*',
    category: 'curiosity_story',
    template: "[Advice]. That's the [thing] no one talks about.",
    mechanism: 'hidden truth',
    starred: true,
    fit: 'core',
    slots: ['big_contrarian', 'repackage'],
  },
  {
    id: 18,
    code: 'H18*',
    category: 'curiosity_story',
    template: 'Everyone needs to hear this... [media pays it off]',
    mechanism: 'zero info, all pull (best paired with video or screenshot)',
    starred: true,
    fit: 'core',
    slots: ['big_debate', 'light_slot'],
  },
  {
    id: 19,
    code: 'H19',
    category: 'curiosity_story',
    template: 'What no one tells you about [stage/role]:',
    mechanism: 'insider reveal',
    starred: false,
    fit: 'core',
    slots: ['big_buyer', 'repackage'],
  },
  {
    id: 20,
    code: 'H20',
    category: 'curiosity_story',
    template: 'Someone asked me [X]. They expected [complex]. The truth is [simple].',
    mechanism: 'plain-spoken reveal',
    starred: false,
    fit: 'core',
    slots: ['big_debate', 'big_buyer'],
  },
  {
    id: 21,
    code: 'H21*',
    category: 'curiosity_story',
    template: 'One of the most underrated [skills/tools] you can learn is [Y].',
    mechanism: "what you've been undervaluing",
    starred: true,
    fit: 'core',
    slots: ['big_contrarian', 'light_slot', 'repackage'],
  },
  {
    id: 22,
    code: 'H22',
    category: 'curiosity_story',
    template: 'This is why 99% of people [stay stuck]:',
    mechanism: 'diagnosis + list',
    starred: false,
    fit: 'core',
    slots: ['big_buyer', 'big_contrarian'],
  },
  {
    id: 23,
    code: 'H23*',
    category: 'curiosity_story',
    template: 'I heard about a [person] in [unusual place] who [surprising result].',
    mechanism: 'case-study curiosity (use only real verified examples)',
    starred: true,
    fit: 'core',
    slots: ['big_buyer', 'repackage'],
  },
  {
    id: 24,
    code: 'H24*',
    category: 'curiosity_story',
    template: "What's the most underrated [X]? I'll start: [your answer].",
    mechanism: 'question that farms replies',
    starred: true,
    fit: 'core',
    slots: ['light_slot', 'repackage'],
  },

  // --- NUMBERS & PROOF (25-32) ---
  {
    id: 25,
    code: 'H25',
    category: 'numbers_proof',
    template: "I've spent [N hours/years] on [X]. Here's everything I learned:",
    mechanism: 'time = credibility (use only real hours/experience)',
    starred: false,
    fit: 'core',
    slots: ['big_buyer', 'repackage'],
  },
  {
    id: 26,
    code: 'H26',
    category: 'numbers_proof',
    template: "I'm [age]. N lessons from N years in [field] I wish I knew at [age]:",
    mechanism: 'earned wisdom',
    starred: false,
    fit: 'avoid',
    avoidReason: 'Personal-guru life-advice template; weak fit for Setova product growth.',
    slots: [],
  },
  {
    id: 27,
    code: 'H27',
    category: 'numbers_proof',
    template: "In N years I've [made $X]. Here's my step-by-step system:",
    mechanism: 'result, then method',
    starred: false,
    fit: 'avoid',
    avoidReason: 'Revenue-brag template risks fabricating claims or sounding like a course seller.',
    slots: [],
  },
  {
    id: 28,
    code: 'H28',
    category: 'numbers_proof',
    template: '[Shocking number]. [Contrasting number]. Something feels off.',
    mechanism: 'contrasting stat opener (use only real verified numbers)',
    starred: false,
    fit: 'core',
    slots: ['big_debate', 'big_contrarian', 'repackage'],
  },
  {
    id: 29,
    code: 'H29',
    category: 'numbers_proof',
    template: "My [system] runs [exact verified stat] per [period]. Here's the setup:",
    mechanism: 'exact figure, copyable (real workflow metrics only, never fake $)',
    starred: false,
    fit: 'situational',
    slots: ['big_buyer'],
  },
  {
    id: 30,
    code: 'H30',
    category: 'numbers_proof',
    template: "If [extreme stakes], you'd [do X] in a third of the time.",
    mechanism: 'hypothetical that reframes effort',
    starred: false,
    fit: 'situational',
    slots: ['big_contrarian'],
  },
  {
    id: 31,
    code: 'H31',
    category: 'numbers_proof',
    template: "If I started from $0 tomorrow, here's exactly how I'd [goal]:",
    mechanism: 'start-over playbook',
    starred: false,
    fit: 'core',
    slots: ['big_buyer', 'repackage'],
  },
  {
    id: 32,
    code: 'H32',
    category: 'numbers_proof',
    template: "After looking at N [real things], here's the difference between winners and losers:",
    mechanism: 'pattern authority (only with real audited sample)',
    starred: false,
    fit: 'situational',
    slots: ['big_contrarian'],
  },

  // --- LISTS & VALUE (33-43) ---
  {
    id: 33,
    code: 'H33',
    category: 'lists_value',
    template: 'The N most useful [things] (bookmark this):',
    mechanism: 'save trigger',
    starred: false,
    fit: 'core',
    slots: ['big_buyer', 'repackage'],
  },
  {
    id: 34,
    code: 'H34*',
    category: 'lists_value',
    template: "Ok [new tool] is wild. People can't stop building. N real examples:",
    mechanism: 'proof list on fresh launch/trend',
    starred: true,
    fit: 'core',
    slots: ['big_debate', 'repackage'],
  },
  {
    id: 35,
    code: 'H35',
    category: 'lists_value',
    template: 'How to [big outcome] (without [pain/luck]):',
    mechanism: 'removes the obstacle',
    starred: false,
    fit: 'core',
    slots: ['big_buyer', 'repackage'],
  },
  {
    id: 36,
    code: 'H36*',
    category: 'lists_value',
    template: "I just recorded an N-min video on exactly how I made this. Comment and I'll send it.",
    mechanism: 'proof first, gated how-to (giveaway / demo asset only)',
    starred: true,
    fit: 'core',
    slots: ['giveaway'],
  },
  {
    id: 37,
    code: 'H37',
    category: 'lists_value',
    template: 'Steal my [prompt/template/setup] to [result]:',
    mechanism: 'copy-paste utility',
    starred: false,
    fit: 'core',
    slots: ['giveaway', 'big_buyer'],
  },
  {
    id: 38,
    code: 'H38',
    category: 'lists_value',
    template: "Comment [word] and I'll send you [asset].",
    mechanism: 'reply engine (strictly for Sunday free giveaway slot)',
    starred: false,
    fit: 'core',
    slots: ['giveaway'],
  },
  {
    id: 39,
    code: 'H39',
    category: 'lists_value',
    template: 'If you [situation], stop scrolling. Save this.',
    mechanism: 'direct interrupt',
    starred: false,
    fit: 'avoid',
    avoidReason: 'Clickbait filler ("stop scrolling") triggers reader fatigue and AI-tell reactions.',
    slots: [],
  },
  {
    id: 40,
    code: 'H40',
    category: 'lists_value',
    template: '[Topic]: the complete guide.',
    mechanism: 'one-stop resource',
    starred: false,
    fit: 'situational',
    slots: ['repackage'],
  },
  {
    id: 41,
    code: 'H41',
    category: 'lists_value',
    template: 'Tier list of the best [things] to [outcome] in [year]:',
    mechanism: 'rank = debate',
    starred: false,
    fit: 'core',
    slots: ['light_slot', 'big_debate'],
  },
  {
    id: 42,
    code: 'H42',
    category: 'lists_value',
    template: "Don't [default action]. Do these N things first:",
    mechanism: 'redirect + steps',
    starred: false,
    fit: 'core',
    slots: ['big_contrarian', 'repackage'],
  },
  {
    id: 43,
    code: 'H43*',
    category: 'lists_value',
    template: 'How to learn 80% of [X] in under 20 minutes:',
    mechanism: 'article-title shortcut',
    starred: true,
    fit: 'core',
    slots: ['big_buyer', 'repackage', 'giveaway'],
  },

  // --- NEWS & ACCESS (44-47) ---
  {
    id: 44,
    code: 'H44',
    category: 'news_access',
    template: '[Company] just [launched X]. [Why it matters.]',
    mechanism: 'speed + stakes (dropped ALL-CAPS BREAKING to keep clean X voice)',
    starred: false,
    fit: 'core',
    slots: ['big_debate', 'light_slot'],
  },
  {
    id: 45,
    code: 'H45',
    category: 'news_access',
    template: 'I sat down with [famous person] to talk about: [topics]',
    mechanism: 'borrowed authority',
    starred: false,
    fit: 'avoid',
    avoidReason: 'Requires a real sit-down interview; never fabricate access.',
    slots: [],
  },
  {
    id: 46,
    code: 'H46',
    category: 'news_access',
    template: 'Everyone will be doing this in N months.',
    mechanism: 'prediction + FOMO',
    starred: false,
    fit: 'core',
    slots: ['big_debate', 'light_slot'],
  },
  {
    id: 47,
    code: 'H47',
    category: 'news_access',
    template: "[Person] rarely gives [advice]. But when they do, it's gold.",
    mechanism: 'rare insight',
    starred: false,
    fit: 'avoid',
    avoidReason: 'Thread-boi aggregator cliché.',
    slots: [],
  },

  // --- DIRECT ADDRESS (48-50) ---
  {
    id: 48,
    code: 'H48',
    category: 'direct_address',
    template: 'The longer I build [X], the more I realize [lesson].',
    mechanism: 'quiet wisdom (adapted from "The older I get")',
    starred: false,
    fit: 'core',
    slots: ['light_slot', 'big_buyer'],
  },
  {
    id: 49,
    code: 'H49*',
    category: 'direct_address',
    template: "I'm begging you to [do X].",
    mechanism: 'urgent, trusted voice',
    starred: true,
    fit: 'core',
    slots: ['big_buyer', 'big_contrarian', 'light_slot'],
  },
  {
    id: 50,
    code: 'H50',
    category: 'direct_address',
    template: "I don't know who needs to hear this, but [surprising fact].",
    mechanism: 'soft-pitched reveal',
    starred: false,
    fit: 'core',
    slots: ['light_slot'],
  },
] as const;

export function getActiveHooksForSlot(slot: HookSlot): ViralHook[] {
  return VIRAL_HOOKS.filter((h) => h.fit !== 'avoid' && h.slots.includes(slot));
}

function hashSeed(seed: string): number {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/**
 * Deterministically picks `count` eligible hooks for a slot given a date seed,
 * always including at least 1 starred (top-10 track record) hook when available
 * so every day rotates fresh shapes without repeating the same opener.
 */
export function pickHooksForSlot(slot: HookSlot, dateSeed: string, count: number): ViralHook[] {
  const pool = getActiveHooksForSlot(slot);
  if (pool.length <= count) return pool;

  const starred = pool.filter((h) => h.starred);
  const regular = pool.filter((h) => !h.starred);
  const picked: ViralHook[] = [];
  const usedIds = new Set<number>();

  if (starred.length > 0 && count > 0) {
    const idx = hashSeed(`${dateSeed}:${slot}:star`) % starred.length;
    const chosen = starred[idx]!;
    picked.push(chosen);
    usedIds.add(chosen.id);
  }

  const remaining = [...starred, ...regular].filter((h) => !usedIds.has(h.id));
  const start = hashSeed(`${dateSeed}:${slot}:rest`) % remaining.length;
  for (let i = 0; i < remaining.length && picked.length < count; i++) {
    const candidate = remaining[(start + i) % remaining.length]!;
    if (!usedIds.has(candidate.id)) {
      picked.push(candidate);
      usedIds.add(candidate.id);
    }
  }

  return picked;
}

export interface DailyHookPack {
  bigDebate: ViralHook[];
  bigContrarian: ViralHook[];
  bigBuyer: ViralHook[];
  lightSlots: ViralHook[];
}

export function selectDailyHookPack(dateSeed: string): DailyHookPack {
  return {
    bigDebate: pickHooksForSlot('big_debate', dateSeed, 3),
    bigContrarian: pickHooksForSlot('big_contrarian', dateSeed, 3),
    bigBuyer: pickHooksForSlot('big_buyer', dateSeed, 3),
    lightSlots: pickHooksForSlot('light_slot', dateSeed, 4),
  };
}

export interface SundayHookPack {
  repackage: ViralHook[];
  giveaway: ViralHook[];
}

export function selectSundayHookPack(dateSeed: string): SundayHookPack {
  return {
    repackage: pickHooksForSlot('repackage', dateSeed, 5),
    giveaway: pickHooksForSlot('giveaway', dateSeed, 3),
  };
}

export function formatHooksForPrompt(hooks: readonly ViralHook[]): string {
  return hooks
    .map((h) => `- [${h.code}] "${h.template}" (${h.mechanism})`)
    .join('\n');
}
