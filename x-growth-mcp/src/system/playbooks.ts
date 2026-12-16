import { cleanXHandle } from '../apify.js';
import { callGeminiJson, callRoutedLlmJson, sanitizeDraftText } from '../draft.js';
import { auditXDraft } from '../mcp/audit.js';
import { buildVoiceCloningRagBlock } from './corpus.js';
import type {
  EcosystemPlaybookRecord,
  GrowthStore,
  SocialAccountRecord,
} from './db.js';
import {
  formatGbrainMemoryPromptBlock,
  queryGbrainMemory,
} from './gbrain.js';
import {
  buildLearningPromptBlock,
  buildRegenerationSteeringPromptBlock,
  type RegenerationSteeringInput,
} from './learning.js';

export interface PlaybookPostDraftOption {
  angle: string;
  text: string;
  selfReplyNote: string | null;
  charCount: number;
  auditStatus: string;
}

/**
 * Replaces `{{key}}` tokens inside a dynamic user-edited prompt template safely.
 */
export function renderDynamicTemplate(
  template: string,
  variables: Record<string, string>,
): string {
  return template.replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_m, key: string) => {
    return variables[key] ?? '';
  });
}

/**
 * Finds enabled ecosystem playbooks configured for a given X account (optionally preferring
 * those whose keywords match a tweet/repo context).
 */
export function getActivePlaybooksForAccount(
  store: GrowthStore,
  rawHandle: string,
  contextText?: string,
): EcosystemPlaybookRecord[] {
  const clean = cleanXHandle(rawHandle).toLowerCase();
  const enabled = store.listPlaybooks(true).filter((pb) =>
    pb.targetAccounts.some((h) => cleanXHandle(h).toLowerCase() === clean),
  );
  if (!contextText || enabled.length <= 1) return enabled;
  const lower = contextText.toLowerCase();
  return [...enabled].sort((a, b) => {
    const score = (pb: EcosystemPlaybookRecord) =>
      pb.tagsKeywords.filter((k) => lower.includes(k.toLowerCase())).length +
      (lower.includes(pb.slug.toLowerCase()) || lower.includes(pb.name.toLowerCase()) ? 2 : 0);
    return score(b) - score(a);
  });
}

/**
 * Formats active ecosystem playbooks into a compact prompt block for replies or GitHub posts.
 */
export function formatPlaybooksForPrompt(
  playbooks: EcosystemPlaybookRecord[],
  mode: 'reply' | 'github',
): string {
  const relevant = playbooks.filter((pb) =>
    mode === 'reply' ? pb.includeInReplies : pb.includeInGithub,
  );
  if (relevant.length === 0) return '';
  return relevant
    .slice(0, 2)
    .map((pb) => {
      const mentions = pb.mentionHandles.slice(0, 5).join(', ');
      return [
        `ACTIVE COMMUNITY PLAYBOOK — ${pb.name}:`,
        pb.promptRules ? `- Rules: ${pb.promptRules}` : '',
        mentions && mode === 'github'
          ? `- Allowed natural mentions (ONLY when genuinely built on/for ${pb.name}, max ${pb.maxMentionsPerPost}): ${mentions}`
          : '',
      ]
        .filter(Boolean)
        .join('\n');
    })
    .join('\n\n');
}

export function buildPlaybookPostPrompt(params: {
  playbook: EcosystemPlaybookRecord;
  account: SocialAccountRecord;
  topic?: string;
  store?: GrowthStore;
  steering?: RegenerationSteeringInput | null;
  gbrainMemoryBlock?: string;
}): string {
  const vp = params.account.voiceProfile;
  const customCfg = params.store?.getCustomPromptConfig();
  const focusTopic =
    params.topic?.trim() ||
    params.playbook.contentAngles[0] ||
    `Building and shipping in the ${params.playbook.name} ecosystem`;

  const voiceRagBlock = params.store
    ? buildVoiceCloningRagBlock(params.store, params.account.handle, `${params.playbook.name} ${focusTopic}`, 'post')
    : '';
  const learningBlock = params.store
    ? buildLearningPromptBlock(params.store, params.account.id, focusTopic, 'playbook')
    : '';
  const steeringBlock = buildRegenerationSteeringPromptBlock(params.steering);
  const steeringPrefix = steeringBlock ? `${steeringBlock}\n\n` : '';

  const vars: Record<string, string> = {
    account_handle: `@${params.account.handle}`,
    account_type: params.account.accountType,
    playbook_name: params.playbook.name,
    playbook_description: params.playbook.description,
    mention_handles: params.playbook.mentionHandles.join(', ') || 'none',
    max_mentions: String(params.playbook.maxMentionsPerPost),
    tags_keywords: params.playbook.tagsKeywords.join(', '),
    content_angles: params.playbook.contentAngles.map((a) => `  - ${a}`).join('\n'),
    playbook_rules: params.playbook.promptRules,
    voice_role: vp.role,
    voice_tone: vp.tone.join('; '),
    vocab_rules: vp.vocabularyRules.join('; '),
    voice_rag_block: voiceRagBlock,
    learning_block: learningBlock,
    post_extra_rules: customCfg?.postExtraRules ?? '',
    topic: focusTopic,
  };

  if (customCfg?.customPlaybookPromptOverride?.trim()) {
    return steeringPrefix + renderDynamicTemplate(customCfg.customPlaybookPromptOverride.trim(), vars);
  }

  return `${steeringPrefix}You are drafting 3 authentic, high-signal X posts for ${vars.account_handle} (${vars.account_type}) using the "${vars.playbook_name}" community playbook.

ACCOUNT VOICE:
- Role: ${vars.voice_role}
- Tone: ${vars.voice_tone}
- Vocabulary rules: ${vars.vocab_rules}
${vars.post_extra_rules ? `- Extra post rules: ${vars.post_extra_rules}` : ''}
${voiceRagBlock ? `\n${voiceRagBlock}\n` : ''}${learningBlock ? `\n${learningBlock}\n` : ''}${params.gbrainMemoryBlock ? `\n${params.gbrainMemoryBlock}\n` : ''}

COMMUNITY PLAYBOOK (${vars.playbook_name}):
- Goal: ${vars.playbook_description}
- Natural ecosystem mentions (use ONLY when natural, max ${vars.max_mentions} per post, NEVER spam-tag): ${vars.mention_handles}
- Community vocabulary/keywords: ${vars.tags_keywords}
- Winning angles:
${vars.content_angles}
- Playbook rules: ${vars.playbook_rules}

SPECIFIC TOPIC / ANGLE TO WRITE ABOUT:
"${vars.topic}"

STRICT X QUALITY RULES:
- First line under 12 words, concrete & punchy (no "Excited to announce", no "Building the future of...").
- Strictly <= 265 characters each, zero external URLs in tweet 1 (put live URLs / BaseScan links in selfReplyNote), zero em dashes, zero semicolons, zero hashtags unless explicitly requested, zero AI clichés.
- Sound like a real Web3/AI builder shipping in public, NOT a corporate marketer.

Return STRICT JSON:
{
  "options": [
    { "angle": "Builder Demo / Proof", "text": "...", "selfReplyNote": "optional +15m self-reply with link or BaseScan receipt" },
    { "angle": "Engineering Tradeoff", "text": "...", "selfReplyNote": "..." },
    { "angle": "Community Conversation", "text": "...", "selfReplyNote": "..." }
  ]
}
`.trim();
}

export async function generatePlaybookPostOptions(params: {
  store: GrowthStore;
  playbook: EcosystemPlaybookRecord;
  account: SocialAccountRecord;
  topic?: string;
  steering?: RegenerationSteeringInput | null;
  geminiApiKey?: string;
  openRouterApiKey?: string;
  geminiJson?: typeof callGeminiJson;
}): Promise<PlaybookPostDraftOption[]> {
  const apiKey = params.geminiApiKey?.trim() ?? '';
  const openRouterKey = (params.openRouterApiKey ?? process.env.OPENROUTER_API_KEY ?? '').trim();
  const focus = params.topic?.trim() || `shipping new builder tools on ${params.playbook.name}`;

  if (apiKey || openRouterKey) {
    try {
      let gbrainMemoryBlock = '';
      if (process.env.GBRAIN_ENABLED !== '0') {
        const gq = await queryGbrainMemory(`${params.playbook.name} ${focus}`, { limit: 3 }).catch(() => ({
          ok: false,
          hits: [],
        }));
        if (gq.ok && gq.hits.length > 0) {
          gbrainMemoryBlock = formatGbrainMemoryPromptBlock(gq.hits);
        }
      }
      const prompt = buildPlaybookPostPrompt({
        playbook: params.playbook,
        account: params.account,
        topic: focus,
        store: params.store,
        steering: params.steering,
        gbrainMemoryBlock,
      });
      const parsed = await callRoutedLlmJson<{
        options?: Array<{ angle?: string; text?: string; selfReplyNote?: string }>;
      }>({
        role: 'draft',
        prompt,
        geminiApiKey: apiKey,
        openRouterApiKey: openRouterKey || undefined,
        geminiJson: params.geminiJson,
      });
      const built = (parsed.options ?? [])
        .slice(0, 3)
        .map((o, i) => {
          const text = sanitizeDraftText(o.text ?? '');
          const audit = auditXDraft(text, 'standard');
          return {
            angle: (o.angle ?? `Option ${i + 1}`).trim(),
            text,
            selfReplyNote: o.selfReplyNote ? sanitizeDraftText(o.selfReplyNote) : null,
            charCount: audit.charCount,
            auditStatus: audit.status,
          };
        })
        .filter((o) => o.text.length >= 20);
      if (built.length > 0) return built;
    } catch {
      // Fallback below
    }
  }

  const primaryMention = params.playbook.mentionHandles[0] ?? '';
  const mentionTag = primaryMention ? ` on ${primaryMention}` : '';
  const fallbacks = [
    {
      angle: 'Builder Demo / Proof',
      text: `shipping ${focus}${mentionTag} this week\n\nstripped out 3 extra wallet clicks so first-time users actually finish the flow`,
      selfReplyNote: 'Drop your live demo link or BaseScan tx receipt here +15m later.',
    },
    {
      angle: 'Engineering Tradeoff',
      text: `weirdest thing building ${focus}${mentionTag}: the smart contract took 2 hours, making the onboarding feel instant took 3 days`,
      selfReplyNote: null,
    },
    {
      angle: 'Community Question',
      text: `quick question for builders shipping${mentionTag}: are you sponsoring first-tx gas out of the box or letting users bridge first?`,
      selfReplyNote: null,
    },
  ];
  return fallbacks.map((f) => {
    const cleaned = sanitizeDraftText(f.text);
    const audit = auditXDraft(cleaned, 'standard');
    return {
      angle: f.angle,
      text: cleaned,
      selfReplyNote: f.selfReplyNote,
      charCount: audit.charCount,
      auditStatus: audit.status,
    };
  });
}

/**
 * Merges a playbook's community watchlist into all of its target social accounts
 * and seeds those handles in CRM (`warm`) so outbound discovery immediately picks them up.
 */
export function syncPlaybookWatchlistToAccounts(
  store: GrowthStore,
  playbookId: string,
): { playbook: string; accountsUpdated: string[]; addedTotal: number } {
  const pb = store.getPlaybookById(playbookId);
  if (!pb) throw new Error(`Playbook not found: ${playbookId}`);

  const accountsUpdated: string[] = [];
  let addedTotal = 0;
  for (const rawAcct of pb.targetAccounts) {
    const acct = store.getAccountByHandle(rawAcct);
    if (!acct) continue;
    const existingLower = new Set(acct.watchlist.map((h) => cleanXHandle(h).toLowerCase()));
    const next = [...acct.watchlist];
    for (const h of pb.communityWatchlist) {
      const clean = cleanXHandle(h);
      if (clean && !existingLower.has(clean.toLowerCase())) {
        existingLower.add(clean.toLowerCase());
        next.push(clean);
        addedTotal += 1;
      }
      if (clean) {
        const person = store.getPerson(clean);
        if (!person) {
          store.upsertPerson({
            handle: clean,
            warmthTier: 'warm',
            topics: [pb.name],
            notes: `Added from ${pb.name} community playbook`,
          });
        }
      }
    }
    store.upsertAccount({ handle: acct.handle, watchlist: next });
    accountsUpdated.push(`@${acct.handle}`);
  }
  return { playbook: pb.name, accountsUpdated, addedTotal };
}
