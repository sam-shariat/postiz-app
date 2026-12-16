import crypto from 'node:crypto';
import { callGeminiJson, callRoutedLlmJson, sanitizeDraftText } from '../draft.js';
import { auditXDraft } from '../mcp/audit.js';
import { escapeHtml } from '../telegram.js';
import { addCampaignPost } from './campaign.js';
import { buildVoiceCloningRagBlock } from './corpus.js';
import type {
  GitHubPushEventRecord,
  GitHubRepoRecord,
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
import {
  formatPlaybooksForPrompt,
  getActivePlaybooksForAccount,
  renderDynamicTemplate,
} from './playbooks.js';
import type { PostizClient } from './postiz.js';
import type { GrowthTelegramBot } from './telegram-bot.js';

export interface GitHubPushSummary {
  repoFullName: string;
  branch: string;
  headSha: string;
  compareUrl: string | null;
  commitCount: number;
  filesChanged: number;
  additions: number;
  deletions: number;
  commitMessages: string[];
  changedFiles: string[];
  isRelease?: boolean;
  releaseTag?: string | null;
  releaseName?: string | null;
  releaseBody?: string | null;
}

export interface MajorPushEvaluation {
  isMajor: boolean;
  reason: string;
  meaningfulFiles: string[];
  headlineCommits: string[];
}

const NOISE_FILE_PATTERNS = [
  /(?:^|\/)(?:package-lock\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lockb?)$/i,
  /(?:^|\/)(?:\.gitignore|\.eslintrc.*|\.prettierrc.*|tsconfig.*\.json)$/i,
  /\.(?:md|txt|map|snap|svg|png|jpg|jpeg|ico)$/i,
  /^(?:\.github\/|docs\/)/i,
];

const MINOR_COMMIT_PREFIX = /^(?:chore|docs|style|ci|test|tests|build|typo|wip|lint|format|fmt|bump|merge branch|merge pull request\b.*depend|revert\s+"chore)(?:\([^)]*\))?[:\s]/i;
const MAJOR_COMMIT_SIGNAL = /^(?:feat|feature|launch|release|ship|add|implement|rewrite|migrate|upgrade|v\d+)(?:\([^)]*\))?!?[:\s]|\b(breaking|major|launch|v\d+\.\d+|milestone|new feature|shipped)\b/i;

export function parseGitHubRepoInput(raw: string): { owner: string; repo: string } {
  const cleaned = raw
    .trim()
    .replace(/^https?:\/\/(?:www\.)?github\.com\//i, '')
    .replace(/\.git$/i, '')
    .replace(/^\/+|\/+$/g, '');
  const parts = cleaned.split('/').filter(Boolean);
  if (parts.length < 2) {
    throw new Error(`Invalid GitHub repo "${raw}". Expected "owner/repo" or "https://github.com/owner/repo".`);
  }
  const owner = parts[0]!.trim();
  const repo = parts[1]!.trim();
  if (!/^[a-zA-Z0-9._-]+$/.test(owner) || !/^[a-zA-Z0-9._-]+$/.test(repo)) {
    throw new Error(`Invalid GitHub repo characters in "${owner}/${repo}".`);
  }
  return { owner, repo };
}

export function verifyGitHubWebhookSignature(
  rawBody: string | Buffer,
  signature256Header: string | undefined,
  secret: string,
): boolean {
  const sig = (signature256Header ?? '').trim();
  if (!secret || !sig.startsWith('sha256=')) return false;
  const expected = `sha256=${crypto.createHmac('sha256', secret).update(rawBody).digest('hex')}`;
  const a = Buffer.from(sig, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function resolveGitHubToken(store: GrowthStore): string {
  return (store.getSetting('github_token') ?? process.env.GITHUB_TOKEN ?? '').trim();
}

export function resolveGitHubWebhookSecret(store: GrowthStore): string {
  return (store.getSetting('github_webhook_secret') ?? process.env.GITHUB_WEBHOOK_SECRET ?? '').trim();
}

/**
 * Classifies whether a GitHub push or release is worth turning into a build-in-public X post.
 * Filters out lockfile bumps, pure docs/chore commits, and tiny typo fixes.
 */
export function evaluateMajorPush(
  summary: GitHubPushSummary,
  thresholds?: { minFilesChanged?: number; minLinesChanged?: number; minCommits?: number },
): MajorPushEvaluation {
  const minFiles = Math.max(1, thresholds?.minFilesChanged ?? 3);
  const minLines = Math.max(10, thresholds?.minLinesChanged ?? 80);
  const minCommits = Math.max(1, thresholds?.minCommits ?? 1);

  const meaningfulFiles = summary.changedFiles.filter(
    (f) => !NOISE_FILE_PATTERNS.some((pat) => pat.test(f)),
  );
  const effectiveFileCount =
    summary.changedFiles.length > 0 ? meaningfulFiles.length : summary.filesChanged;
  const totalLines = Math.max(0, summary.additions) + Math.max(0, summary.deletions);

  const firstLines = summary.commitMessages
    .map((m) => m.split('\n')[0]?.trim() ?? '')
    .filter(Boolean);
  const nonMinorCommits = firstLines.filter((m) => !MINOR_COMMIT_PREFIX.test(m));
  const majorSignalCommits = firstLines.filter((m) => MAJOR_COMMIT_SIGNAL.test(m));

  if (summary.isRelease) {
    return {
      isMajor: true,
      reason: `GitHub release published (${summary.releaseTag || summary.releaseName || 'new version'})`,
      meaningfulFiles,
      headlineCommits: firstLines.slice(0, 5),
    };
  }

  // Pure lockfile / docs / chore push -> ignore
  if (summary.changedFiles.length > 0 && meaningfulFiles.length === 0 && majorSignalCommits.length === 0) {
    return {
      isMajor: false,
      reason: 'Only docs, config, or lockfiles changed',
      meaningfulFiles,
      headlineCommits: firstLines.slice(0, 5),
    };
  }
  if (nonMinorCommits.length === 0 && totalLines < minLines * 2) {
    return {
      isMajor: false,
      reason: 'Chore/docs/test maintenance commits only',
      meaningfulFiles,
      headlineCommits: firstLines.slice(0, 5),
    };
  }

  // Trigger 1: Explicit feature/launch commit + real code diff (or unknown line stats from lightweight webhook)
  if (
    majorSignalCommits.length > 0 &&
    (effectiveFileCount >= Math.max(2, Math.floor(minFiles / 2)) || totalLines >= Math.floor(minLines * 0.6) || (totalLines === 0 && effectiveFileCount >= 2))
  ) {
    return {
      isMajor: true,
      reason: `Feature ship (${majorSignalCommits[0]!.slice(0, 65)}) · ${effectiveFileCount} code files${totalLines > 0 ? `, +${summary.additions}/-${summary.deletions}` : ''}`,
      meaningfulFiles,
      headlineCommits: nonMinorCommits.slice(0, 6),
    };
  }

  // Trigger 2: Large meaningful diff across multiple code files
  if (effectiveFileCount >= minFiles && (totalLines >= minLines || (totalLines === 0 && summary.commitCount >= minCommits))) {
    return {
      isMajor: true,
      reason: `Major diff (${effectiveFileCount} code files${totalLines > 0 ? `, +${summary.additions}/-${summary.deletions} lines` : ''})`,
      meaningfulFiles,
      headlineCommits: nonMinorCommits.slice(0, 6),
    };
  }

  // Trigger 3: Multi-commit feature batch (3+ substantive commits)
  if (nonMinorCommits.length >= Math.max(3, minCommits) && effectiveFileCount >= 2) {
    return {
      isMajor: true,
      reason: `Bundled ship (${nonMinorCommits.length} commits across ${effectiveFileCount} files)`,
      meaningfulFiles,
      headlineCommits: nonMinorCommits.slice(0, 6),
    };
  }

  return {
    isMajor: false,
    reason: `Below major threshold (${effectiveFileCount}/${minFiles} code files, ${totalLines}/${minLines} lines)`,
    meaningfulFiles,
    headlineCommits: firstLines.slice(0, 5),
  };
}

export function buildGitHubPostPrompt(params: {
  repo: Pick<GitHubRepoRecord, 'fullName' | 'projectName' | 'projectUrl' | 'branch'>;
  push: GitHubPushSummary;
  account: SocialAccountRecord;
  store?: GrowthStore;
  steering?: RegenerationSteeringInput | null;
  gbrainMemoryBlock?: string;
}): string {
  const vp = params.account.voiceProfile;
  const customCfg = params.store?.getCustomPromptConfig();
  const areaBuckets = Array.from(
    new Set(
      params.push.changedFiles
        .map((f) => f.split('/').slice(0, 2).join('/'))
        .filter(Boolean),
    ),
  ).slice(0, 8);

  const contextHint = `${params.repo.projectName} ${params.repo.fullName} ${params.push.commitMessages.join(' ')}`;
  const playbookBlock = params.store
    ? formatPlaybooksForPrompt(
        getActivePlaybooksForAccount(params.store, params.account.handle, contextHint),
        'github',
      )
    : '';
  const voiceRagBlock = params.store
    ? buildVoiceCloningRagBlock(params.store, params.account.handle, contextHint, 'post')
    : '';
  const learningBlock = params.store
    ? buildLearningPromptBlock(params.store, params.account.id, contextHint, 'github')
    : '';
  const steeringBlock = buildRegenerationSteeringPromptBlock(params.steering);
  const steeringPrefix = steeringBlock ? `${steeringBlock}\n\n` : '';

  if (customCfg?.customGitHubPromptOverride?.trim()) {
    return (
      steeringPrefix +
      renderDynamicTemplate(customCfg.customGitHubPromptOverride.trim(), {
        account_handle: `@${params.account.handle}`,
        account_type: params.account.accountType,
        project_name: params.repo.projectName,
        project_url: params.repo.projectUrl ?? '',
        branch: params.push.branch,
        commit_count: String(params.push.commitCount),
        files_changed: String(params.push.filesChanged),
        additions: String(params.push.additions),
        deletions: String(params.push.deletions),
        areas: areaBuckets.join(', ') || 'core app',
        commit_messages: params.push.commitMessages.slice(0, 8).map((m) => `- ${m.split('\n')[0]}`).join('\n'),
        release_notes: params.push.releaseBody?.slice(0, 350) ?? '',
        voice_role: vp.role,
        voice_tone: vp.tone.join('; '),
        vocab_rules: vp.vocabularyRules.join('; '),
        voice_rag_block: voiceRagBlock,
        learning_block: learningBlock,
        playbook_block: playbookBlock,
        post_extra_rules: customCfg.postExtraRules ?? '',
      })
    );
  }

  return `${steeringPrefix}You are writing ONE crisp, authentic build-in-public X post for @${params.account.handle} (${params.account.accountType} account) about a major code push just shipped for ${params.repo.projectName}.

ACCOUNT VOICE:
- Role: ${vp.role}
- Tone: ${vp.tone.join('; ')}
- Vocabulary rules: ${vp.vocabularyRules.join('; ')}
${customCfg?.postExtraRules ? `- Extra post rules: ${customCfg.postExtraRules}` : ''}
${voiceRagBlock ? `\n${voiceRagBlock}\n` : ''}${learningBlock ? `\n${learningBlock}\n` : ''}${params.gbrainMemoryBlock ? `\n${params.gbrainMemoryBlock}\n` : ''}${playbookBlock ? `\n${playbookBlock}\n` : ''}

SHIPPED CODE SUMMARY (translate engineering work into a sharp, human builder post — NEVER dump raw git hashes, internal file paths, or secret details):
- Project: ${params.repo.projectName}${params.repo.projectUrl ? ` (${params.repo.projectUrl} — DO NOT put URL in tweet 1; put it in selfReplyNote)` : ''}
- Branch: ${params.push.branch}
- Size: ${params.push.commitCount} commit(s), ${params.push.filesChanged} file(s) changed${params.push.additions + params.push.deletions > 0 ? ` (+${params.push.additions} / -${params.push.deletions} lines)` : ''}
- Areas touched: ${areaBuckets.join(', ') || 'core app'}
- Commit headlines:
${params.push.commitMessages.slice(0, 8).map((m) => `  - ${m.split('\n')[0]}`).join('\n')}
${params.push.releaseBody ? `- Release notes: ${params.push.releaseBody.slice(0, 350)}` : ''}

STRICT X POST RULES:
- Lead with a punchy first line under 12 words (no "Excited to announce", no "Just pushed a huge update!", no AI hype).
- Focus on WHAT changed for the user or the one interesting engineering tradeoff solved.
- Strictly <= 255 characters, zero external URLs, zero hashtags, zero em dashes (—), zero semicolons, zero AI clichés ("unlock", "seamless", "game-changer", "elevate", "leverage").
- Sound like a real Web3/AI builder shipping fast, not a marketing press release.
- End cleanly (either a crisp concrete statement OR a short specific builder question — never "Thoughts?" or "Agree?").

Return STRICT JSON:
{
  "text": "...",
  "selfReplyNote": "optional +15m self-reply with link or technical detail"
}
`.trim();
}

function buildFallbackGitHubPost(
  repo: Pick<GitHubRepoRecord, 'projectName'>,
  push: GitHubPushSummary,
  account: SocialAccountRecord,
): string {
  const headline = (push.commitMessages[0] ?? 'new build')
    .split('\n')[0]!
    .replace(/^(?:feat|fix|refactor|perf)(?:\([^)]*\))?!?:\s*/i, '')
    .trim()
    .slice(0, 110);
  const stats =
    push.additions + push.deletions > 0
      ? `(${push.filesChanged} files, +${push.additions}/-${push.deletions})`
      : `(${push.commitCount} commits across ${push.filesChanged} files)`;
  const isPersonal = account.accountType === 'personal';
  const draft = isPersonal
    ? `just shipped ${headline || `a new build on ${repo.projectName}`} ${stats}\n\nsmallest change that actually removed friction in ${repo.projectName}`
    : `Shipped ${headline || `a new update in ${repo.projectName}`} ${stats}.\n\nCleaner flow, fewer edge cases, live now.`;
  return sanitizeDraftText(draft).slice(0, 265);
}

export async function generateBuildInPublicPost(params: {
  repo: Pick<GitHubRepoRecord, 'fullName' | 'projectName' | 'projectUrl' | 'branch'>;
  push: GitHubPushSummary;
  account: SocialAccountRecord;
  store?: GrowthStore;
  steering?: RegenerationSteeringInput | null;
  geminiApiKey?: string;
  openRouterApiKey?: string;
  geminiJson?: typeof callGeminiJson;
}): Promise<{ text: string; selfReplyNote: string | null; auditStatus: string }> {
  const apiKey = params.geminiApiKey?.trim() ?? '';
  const openRouterKey = (params.openRouterApiKey ?? process.env.OPENROUTER_API_KEY ?? '').trim();

  if (apiKey || openRouterKey) {
    try {
      let gbrainMemoryBlock = '';
      if (params.store && process.env.GBRAIN_ENABLED !== '0') {
        const gq = await queryGbrainMemory(
          `${params.repo.projectName} ${params.push.commitMessages[0] ?? ''}`,
          { limit: 3 },
        ).catch(() => ({ ok: false, hits: [] }));
        if (gq.ok && gq.hits.length > 0) {
          gbrainMemoryBlock = formatGbrainMemoryPromptBlock(gq.hits);
        }
      }
      const prompt = buildGitHubPostPrompt({
        repo: params.repo,
        push: params.push,
        account: params.account,
        store: params.store,
        steering: params.steering,
        gbrainMemoryBlock,
      });
      const parsed = await callRoutedLlmJson<{ text?: string; selfReplyNote?: string }>({
        role: 'draft',
        prompt,
        geminiApiKey: apiKey,
        openRouterApiKey: openRouterKey || undefined,
        geminiJson: params.geminiJson,
      });
      const cleaned = sanitizeDraftText(parsed.text ?? '');
      if (cleaned.length >= 25) {
        const audit = auditXDraft(cleaned, 'standard');
        if (audit.status !== 'FAIL') {
          return {
            text: cleaned,
            selfReplyNote: parsed.selfReplyNote ? sanitizeDraftText(parsed.selfReplyNote) : null,
            auditStatus: audit.status,
          };
        }
      }
    } catch {
      // Fallback below
    }
  }

  const fallback = buildFallbackGitHubPost(params.repo, params.push, params.account);
  const audit = auditXDraft(fallback, 'standard');
  return {
    text: fallback,
    selfReplyNote: params.repo.projectUrl ? `Try it live: ${params.repo.projectUrl}` : null,
    auditStatus: audit.status,
  };
}

export async function processGitHubPush(params: {
  store: GrowthStore;
  repo: GitHubRepoRecord;
  push: GitHubPushSummary;
  forceGenerate?: boolean;
  getPostizClient?: () => PostizClient | null;
  getTelegramBot?: () => GrowthTelegramBot | null;
  getGeminiApiKey?: () => string;
  geminiJson?: typeof callGeminiJson;
}): Promise<{
  event: GitHubPushEventRecord;
  inserted: boolean;
  generated: boolean;
  telegramSent: boolean;
  postizDraftId: string | null;
}> {
  const evalRes = evaluateMajorPush(params.push, {
    minFilesChanged: params.repo.minFilesChanged,
    minLinesChanged: params.repo.minLinesChanged,
    minCommits: params.repo.minCommits,
  });
  const isMajor = params.forceGenerate ? true : evalRes.isMajor;

  const account =
    params.store.getAccountByHandle(params.repo.accountHandle) ??
    params.store.listAccounts()[0]!;

  // Insert first for deduplication
  const { record, inserted } = params.store.upsertGitHubPushEvent({
    repoId: params.repo.id,
    repoFullName: params.repo.fullName,
    branch: params.push.branch,
    headSha: params.push.headSha,
    compareUrl: params.push.compareUrl,
    commitCount: params.push.commitCount,
    filesChanged: params.push.filesChanged,
    additions: params.push.additions,
    deletions: params.push.deletions,
    commitMessages: params.push.commitMessages,
    changedFiles: params.push.changedFiles,
    isMajor,
    majorReason: evalRes.reason,
    accountHandle: account.handle,
    status: isMajor ? 'draft_ready' : 'ignored',
  });

  // Update repo cursor SHA
  params.store.upsertGitHubRepo({
    owner: params.repo.owner,
    repo: params.repo.repo,
    lastCommitSha: params.push.headSha,
    lastCheckedAt: new Date().toISOString(),
  });

  if (!inserted && !params.forceGenerate) {
    return { event: record, inserted: false, generated: false, telegramSent: false, postizDraftId: record.postizPostId };
  }

  if (!isMajor) {
    return { event: record, inserted, generated: false, telegramSent: false, postizDraftId: null };
  }

  const draft = await generateBuildInPublicPost({
    repo: params.repo,
    push: params.push,
    account,
    store: params.store,
    geminiApiKey: params.getGeminiApiKey?.() ?? '',
    geminiJson: params.geminiJson,
  });

  // Optional campaign post creation
  let campaignPostId: string | null = record.campaignPostId;
  if (params.repo.campaignId && !campaignPostId) {
    try {
      const added = addCampaignPost(params.store, {
        campaignId: params.repo.campaignId,
        handle: account.handle,
        title: `Ship: ${params.repo.projectName} (${params.push.headSha.slice(0, 7)})`,
        content: draft.text,
        contentPillar: 'founder_update',
        status: 'draft',
      });
      campaignPostId = added.post.id;
    } catch {
      // Campaign might have been deleted; non-fatal
    }
  }

  // Optional auto-push to Postiz as DRAFT (never auto-published!)
  let postizDraftId: string | null = record.postizPostId;
  if (params.repo.autoPushPostizDraft && !postizDraftId && account.connectedIntegrationId) {
    const postiz = params.getPostizClient?.();
    if (postiz) {
      try {
        const created = await postiz.createXPost({
          integrationId: account.connectedIntegrationId,
          content: draft.text,
          type: 'draft',
          dateIso: new Date(Date.now() + 3_600_000).toISOString(),
        });
        postizDraftId = created.postId || 'draft';
      } catch {
        // Non-fatal; user can still push from Dashboard
      }
    }
  }

  const updated = params.store.updateGitHubPushEvent(record.id, {
    generatedPostText: draft.text,
    campaignPostId,
    postizPostId: postizDraftId,
    status: 'draft_ready',
    isMajor: true,
    majorReason: evalRes.reason,
  })!;

  // Send Telegram notification (human-in-the-loop)
  let telegramSent = false;
  const bot = params.getTelegramBot?.();
  if (bot && !params.store.isNotificationsPaused()) {
    try {
      const statsStr =
        params.push.additions + params.push.deletions > 0
          ? `+${params.push.additions}/-${params.push.deletions} across ${params.push.filesChanged} files`
          : `${params.push.commitCount} commit(s), ${params.push.filesChanged} files`;
      const msg = [
        `🚀 <b>MAJOR GITHUB PUSH — ${escapeHtml(params.repo.projectName)}</b>`,
        `Repo: <code>${escapeHtml(params.repo.fullName)}</code> (${escapeHtml(params.push.branch)}) · ${escapeHtml(statsStr)}`,
        `Target account: <b>@${escapeHtml(account.handle)}</b>`,
        `Why major: ${escapeHtml(evalRes.reason)}`,
        '',
        '<b>Generated Build-in-Public Draft:</b>',
        `<pre>${escapeHtml(draft.text)}</pre>`,
        ...(draft.selfReplyNote ? [`<i>+15m self-reply idea:</i> ${escapeHtml(draft.selfReplyNote)}`] : []),
        ...(postizDraftId ? [`✅ Saved as Postiz draft (<code>${escapeHtml(postizDraftId)}</code>)`] : []),
        ...(params.push.compareUrl ? [`<a href="${escapeHtml(params.push.compareUrl)}">View GitHub Diff ↗</a>`] : []),
      ].join('\n');
      await bot.sendMessage(msg);
      telegramSent = true;
    } catch {
      telegramSent = false;
    }
  }

  return {
    event: updated,
    inserted,
    generated: true,
    telegramSent,
    postizDraftId,
  };
}

/**
 * Parses standard GitHub `push` or `release` webhook JSON payloads into a GitHubPushSummary.
 */
export function parseGitHubWebhookPayload(
  eventType: string,
  payload: Record<string, unknown>,
): GitHubPushSummary | null {
  const repoObj = payload.repository as Record<string, unknown> | undefined;
  const fullName = String(repoObj?.full_name ?? '').trim();
  if (!fullName) return null;

  if (eventType === 'release') {
    const action = String(payload.action ?? '');
    if (action !== 'published') return null;
    const rel = payload.release as Record<string, unknown> | undefined;
    const tag = String(rel?.tag_name ?? '').trim();
    const name = String(rel?.name ?? tag).trim();
    const body = String(rel?.body ?? '').trim();
    const sha = String(rel?.target_commitish ?? tag ?? `release-${Date.now()}`);
    return {
      repoFullName: fullName,
      branch: String(rel?.target_commitish ?? 'main'),
      headSha: sha,
      compareUrl: rel?.html_url ? String(rel.html_url) : null,
      commitCount: 1,
      filesChanged: 5,
      additions: 100,
      deletions: 0,
      commitMessages: [`release: ${name || tag}`],
      changedFiles: [],
      isRelease: true,
      releaseTag: tag || null,
      releaseName: name || null,
      releaseBody: body || null,
    };
  }

  if (eventType !== 'push') return null;
  if (payload.deleted === true) return null;

  const ref = String(payload.ref ?? '');
  if (!ref.startsWith('refs/heads/')) return null;
  const branch = ref.slice('refs/heads/'.length);
  const headSha = String(payload.after ?? '').trim();
  if (!headSha || /^0+$/.test(headSha)) return null;

  const commits = Array.isArray(payload.commits) ? (payload.commits as Array<Record<string, unknown>>) : [];
  const fileSet = new Set<string>();
  const messages: string[] = [];
  for (const c of commits) {
    if (typeof c.message === 'string' && c.message.trim()) {
      messages.push(c.message.trim());
    }
    for (const key of ['added', 'modified', 'removed'] as const) {
      const arr = c[key];
      if (Array.isArray(arr)) {
        for (const f of arr) {
          if (typeof f === 'string' && f.trim()) fileSet.add(f.trim());
        }
      }
    }
  }
  const headCommit = payload.head_commit as Record<string, unknown> | undefined;
  if (messages.length === 0 && typeof headCommit?.message === 'string') {
    messages.push(headCommit.message.trim());
  }

  return {
    repoFullName: fullName,
    branch,
    headSha,
    compareUrl: payload.compare ? String(payload.compare) : null,
    commitCount: Math.max(1, commits.length),
    filesChanged: fileSet.size,
    additions: 0, // GitHub push webhook omits line counts; enriched via API if token/public repo available
    deletions: 0,
    commitMessages: messages,
    changedFiles: [...fileSet],
  };
}

/**
 * Fetches exact additions/deletions/files via GitHub REST API for a repo's latest push or compare range.
 */
export async function pollGitHubRepoCommits(params: {
  store: GrowthStore;
  repo: GitHubRepoRecord;
  githubToken?: string;
  fetchImpl?: typeof fetch;
  getPostizClient?: () => PostizClient | null;
  getTelegramBot?: () => GrowthTelegramBot | null;
  getGeminiApiKey?: () => string;
  geminiJson?: typeof callGeminiJson;
}): Promise<{
  repo: string;
  checked: boolean;
  newPushFound: boolean;
  event: GitHubPushEventRecord | null;
  generated: boolean;
  error?: string;
}> {
  const fetchFn = params.fetchImpl ?? fetch;
  const token = (params.githubToken ?? resolveGitHubToken(params.store)).trim();
  const headers: Record<string, string> = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'setova-x-growth-mcp/2.0',
  };
  if (token) headers.Authorization = `Bearer ${token}`;

  const baseApi = `https://api.github.com/repos/${encodeURIComponent(params.repo.owner)}/${encodeURIComponent(params.repo.repo)}`;
  const commitsRes = await fetchFn(
    `${baseApi}/commits?sha=${encodeURIComponent(params.repo.branch)}&per_page=8`,
    { headers, signal: AbortSignal.timeout(15_000) },
  );
  if (!commitsRes.ok) {
    const errText = await commitsRes.text().catch(() => '');
    throw new Error(`GitHub API ${commitsRes.status} for ${params.repo.fullName}: ${errText.slice(0, 180)}`);
  }

  const commits = (await commitsRes.json()) as Array<{
    sha?: string;
    html_url?: string;
    commit?: { message?: string };
  }>;
  const head = commits[0];
  if (!head?.sha) {
    return { repo: params.repo.fullName, checked: true, newPushFound: false, event: null, generated: false };
  }

  // Already processed this exact HEAD sha
  if (params.repo.lastCommitSha && params.repo.lastCommitSha === head.sha) {
    params.store.upsertGitHubRepo({
      owner: params.repo.owner,
      repo: params.repo.repo,
      lastCheckedAt: new Date().toISOString(),
    });
    return { repo: params.repo.fullName, checked: true, newPushFound: false, event: null, generated: false };
  }

  let additions = 0;
  let deletions = 0;
  let changedFiles: string[] = [];
  let commitMessages: string[] = [];
  let commitCount = 1;
  let compareUrl: string | null = head.html_url ?? null;

  if (params.repo.lastCommitSha) {
    // Compare last seen SHA -> new HEAD SHA to bundle multi-commit pushes accurately!
    const cmpRes = await fetchFn(
      `${baseApi}/compare/${encodeURIComponent(params.repo.lastCommitSha)}...${encodeURIComponent(head.sha)}`,
      { headers, signal: AbortSignal.timeout(15_000) },
    );
    if (cmpRes.ok) {
      const cmp = (await cmpRes.json()) as {
        html_url?: string;
        commits?: Array<{ commit?: { message?: string } }>;
        files?: Array<{ filename?: string; additions?: number; deletions?: number }>;
      };
      compareUrl = cmp.html_url ?? compareUrl;
      commitMessages = (cmp.commits ?? [])
        .map((c) => c.commit?.message?.trim() ?? '')
        .filter(Boolean);
      commitCount = Math.max(1, commitMessages.length);
      for (const f of cmp.files ?? []) {
        if (f.filename) changedFiles.push(f.filename);
        additions += Number(f.additions) || 0;
        deletions += Number(f.deletions) || 0;
      }
    }
  }

  if (changedFiles.length === 0) {
    // Single HEAD commit detail (used on first scan or if force-push broke compare range)
    const detailRes = await fetchFn(`${baseApi}/commits/${encodeURIComponent(head.sha)}`, {
      headers,
      signal: AbortSignal.timeout(15_000),
    });
    if (detailRes.ok) {
      const detail = (await detailRes.json()) as {
        html_url?: string;
        commit?: { message?: string };
        stats?: { additions?: number; deletions?: number };
        files?: Array<{ filename?: string }>;
      };
      compareUrl = detail.html_url ?? compareUrl;
      if (commitMessages.length === 0 && detail.commit?.message) {
        commitMessages = [detail.commit.message.trim()];
      }
      additions = Number(detail.stats?.additions) || 0;
      deletions = Number(detail.stats?.deletions) || 0;
      changedFiles = (detail.files ?? []).map((f) => f.filename ?? '').filter(Boolean);
    }
  }

  if (commitMessages.length === 0 && head.commit?.message) {
    commitMessages = [head.commit.message.trim()];
  }

  const processed = await processGitHubPush({
    store: params.store,
    repo: params.repo,
    push: {
      repoFullName: params.repo.fullName,
      branch: params.repo.branch,
      headSha: head.sha,
      compareUrl,
      commitCount,
      filesChanged: changedFiles.length,
      additions,
      deletions,
      commitMessages,
      changedFiles,
    },
    getPostizClient: params.getPostizClient,
    getTelegramBot: params.getTelegramBot,
    getGeminiApiKey: params.getGeminiApiKey,
    geminiJson: params.geminiJson,
  });

  return {
    repo: params.repo.fullName,
    checked: true,
    newPushFound: processed.inserted,
    event: processed.event,
    generated: processed.generated,
  };
}

export async function pollAllGitHubRepos(params: {
  store: GrowthStore;
  repoId?: string;
  fetchImpl?: typeof fetch;
  getPostizClient?: () => PostizClient | null;
  getTelegramBot?: () => GrowthTelegramBot | null;
  getGeminiApiKey?: () => string;
  geminiJson?: typeof callGeminiJson;
}): Promise<{
  checkedRepos: number;
  newPushes: number;
  generatedPosts: number;
  results: Array<{ repo: string; newPushFound: boolean; generated: boolean; error?: string }>;
}> {
  const repos = params.repoId
    ? [params.store.getGitHubRepoById(params.repoId)].filter((r): r is GitHubRepoRecord => Boolean(r))
    : params.store.listGitHubRepos(true);

  const results: Array<{ repo: string; newPushFound: boolean; generated: boolean; error?: string }> = [];
  let newPushes = 0;
  let generatedPosts = 0;

  for (const repo of repos) {
    try {
      const r = await pollGitHubRepoCommits({
        store: params.store,
        repo,
        fetchImpl: params.fetchImpl,
        getPostizClient: params.getPostizClient,
        getTelegramBot: params.getTelegramBot,
        getGeminiApiKey: params.getGeminiApiKey,
        geminiJson: params.geminiJson,
      });
      if (r.newPushFound) newPushes += 1;
      if (r.generated) generatedPosts += 1;
      results.push({ repo: r.repo, newPushFound: r.newPushFound, generated: r.generated });
    } catch (err) {
      results.push({
        repo: repo.fullName,
        newPushFound: false,
        generated: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  return { checkedRepos: repos.length, newPushes, generatedPosts, results };
}
