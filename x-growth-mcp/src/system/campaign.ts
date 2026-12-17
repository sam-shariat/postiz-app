import { pickHooksForSlot, type HookSlot } from '../hooks.js';
import { auditXDraft } from '../mcp/audit.js';
import {
  getBrowserReplySafetyStatus,
  publishPostViaBrowser,
  resolveStrictAccountBrowserSession,
} from './browser-harvester.js';
import type {
  CampaignPostRecord,
  CampaignRecord,
  ContentPillar,
  GrowthStore,
  SocialAccountRecord,
} from './db.js';
import type { PostizClient } from './postiz.js';

export const BROWSER_QUEUED_POST_MARKER = 'browser:queued';

export interface CampaignBlueprintSlot {
  dayNumber: number;
  pillar: ContentPillar;
  accountRole: 'personal' | 'brand';
  title: string;
  draftOutline: string;
  flexibleTiming: boolean;
  hookSlot: HookSlot;
  fixedMonthDay?: string; // e.g. '12-25'
}

/**
 * Canonical 30-day Setova social campaign blueprint matching the engineering handoff:
 * - 9 DeFi & crypto education
 * - 8 Setova product demos / features
 * - 6 Opinions & contrarian takes
 * - 5 Market commentary (flagged flexibleTiming: true so never scheduled stale)
 * - 1 Founder / building update
 * - 1 Christmas post (locked to Dec 25)
 * Account split: 19 personal @samywalters (63.3%) / 11 brand @setova_xyz (36.7%).
 */
const THIRTY_DAY_BLUEPRINT: readonly Omit<CampaignBlueprintSlot, 'dayNumber'>[] = [
  {
    pillar: 'product_demo',
    accountRole: 'brand',
    title: 'Setova MCP: ChatGPT & Claude wallet workflow',
    draftOutline: 'Show reading a live portfolio and staging a BTC buy from ChatGPT while signing only in your Setova smart wallet.',
    flexibleTiming: false,
    hookSlot: 'big_buyer',
  },
  {
    pillar: 'opinion_contrarian',
    accountRole: 'personal',
    title: 'Why AI agents should never hold private keys',
    draftOutline: 'Share the builder decision behind keeping signing strictly outside MCP chat sessions.',
    flexibleTiming: false,
    hookSlot: 'big_contrarian',
  },
  {
    pillar: 'defi_education',
    accountRole: 'personal',
    title: 'What non-custodial actually means in practice',
    draftOutline: 'Explain smart wallets vs exchange accounts in plain English without heavy jargon.',
    flexibleTiming: false,
    hookSlot: 'big_buyer',
  },
  {
    pillar: 'market_commentary',
    accountRole: 'personal',
    title: 'Live market check: weekend liquidity vs 23/5 TradFi',
    draftOutline: '[FLEXIBLE — draft fresh on publish day] React to current week crypto/stock session structure.',
    flexibleTiming: true,
    hookSlot: 'big_debate',
  },
  {
    pillar: 'product_demo',
    accountRole: 'brand',
    title: 'One-tap multi-token Sets (Base & Solana)',
    draftOutline: 'Demonstrate buying a balanced crypto + tokenized stock Set from $0.20 straight into your wallet.',
    flexibleTiming: false,
    hookSlot: 'big_buyer',
  },
  {
    pillar: 'defi_education',
    accountRole: 'brand',
    title: 'How tokenized stocks settle 24/7 onchain',
    draftOutline: 'Clear educational breakdown of how tokenized equities like NVDAx/ANTx trade on Solana.',
    flexibleTiming: false,
    hookSlot: 'repackage',
  },
  {
    pillar: 'opinion_contrarian',
    accountRole: 'personal',
    title: 'Most crypto apps fail on session one, not liquidity',
    draftOutline: 'Founder take on why 5-app onboarding kills consumer adoption faster than fees.',
    flexibleTiming: false,
    hookSlot: 'big_contrarian',
  },
  {
    pillar: 'defi_education',
    accountRole: 'personal',
    title: 'Spot limit orders vs market swaps: slippage math',
    draftOutline: 'Plain-language guide on setting max slippage and automated TP/SL triggers.',
    flexibleTiming: false,
    hookSlot: 'big_buyer',
  },
  {
    pillar: 'product_demo',
    accountRole: 'brand',
    title: 'AutoBuy with bounded Kernel session keys',
    draftOutline: 'Show recurring DCA executing automatically inside strict user-signed spend limits.',
    flexibleTiming: false,
    hookSlot: 'big_buyer',
  },
  {
    pillar: 'market_commentary',
    accountRole: 'personal',
    title: 'Live market check: stablecoin allocation trends',
    draftOutline: '[FLEXIBLE — draft fresh on publish day] Comment on current week stablecoin flows and portfolio positioning.',
    flexibleTiming: true,
    hookSlot: 'big_debate',
  },
  {
    pillar: 'defi_education',
    accountRole: 'personal',
    title: 'Why deterministic preflight beats LLM trade guesses',
    draftOutline: 'Technical-yet-readable lesson from building Setova perps sizing guardrails.',
    flexibleTiming: false,
    hookSlot: 'big_buyer',
  },
  {
    pillar: 'opinion_contrarian',
    accountRole: 'personal',
    title: 'Portfolio trackers without execution are half a product',
    draftOutline: 'Contrarian product view: seeing holdings without one-tap rebalancing leaves users stuck.',
    flexibleTiming: false,
    hookSlot: 'big_contrarian',
  },
  {
    pillar: 'product_demo',
    accountRole: 'brand',
    title: 'Stage limit orders and perps directly from Claude/ChatGPT',
    draftOutline: 'Short visual walkthrough of preparing a limit order via Setova MCP and signing in-app.',
    flexibleTiming: false,
    hookSlot: 'big_buyer',
  },
  {
    pillar: 'defi_education',
    accountRole: 'brand',
    title: 'Smart wallet session keys explained in 30 seconds',
    draftOutline: 'Educational breakdown: scoped permissions, expiry, and revocation vs unrestricted owner keys.',
    flexibleTiming: false,
    hookSlot: 'repackage',
  },
  {
    pillar: 'market_commentary',
    accountRole: 'personal',
    title: 'Live market check: Base vs Solana consumer UX this week',
    draftOutline: '[FLEXIBLE — draft fresh on publish day] Practical comparison based on real current-week activity.',
    flexibleTiming: true,
    hookSlot: 'big_debate',
  },
  {
    pillar: 'founder_update',
    accountRole: 'personal',
    title: 'Building Setova in public: 15-day progress & real lessons',
    draftOutline: 'Candid founder update on what shipped, what broke, and what users actually asked for.',
    flexibleTiming: false,
    hookSlot: 'big_buyer',
  },
  {
    pillar: 'product_demo',
    accountRole: 'brand',
    title: 'Perps risk sizer: catching below-minimum orders before signing',
    draftOutline: 'Demo of Setova checking Hyperliquid order minimums and margin bounds before a trade hits the chain.',
    flexibleTiming: false,
    hookSlot: 'big_buyer',
  },
  {
    pillar: 'defi_education',
    accountRole: 'personal',
    title: 'Baskets vs picking single tickers in volatile weeks',
    draftOutline: 'Educational breakdown of diversification and rebalancing across crypto + tokenized stocks.',
    flexibleTiming: false,
    hookSlot: 'big_buyer',
  },
  {
    pillar: 'opinion_contrarian',
    accountRole: 'personal',
    title: 'Good crypto UX hides the bridge, never the trust boundary',
    draftOutline: 'Why users should never fight RPCs, yet always see exactly what their wallet is signing.',
    flexibleTiming: false,
    hookSlot: 'big_contrarian',
  },
  {
    pillar: 'christmas',
    accountRole: 'brand',
    title: 'Merry Christmas from Setova (24/7 markets, human holidays)',
    draftOutline: 'Warm, grounded Christmas greeting from the Setova team — zero hype, friendly holiday tone.',
    flexibleTiming: false,
    hookSlot: 'light_slot',
    fixedMonthDay: '12-25',
  },
  {
    pillar: 'market_commentary',
    accountRole: 'personal',
    title: 'Live market check: holiday liquidity and patience',
    draftOutline: '[FLEXIBLE — draft fresh on publish day] Short grounded note on low-volume holiday markets and avoiding overtrading.',
    flexibleTiming: true,
    hookSlot: 'big_debate',
  },
  {
    pillar: 'product_demo',
    accountRole: 'brand',
    title: 'Multi-wallet portfolio view in one clean screen',
    draftOutline: 'Show tracking holdings across chains and wallets without manual spreadsheets.',
    flexibleTiming: false,
    hookSlot: 'big_buyer',
  },
  {
    pillar: 'defi_education',
    accountRole: 'personal',
    title: 'How DCA removes timing anxiety (when limits are capped)',
    draftOutline: 'Practical walkthrough of recurring buys with strict per-order and weekly bounds.',
    flexibleTiming: false,
    hookSlot: 'big_buyer',
  },
  {
    pillar: 'opinion_contrarian',
    accountRole: 'personal',
    title: 'Why most AI finance demos break in production',
    draftOutline: 'Prompt demos look magical; real reliability comes from deterministic validation and state recovery.',
    flexibleTiming: false,
    hookSlot: 'big_contrarian',
  },
  {
    pillar: 'product_demo',
    accountRole: 'brand',
    title: 'Connect Setova MCP to Cursor or Claude in under 2 minutes',
    draftOutline: 'Step-by-step developer & power-user setup showing Settings -> Connected Apps -> live query.',
    flexibleTiming: false,
    hookSlot: 'repackage',
  },
  {
    pillar: 'defi_education',
    accountRole: 'brand',
    title: 'Reading a trade review before you sign: 4 things to verify',
    draftOutline: 'Teach users to check spend token, estimated output, network, and max slippage every time.',
    flexibleTiming: false,
    hookSlot: 'repackage',
  },
  {
    pillar: 'market_commentary',
    accountRole: 'personal',
    title: 'Live market check: what narratives actually held up this month',
    draftOutline: '[FLEXIBLE — draft fresh on publish day] Grounded end-of-month reflection on real onchain usage vs noise.',
    flexibleTiming: true,
    hookSlot: 'big_debate',
  },
  {
    pillar: 'product_demo',
    accountRole: 'personal',
    title: 'From chat prompt to BaseScan receipt in 34 seconds',
    draftOutline: 'Personal builder recap of using Setova MCP end-to-end with real wallet signing.',
    flexibleTiming: false,
    hookSlot: 'big_buyer',
  },
  {
    pillar: 'opinion_contrarian',
    accountRole: 'personal',
    title: 'Bookmarks and replies beat vanity likes every time',
    draftOutline: 'Observation on writing clear, useful posts people actually save instead of chasing engagement bait.',
    flexibleTiming: false,
    hookSlot: 'big_contrarian',
  },
  {
    pillar: 'defi_education',
    accountRole: 'brand',
    title: 'Your self-custody checklist for the new year',
    draftOutline: 'Concise 4-point wallet hygiene and portfolio review checklist (bookmark-worthy).',
    flexibleTiming: false,
    hookSlot: 'repackage',
  },
];

function addDaysIso(startDateStr: string, offsetDays: number): string {
  const d = new Date(`${startDateStr}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + offsetDays);
  return d.toISOString().slice(0, 10);
}

/**
 * Generates and persists a 30-day campaign across @samywalters (63%) and @setova_xyz (37%),
 * pinning the Christmas post strictly onto Dec 25 if Dec 25 falls within the 30-day window.
 */
export function createThirtyDayCampaign(
  store: GrowthStore,
  options?: {
    name?: string;
    startDate?: string; // YYYY-MM-DD
    personalHandle?: string;
    brandHandle?: string;
    defaultPublishHourUtc?: number;
  },
): { campaign: CampaignRecord; posts: CampaignPostRecord[] } {
  const startDate = options?.startDate ?? new Date().toISOString().slice(0, 10);
  const endDate = addDaysIso(startDate, 29);
  const publishHour = String(options?.defaultPublishHourUtc ?? 14).padStart(2, '0'); // 14:00 UTC = 17:30 IRST (US Open peak)

  const personal =
    store.getAccountByHandle(options?.personalHandle ?? 'samywalters') ??
    store.upsertAccount({ handle: options?.personalHandle ?? 'samywalters', accountType: 'personal' });
  const brand =
    store.getAccountByHandle(options?.brandHandle ?? 'setova_xyz') ??
    store.upsertAccount({ handle: options?.brandHandle ?? 'setova_xyz', accountType: 'brand' });

  const campaign = store.createCampaign({
    name: options?.name ?? `Setova 30-Day Growth Campaign (${startDate})`,
    projectName: 'Setova',
    projectUrl: 'https://app.setova.xyz',
    description: '30-day multi-account Setova campaign (19 personal + 11 brand, Dec 25 pinned).',
    startDate,
    endDate,
    status: 'draft',
  });

  // Order slots so that if Dec 25 falls inside [startDate..endDate], the Christmas post lands on exact Dec 25!
  const slots = [...THIRTY_DAY_BLUEPRINT];
  const christmasIdx = slots.findIndex((s) => s.pillar === 'christmas');
  let dec25Offset = -1;
  for (let i = 0; i < 30; i++) {
    if (addDaysIso(startDate, i).endsWith('-12-25')) {
      dec25Offset = i;
      break;
    }
  }
  if (christmasIdx !== -1 && dec25Offset !== -1 && christmasIdx !== dec25Offset) {
    const [xmas] = slots.splice(christmasIdx, 1);
    slots.splice(dec25Offset, 0, xmas!);
  }

  const createdPosts: CampaignPostRecord[] = [];
  for (let i = 0; i < slots.length; i++) {
    const slot = slots[i]!;
    const dayDate = addDaysIso(startDate, i);
    const account: SocialAccountRecord = slot.accountRole === 'brand' ? brand : personal;
    const hook = pickHooksForSlot(slot.hookSlot, `${startDate}:day${i + 1}`, 1)[0];

    const scheduledAt = slot.flexibleTiming ? null : `${dayDate}T${publishHour}:00:00.000Z`;
    const post = store.insertCampaignPost({
      campaignId: campaign.id,
      socialAccountId: account.id,
      dayNumber: i + 1,
      title: slot.title,
      content: slot.draftOutline,
      contentPillar: slot.pillar,
      hookCode: hook?.code ?? null,
      flexibleTiming: slot.flexibleTiming,
      scheduledAt,
      status: 'idea',
      auditStatus: null,
    });
    createdPosts.push(post);
  }

  return { campaign, posts: createdPosts };
}

/**
 * Creates a custom campaign for ANY project or side project (e.g., BaseTree / basetree.app),
 * either completely blank (ready to add posts via UI/MCP) or seeded with a clean 7-day
 * builder launch sprint on the chosen account.
 */
export function createCustomCampaign(
  store: GrowthStore,
  options: {
    name: string;
    projectName?: string | null;
    projectUrl?: string | null;
    description?: string | null;
    startDate?: string;
    durationDays?: number;
    handle?: string;
    seedLaunchBlueprint?: boolean;
    defaultPublishHourUtc?: number;
  },
): { campaign: CampaignRecord; posts: CampaignPostRecord[] } {
  const startDate = options.startDate ?? new Date().toISOString().slice(0, 10);
  const duration = Math.min(90, Math.max(1, options.durationDays ?? (options.seedLaunchBlueprint ? 7 : 30)));
  const endDate = addDaysIso(startDate, duration - 1);
  const projectLabel = options.projectName?.trim() || options.name.trim();
  const projectUrl = options.projectUrl?.trim() || null;

  const campaign = store.createCampaign({
    name: options.name.trim(),
    projectName: projectLabel,
    projectUrl,
    description: options.description?.trim() || null,
    startDate,
    endDate,
    status: 'draft',
  });

  if (!options.seedLaunchBlueprint) {
    return { campaign, posts: [] };
  }

  const targetHandle = options.handle?.trim() || 'samywalters';
  const account =
    store.getAccountByHandle(targetHandle) ??
    store.upsertAccount({ handle: targetHandle, accountType: 'personal' });
  const publishHour = String(options.defaultPublishHourUtc ?? 14).padStart(2, '0');

  const launchSlots: Array<{
    pillar: ContentPillar;
    title: string;
    draftOutline: string;
    hookSlot: HookSlot;
  }> = [
    {
      pillar: 'founder_update',
      title: `Why I built ${projectLabel} (problem + teaser)`,
      draftOutline: `[DRAFT] Share the concrete annoyance that made you build ${projectLabel} and show a 15-sec teaser clip. Put ${projectUrl ?? 'link'} in the self-reply.`,
      hookSlot: 'big_contrarian',
    },
    {
      pillar: 'product_demo',
      title: `${projectLabel} launch day demo`,
      draftOutline: `[DRAFT] Clean 20-sec screen recording of ${projectLabel} working end-to-end. Zero hype, one clear sentence on what it does.`,
      hookSlot: 'big_buyer',
    },
    {
      pillar: 'defi_education',
      title: `Under the hood of ${projectLabel} (architecture / stack)`,
      draftOutline: `[DRAFT] Short builder breakdown of the stack, edge cases, and one surprising technical tradeoff behind ${projectLabel}.`,
      hookSlot: 'repackage',
    },
    {
      pillar: 'opinion_contrarian',
      title: `Contrarian take in ${projectLabel}'s space`,
      draftOutline: `[DRAFT] One sharp opinion about why existing tools in ${projectLabel}'s category feel clunky or bloated.`,
      hookSlot: 'big_contrarian',
    },
    {
      pillar: 'product_demo',
      title: `Real user workflow in ${projectLabel}`,
      draftOutline: `[DRAFT] Walk through one specific real use case in ${projectLabel} with a crisp screenshot.`,
      hookSlot: 'big_buyer',
    },
    {
      pillar: 'founder_update',
      title: `48-hour feedback & fixes shipped on ${projectLabel}`,
      draftOutline: `[DRAFT] Honest build-in-public update: what broke after launch, what users asked for, and what you already shipped.`,
      hookSlot: 'big_buyer',
    },
    {
      pillar: 'defi_education',
      title: `What's next on the ${projectLabel} roadmap`,
      draftOutline: `[DRAFT] Ask builders which 1 feature they actually want next in ${projectLabel} (keep it a 3-word-answer question).`,
      hookSlot: 'big_debate',
    },
  ];

  const createdPosts: CampaignPostRecord[] = [];
  for (let i = 0; i < launchSlots.length; i++) {
    const slot = launchSlots[i]!;
    const dayDate = addDaysIso(startDate, i);
    const hook = pickHooksForSlot(slot.hookSlot, `${campaign.id}:day${i + 1}`, 1)[0];
    const post = store.insertCampaignPost({
      campaignId: campaign.id,
      socialAccountId: account.id,
      dayNumber: i + 1,
      title: slot.title,
      content: slot.draftOutline,
      contentPillar: slot.pillar,
      hookCode: hook?.code ?? null,
      flexibleTiming: false,
      scheduledAt: `${dayDate}T${publishHour}:00:00.000Z`,
      status: 'idea',
      auditStatus: null,
    });
    createdPosts.push(post);
  }

  return { campaign, posts: createdPosts };
}

export function addCampaignPost(
  store: GrowthStore,
  input: {
    campaignId?: string;
    handle: string;
    title: string;
    content: string;
    contentPillar?: ContentPillar;
    dayNumber?: number;
    scheduledAt?: string | null;
    flexibleTiming?: boolean;
    mediaUrls?: string[];
    hookCode?: string | null;
    status?: CampaignPostRecord['status'];
  },
): { campaign: CampaignRecord; post: CampaignPostRecord; audit: ReturnType<typeof auditXDraft> } {
  const campaign = input.campaignId
    ? store.getCampaign(input.campaignId)
    : store.listCampaigns()[0] ?? null;
  if (!campaign) {
    throw new Error(
      input.campaignId
        ? `Campaign not found: ${input.campaignId}`
        : 'No existing campaign found. Run x_campaign_create first.',
    );
  }

  const account = store.getAccountByHandle(input.handle);
  if (!account) {
    throw new Error(`Social account not found: ${input.handle}. Use @samywalters or @setova_xyz (or add via x_profile_upsert).`);
  }

  const existingPosts = store.listCampaignPosts({ campaignId: campaign.id });
  const maxDay = existingPosts.reduce((acc, p) => Math.max(acc, p.dayNumber), 0);
  const dayNumber = input.dayNumber ?? maxDay + 1;
  const contentPillar: ContentPillar =
    input.contentPillar ?? (account.accountType === 'brand' ? 'product_demo' : 'opinion_contrarian');
  const flexibleTiming =
    input.flexibleTiming ?? (contentPillar === 'market_commentary' && !input.scheduledAt);
  const audit = auditXDraft(input.content, 'standard');

  const post = store.insertCampaignPost({
    campaignId: campaign.id,
    socialAccountId: account.id,
    dayNumber,
    title: input.title.trim(),
    content: input.content,
    contentPillar,
    hookCode: input.hookCode ?? null,
    flexibleTiming,
    mediaUrls: input.mediaUrls ?? [],
    scheduledAt: input.scheduledAt ?? null,
    status: input.status ?? 'draft',
    auditStatus: audit.status,
  });

  return { campaign, post, audit };
}

export function updateAndAuditCampaignPost(
  store: GrowthStore,
  postId: string,
  patch: {
    title?: string;
    content?: string;
    status?: CampaignPostRecord['status'];
    scheduledAt?: string | null;
    mediaUrls?: string[];
    hookCode?: string | null;
  },
): { post: CampaignPostRecord; audit: ReturnType<typeof auditXDraft> | null } {
  const existing = store.getCampaignPost(postId);
  if (!existing) {
    throw new Error(`Campaign post not found: ${postId}`);
  }
  const nextContent = patch.content ?? existing.content;
  const audit = patch.content !== undefined ? auditXDraft(nextContent, 'standard') : null;
  const updated = store.updateCampaignPost(postId, {
    ...patch,
    ...(audit ? { auditStatus: audit.status } : {}),
  })!;
  return { post: updated, audit };
}

/**
 * Syncs Postiz connected X integrations onto our persistent social_accounts table
 * by matching account handle/profile name.
 */
export async function syncPostizIntegrations(
  store: GrowthStore,
  postiz: PostizClient,
): Promise<{
  integrationsCount: number;
  matched: Array<{ handle: string; integrationId: string; name: string }>;
  unmatched: Array<{ id: string; identifier: string; name: string; profile?: string | null }>;
}> {
  const integrations = await postiz.listIntegrations();
  const accounts = store.listAccounts();
  const matched: Array<{ handle: string; integrationId: string; name: string }> = [];
  const unmatched: Array<{ id: string; identifier: string; name: string; profile?: string | null }> = [];

  for (const integ of integrations) {
    if (integ.identifier !== 'x' && integ.identifier !== 'twitter') continue;
    const candidateNames = [integ.profile, integ.name]
      .filter(Boolean)
      .map((s) => String(s).toLowerCase().replace(/^@/, '').trim());

    const found = accounts.find((a) =>
      candidateNames.some(
        (c) => c === a.handle.toLowerCase() || c.includes(a.handle.toLowerCase()),
      ),
    );
    if (found) {
      store.upsertAccount({
        handle: found.handle,
        connectedIntegrationId: integ.id,
      });
      matched.push({ handle: `@${found.handle}`, integrationId: integ.id, name: integ.name });
    } else {
      unmatched.push({
        id: integ.id,
        identifier: integ.identifier,
        name: integ.name,
        profile: integ.profile,
      });
    }
  }

  return { integrationsCount: integrations.length, matched, unmatched };
}

/**
 * Pushes approved campaign posts into Postiz via `/public/v1/posts`, OR publishes/queues
 * them via VM Chromium (`publishPostViaBrowser`) when `mode` is `'browser_now'`/`'browser_schedule'`
 * or as an automatic fallback when Postiz fails and VM browser posting is enabled for that account.
 */
export async function scheduleApprovedPostsInPostiz(
  store: GrowthStore,
  postiz: PostizClient | null,
  options: {
    campaignId?: string;
    postIds?: string[];
    mode?: 'draft' | 'schedule' | 'browser_now' | 'browser_schedule';
    fallbackToBrowser?: boolean;
    publishPostFn?: typeof publishPostViaBrowser;
    now?: Date;
  },
): Promise<{
  scheduled: Array<{
    postId: string;
    handle: string;
    postizPostId: string;
    mode: string;
    date: string;
    via?: 'postiz' | 'vm_browser';
  }>;
  skipped: Array<{ postId: string; reason: string }>;
  failed: Array<{ postId: string; error: string }>;
}> {
  const mode = options.mode ?? 'draft';
  const fallbackToBrowser = options.fallbackToBrowser !== false;
  const doPublishBrowser = options.publishPostFn ?? publishPostViaBrowser;
  const now = options.now ?? new Date();
  const candidates = options.postIds?.length
    ? options.postIds
        .map((id) => store.getCampaignPost(id))
        .filter((p): p is CampaignPostRecord => Boolean(p))
    : store.listCampaignPosts({
        campaignId: options.campaignId,
        status: 'approved',
      });

  const scheduled: Array<{
    postId: string;
    handle: string;
    postizPostId: string;
    mode: string;
    date: string;
    via?: 'postiz' | 'vm_browser';
  }> = [];
  const skipped: Array<{ postId: string; reason: string }> = [];
  const failed: Array<{ postId: string; error: string }> = [];

  const canUseVmBrowser = (handle: string): boolean => {
    const safety = getBrowserReplySafetyStatus(store, handle, now);
    if (!safety.fullyEnabled) return false;
    const sess = resolveStrictAccountBrowserSession(store, handle);
    return !('error' in sess);
  };

  for (const post of candidates) {
    if (post.postizPostId && post.status === 'scheduled' && mode !== 'browser_now') {
      skipped.push({ postId: post.id, reason: `Already scheduled (${post.postizPostId}).` });
      continue;
    }

    const account = store.getAccountById(post.socialAccountId);
    const cleanHandle = account?.handle ?? post.accountHandle.replace(/^@/, '');

    const audit = auditXDraft(post.content, 'standard');
    if (audit.status === 'FAIL') {
      skipped.push({
        postId: post.id,
        reason: `Failed pre-publish audit: ${audit.blockers.join('; ')}`,
      });
      continue;
    }

    // Direct VM browser immediate publish
    if (mode === 'browser_now') {
      const bRes = await doPublishBrowser({
        store,
        accountHandle: cleanHandle,
        text: post.content,
        dedupKey: `campaign:${post.id}`,
        mediaUrls: post.mediaUrls,
        now,
      });
      if (!bRes.ok) {
        store.updateCampaignPost(post.id, {
          status: 'failed',
          lastError: bRes.message.slice(0, 400),
        });
        failed.push({ postId: post.id, error: bRes.message });
        continue;
      }
      const marker = `browser:${bRes.postId || post.id}`;
      store.updateCampaignPost(post.id, {
        postizPostId: marker,
        publishedAt: now.toISOString(),
        status: 'published',
        auditStatus: audit.status,
        lastError: null,
      });
      scheduled.push({
        postId: post.id,
        handle: post.accountHandle,
        postizPostId: marker,
        mode: 'browser_now',
        date: now.toISOString(),
        via: 'vm_browser',
      });
      continue;
    }

    // Direct VM browser scheduled queue (picked up by dispatch_tick when due)
    if (mode === 'browser_schedule') {
      if (!canUseVmBrowser(cleanHandle)) {
        const safety = getBrowserReplySafetyStatus(store, cleanHandle, now);
        const sess = resolveStrictAccountBrowserSession(store, cleanHandle);
        const reason = !safety.fullyEnabled
          ? (safety.lockedReason ?? 'VM browser posting is disabled.')
          : ('error' in sess ? sess.error : 'VM browser session unavailable.');
        failed.push({ postId: post.id, error: reason });
        continue;
      }
      const dateIso = post.scheduledAt || new Date(now.getTime() + 5 * 60_000).toISOString();
      store.updateCampaignPost(post.id, {
        postizPostId: BROWSER_QUEUED_POST_MARKER,
        scheduledAt: dateIso,
        status: 'scheduled',
        auditStatus: audit.status,
        lastError: null,
      });
      scheduled.push({
        postId: post.id,
        handle: post.accountHandle,
        postizPostId: BROWSER_QUEUED_POST_MARKER,
        mode: 'browser_schedule',
        date: dateIso,
        via: 'vm_browser',
      });
      continue;
    }

    // Postiz path (with automatic VM browser fallback on failure for 'schedule')
    if (!postiz || !account?.connectedIntegrationId) {
      if (mode === 'schedule' && fallbackToBrowser && canUseVmBrowser(cleanHandle)) {
        const dateIso = post.scheduledAt || new Date(now.getTime() + 2 * 60_000).toISOString();
        store.updateCampaignPost(post.id, {
          postizPostId: BROWSER_QUEUED_POST_MARKER,
          scheduledAt: dateIso,
          status: 'scheduled',
          auditStatus: audit.status,
          lastError: 'Queued for VM browser fallback (Postiz integration not linked).',
        });
        scheduled.push({
          postId: post.id,
          handle: post.accountHandle,
          postizPostId: BROWSER_QUEUED_POST_MARKER,
          mode: 'browser_schedule',
          date: dateIso,
          via: 'vm_browser',
        });
        continue;
      }
      skipped.push({
        postId: post.id,
        reason: `Account ${post.accountHandle} has no connectedIntegrationId. Run x_postiz_sync_integrations or set it via x_profile_upsert.`,
      });
      continue;
    }

    let dateIso = post.scheduledAt;
    if (!dateIso && mode === 'schedule') {
      dateIso =
        (await postiz.findNextSlot(account.connectedIntegrationId).catch(() => null)) ??
        new Date(now.getTime() + 3_600_000).toISOString();
    }
    if (!dateIso) {
      dateIso = new Date(now.getTime() + 86_400_000).toISOString();
    }

    try {
      const resolvedMedia: Array<{ id: string; path: string }> = [];
      const updatedMediaPaths: string[] = [];
      for (let mIdx = 0; mIdx < post.mediaUrls.length; mIdx += 1) {
        const rawUrl = post.mediaUrls[mIdx]!;
        const cached = store.getMediaAssetByPath(rawUrl);
        if (cached) {
          resolvedMedia.push({ id: cached.id, path: cached.path });
          updatedMediaPaths.push(cached.path);
        } else if (/^https?:\/\//i.test(rawUrl) && !rawUrl.includes('/uploads/')) {
          const uploaded = await postiz.uploadMediaFromUrl(rawUrl);
          store.upsertMediaAsset({
            id: uploaded.id,
            path: uploaded.path,
            name: uploaded.name,
            sourceUrl: rawUrl,
          });
          resolvedMedia.push({ id: uploaded.id, path: uploaded.path });
          updatedMediaPaths.push(uploaded.path);
        } else {
          resolvedMedia.push({ id: `media_${post.id}_${mIdx}`, path: rawUrl });
          updatedMediaPaths.push(rawUrl);
        }
      }

      const res = await postiz.createXPost({
        integrationId: account.connectedIntegrationId,
        content: post.content,
        type: mode,
        dateIso,
        media: resolvedMedia,
      });
      store.updateCampaignPost(post.id, {
        postizPostId: res.postId || 'created',
        scheduledAt: dateIso,
        ...(updatedMediaPaths.length > 0 ? { mediaUrls: updatedMediaPaths } : {}),
        status: mode === 'schedule' ? 'scheduled' : 'needs_review',
        auditStatus: audit.status,
        lastError: null,
      });
      scheduled.push({
        postId: post.id,
        handle: post.accountHandle,
        postizPostId: res.postId || 'created',
        mode,
        date: dateIso,
        via: 'postiz',
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (mode === 'schedule' && fallbackToBrowser && canUseVmBrowser(cleanHandle)) {
        store.updateCampaignPost(post.id, {
          postizPostId: BROWSER_QUEUED_POST_MARKER,
          scheduledAt: dateIso,
          status: 'scheduled',
          auditStatus: audit.status,
          lastError: `Postiz failed (${msg.slice(0, 180)}); queued for VM browser fallback.`,
        });
        scheduled.push({
          postId: post.id,
          handle: post.accountHandle,
          postizPostId: BROWSER_QUEUED_POST_MARKER,
          mode: 'browser_schedule',
          date: dateIso,
          via: 'vm_browser',
        });
        continue;
      }
      store.updateCampaignPost(post.id, {
        status: 'failed',
        lastError: msg.slice(0, 400),
      });
      failed.push({ postId: post.id, error: msg });
    }
  }

  return { scheduled, skipped, failed };
}

/**
 * Publishes any due campaign posts queued with `postizPostId === 'browser:queued'`
 * via VM Chromium (`publishPostViaBrowser`). Invoked from `dispatch_tick`.
 */
export async function processDueBrowserCampaignPosts(params: {
  store: GrowthStore;
  publishPostFn?: typeof publishPostViaBrowser;
  now?: Date;
  maxPerTick?: number;
}): Promise<{
  published: Array<{ postId: string; handle: string; tweetId: string | null }>;
  deferred: Array<{ postId: string; reason: string }>;
  failed: Array<{ postId: string; error: string }>;
}> {
  const now = params.now ?? new Date();
  const maxPerTick = Math.max(1, params.maxPerTick ?? 2);
  const doPublish = params.publishPostFn ?? publishPostViaBrowser;
  const scheduledPosts = params.store.listCampaignPosts({ status: 'scheduled' });
  const due = scheduledPosts
    .filter((p) => {
      if (p.postizPostId !== BROWSER_QUEUED_POST_MARKER) return false;
      if (!p.scheduledAt) return true;
      const ms = Date.parse(p.scheduledAt);
      return !Number.isFinite(ms) || ms <= now.getTime();
    })
    .slice(0, maxPerTick);

  const published: Array<{ postId: string; handle: string; tweetId: string | null }> = [];
  const deferred: Array<{ postId: string; reason: string }> = [];
  const failed: Array<{ postId: string; error: string }> = [];

  for (const post of due) {
    const cleanHandle = post.accountHandle.replace(/^@/, '');
    const res = await doPublish({
      store: params.store,
      accountHandle: cleanHandle,
      text: post.content,
      dedupKey: `campaign:${post.id}`,
      mediaUrls: post.mediaUrls,
      now,
    });
    if (res.ok) {
      params.store.updateCampaignPost(post.id, {
        status: 'published',
        publishedAt: now.toISOString(),
        postizPostId: `browser:${res.postId || post.id}`,
        lastError: null,
      });
      published.push({ postId: post.id, handle: post.accountHandle, tweetId: res.postId ?? null });
    } else if (res.status === 'rate_limited' || res.disabled) {
      const retryAt = new Date(now.getTime() + 10 * 60_000).toISOString();
      params.store.updateCampaignPost(post.id, {
        scheduledAt: retryAt,
        lastError: res.message.slice(0, 300),
      });
      deferred.push({ postId: post.id, reason: res.message });
    } else {
      params.store.updateCampaignPost(post.id, {
        status: 'failed',
        lastError: res.message.slice(0, 400),
      });
      failed.push({ postId: post.id, error: res.message });
    }
  }

  return { published, deferred, failed };
}
