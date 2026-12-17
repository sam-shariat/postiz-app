import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { cleanXHandle } from '../apify.js';
import type {
  AccountPostRecord,
  ConversationTurnRecord,
  GrowthStore,
  PersonRecord,
  RegenerationSteerRecord,
} from './db.js';
import { REGENERATE_PRESET_MAP } from './learning.js';

const execFileAsync = promisify(execFile);

export const GBRAIN_LAST_SYNC_KEY = 'gbrain_last_sync_v1';
export const GBRAIN_HASHES_KEY = 'gbrain_page_hashes_v1';

export interface GbrainConfig {
  enabled: boolean;
  bin: string;
  homeDir: string;
  databaseUrl: string | null;
  embeddingModel: string;
  googleApiKey: string;
}

export interface GbrainQueryHit {
  slug: string;
  title: string;
  snippet: string;
  score: number;
  pageType?: string;
}

export interface GbrainSyncResult {
  ok: boolean;
  initialized: boolean;
  peopleSynced: number;
  projectsSynced: number;
  postsSynced: number;
  steeringPagesSynced: number;
  linksCreated: number;
  timelineEntriesAdded: number;
  skippedUnchanged: number;
  durationMs: number;
  syncedAt: string;
  error?: string;
}

export interface GbrainStatusSnapshot {
  enabled: boolean;
  available: boolean;
  initialized: boolean;
  backend: 'postgres' | 'pglite' | 'unavailable';
  homeDir: string;
  embeddingModel: string;
  pageCount: number | null;
  linkCount: number | null;
  lastSync: GbrainSyncResult | null;
  error?: string | null;
}

export type GbrainCommandRunner = (
  args: string[],
  options?: { env?: NodeJS.ProcessEnv; timeoutMs?: number },
) => Promise<{ stdout: string; stderr: string }>;

let GBRAIN_LOCK: Promise<void> = Promise.resolve();
let GBRAIN_INIT_DONE = false;

async function withGbrainLock<T>(fn: () => Promise<T>): Promise<T> {
  const prev = GBRAIN_LOCK;
  let release!: () => void;
  GBRAIN_LOCK = new Promise<void>((resolve) => {
    release = resolve;
  });
  await prev;
  try {
    return await fn();
  } finally {
    release();
  }
}

export function resetGbrainInitStateForTests(): void {
  GBRAIN_INIT_DONE = false;
}

function firstGeminiKey(): string {
  const raw = (
    process.env.GOOGLE_GENERATIVE_AI_API_KEY ??
    process.env.GEMINI_API_KEY ??
    ''
  ).trim();
  if (!raw) return '';
  return raw.split(',')[0]?.trim() ?? '';
}

export function resolveGbrainConfig(): GbrainConfig {
  const disabled = process.env.GBRAIN_ENABLED === '0' || process.env.GBRAIN_ENABLED === 'false';
  const dbPath = process.env.X_GROWTH_DB_PATH?.trim() || '';
  const defaultHome = dbPath && dbPath !== ':memory:' ? path.dirname(dbPath) : '/data';
  const homeDir = process.env.GBRAIN_HOME?.trim() || defaultHome;
  const bin = process.env.GBRAIN_BIN?.trim() || 'gbrain';
  const databaseUrl = process.env.GBRAIN_DATABASE_URL?.trim() || null;
  const embeddingModel =
    process.env.GBRAIN_EMBEDDING_MODEL?.trim() || 'google:gemini-embedding-001';

  return {
    enabled: !disabled,
    bin,
    homeDir,
    databaseUrl,
    embeddingModel,
    googleApiKey: firstGeminiKey(),
  };
}

function buildGbrainEnv(cfg: GbrainConfig): NodeJS.ProcessEnv {
  return {
    ...process.env,
    GBRAIN_HOME: cfg.homeDir,
    GBRAIN_EMBEDDING_MODEL: cfg.embeddingModel,
    ...(cfg.googleApiKey ? { GOOGLE_GENERATIVE_AI_API_KEY: cfg.googleApiKey } : {}),
    ...(cfg.databaseUrl ? { DATABASE_URL: cfg.databaseUrl } : {}),
  };
}

export function createDefaultGbrainRunner(cfg: GbrainConfig): GbrainCommandRunner {
  const baseEnv = buildGbrainEnv(cfg);
  return async (args, options) => {
    const { stdout, stderr } = await execFileAsync(cfg.bin, args, {
      env: { ...baseEnv, ...(options?.env ?? {}) },
      timeout: options?.timeoutMs ?? 25_000,
      maxBuffer: 4 * 1024 * 1024,
    });
    return { stdout: String(stdout ?? ''), stderr: String(stderr ?? '') };
  };
}

export function slugifyGbrainPart(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/^www\./, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64) || 'item';
}

export function renderPersonGbrainPage(
  person: PersonRecord,
  turns: ConversationTurnRecord[] = [],
): string {
  const handle = cleanXHandle(person.handle).toLowerCase();
  const tags = Array.from(
    new Set([
      'person',
      person.warmthTier,
      ...person.topics.map((t) => slugifyGbrainPart(t)),
      ...(person.linkIntel ? [person.linkIntel.relationship] : []),
    ]),
  ).filter(Boolean);

  const lines: string[] = [
    '---',
    'type: person',
    `title: "@${handle}${person.displayName ? ` (${person.displayName.replace(/"/g, "'")})` : ''}"`,
    `tags: [${tags.join(', ')}]`,
    '---',
    '',
    `# @${handle}${person.displayName ? ` — ${person.displayName}` : ''}`,
    '',
    `- **Warmth Tier:** ${person.warmthTier}${person.isMutual ? ' (mutual)' : ''}`,
    `- **Followers / Following:** ${person.followers.toLocaleString()} / ${person.followingCount.toLocaleString()}`,
    `- **Interactions:** ${person.ourRepliesCount} our replies · ${person.theirRepliesCount} their replies (${Math.round(person.replyBackRate * 100)}% reply-back)`,
  ];

  if (person.location) lines.push(`- **Location:** ${person.location}`);
  if (person.joinedAt) lines.push(`- **Joined X:** ${person.joinedAt}`);
  if (person.bio) lines.push(`- **Bio:** ${person.bio}`);
  if (person.websiteUrl) lines.push(`- **Website:** ${person.websiteUrl}`);
  if (person.bioLinks.length > 0) lines.push(`- **Bio Links:** ${person.bioLinks.join(', ')}`);

  if (person.linkIntel) {
    const projSlug = slugifyGbrainPart(new URL(person.linkIntel.finalUrl).hostname);
    lines.push('');
    lines.push('## Linked Website & Relationship');
    lines.push(
      `- **Relationship:** ${person.linkIntel.relationshipLabel} (${person.linkIntel.relationship}) — ${person.linkIntel.relationshipReason}`,
    );
    if (
      person.linkIntel.relationship === 'built_project' ||
      person.linkIntel.relationship === 'founder_company'
    ) {
      lines.push(`- **Project Page:** [[projects/${projSlug}]]`);
    }
    lines.push(`- **URL:** ${person.linkIntel.finalUrl}`);
    lines.push(`- **Summary:** ${person.linkIntel.summary}`);
  }

  if (person.pinnedPostText) {
    lines.push('');
    lines.push('## Pinned Post');
    lines.push(`> ${person.pinnedPostText.replace(/\n+/g, ' ')}`);
    if (person.pinnedPostUrl) lines.push(`Source: ${person.pinnedPostUrl}`);
  }

  if (person.topics.length > 0) {
    lines.push('');
    lines.push('## Topics');
    lines.push(person.topics.map((t) => `- [[topics/${slugifyGbrainPart(t)}]] (${t})`).join('\n'));
  }

  if (person.notes) {
    lines.push('');
    lines.push('## Private CRM Notes');
    lines.push(person.notes);
  }

  if (turns.length > 0) {
    lines.push('');
    lines.push('## Recent Thread Turns');
    for (const t of turns.slice(-8)) {
      lines.push(
        `- (${t.createdAt.slice(0, 10)}) **${t.speaker === 'us' ? 'Us' : `@${t.authorHandle}`}:** ${t.text.replace(/\s+/g, ' ').slice(0, 220)}`,
      );
    }
  }

  return `${lines.join('\n')}\n`;
}

export function renderProjectGbrainPage(person: PersonRecord): {
  slug: string;
  content: string;
} | null {
  const intel = person.linkIntel;
  if (
    !intel ||
    (intel.relationship !== 'built_project' && intel.relationship !== 'founder_company')
  ) {
    return null;
  }
  let host = intel.url;
  try {
    host = new URL(intel.finalUrl || intel.url).hostname.replace(/^www\./, '');
  } catch {
    // keep raw
  }
  const slug = `projects/${slugifyGbrainPart(host)}`;
  const handle = cleanXHandle(person.handle).toLowerCase();
  const content = [
    '---',
    'type: project',
    `title: "${(intel.title || host).replace(/"/g, "'")}"`,
    `tags: [project, ${intel.relationship}]`,
    '---',
    '',
    `# ${intel.title || host}`,
    '',
    `- **URL:** ${intel.finalUrl}`,
    `- **Associated Builder / Team:** [[people/${handle}]] (${intel.relationshipLabel})`,
    `- **Relationship Note:** ${intel.relationshipReason}`,
    `- **Summary:** ${intel.summary}`,
    '',
  ].join('\n');

  return { slug, content };
}

export function renderWinningPostGbrainPage(post: AccountPostRecord): {
  slug: string;
  content: string;
} {
  const handle = cleanXHandle(post.accountHandle).toLowerCase();
  const slug = `posts/${handle}/${post.xPostId}`;
  const content = [
    '---',
    'type: post',
    `title: "@${handle} ${post.postType} (${post.postedAt.slice(0, 10)})"`,
    `tags: [post, ${post.postType}, ${handle}]`,
    '---',
    '',
    `# @${handle} ${post.postType} — Phoenix ${post.phoenixScore}`,
    '',
    `- **Posted:** ${post.postedAt}`,
    `- **URL:** ${post.url}`,
    `- **Metrics:** ${post.likes} likes · ${post.replies} replies · ${post.bookmarks} bookmarks · ${post.reposts} reposts · ${post.views} views`,
    ...(post.inReplyToHandle ? [`- **In reply to:** [[people/${cleanXHandle(post.inReplyToHandle).toLowerCase()}]]`] : []),
    '',
    '## Text',
    post.cleanText,
    '',
  ].join('\n');
  return { slug, content };
}

export function renderSteeringGbrainPage(
  accountHandle: string,
  steers: RegenerationSteerRecord[],
): { slug: string; content: string } | null {
  if (steers.length === 0) return null;
  const handle = cleanXHandle(accountHandle).toLowerCase();
  const slug = `preferences/${handle}-steering`;
  const lines = [
    '---',
    'type: preference',
    `title: "@${handle} Regeneration Steering & Style Preferences"`,
    `tags: [preference, steering, ${handle}]`,
    '---',
    '',
    `# @${handle} Learned Regeneration Directions`,
    '',
    'Recent explicit user steering directions captured when regenerating replies and posts:',
    '',
  ];
  for (const st of steers.slice(0, 25)) {
    const presetLabels = st.presets.map((k) => REGENERATE_PRESET_MAP.get(k)?.label ?? k).join(', ');
    lines.push(
      `- (${st.createdAt.slice(0, 10)} · ${st.surface})${presetLabels ? ` [${presetLabels}]` : ''}${st.customNote ? ` "${st.customNote}"` : ''}${st.targetSnippet ? ` — on: ${st.targetSnippet.slice(0, 100)}` : ''}`,
    );
  }
  return { slug, content: `${lines.join('\n')}\n` };
}

function sha1(input: string): string {
  return crypto.createHash('sha1').update(input).digest('hex');
}

function loadPageHashes(store: GrowthStore): Record<string, string> {
  const raw = store.getSetting(GBRAIN_HASHES_KEY);
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, string>) : {};
  } catch {
    return {};
  }
}

function savePageHashes(store: GrowthStore, hashes: Record<string, string>): void {
  store.setSetting(GBRAIN_HASHES_KEY, JSON.stringify(hashes));
}

export function getLastGbrainSync(store: GrowthStore): GbrainSyncResult | null {
  const raw = store.getSetting(GBRAIN_LAST_SYNC_KEY);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as GbrainSyncResult;
  } catch {
    return null;
  }
}

/**
 * Ensures the gbrain database & config exist under GBRAIN_HOME/.gbrain.
 */
export async function ensureGbrainInitialized(
  cfg: GbrainConfig = resolveGbrainConfig(),
  runner: GbrainCommandRunner = createDefaultGbrainRunner(cfg),
): Promise<{ ok: boolean; error?: string }> {
  if (!cfg.enabled) return { ok: false, error: 'GBrain disabled via GBRAIN_ENABLED=0.' };
  if (GBRAIN_INIT_DONE) return { ok: true };

  return withGbrainLock(async () => {
    if (GBRAIN_INIT_DONE) return { ok: true };
    try {
      await fs.mkdir(cfg.homeDir, { recursive: true });
      const configPath = path.join(cfg.homeDir, '.gbrain', 'config.json');
      let hasConfig = false;
      try {
        await fs.access(configPath);
        hasConfig = true;
      } catch {
        hasConfig = false;
      }

      if (!hasConfig) {
        const initArgs = cfg.databaseUrl
          ? ['init', '--url', cfg.databaseUrl]
          : ['init', '--pglite'];
        await runner(initArgs, { timeoutMs: 45_000 });
      }

      // Ensure config.json has our Google embedding model configured (never fall back to missing Ollama)
      try {
        const rawCfg = await fs.readFile(configPath, 'utf8');
        const parsed = JSON.parse(rawCfg) as Record<string, unknown>;
        if (parsed.embedding_model !== cfg.embeddingModel && cfg.googleApiKey) {
          parsed.embedding_model = cfg.embeddingModel;
          await fs.writeFile(configPath, `${JSON.stringify(parsed, null, 2)}\n`, 'utf8');
        }
      } catch {
        // Non-fatal if config.json uses env overrides
      }

      GBRAIN_INIT_DONE = true;
      return { ok: true };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  });
}

/**
 * Syncs enriched CRM people, linked projects, top winning posts, and regeneration steering
 * preferences from SQLite into GBrain (hash-deduplicated so unchanged pages are skipped).
 */
export async function syncStoreToGbrain(
  store: GrowthStore,
  options?: {
    cfg?: GbrainConfig;
    runner?: GbrainCommandRunner;
    maxPeople?: number;
    maxPosts?: number;
  },
): Promise<GbrainSyncResult> {
  const started = Date.now();
  const cfg = options?.cfg ?? resolveGbrainConfig();
  const runner = options?.runner ?? createDefaultGbrainRunner(cfg);

  const init = await ensureGbrainInitialized(cfg, runner);
  if (!init.ok) {
    const failRes: GbrainSyncResult = {
      ok: false,
      initialized: false,
      peopleSynced: 0,
      projectsSynced: 0,
      postsSynced: 0,
      steeringPagesSynced: 0,
      linksCreated: 0,
      timelineEntriesAdded: 0,
      skippedUnchanged: 0,
      durationMs: Date.now() - started,
      syncedAt: new Date().toISOString(),
      error: init.error,
    };
    store.setSetting(GBRAIN_LAST_SYNC_KEY, JSON.stringify(failRes));
    return failRes;
  }

  return withGbrainLock(async () => {
    const hashes = loadPageHashes(store);
    let peopleSynced = 0;
    let projectsSynced = 0;
    let postsSynced = 0;
    let steeringPagesSynced = 0;
    let linksCreated = 0;
    let timelineEntriesAdded = 0;
    let skippedUnchanged = 0;

    const putIfChanged = async (slug: string, content: string): Promise<boolean> => {
      const h = sha1(content);
      if (hashes[slug] === h) {
        skippedUnchanged += 1;
        return false;
      }
      await runner(['put', slug, '--content', content], { timeoutMs: 25_000 });
      hashes[slug] = h;
      return true;
    };

    try {
      // 1. Sync CRM people (enriched or interacted) + their linked projects
      const people = store
        .listPeople({ limit: options?.maxPeople ?? 80 })
        .filter(
          (p) =>
            Boolean(p.profileFetchedAt) ||
            Boolean(p.bio) ||
            p.ourRepliesCount > 0 ||
            p.theirRepliesCount > 0 ||
            p.warmthTier !== 'stranger',
        );

      for (const person of people) {
        const handle = cleanXHandle(person.handle).toLowerCase();
        const turns = store.listConversationTurns({ authorHandle: handle, limit: 8 });
        const pageSlug = `people/${handle}`;
        const pageMd = renderPersonGbrainPage(person, turns);
        const changed = await putIfChanged(pageSlug, pageMd);
        if (changed) {
          peopleSynced += 1;
          const dateStr = (person.lastInteractedAt ?? person.profileFetchedAt ?? person.updatedAt).slice(0, 10);
          const summary = person.lastInteractedAt
            ? `Interacted with @${handle} (${person.ourRepliesCount} us / ${person.theirRepliesCount} them, tier=${person.warmthTier})`
            : `Enriched @${handle} profile (${person.linkIntel?.relationshipLabel ?? 'X profile'})`;
          const tlKey = `tl:${pageSlug}:${dateStr}:${sha1(summary).slice(0, 8)}`;
          if (!hashes[tlKey]) {
            await runner(['timeline-add', pageSlug, dateStr, summary], { timeoutMs: 12_000 }).catch(() => {});
            hashes[tlKey] = '1';
            timelineEntriesAdded += 1;
          }
        }

        const proj = renderProjectGbrainPage(person);
        if (proj) {
          const projChanged = await putIfChanged(proj.slug, proj.content);
          if (projChanged) projectsSynced += 1;
          const linkKey = `link:${pageSlug}:${proj.slug}`;
          if (!hashes[linkKey]) {
            await runner(
              [
                'link',
                pageSlug,
                proj.slug,
                '--link-type',
                person.linkIntel?.relationship === 'built_project' ? 'built' : 'works_at',
                '--context',
                person.linkIntel?.relationshipReason ?? 'Profile link',
              ],
              { timeoutMs: 12_000 },
            ).catch(() => {});
            hashes[linkKey] = '1';
            linksCreated += 1;
          }
        }
      }

      // 2. Sync top Phoenix-scoring own posts for anti-repetition & winning-angle recall
      const ownAccounts = store.listAccounts();
      const maxPostsPerAcct = Math.max(5, Math.floor((options?.maxPosts ?? 30) / Math.max(1, ownAccounts.length)));
      for (const acct of ownAccounts) {
        const posts = store.listAccountPosts({
          accountHandle: acct.handle,
          limit: maxPostsPerAcct,
          orderBy: 'phoenix',
        });
        for (const post of posts) {
          if (post.cleanText.length < 25) continue;
          const rendered = renderWinningPostGbrainPage(post);
          if (await putIfChanged(rendered.slug, rendered.content)) {
            postsSynced += 1;
          }
        }

        // 3. Sync regeneration steering preference log
        const steers = store.listRegenerationSteers({ socialAccountId: acct.id, limit: 25 });
        const steerPage = renderSteeringGbrainPage(acct.handle, steers);
        if (steerPage && (await putIfChanged(steerPage.slug, steerPage.content))) {
          steeringPagesSynced += 1;
        }
      }

      savePageHashes(store, hashes);
      const res: GbrainSyncResult = {
        ok: true,
        initialized: true,
        peopleSynced,
        projectsSynced,
        postsSynced,
        steeringPagesSynced,
        linksCreated,
        timelineEntriesAdded,
        skippedUnchanged,
        durationMs: Date.now() - started,
        syncedAt: new Date().toISOString(),
      };
      store.setSetting(GBRAIN_LAST_SYNC_KEY, JSON.stringify(res));
      return res;
    } catch (err) {
      savePageHashes(store, hashes);
      const res: GbrainSyncResult = {
        ok: false,
        initialized: true,
        peopleSynced,
        projectsSynced,
        postsSynced,
        steeringPagesSynced,
        linksCreated,
        timelineEntriesAdded,
        skippedUnchanged,
        durationMs: Date.now() - started,
        syncedAt: new Date().toISOString(),
        error: err instanceof Error ? err.message : String(err),
      };
      store.setSetting(GBRAIN_LAST_SYNC_KEY, JSON.stringify(res));
      return res;
    }
  });
}

/**
 * Lightweight single-person sync called right after VM browser enrichment or interaction.
 */
export async function syncSinglePersonToGbrain(
  store: GrowthStore,
  person: PersonRecord,
  options?: { cfg?: GbrainConfig; runner?: GbrainCommandRunner },
): Promise<boolean> {
  const cfg = options?.cfg ?? resolveGbrainConfig();
  const runner = options?.runner ?? createDefaultGbrainRunner(cfg);
  const init = await ensureGbrainInitialized(cfg, runner);
  if (!init.ok) return false;

  return withGbrainLock(async () => {
    try {
      const hashes = loadPageHashes(store);
      const handle = cleanXHandle(person.handle).toLowerCase();
      const turns = store.listConversationTurns({ authorHandle: handle, limit: 8 });
      const slug = `people/${handle}`;
      const md = renderPersonGbrainPage(person, turns);
      const h = sha1(md);
      if (hashes[slug] !== h) {
        await runner(['put', slug, '--content', md], { timeoutMs: 20_000 });
        hashes[slug] = h;
      }
      const proj = renderProjectGbrainPage(person);
      if (proj) {
        const ph = sha1(proj.content);
        if (hashes[proj.slug] !== ph) {
          await runner(['put', proj.slug, '--content', proj.content], { timeoutMs: 20_000 });
          hashes[proj.slug] = ph;
        }
        const lk = `link:${slug}:${proj.slug}`;
        if (!hashes[lk]) {
          await runner(
            ['link', slug, proj.slug, '--link-type', 'built', '--context', person.linkIntel?.relationshipReason ?? 'Bio link'],
            { timeoutMs: 12_000 },
          ).catch(() => {});
          hashes[lk] = '1';
        }
      }
      savePageHashes(store, hashes);
      return true;
    } catch {
      return false;
    }
  });
}

export function parseGbrainQueryOutput(stdout: string): GbrainQueryHit[] {
  const trimmed = stdout.trim();
  if (!trimmed) return [];
  const parsePayload = (raw: string): unknown => {
    try {
      return JSON.parse(raw);
    } catch {
      const firstArr = raw.indexOf('[');
      const lastArr = raw.lastIndexOf(']');
      if (firstArr !== -1 && lastArr > firstArr) {
        return JSON.parse(raw.slice(firstArr, lastArr + 1));
      }
      const firstObj = raw.indexOf('{');
      const lastObj = raw.lastIndexOf('}');
      if (firstObj !== -1 && lastObj > firstObj) {
        return JSON.parse(raw.slice(firstObj, lastObj + 1));
      }
      throw new Error('No JSON payload in gbrain output');
    }
  };
  try {
    const parsed = parsePayload(trimmed);
    const arr = Array.isArray(parsed)
      ? parsed
      : Array.isArray((parsed as Record<string, unknown>)?.results)
        ? ((parsed as Record<string, unknown>).results as unknown[])
        : Array.isArray((parsed as Record<string, unknown>)?.hits)
          ? ((parsed as Record<string, unknown>).hits as unknown[])
          : [];
    return arr
      .map((item) => {
        const o = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>;
        const slug = String(o.slug ?? o.page_slug ?? o.id ?? '').trim();
        const title = String(o.title ?? slug).trim();
        const snippet = String(
          o.snippet ?? o.chunk_text ?? o.content ?? o.compiled_truth ?? o.text ?? '',
        )
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 320);
        const score = Number(o.score ?? o.rrf_score ?? o.similarity ?? 0) || 0;
        const pageType = o.type ? String(o.type) : o.page_type ? String(o.page_type) : undefined;
        return { slug, title, snippet, score, pageType };
      })
      .filter((h) => Boolean(h.slug || h.snippet));
  } catch {
    return [];
  }
}

/**
 * Queries GBrain hybrid search (keyword + vector RRF) and returns grounded memory hits.
 * Fast 6s timeout; degrades cleanly to [] when GBrain is unavailable or empty.
 */
export async function queryGbrainMemory(
  question: string,
  options?: {
    limit?: number;
    cfg?: GbrainConfig;
    runner?: GbrainCommandRunner;
  },
): Promise<{ ok: boolean; hits: GbrainQueryHit[]; error?: string }> {
  const q = question.trim();
  if (!q) return { ok: true, hits: [] };

  const cfg = options?.cfg ?? resolveGbrainConfig();
  if (!cfg.enabled) return { ok: false, hits: [], error: 'GBrain disabled.' };
  const runner = options?.runner ?? createDefaultGbrainRunner(cfg);

  try {
    const limit = Math.min(10, Math.max(1, options?.limit ?? 4));
    const { stdout } = await runner(
      ['query', q, '--limit', String(limit), '--no-expand', '--json'],
      { timeoutMs: 15_000 },
    );
    return { ok: true, hits: parseGbrainQueryOutput(stdout) };
  } catch (err) {
    return {
      ok: false,
      hits: [],
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export interface UpsertGbrainDocResult {
  ok: boolean;
  slug: string;
  embedded: boolean;
  error?: string;
}

/**
 * Upserts a product/project markdown document into GBrain (e.g. Setova or BaseTree docs)
 * so Playbooks, GitHub build-in-public drafts, and replies can ground posts in real doc facts.
 */
export async function upsertGbrainDoc(
  params: {
    slug: string;
    title: string;
    content: string;
    project?: string;
    tags?: string[];
    embed?: boolean;
  },
  options?: {
    cfg?: GbrainConfig;
    runner?: GbrainCommandRunner;
  },
): Promise<UpsertGbrainDocResult> {
  const rawSlug = params.slug.trim().replace(/^\/+|\/+$/g, '');
  const parts = rawSlug
    .split('/')
    .map((p) => slugifyGbrainPart(p))
    .filter(Boolean);
  const slug =
    parts.length >= 2
      ? `${parts[0]}/${parts.slice(1).join('-')}`
      : `docs/${parts[0] || slugifyGbrainPart(params.title || 'doc')}`;

  const body = params.content.trim();
  if (!body) {
    return { ok: false, slug, embedded: false, error: 'Document content is required.' };
  }

  const cfg = options?.cfg ?? resolveGbrainConfig();
  if (!cfg.enabled) {
    return { ok: false, slug, embedded: false, error: 'GBrain is disabled.' };
  }
  const runner = options?.runner ?? createDefaultGbrainRunner(cfg);
  const init = await ensureGbrainInitialized(cfg, runner);
  if (!init.ok) {
    return { ok: false, slug, embedded: false, error: init.error };
  }

  const cleanTitle = (params.title || slug).trim().replace(/"/g, "'");
  const tags = Array.from(
    new Set([
      'doc',
      ...(params.project ? [slugifyGbrainPart(params.project)] : []),
      ...(params.tags ?? []).map((t) => slugifyGbrainPart(t)),
    ]),
  ).filter(Boolean);

  const hasFrontmatter = /^---\r?\n[\s\S]*?\r?\n---/.test(body);
  const fullMarkdown = hasFrontmatter
    ? body
    : [
        '---',
        'type: doc',
        `title: "${cleanTitle}"`,
        `tags: [${tags.join(', ')}]`,
        '---',
        '',
        body.startsWith('#') ? body : `# ${cleanTitle}\n\n${body}`,
        '',
      ].join('\n');

  return withGbrainLock(async () => {
    try {
      await runner(['put', slug, '--content', fullMarkdown], { timeoutMs: 30_000 });
      let embedded = false;
      if (params.embed !== false && cfg.googleApiKey) {
        try {
          await runner(['embed'], { timeoutMs: 60_000 });
          embedded = true;
        } catch {
          embedded = false;
        }
      }
      return { ok: true, slug, embedded };
    } catch (err) {
      return {
        ok: false,
        slug,
        embedded: false,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  });
}

/**
 * Formats GBrain memory hits into a compact, grounded prompt block for reply & post generation.
 */
export function formatGbrainMemoryPromptBlock(hits: GbrainQueryHit[]): string {
  if (hits.length === 0) return '';
  const lines = [
    'GBRAIN SOCIAL KNOWLEDGE GRAPH MEMORY (grounded recall from product docs, past interactions, linked projects & winning posts — NEVER invent facts outside these snippets):',
  ];
  for (const h of hits.slice(0, 4)) {
    lines.push(`- [${h.slug || h.title}] ${h.snippet.slice(0, 360)}`);
  }
  return lines.join('\n');
}

/**
 * Returns live GBrain status + page/link counts + last sync telemetry for the Dashboard & MCP.
 */
export async function getGbrainStatus(
  store: GrowthStore,
  options?: { cfg?: GbrainConfig; runner?: GbrainCommandRunner },
): Promise<GbrainStatusSnapshot> {
  const cfg = options?.cfg ?? resolveGbrainConfig();
  const lastSync = getLastGbrainSync(store);
  if (!cfg.enabled) {
    return {
      enabled: false,
      available: false,
      initialized: false,
      backend: 'unavailable',
      homeDir: cfg.homeDir,
      embeddingModel: cfg.embeddingModel,
      pageCount: null,
      linkCount: null,
      lastSync,
      error: 'Disabled via GBRAIN_ENABLED=0',
    };
  }

  const runner = options?.runner ?? createDefaultGbrainRunner(cfg);
  try {
    const { stdout } = await runner(['stats', '--json'], { timeoutMs: 6_000 });
    const parsed = JSON.parse(stdout.trim()) as Record<string, unknown>;
    const pages = Number(parsed.pages ?? parsed.page_count ?? parsed.total_pages ?? 0);
    const links = Number(parsed.links ?? parsed.link_count ?? parsed.total_links ?? 0);
    return {
      enabled: true,
      available: true,
      initialized: true,
      backend: cfg.databaseUrl ? 'postgres' : 'pglite',
      homeDir: cfg.homeDir,
      embeddingModel: cfg.embeddingModel,
      pageCount: Number.isFinite(pages) ? pages : 0,
      linkCount: Number.isFinite(links) ? links : 0,
      lastSync,
      error: null,
    };
  } catch (err) {
    // Distinguish binary missing vs not yet initialized
    const msg = err instanceof Error ? err.message : String(err);
    const missing = /ENOENT|not found/i.test(msg);
    return {
      enabled: true,
      available: !missing,
      initialized: false,
      backend: missing ? 'unavailable' : cfg.databaseUrl ? 'postgres' : 'pglite',
      homeDir: cfg.homeDir,
      embeddingModel: cfg.embeddingModel,
      pageCount: null,
      linkCount: null,
      lastSync,
      error: missing ? 'gbrain CLI not installed in this environment' : msg.slice(0, 200),
    };
  }
}
