import fs from 'node:fs/promises';
import path from 'node:path';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { cleanXHandle, isValidXHandle } from '../apify.js';
import type { callGeminiJson } from '../draft.js';
import { buildAnalyticsReport } from '../system/analytics.js';
import {
  addCampaignPost,
  createCustomCampaign,
  createThirtyDayCampaign,
  scheduleApprovedPostsInPostiz,
  syncPostizIntegrations,
  updateAndAuditCampaignPost,
} from '../system/campaign.js';
import type {
  CampaignPostStatus,
  ContentPillar,
  ConversationStatus,
  GrowthStore,
  WarmthTier,
} from '../system/db.js';
import {
  approveAndQueueDispatch,
  isAutoDispatchEnabled,
  processDueDispatches,
} from '../system/dispatcher.js';
import {
  fetchBookmarksOrHomeViaBrowser,
  getBrowserReplySafetyStatus,
  publishPostViaBrowser,
  publishThreadViaBrowser,
  quotePostViaBrowser,
  replyPostViaBrowser,
  verifyEngagementViaBrowser,
} from '../system/browser-harvester.js';
import {
  fetchAccountsFeed,
  fetchPostDetailWithReplies,
  fetchTickerPulse,
} from '../system/x-tools-api.js';
import {
  discoverOutboundOpportunities,
  generateThreeReplyOptions,
  scanInboundInteractions,
} from '../system/engagement.js';
import {
  generateBuildInPublicPost,
  parseGitHubRepoInput,
  pollAllGitHubRepos,
} from '../system/github.js';
import {
  applyWatchlistOptimization,
  buildClosedLoopOptimizationReport,
  collectPublishedMetricsTick,
  formatOptimizationTelegramHtml,
  recordFeedbackOutcome,
} from '../system/optimizer.js';
import {
  generatePlaybookPostOptions,
  syncPlaybookWatchlistToAccounts,
} from '../system/playbooks.js';
import {
  buildSemanticVoiceCloningRagBlock,
  buildVoiceCloningRagBlock,
  buildVoiceProfileSummary,
  findRelevantHistoricalPosts,
  ingestAccountCorpus,
  ingestAccountCorpusFromBrowser,
  normalizeInspirationMix,
  resolveVoiceStyleSettings,
} from '../system/corpus.js';
import { syncWorkspaceVectorsFromSqlite, type PgVectorStore } from '../system/vectors.js';
import { embedTextsWithVertex, resolveVertexConfig } from '../system/vertex.js';
import {
  buildAutonomyReadinessReport,
  hasRegenerationSteering,
  VALID_SKIP_REASON_CODES,
} from '../system/learning.js';
import type { SkipReasonCode } from '../system/db.js';
import {
  syncWatchlistFromEngagements,
  syncWatchlistFromLikes,
} from '../system/watchlist-sync.js';
import { sniffMediaType, type PostizClient } from '../system/postiz.js';
import type { XDataProvider } from '../system/provider.js';
import type { GrowthSchedulerHandle, WorkflowJobName } from '../system/scheduler.js';
import {
  buildWeeklySelfTuningDigest,
  sendWeeklySelfTuningDigest,
} from '../system/digest.js';
import {
  getGbrainStatus,
  queryGbrainMemory,
  syncStoreToGbrain,
  upsertGbrainDoc,
} from '../system/gbrain.js';
import {
  classifyProfileLinkRelationship,
  fetchWebsiteData,
} from '../system/context-reader.js';
import {
  enrichAuthorProfileViaBrowser,
  fetchThreadPeerRepliesViaBrowser,
  getBrowserLikeSafetyStatus,
  likePostViaBrowser,
} from '../system/browser-harvester.js';
import type { GrowthTelegramBot } from '../system/telegram-bot.js';
import { analyzeAccountFromTweets } from './profile.js';

export interface SocialSystemToolDeps {
  store: GrowthStore;
  vectorStore?: PgVectorStore | null;
  provider: XDataProvider;
  getPostizClient: () => PostizClient | null;
  getTelegramBot: () => GrowthTelegramBot | null;
  getScheduler?: () => GrowthSchedulerHandle | null;
  getGeminiApiKey: () => string;
  geminiJson?: typeof callGeminiJson;
  now: () => Date;
}

function ok(markdown: string, data: Record<string, unknown>) {
  return {
    content: [{ type: 'text' as const, text: markdown }],
    structuredContent: data,
  };
}

function resolveMcpSourceTag(server: McpServer, clientModel?: string): string {
  const rawClient = (
    clientModel?.trim() ||
    (typeof server.server?.getClientVersion === 'function'
      ? server.server.getClientVersion()?.name?.trim()
      : '') ||
    ''
  )
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  return rawClient ? `mcp:${rawClient}` : 'mcp';
}

function fail(message: string) {
  return {
    isError: true as const,
    content: [{ type: 'text' as const, text: `Error: ${message}` }],
  };
}

const PILLAR_ENUM = z.enum([
  'defi_education',
  'product_demo',
  'opinion_contrarian',
  'market_commentary',
  'founder_update',
  'christmas',
]);

const POST_STATUS_ENUM = z.enum([
  'idea',
  'draft',
  'needs_review',
  'approved',
  'scheduled',
  'published',
  'failed',
  'archived',
]);

const CONV_STATUS_ENUM = z.enum([
  'new',
  'saved',
  'copied',
  'published',
  'skipped',
  'remind_later',
]);

export function registerSocialSystemTools(server: McpServer, deps: SocialSystemToolDeps): void {
  // =========================================================================
  // 1. Account Profiles (Separate @samywalters personal & @setova_xyz brand)
  // =========================================================================
  server.registerTool(
    'x_profile_list',
    {
      title: 'List Persistent X Account Voice Profiles',
      description:
        'Returns all persistent X account profiles (@samywalters personal and @setova_xyz brand) with their separate voice rules, preferred/avoided topics, product knowledge, watchlists, and Postiz integration IDs.',
      inputSchema: {
        handle: z.string().optional().describe('Optional single handle filter (e.g. "@samywalters")'),
      },
    },
    async ({ handle }) => {
      try {
        const accounts = handle?.trim()
          ? [deps.store.getAccountByHandle(handle)].filter((a): a is NonNullable<typeof a> => Boolean(a))
          : deps.store.listAccounts();

        const md = accounts
          .map((a) =>
            [
              `### @${a.handle} (${a.accountType.toUpperCase()})`,
              `- **Role:** ${a.voiceProfile.role}`,
              `- **Tone:** ${a.voiceProfile.tone.join(', ')}`,
              `- **Preferred topics:** ${a.voiceProfile.preferredTopics.join(', ')}`,
              `- **Avoid:** ${a.voiceProfile.topicsToAvoid.join(', ')}`,
              `- **Watchlist (${a.watchlist.length}):** ${a.watchlist.map((w) => `@${w}`).join(', ')}`,
              `- **Postiz Integration ID:** ${a.connectedIntegrationId ?? '(not linked yet)'}`,
            ].join('\n'),
          )
          .join('\n\n');

        return ok(md || 'No matching account profile found.', { accounts });
      } catch (err) {
        return fail(err instanceof Error ? err.message : String(err));
      }
    },
  );

  server.registerTool(
    'x_profile_upsert',
    {
      title: 'Update or Refresh Persistent Account Voice Profile',
      description:
        'Creates or updates a persistent X account profile (separate personal vs brand voice rules, watchlist, Postiz integration ID). Set refresh_from_x=true to fetch 15 recent posts and update its analyzed fingerprint and historical winners.',
      inputSchema: {
        handle: z.string().min(1),
        account_type: z.enum(['personal', 'brand']).optional(),
        display_name: z.string().optional(),
        preferred_topics: z.array(z.string()).optional(),
        topics_to_avoid: z.array(z.string()).optional(),
        tone: z.array(z.string()).optional(),
        watchlist: z.array(z.string()).max(30).optional(),
        connected_integration_id: z.string().nullable().optional(),
        refresh_from_x: z.boolean().optional().describe('Fetch 15 latest X posts to refresh analyzed voice fingerprint and historical winners'),
      },
    },
    async (args) => {
      try {
        const clean = cleanXHandle(args.handle);
        if (!isValidXHandle(clean)) {
          return fail(`Invalid X handle "${args.handle}".`);
        }

        let refreshedSummary: string | null = null;
        let voicePatch: Record<string, unknown> = {
          ...(args.preferred_topics ? { preferredTopics: args.preferred_topics } : {}),
          ...(args.topics_to_avoid ? { topicsToAvoid: args.topics_to_avoid } : {}),
          ...(args.tone ? { tone: args.tone } : {}),
        };

        if (args.refresh_from_x) {
          const tweets = await deps.provider.fetchUserRecentPosts(clean, 15, 90);
          const analyzed = analyzeAccountFromTweets(clean, tweets, deps.now());
          voicePatch = {
            ...voicePatch,
            analyzedFingerprint: analyzed.voiceFingerprint,
            lastAnalyzedAt: deps.now().toISOString(),
            historicalWinners: analyzed.topPerformingPosts.slice(0, 5).map((p) => ({
              url: p.url,
              text: p.text,
              phoenixScore: p.phoenixScore,
            })),
          };
          refreshedSummary = `Refreshed from ${analyzed.analyzedPostCount} recent original posts (${analyzed.voiceFingerprint.styleSummary}).`;
        }

        const updated = deps.store.upsertAccount({
          handle: clean,
          accountType: args.account_type,
          displayName: args.display_name,
          voiceProfile: voicePatch,
          watchlist: args.watchlist,
          connectedIntegrationId: args.connected_integration_id,
        });

        return ok(
          `Updated persistent profile for **@${updated.handle}** (${updated.accountType}).${refreshedSummary ? `\n${refreshedSummary}` : ''}`,
          { account: updated },
        );
      } catch (err) {
        return fail(err instanceof Error ? err.message : String(err));
      }
    },
  );

  // =========================================================================
  // 2. 30-Day Content Calendar & Postiz Sync
  // =========================================================================
  server.registerTool(
    'x_campaign_create',
    {
      title: 'Create Social Content Campaign (Multi-Project)',
      description:
        'Creates a new campaign for Setova or ANY side project (e.g., BaseTree / basetree.app). Supports mode="custom_blank" (empty campaign ready for custom posts), mode="project_launch_7day" (7-day launch blueprint for any project), or mode="setova_30day" (default 30-day Setova calendar). You can run unlimited campaigns in parallel.',
      inputSchema: {
        mode: z
          .enum(['setova_30day', 'project_launch_7day', 'custom_blank'])
          .optional()
          .describe('Default: setova_30day (use project_launch_7day or custom_blank for other projects like BaseTree)'),
        name: z.string().optional(),
        project_name: z.string().optional().describe('Project name, e.g. "BaseTree" or "Setova"'),
        project_url: z.string().optional().describe('Project URL, e.g. "https://basetree.app"'),
        description: z.string().optional().describe('Short campaign goal / positioning notes'),
        start_date: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/)
          .optional()
          .describe('Campaign start date YYYY-MM-DD (default today UTC)'),
        duration_days: z.number().int().min(1).max(90).optional(),
        personal_handle: z.string().optional().describe('Default: samywalters'),
        brand_handle: z.string().optional().describe('Default: setova_xyz'),
        default_publish_hour_utc: z.number().int().min(0).max(23).optional().describe('Default 14 (14:00 UTC / 17:30 IRST)'),
      },
    },
    async (args) => {
      try {
        const mode = args.mode ?? (args.project_name && args.project_name.toLowerCase() !== 'setova' ? 'project_launch_7day' : 'setova_30day');
        const { campaign, posts } =
          mode === 'setova_30day'
            ? createThirtyDayCampaign(deps.store, {
                name: args.name,
                startDate: args.start_date,
                personalHandle: args.personal_handle,
                brandHandle: args.brand_handle,
                defaultPublishHourUtc: args.default_publish_hour_utc,
              })
            : createCustomCampaign(deps.store, {
                name:
                  args.name?.trim() ||
                  `${args.project_name?.trim() || 'Custom'} Campaign (${args.start_date ?? new Date().toISOString().slice(0, 10)})`,
                projectName: args.project_name,
                projectUrl: args.project_url,
                description: args.description,
                startDate: args.start_date,
                durationDays: args.duration_days,
                handle: args.personal_handle ?? 'samywalters',
                seedLaunchBlueprint: mode === 'project_launch_7day',
                defaultPublishHourUtc: args.default_publish_hour_utc,
              });

        const personalCount = posts.filter((p) => p.accountType === 'personal').length;
        const brandCount = posts.filter((p) => p.accountType === 'brand').length;
        const xmas = posts.find((p) => p.contentPillar === 'christmas');

        const md = [
          `## Created Campaign: ${campaign.name} (\`${campaign.id}\`)`,
          ...(campaign.projectName ? [`- **Project:** ${campaign.projectName}${campaign.projectUrl ? ` (${campaign.projectUrl})` : ''}`] : []),
          `- **Mode:** ${mode} · **Window:** ${campaign.startDate} → ${campaign.endDate} (**${posts.length} posts**)`,
          ...(posts.length > 0
            ? [
                `- **Account split:** Personal ${personalCount} (${Math.round((personalCount / posts.length) * 100)}%) · Brand ${brandCount} (${Math.round((brandCount / posts.length) * 100)}%)`,
              ]
            : ['- Blank campaign created — add posts anytime via `x_campaign_add_post` or the Dashboard Campaigns tab.']),
          ...(xmas ? [`- **Christmas post:** Day ${xmas.dayNumber} (${xmas.scheduledAt?.slice(0, 10) ?? 'flexible'}) on ${xmas.accountHandle}`] : []),
          ...(posts.length > 0
            ? [
                '',
                '### Posts Preview',
                ...posts.slice(0, 10).map(
                  (p) =>
                    `- **Day ${p.dayNumber}** [${p.accountHandle} · ${p.contentPillar}${p.hookCode ? ` · ${p.hookCode}` : ''}${p.flexibleTiming ? ' · FLEXIBLE' : ''}]: ${p.title} (\`${p.id}\`)`,
                ),
              ]
            : []),
        ].join('\n');

        return ok(md, { campaign, postCount: posts.length, personalCount, brandCount, posts });
      } catch (err) {
        return fail(err instanceof Error ? err.message : String(err));
      }
    },
  );

  server.registerTool(
    'x_campaign_list',
    {
      title: 'List Campaigns & 30-Day Calendar Posts',
      description: 'Lists stored campaigns and filters 30-day campaign posts by campaign_id, account handle, status, or content pillar.',
      inputSchema: {
        campaign_id: z.string().optional(),
        handle: z.string().optional(),
        status: POST_STATUS_ENUM.optional(),
        pillar: PILLAR_ENUM.optional(),
      },
    },
    async (args) => {
      try {
        const campaigns = deps.store.listCampaigns();
        const campaignId = args.campaign_id ?? campaigns[0]?.id;
        const posts = campaignId
          ? deps.store.listCampaignPosts({
              campaignId,
              handle: args.handle,
              status: args.status as CampaignPostStatus | undefined,
              pillar: args.pillar as ContentPillar | undefined,
            })
          : [];

        const md = [
          `## Campaigns (${campaigns.length})`,
          ...campaigns.slice(0, 5).map((c) => `- **${c.name}** (\`${c.id}\`) · ${c.startDate} → ${c.endDate} · \`${c.status}\``),
          '',
          `### Matching Posts (${posts.length})`,
          ...posts.map(
            (p) =>
              `- **Day ${p.dayNumber}** \`${p.id}\` [${p.accountHandle} · \`${p.status}\`${p.auditStatus ? ` · audit:${p.auditStatus}` : ''}${p.postizPostId ? ` · postiz:${p.postizPostId}` : ''}] **${p.title}** (${p.scheduledAt?.slice(0, 16) ?? 'flexible'})`,
          ),
        ].join('\n');

        return ok(md, { campaigns, activeCampaignId: campaignId ?? null, posts });
      } catch (err) {
        return fail(err instanceof Error ? err.message : String(err));
      }
    },
  );

  server.registerTool(
    'x_campaign_add_post',
    {
      title: 'Add a New Post Directly to an Existing Campaign',
      description:
        'Adds an entirely new post directly into an existing campaign (defaults to the most recent campaign if campaign_id is omitted) for @samywalters or @setova_xyz, automatically audits the draft with x_audit_draft, and supports optional scheduled_at and uploaded Postiz media_urls.',
      inputSchema: {
        campaign_id: z.string().optional().describe('Target campaign ID (defaults to the latest campaign)'),
        handle: z.string().min(1).describe('Account handle: samywalters or setova_xyz'),
        title: z.string().min(1).describe('Short descriptive title for the campaign calendar'),
        content: z.string().min(1).describe('Post copy (audited automatically via x_audit_draft)'),
        content_pillar: PILLAR_ENUM.optional().describe('Defaults to product_demo (brand) or opinion_contrarian (personal)'),
        day_number: z.number().int().min(1).max(365).optional().describe('Defaults to next day number in the campaign'),
        scheduled_at: z.string().nullable().optional().describe('ISO-8601 UTC timestamp (e.g. "2026-12-18T14:00:00.000Z")'),
        flexible_timing: z.boolean().optional(),
        media_urls: z.array(z.string()).max(4).optional().describe('Uploaded Postiz media URLs (from x_postiz_upload_media) or external image/video URLs'),
        hook_code: z.string().nullable().optional(),
        status: POST_STATUS_ENUM.optional().describe('Initial status (default: draft)'),
      },
    },
    async (args) => {
      try {
        const { campaign, post, audit } = addCampaignPost(deps.store, {
          campaignId: args.campaign_id,
          handle: args.handle,
          title: args.title,
          content: args.content,
          contentPillar: args.content_pillar as ContentPillar | undefined,
          dayNumber: args.day_number,
          scheduledAt: args.scheduled_at,
          flexibleTiming: args.flexible_timing,
          mediaUrls: args.media_urls,
          hookCode: args.hook_code,
          status: args.status as CampaignPostStatus | undefined,
        });

        const md = [
          `Added new post to **${campaign.name}** (\`${campaign.id}\`):`,
          `- **Post ID:** \`${post.id}\` · **Day ${post.dayNumber}** · ${post.accountHandle} · \`${post.contentPillar}\` · status \`${post.status}\``,
          `- **Scheduled:** ${post.scheduledAt ?? 'flexible'} · **Media attached:** ${post.mediaUrls.length}`,
          `- **Audit:** **${audit.status}** (${audit.charCount}/${audit.charLimit}c, hook ${audit.firstLineWordCount}w)`,
          ...(audit.blockers.length > 0 ? [`- **Blockers:** ${audit.blockers.join(' | ')}`] : []),
          ...(audit.warnings.length > 0 ? [`- **Warnings:** ${audit.warnings.join(' | ')}`] : []),
        ].join('\n');

        return ok(md, { campaign, post, audit });
      } catch (err) {
        return fail(err instanceof Error ? err.message : String(err));
      }
    },
  );

  server.registerTool(
    'x_campaign_update_post',
    {
      title: 'Edit, Audit, or Approve a Campaign Post',
      description:
        'Updates a campaign post\'s draft text, schedule time, media URLs, or lifecycle status (idea -> draft -> needs_review -> approved -> scheduled -> published | failed | archived). Automatically runs the deterministic x_audit_draft gate whenever content changes.',
      inputSchema: {
        post_id: z.string().min(1),
        title: z.string().optional(),
        content: z.string().optional(),
        status: POST_STATUS_ENUM.optional(),
        scheduled_at: z.string().nullable().optional().describe('ISO-8601 UTC timestamp (e.g. "2026-12-25T14:00:00.000Z")'),
        media_urls: z.array(z.string()).optional(),
        hook_code: z.string().nullable().optional(),
      },
    },
    async (args) => {
      try {
        const { post, audit } = updateAndAuditCampaignPost(deps.store, args.post_id, {
          title: args.title,
          content: args.content,
          status: args.status as CampaignPostStatus | undefined,
          scheduledAt: args.scheduled_at,
          mediaUrls: args.media_urls,
          hookCode: args.hook_code,
        });

        const md = [
          `Updated **Day ${post.dayNumber} (${post.accountHandle})** \`${post.id}\` → status \`${post.status}\``,
          ...(audit
            ? [
                `- **Audit:** **${audit.status}** (${audit.charCount}/${audit.charLimit}c, hook ${audit.firstLineWordCount}w)`,
                ...(audit.blockers.length > 0 ? [`- **Blockers:** ${audit.blockers.join(' | ')}`] : []),
                ...(audit.warnings.length > 0 ? [`- **Warnings:** ${audit.warnings.join(' | ')}`] : []),
              ]
            : []),
        ].join('\n');

        return ok(md, { post, audit });
      } catch (err) {
        return fail(err instanceof Error ? err.message : String(err));
      }
    },
  );

  server.registerTool(
    'x_postiz_sync_integrations',
    {
      title: 'Sync Connected Channels from Postiz Public API',
      description:
        'Queries unmodified Postiz `/public/v1/integrations` and automatically links connected X account integration IDs to @samywalters and @setova_xyz profiles.',
      inputSchema: {},
    },
    async () => {
      try {
        const postiz = deps.getPostizClient();
        if (!postiz) {
          return fail('POSTIZ_API_KEY is not configured. Copy your API key from Postiz Settings -> Public API into .env.local.');
        }
        const res = await syncPostizIntegrations(deps.store, postiz);
        const md = [
          `## Postiz Integrations Sync (${res.integrationsCount} total channels)`,
          `- **Matched:** ${res.matched.length > 0 ? res.matched.map((m) => `${m.handle} → \`${m.integrationId}\``).join(', ') : 'None'}`,
          ...(res.unmatched.length > 0
            ? [`- **Unmatched X channels:** ${res.unmatched.map((u) => `${u.name} (\`${u.id}\`)`).join(', ')}`]
            : []),
        ].join('\n');
        return ok(md, res as unknown as Record<string, unknown>);
      } catch (err) {
        return fail(err instanceof Error ? err.message : String(err));
      }
    },
  );

  server.registerTool(
    'x_postiz_upload_media',
    {
      title: 'Upload Image or Video Media to Postiz',
      description:
        'Uploads an image (PNG/JPG/WebP/GIF) or video (MP4/MOV) into Postiz via `/public/v1/upload-from-url` or multipart `/public/v1/upload`, stores its Postiz `{id, path}` for scheduling, and optionally attaches it directly to an existing campaign post.',
      inputSchema: {
        url: z.string().url().optional().describe('Public http(s) URL of an image or video for Postiz to fetch'),
        base64_data: z.string().optional().describe('Raw base64 file bytes (or data:...;base64,... URI) to upload directly'),
        local_file_path: z.string().optional().describe('Absolute path to a local file accessible to the MCP container'),
        filename: z.string().optional().describe('Filename with extension (e.g. "demo.png" or "clip.mp4") — recommended with base64_data'),
        mime_type: z.string().optional().describe('Optional MIME type (e.g. "image/png", "video/mp4")'),
        adjust: z.boolean().optional().describe('Ask Postiz to normalize/process the uploaded media'),
        attach_to_post_id: z.string().optional().describe('Optional campaign post ID to automatically attach this uploaded media to'),
      },
    },
    async (args) => {
      try {
        const postiz = deps.getPostizClient();
        if (!postiz) {
          return fail('POSTIZ_API_KEY is not configured. Copy your API key from Postiz Settings -> Public API into .env.local.');
        }

        const providedModes = [args.url, args.base64_data, args.local_file_path].filter(Boolean).length;
        if (providedModes !== 1) {
          return fail('Provide exactly one of: url, base64_data, or local_file_path.');
        }

        let uploaded;
        let sourceUrl: string | null = null;
        if (args.url) {
          sourceUrl = args.url;
          uploaded = await postiz.uploadMediaFromUrl(args.url, {
            adjust: args.adjust,
            filename: args.filename,
          });
        } else if (args.base64_data) {
          const dataUriMatch = args.base64_data.trim().match(/^data:([^;]+);base64,(.+)$/s);
          const headerMime = (dataUriMatch ? dataUriMatch[1] : args.mime_type) ?? '';
          const rawBase64 = dataUriMatch ? dataUriMatch[2]! : args.base64_data.trim();
          const buffer = Buffer.from(rawBase64, 'base64');
          if (buffer.length === 0) {
            return fail('base64_data decoded to 0 bytes.');
          }
          const sniffed = sniffMediaType(buffer, headerMime.toLowerCase());
          if (!sniffed) {
            return fail(
              `Unsupported media format (${headerMime || 'unknown'}). Postiz accepts PNG, JPG, JPEG, GIF, WebP, or MP4.`,
            );
          }
          const baseName = (args.filename?.trim() || 'upload').replace(/\.[^.]+$/, '');
          const filename = `${baseName}.${sniffed.ext}`;
          uploaded = await postiz.uploadMediaFromBuffer({
            buffer,
            filename,
            mimeType: sniffed.mime,
            adjust: args.adjust,
          });
        } else {
          const filePath = args.local_file_path!.trim();
          const buffer = await fs.readFile(filePath);
          const sniffed = sniffMediaType(buffer, (args.mime_type ?? '').toLowerCase());
          const rawName = args.filename?.trim() || path.basename(filePath);
          const filename = sniffed
            ? `${rawName.replace(/\.[^.]+$/, '')}.${sniffed.ext}`
            : rawName;
          uploaded = await postiz.uploadMediaFromBuffer({
            buffer,
            filename,
            mimeType: sniffed?.mime ?? args.mime_type,
            adjust: args.adjust,
          });
        }

        const asset = deps.store.upsertMediaAsset({
          id: uploaded.id,
          path: uploaded.path,
          name: uploaded.name,
          sourceUrl,
        });

        let attachedPost = null;
        if (args.attach_to_post_id) {
          const existing = deps.store.getCampaignPost(args.attach_to_post_id);
          if (!existing) {
            return fail(`Uploaded media (${asset.id}), but campaign post not found: ${args.attach_to_post_id}`);
          }
          const nextUrls = existing.mediaUrls.includes(asset.path)
            ? existing.mediaUrls
            : [...existing.mediaUrls, asset.path];
          attachedPost = deps.store.updateCampaignPost(existing.id, { mediaUrls: nextUrls });
        }

        const md = [
          `## Uploaded Media to Postiz`,
          `- **Media ID:** \`${asset.id}\``,
          `- **Name:** ${asset.name}`,
          `- **Path:** ${asset.path}`,
          ...(attachedPost
            ? [`- **Attached to campaign post:** \`${attachedPost.id}\` (Day ${attachedPost.dayNumber} · ${attachedPost.mediaUrls.length} media attached)`]
            : ['- Pass `path` inside `media_urls` on `x_campaign_add_post` or `x_campaign_update_post` (its Postiz `id` is cached automatically).']),
        ].join('\n');

        return ok(md, { media: asset, attachedPost });
      } catch (err) {
        return fail(err instanceof Error ? err.message : String(err));
      }
    },
  );

  server.registerTool(
    'x_campaign_schedule_postiz',
    {
      title: 'Push Approved Campaign Posts to Postiz Scheduler',
      description:
        'Sends approved campaign posts to unmodified Postiz via `/public/v1/posts` in either `draft` or `schedule` mode. Refuses any post that fails x_audit_draft or lacks a connected Postiz integrationId.',
      inputSchema: {
        campaign_id: z.string().optional(),
        post_ids: z.array(z.string()).optional(),
        mode: z.enum(['draft', 'schedule']).optional().describe('Default: draft (safest before final calendar check)'),
      },
    },
    async (args) => {
      try {
        const postiz = deps.getPostizClient();
        if (!postiz) {
          return fail('POSTIZ_API_KEY is not configured. Add POSTIZ_API_KEY in .env.local first.');
        }
        const res = await scheduleApprovedPostsInPostiz(deps.store, postiz, {
          campaignId: args.campaign_id,
          postIds: args.post_ids,
          mode: args.mode ?? 'draft',
        });

        const md = [
          `## Postiz Sync Result (mode: \`${args.mode ?? 'draft'}\`)`,
          `- **Pushed:** ${res.scheduled.length}`,
          `- **Skipped:** ${res.skipped.length}`,
          `- **Failed:** ${res.failed.length}`,
          ...res.scheduled.map((s) => `  - ✓ \`${s.postId}\` (${s.handle}) → Postiz \`${s.postizPostId}\` at ${s.date}`),
          ...res.skipped.map((s) => `  - ⏭ \`${s.postId}\`: ${s.reason}`),
          ...res.failed.map((f) => `  - ❌ \`${f.postId}\`: ${f.error}`),
        ].join('\n');

        return ok(md, res as unknown as Record<string, unknown>);
      } catch (err) {
        return fail(err instanceof Error ? err.message : String(err));
      }
    },
  );

  // =========================================================================
  // 3. Outbound 100-Post Reply Queue (Human-in-the-Loop, Never Auto-Replies)
  // =========================================================================
  server.registerTool(
    'x_outbound_discover',
    {
      title: 'Discover & Enqueue Ranked Outbound Reply Opportunities',
      description:
        'Discovers relevant DeFi/wallet/portfolio/AI conversations, scores candidates with configurable 5-signal weights (30% topic, 25% conversation, 20% freshness, 15% audience, 10% engagement), deduplicates by tweet ID, and adds them to the persistent 100-post outbound queue with 3 suggestions (Insightful, Opinionated, Conversational). Never auto-publishes.',
      inputSchema: {
        handle: z.string().optional().describe('Account replying (default: samywalters)'),
        topics: z.array(z.string()).max(10).optional(),
        target_add_count: z.number().int().min(1).max(35).optional().describe('How many new opportunities to enqueue this run (default 12)'),
        hours_back: z.number().int().min(6).max(168).optional().describe('Default 48 hours'),
        min_score: z.number().min(0).max(100).optional().describe('Minimum 0-100 score threshold (default 45)'),
        use_gemini: z
          .boolean()
          .optional()
          .describe('Use Gemini to write argument-specific 3-style replies with anti-generic rejection gate (defaults to true when GEMINI_API_KEY is configured)'),
        scan_thread_replies: z
          .boolean()
          .optional()
          .describe('Scan existing human peer replies via VM browser to match thread vibe without echoing (defaults to true when browser session exists)'),
        notify_telegram: z.boolean().optional().describe('Send top high-priority discoveries to Telegram if bot is configured'),
        client_model: z.string().optional().describe('Optional caller/client model label (e.g. "grok", "chatgpt", "claude") logged on generated replies'),
      },
    },
    async (args) => {
      try {
        const mcpSource = resolveMcpSourceTag(server, args.client_model);
        const res = await discoverOutboundOpportunities({
          store: deps.store,
          provider: deps.provider,
          accountHandle: args.handle ?? 'samywalters',
          topics: args.topics,
          targetAddCount: args.target_add_count,
          hoursBack: args.hours_back,
          minScore: args.min_score,
          useGemini: args.use_gemini ?? Boolean(deps.getGeminiApiKey()?.trim()),
          scanThreadReplies: args.scan_thread_replies,
          generatedSource: mcpSource,
          geminiApiKey: deps.getGeminiApiKey(),
          geminiJson: deps.geminiJson,
          now: deps.now(),
        });

        let telegramSent = 0;
        if (args.notify_telegram) {
          const bot = deps.getTelegramBot();
          if (bot) {
            for (const item of res.added.slice(0, 3)) {
              const r = await bot.sendConversationAlert(item, 'outbound_opportunity');
              if (r.sent) telegramSent += 1;
            }
          }
        }

        const md = [
          `## Outbound Discovery · ${res.account}`,
          `- **Scanned:** ${res.scannedCount} · **Added:** ${res.insertedCount} · **Duplicates skipped:** ${res.duplicateCount} · **Cooldown skipped:** ${res.cooldownSkippedCount} · **Bots skipped:** ${res.botSkippedCount} · **Low Grox (<2/3) dropped:** ${res.lowGroxSkippedCount} · **Total open queue:** ${res.queueTotalPending}/100${args.notify_telegram ? ` · **Telegram alerts sent:** ${telegramSent}` : ''}`,
          '',
          ...res.added.slice(0, 8).map(
            (c, i) => {
              const topGrox = c.suggestion?.alternativeSuggestions?.[0]?.groxScore;
              return `${i + 1}. **@${c.authorHandle}** (score **${c.relevanceScore}** · ${c.topic}${topGrox !== undefined ? ` · Grox **${topGrox}/3**` : ''}) \`${c.id}\`\n   > ${c.originalPostText.replace(/\s+/g, ' ').slice(0, 200)}\n   ${c.originalPostUrl}\n   *Primary suggestion:* \`${c.suggestion?.suggestedText ?? ''}\``;
            },
          ),
        ].join('\n');

        return ok(md, { ...res, telegramSent });
      } catch (err) {
        return fail(err instanceof Error ? err.message : String(err));
      }
    },
  );

  server.registerTool(
    'x_outbound_queue',
    {
      title: 'View, Update, or Regenerate Inbound/Outbound Reply Queue',
      description:
        'Lists queued outbound reply opportunities with their 3 suggestions, updates an item\'s status/edited text, OR regenerates replies for ANY inbound/outbound conversation_id using your live dynamic reply rules, Author Profile Intel, GBrain Social Knowledge Graph, Thread Peer Replies, and optional Regenerate Config presets + custom priority note.',
      inputSchema: {
        action: z.enum(['list', 'update', 'regenerate']).optional().describe('Default: list'),
        handle: z.string().optional(),
        status: CONV_STATUS_ENUM.optional(),
        limit: z.number().int().min(1).max(50).optional(),
        conversation_id: z.string().optional().describe('Required when action="update" or action="regenerate"'),
        new_status: CONV_STATUS_ENUM.optional().describe('Required when action="update"'),
        edited_suggestion: z.string().optional().describe('Optional edited reply text (audited automatically)'),
        remind_at: z.string().optional(),
        presets: z.array(z.string()).max(8).optional().describe('Optional Regenerate Config presets for action="regenerate"'),
        custom_note: z.string().optional().describe('Optional priority custom note for action="regenerate" (overrides lower rules & saved to learning)'),
        scan_thread: z.boolean().optional().describe('Optional: scan live thread peer replies via VM browser before regenerating'),
        client_model: z.string().optional().describe('Optional model/client name (e.g. "grok-3", "chatgpt", "claude") to log as the reply generator/source'),
      },
    },
    async (args) => {
      try {
        const mcpSource = resolveMcpSourceTag(server, args.client_model);
        if (args.action === 'regenerate') {
          if (!args.conversation_id) {
            return fail('conversation_id is required when action="regenerate".');
          }
          const conv = deps.store.getConversation(args.conversation_id);
          if (!conv) return fail(`Conversation not found: ${args.conversation_id}`);
          const account = deps.store.getAccountById(conv.socialAccountId);
          if (!account) return fail('Social account not found.');

          let person = deps.store.getPerson(conv.authorHandle);
          if (!person?.profileFetchedAt) {
            const enriched = await enrichAuthorProfileViaBrowser({
              store: deps.store,
              authorHandle: conv.authorHandle,
              sessionHandle: account.handle,
            }).catch(() => ({ ok: false, cached: false, person }));
            if (enriched.person) person = enriched.person;
          }

          let threadPeerReplies = deps.store.getThreadPeerReplies(conv.sourcePostId, 24);
          if (args.scan_thread) {
            const scan = await fetchThreadPeerRepliesViaBrowser({
              store: deps.store,
              postUrl: conv.originalPostUrl,
              postId: conv.sourcePostId,
              authorHandle: conv.authorHandle,
              focalPostText: conv.originalPostText,
              sessionHandle: account.handle,
              forceRescan: true,
            }).catch(() => ({ record: null }));
            if (scan.record) threadPeerReplies = scan.record;
          }

          const turns = deps.store.listConversationTurns({ conversationId: conv.id, limit: 10 });
          const steering = hasRegenerationSteering({ presets: args.presets, customNote: args.custom_note })
            ? { presets: args.presets ?? [], customNote: args.custom_note?.trim() || undefined }
            : null;

          const options = await generateThreeReplyOptions({
            tweet: {
              id: conv.sourcePostId,
              url: conv.originalPostUrl,
              text: conv.originalPostText,
              authorHandle: conv.authorHandle,
              authorName: conv.authorHandle,
              authorFollowers: conv.authorFollowers,
              likes: 0,
              reposts: 0,
              replies: 0,
              quotes: 0,
              bookmarks: 0,
              views: 0,
              createdAt: conv.discoveredAt,
              createdAtMs: Date.parse(conv.discoveredAt) || Date.now(),
              isReply: conv.conversationType === 'inbound_reply',
              isRetweet: false,
              isQuote: false,
              quotedText: null,
              quotedAuthor: null,
            },
            account,
            topic: conv.topic ?? 'Web3 & AI',
            parentPostText: conv.parentPostText,
            inboundCategory: conv.inboundCategory,
            threadHistory: turns,
            person,
            threadPeerReplies,
            store: deps.store,
            steering,
            generatedSource: mcpSource,
            geminiApiKey: deps.getGeminiApiKey(),
            geminiJson: deps.geminiJson,
          });

          const steerRecorded = steering
            ? deps.store.recordRegenerationSteer({
                socialAccountId: account.id,
                surface: 'reply',
                targetId: conv.id,
                presets: steering.presets,
                customNote: steering.customNote,
                targetSnippet: `@${conv.authorHandle}: ${conv.originalPostText}`,
              })
            : null;

          const sug = deps.store.upsertReplySuggestion({
            conversationId: conv.id,
            socialAccountId: account.id,
            suggestedText: options[0]?.text ?? '',
            alternativeSuggestions: options,
            generatedByModel: options[0]?.generatedByModel ?? null,
            generatedSource: mcpSource,
            status: 'pending',
          });

          const md = [
            `## Regenerated Replies for \`${conv.id}\` (@${conv.authorHandle} → @${account.handle})`,
            `- **Model / Source:** \`${sug.generatedByModel ?? 'unknown'}\` · \`${sug.generatedSource ?? mcpSource}\``,
            ...(steerRecorded ? [`- **Steered & saved to learning:** presets=[${steerRecorded.presets.join(', ')}]${steerRecorded.customNote ? ` · note="${steerRecorded.customNote}"` : ''}`] : []),
            ...options.map((o, i) => `${i + 1}. **${o.style}**${o.groxScore !== undefined ? ` (Grox ${o.groxScore}/3)` : ''} (${o.charCount}c): ${o.text}`),
          ].join('\n');

          return ok(md, { conversationId: conv.id, suggestion: sug, steerRecorded, person });
        }

        if (args.action === 'update') {
          if (!args.conversation_id || !args.new_status) {
            return fail('conversation_id and new_status are required when action="update".');
          }
          const updated = deps.store.updateConversationStatus(
            args.conversation_id,
            args.new_status as ConversationStatus,
            {
              editedSuggestionText: args.edited_suggestion,
              ...(args.edited_suggestion?.trim()
                ? {
                    generatedByModel: args.client_model?.trim() || mcpSource,
                    generatedSource: mcpSource,
                  }
                : {}),
              remindAt: args.remind_at ?? null,
            },
          );
          if (!updated) return fail(`Conversation not found: ${args.conversation_id}`);
          return ok(
            `Updated outbound conversation \`${updated.id}\` (@${updated.authorHandle}) → **${updated.status}**.`,
            { conversation: updated },
          );
        }

        deps.store.archiveExpiredOutboundConversations(24);
        const items = deps.store.listConversations({
          conversationType: 'outbound',
          handle: args.handle,
          status: args.status ? (args.status as ConversationStatus) : ['new', 'saved', 'remind_later'],
          excludeArchived: true,
          limit: args.limit ?? 15,
        });

        const md = [
          `## Outbound Reply Queue (${items.length} shown)`,
          ...items.map((c, i) => {
            const opts = c.suggestion?.alternativeSuggestions ?? [];
            return [
              `${i + 1}. **@${c.authorHandle}** → ${c.accountHandle} (score ${c.relevanceScore} · \`${c.status}\` · \`${c.id}\`)`,
              `   > ${c.originalPostText.replace(/\s+/g, ' ').slice(0, 200)} (${c.originalPostUrl})`,
              ...opts.map((o) => `   - **${o.style}**${o.groxScore !== undefined ? ` (Grox ${o.groxScore}/3)` : ''}**:** ${o.text} (${o.charCount}c)`),
            ].join('\n');
          }),
        ].join('\n\n');

        return ok(md, { count: items.length, items });
      } catch (err) {
        return fail(err instanceof Error ? err.message : String(err));
      }
    },
  );

  // =========================================================================
  // 4. Inbound Monitoring (Replies & Mentions on @samywalters & @setova_xyz)
  // =========================================================================
  server.registerTool(
    'x_inbound_scan',
    {
      title: 'Scan Inbound Replies & Mentions on Our Accounts',
      description:
        'Checkpointed scan for new replies and mentions of @samywalters and @setova_xyz. Deduplicates events, applies a strict 5-class relevance filter (direct_reply, meaningful_mention, tag_only, spam, unrelated_mention) + 8 intent categories, generates argument-specific reply suggestions ONLY for actionable direct replies and meaningful mentions (never auto-replies), and optionally alerts Telegram for high-priority interactions.',
      inputSchema: {
        handles: z.array(z.string()).max(5).optional().describe('Defaults to all configured accounts (@samywalters, @setova_xyz)'),
        lookback_hours: z.number().int().min(1).max(168).optional().describe('Override checkpoint cursor lookback in hours'),
        use_gemini: z.boolean().optional().describe('Defaults to true when GEMINI_API_KEY is configured'),
        notify_telegram: z.boolean().optional().describe('Send immediate Telegram approval cards (original post, author, link, suggested response) for high-priority actionable items'),
      },
    },
    async (args) => {
      try {
        const res = await scanInboundInteractions({
          store: deps.store,
          provider: deps.provider,
          handles: args.handles,
          lookbackHours: args.lookback_hours,
          useGemini: args.use_gemini ?? Boolean(deps.getGeminiApiKey()?.trim()),
          geminiApiKey: deps.getGeminiApiKey(),
          geminiJson: deps.geminiJson,
          now: deps.now(),
        });

        let telegramSent = 0;
        if (args.notify_telegram) {
          const bot = deps.getTelegramBot();
          if (bot) {
            for (const item of res.items.filter((i) => i.priority === 'high' && i.status !== 'skipped')) {
              const sent = await bot.sendConversationAlert(item, 'inbound_alert');
              if (sent.sent) telegramSent += 1;
            }
          }
        }

        const fc = res.filteredCounts;
        const md = [
          `## Inbound Scan (${res.scannedHandles.join(', ')})`,
          `- **Fetched:** ${res.fetchedCount} · **New:** ${res.newCount} (**Actionable:** ${res.actionableCount} · **Filtered out:** ${res.filteredOutCount}) · **High priority:** ${res.highPriorityCount} · **Duplicates skipped:** ${res.duplicateCount}${args.notify_telegram ? ` · **Telegram alerts sent:** ${telegramSent}` : ''}`,
          `- **Relevance breakdown:** direct_reply=${fc.direct_reply} · meaningful_mention=${fc.meaningful_mention} · tag_only=${fc.tag_only} · spam=${fc.spam} · unrelated_mention=${fc.unrelated_mention}`,
          '',
          ...res.items.map(
            (i) =>
              `- **[${(i.inboundRelevance ?? 'mention').toUpperCase()} · ${(i.inboundCategory ?? 'mention').toUpperCase()} · ${i.priority}]** @${i.authorHandle} → ${i.accountHandle} (\`${i.id}\` · \`${i.status}\`)\n  > ${i.originalPostText.replace(/\s+/g, ' ').slice(0, 220)} (${i.originalPostUrl})${i.suggestion ? `\n  *Suggested reply:* \`${i.suggestion.suggestedText}\`` : ''}`,
          ),
        ].join('\n');

        return ok(md, { ...res, telegramSent });
      } catch (err) {
        return fail(err instanceof Error ? err.message : String(err));
      }
    },
  );

  server.registerTool(
    'x_inbound_inbox',
    {
      title: 'View or Update Inbound Replies & Mentions Inbox',
      description: 'Lists pending inbound replies/mentions across @samywalters and @setova_xyz, or marks an item published/copied/saved/skipped.',
      inputSchema: {
        action: z.enum(['list', 'update']).optional(),
        handle: z.string().optional(),
        status: CONV_STATUS_ENUM.optional(),
        limit: z.number().int().min(1).max(50).optional(),
        conversation_id: z.string().optional(),
        new_status: CONV_STATUS_ENUM.optional(),
        edited_suggestion: z.string().optional(),
      },
    },
    async (args) => {
      try {
        if (args.action === 'update') {
          if (!args.conversation_id || !args.new_status) {
            return fail('conversation_id and new_status are required when action="update".');
          }
          const updated = deps.store.updateConversationStatus(
            args.conversation_id,
            args.new_status as ConversationStatus,
            { editedSuggestionText: args.edited_suggestion },
          );
          if (!updated) return fail(`Inbound item not found: ${args.conversation_id}`);
          return ok(`Updated inbound item \`${updated.id}\` → **${updated.status}**.`, { conversation: updated });
        }

        const items = deps.store.listConversations({
          conversationType: ['inbound_reply', 'inbound_mention'],
          handle: args.handle,
          status: args.status ? (args.status as ConversationStatus) : ['new', 'saved', 'remind_later'],
          limit: args.limit ?? 15,
        });

        const md = [
          `## Inbound Replies & Mentions Inbox (${items.length})`,
          ...(items.length > 0
            ? items.map(
                (i) =>
                  `- **[${(i.inboundRelevance ?? 'mention').toUpperCase()} · ${(i.inboundCategory ?? 'mention').toUpperCase()} · ${i.priority}]** @${i.authorHandle} → ${i.accountHandle} (\`${i.id}\` · \`${i.status}\`)\n  > ${i.originalPostText.replace(/\s+/g, ' ').slice(0, 220)} (${i.originalPostUrl})${i.suggestion ? `\n  *Suggested reply:* \`${i.suggestion.suggestedText}\`` : ''}`,
              )
            : ['Inbox zero — no pending inbound items.']),
        ].join('\n\n');

        return ok(md, { count: items.length, items });
      } catch (err) {
        return fail(err instanceof Error ? err.message : String(err));
      }
    },
  );

  // =========================================================================
  // 5. Analytics Dashboard & Telegram Control
  // =========================================================================
  server.registerTool(
    'x_analytics_dashboard',
    {
      title: 'Social Growth Analytics (Personal vs Brand Comparison)',
      description:
        'Returns separate performance analytics for @samywalters and @setova_xyz (campaign progress, manual replies sent, outbound approval/skip rate, inbound backlog, impressions, bookmarks, and Phoenix quality score). Optionally records a fresh metrics snapshot.',
      inputSchema: {
        record_snapshot: z
          .object({
            handle: z.string().min(1),
            post_id: z.string().min(1),
            impressions: z.number().int().min(0).optional(),
            likes: z.number().int().min(0).optional(),
            replies: z.number().int().min(0).optional(),
            reposts: z.number().int().min(0).optional(),
            quotes: z.number().int().min(0).optional(),
            bookmarks: z.number().int().min(0).optional(),
            profile_visits: z.number().int().min(0).optional(),
            followers_count: z.number().int().min(0).optional(),
          })
          .optional(),
      },
    },
    async (args) => {
      try {
        if (args.record_snapshot) {
          const snap = args.record_snapshot;
          const acct = deps.store.getAccountByHandle(snap.handle);
          if (!acct) return fail(`Account not found: ${snap.handle}`);
          deps.store.recordEngagementMetric({
            socialAccountId: acct.id,
            postId: snap.post_id,
            impressions: snap.impressions,
            likes: snap.likes,
            replies: snap.replies,
            reposts: snap.reposts,
            quotes: snap.quotes,
            bookmarks: snap.bookmarks,
            profileVisits: snap.profile_visits,
            followersCount: snap.followers_count,
          });
        }

        const report = buildAnalyticsReport(deps.store);
        const md = [
          `## Setova Social Growth Analytics`,
          `- **Totals:** ${report.totals.postsPublished} published · ${report.totals.postsScheduled} scheduled · ${report.totals.manualRepliesSent} manual replies · ${report.totals.outboundQueuePending} outbound open · ${report.totals.inboundPending} inbound open · Alerts: **${report.notificationsPaused ? 'PAUSED' : 'ACTIVE'}**`,
          '',
          ...report.accounts.map((a) =>
            [
              `### ${a.handle} (${a.accountType})`,
              `- **Campaign:** ${a.campaignPosts.published} published / ${a.campaignPosts.scheduled} scheduled / ${a.campaignPosts.approved} approved / ${a.campaignPosts.total} total`,
              `- **Outbound Queue:** ${a.outboundQueue.pending + a.outboundQueue.saved} open · ${a.outboundQueue.publishedManually} sent · ${a.outboundQueue.skipped} skipped (${a.outboundQueue.approvalRatePct}% approve)`,
              `- **Inbound:** ${a.inbound.pending} pending (${a.inbound.highPriorityPending} high priority) · ${a.inbound.repliedManually} replied`,
              `- **Quality Metrics:** Phoenix ${a.metrics.phoenixQualityScore} · ${a.metrics.bookmarks} bookmarks · ${a.metrics.replies} replies · ${a.metrics.impressions} impressions (${a.metrics.engagementRatePct}% eng)`,
            ].join('\n'),
          ),
        ].join('\n');

        return ok(md, report as unknown as Record<string, unknown>);
      } catch (err) {
        return fail(err instanceof Error ? err.message : String(err));
      }
    },
  );

  server.registerTool(
    'x_telegram_control',
    {
      title: 'Control Telegram Notifications or Send Approval Card',
      description:
        'Pauses/resumes Telegram notifications, or sends a specific conversation approval card or /today summary directly to your authorized Telegram bot.',
      inputSchema: {
        action: z.enum(['status', 'pause', 'resume', 'send_today', 'send_conversation']),
        conversation_id: z.string().optional().describe('Required when action="send_conversation"'),
      },
    },
    async (args) => {
      try {
        if (args.action === 'pause') {
          deps.store.setNotificationsPaused(true);
          return ok('Telegram notifications **paused**.', { paused: true });
        }
        if (args.action === 'resume') {
          deps.store.setNotificationsPaused(false);
          return ok('Telegram notifications **resumed**.', { paused: false });
        }
        if (args.action === 'status') {
          const paused = deps.store.isNotificationsPaused();
          return ok(`Telegram notifications are currently **${paused ? 'PAUSED' : 'ACTIVE'}**.`, {
            paused,
            botConfigured: Boolean(deps.getTelegramBot()),
          });
        }

        const bot = deps.getTelegramBot();
        if (!bot) {
          return fail(
            'Telegram bot is not configured (set AUTOPOST_TELEGRAM_BOT_TOKEN or TELEGRAM_BOT_TOKEN + PIMLICO_ALERT_TELEGRAM_CHAT_ID in .env.local).',
          );
        }

        if (args.action === 'send_today') {
          const summary = await bot.handleCommand('/today', process.env.AUTOPOST_TELEGRAM_CHAT_ID?.trim() || process.env.PIMLICO_ALERT_TELEGRAM_CHAT_ID?.trim() || '');
          const messageId = summary ? await bot.sendMessage(summary) : null;
          return ok(`Sent /today summary to Telegram (messageId=${messageId ?? 'none'}).`, { sent: true, messageId });
        }

        if (!args.conversation_id) {
          return fail('conversation_id is required for action="send_conversation".');
        }
        const conv = deps.store.getConversation(args.conversation_id);
        if (!conv) return fail(`Conversation not found: ${args.conversation_id}`);
        const nType = conv.conversationType === 'outbound' ? 'outbound_opportunity' : 'inbound_alert';
        const res = await bot.sendConversationAlert(conv, nType);
        return ok(
          res.sent
            ? `Sent approval card to Telegram (messageId=${res.messageId}).`
            : `Skipped Telegram alert: ${res.skippedReason}`,
          res as unknown as Record<string, unknown>,
        );
      } catch (err) {
        return fail(err instanceof Error ? err.message : String(err));
      }
    },
  );

  // =========================================================================
  // 6. Relationship CRM & Multi-Turn Thread Memory (Phase A)
  // =========================================================================
  const WARMTH_ENUM = z.enum(['stranger', 'engaged', 'warm', 'mutual', 'advocate', 'vip']);

  server.registerTool(
    'x_crm_list',
    {
      title: 'List Community Relationship CRM (Warmth, Mutuals, Cooldowns)',
      description:
        'Lists tracked X community members ordered by relationship warmth (vip > advocate > mutual > warm > engaged > stranger), reply-back rate, and recent activity. Use to prioritize mutual-follow conversations that earn Phoenix multipliers.',
      inputSchema: {
        warmth_tier: WARMTH_ENUM.optional().describe('Filter by warmth tier'),
        mutual_only: z.boolean().optional().describe('Only show mutual follows'),
        search: z.string().optional().describe('Filter by handle, display name, topic, or notes'),
        limit: z.number().int().min(1).max(100).optional(),
      },
    },
    async (args) => {
      try {
        const people = deps.store.listPeople({
          warmthTier: args.warmth_tier as WarmthTier | undefined,
          mutualOnly: args.mutual_only,
          search: args.search,
          limit: args.limit ?? 25,
        });
        const md = [
          `## Community Relationship CRM (${people.length})`,
          ...(people.length > 0
            ? people.map(
                (p) =>
                  `- **@${p.handle}** [\`${p.warmthTier}\`${p.isMutual ? ' · mutual' : ''}] (${p.followers.toLocaleString()} followers) · us:${p.ourRepliesCount} / them:${p.theirRepliesCount} (${Math.round(p.replyBackRate * 100)}% reply-back)${p.topics.length ? ` · topics: ${p.topics.slice(0, 3).join(', ')}` : ''}${p.notes ? `\n  *Note:* ${p.notes}` : ''}`,
              )
            : ['No CRM contacts recorded yet. Contacts are added automatically during outbound discovery, inbound scans, and published replies (or manually via `x_crm_upsert`).']),
        ].join('\n');
        return ok(md, { count: people.length, people });
      } catch (err) {
        return fail(err instanceof Error ? err.message : String(err));
      }
    },
  );

  server.registerTool(
    'x_crm_upsert',
    {
      title: 'Add or Update a Person in the Relationship CRM',
      description:
        'Marks an X account as mutual/VIP/advocate, attaches notes or shared topics, or clears an active 48h cooldown.',
      inputSchema: {
        handle: z.string().min(1).describe('X handle (e.g. "jessepollak" or "@jessepollak")'),
        display_name: z.string().optional(),
        followers: z.number().int().min(0).optional(),
        is_mutual: z.boolean().optional(),
        warmth_tier: WARMTH_ENUM.optional(),
        topics: z.array(z.string()).max(12).optional(),
        notes: z.string().optional(),
        clear_cooldown: z.boolean().optional().describe('Set true to clear an active 48h outbound cooldown'),
      },
    },
    async (args) => {
      try {
        const clean = cleanXHandle(args.handle);
        if (!isValidXHandle(clean)) return fail(`Invalid X handle: ${args.handle}`);
        const person = deps.store.upsertPerson({
          handle: clean,
          displayName: args.display_name,
          followers: args.followers,
          isMutual: args.is_mutual,
          warmthTier: args.warmth_tier as WarmthTier | undefined,
          topics: args.topics,
          notes: args.notes,
          ...(args.clear_cooldown ? { cooldownUntil: null } : {}),
        });
        return ok(
          `Updated CRM profile for **@${person.handle}** → warmth \`${person.warmthTier}\`${person.isMutual ? ' (mutual)' : ''}, topics: ${person.topics.join(', ') || 'none'}.`,
          { person },
        );
      } catch (err) {
        return fail(err instanceof Error ? err.message : String(err));
      }
    },
  );

  server.registerTool(
    'x_thread_history',
    {
      title: 'Inspect or Log Multi-Turn Back-and-Forth Conversation Turns',
      description:
        'Reads the persisted multi-turn conversation history for a conversation_id or @handle (plus CRM warmth summary), or logs a manual turn.',
      inputSchema: {
        conversation_id: z.string().optional(),
        handle: z.string().optional().describe('Filter thread turns by author @handle'),
        limit: z.number().int().min(1).max(50).optional(),
        log_turn: z
          .object({
            conversation_id: z.string().min(1),
            speaker: z.enum(['them', 'us']),
            author_handle: z.string().min(1),
            text: z.string().min(1),
            post_id: z.string().optional(),
          })
          .optional()
          .describe('Optional: record a turn manually into the thread log'),
      },
    },
    async (args) => {
      try {
        if (args.log_turn) {
          const conv = deps.store.getConversation(args.log_turn.conversation_id);
          if (!conv) return fail(`Conversation not found: ${args.log_turn.conversation_id}`);
          const turn = deps.store.appendConversationTurn({
            conversationId: conv.id,
            threadRootPostId: conv.parentPostId ?? conv.sourcePostId,
            speaker: args.log_turn.speaker,
            postId: args.log_turn.post_id ?? null,
            authorHandle: args.log_turn.author_handle,
            text: args.log_turn.text,
          });
          return ok(`Logged Turn #${turn.turnNumber} (${turn.speaker}) on \`${conv.id}\`.`, { turn });
        }

        const turns = deps.store.listConversationTurns({
          conversationId: args.conversation_id,
          authorHandle: args.handle,
          limit: args.limit ?? 30,
        });
        const person = args.handle ? deps.store.getPerson(args.handle) : null;
        const md = [
          `## Multi-Turn Thread History (${turns.length} turns)${person ? ` · @${person.handle} [${person.warmthTier}]` : ''}`,
          ...(turns.length > 0
            ? turns.map(
                (t) =>
                  `- **Turn ${t.turnNumber}** [${t.speaker === 'us' ? 'US' : 'THEM'} · @${t.authorHandle}] (\`${t.conversationId}\`): ${t.text.replace(/\s+/g, ' ').slice(0, 220)}`,
              )
            : ['No turns recorded yet for this filter.']),
        ].join('\n');
        return ok(md, { count: turns.length, person, turns });
      } catch (err) {
        return fail(err instanceof Error ? err.message : String(err));
      }
    },
  );

  // =========================================================================
  // 7. Human-Approved Jittered Dispatch Queue (Phase C)
  // =========================================================================
  server.registerTool(
    'x_dispatch_queue',
    {
      title: 'Manage Human-Approved Jittered Reply & Quote-Tweet Dispatch Queue',
      description:
        'Lists queued/sent human-approved dispatches, approves a conversation reply/quote-tweet with random 2–10m human jitter + awake-hours + hourly/daily velocity caps, cancels queued sends, or runs due dispatches now. Never dispatches unapproved items.',
      inputSchema: {
        action: z.enum(['list', 'approve', 'cancel', 'run_due']).optional().describe('Default: list'),
        conversation_id: z.string().optional().describe('Required when action="approve"'),
        option_index: z.number().int().min(0).max(2).optional().describe('0, 1, or 2 (default 0)'),
        custom_text: z.string().optional().describe('Optional edited text to approve instead of suggestion'),
        action_type: z.enum(['reply', 'quote_tweet']).optional().describe('Defaults to conversation recommendedAction or reply'),
        dispatch_id: z.string().optional().describe('Optional specific dispatch ID when action="cancel" (omitting cancels all queued)'),
      },
    },
    async (args) => {
      try {
        const action = args.action ?? 'list';
        if (action === 'approve') {
          if (!args.conversation_id) {
            return fail('conversation_id is required when action="approve".');
          }
          const queued = approveAndQueueDispatch({
            store: deps.store,
            conversationId: args.conversation_id,
            optionIndex: args.option_index,
            customText: args.custom_text,
            actionType: args.action_type,
            approvedBy: 'mcp',
            now: deps.now(),
          });
          return ok(
            `Approved & queued **${queued.actionType}** (\`${queued.id}\`) for **${queued.accountHandle}**.\n- **Scheduled (with human jitter + awake hours):** \`${queued.scheduledSendAt}\`\n- **Text:** \`${queued.replyText}\`\n- **Auto-dispatch polling active:** ${isAutoDispatchEnabled(deps.store) ? 'YES' : 'NO (toggle Auto-Pilot ON in Dashboard → Dispatch & Optimizer or call action="run_due")'}`,
            { dispatch: queued },
          );
        }

        if (action === 'cancel') {
          const cancelled = deps.store.cancelQueuedDispatches(args.dispatch_id);
          return ok(`Cancelled **${cancelled}** queued dispatch item(s).`, { cancelled });
        }

        if (action === 'run_due') {
          const result = await processDueDispatches({
            store: deps.store,
            getPostizClient: deps.getPostizClient,
            now: deps.now(),
          });
          const md = [
            `## Dispatch Queue Run`,
            `- **Paused:** ${result.paused} · **Checked:** ${result.checked} · **Sent:** ${result.sent.length} · **Deferred:** ${result.deferred.length} · **Manual fallback:** ${result.manualFallback.length} · **Failed:** ${result.failed.length}`,
            ...result.deferred.map((d) => `- *Deferred* \`${d.id}\`: ${d.reason}`),
            ...result.manualFallback.map((m) => `- *Manual fallback* \`${m.id}\`: ${m.reason}`),
            ...result.failed.map((f) => `- *Failed* \`${f.id}\`: ${f.error}`),
          ].join('\n');
          return ok(md, result as unknown as Record<string, unknown>);
        }

        const items = deps.store.listDispatchQueue({ limit: 25 });
        const md = [
          `## Human-Approved Dispatch Queue (${items.length}) · Auto-Dispatch: ${isAutoDispatchEnabled(deps.store) ? 'ON' : 'OFF'}`,
          ...(items.length > 0
            ? items.map(
                (d) =>
                  `- [\`${d.status}\`] \`${d.id}\` **${d.accountHandle}** ${d.actionType} → \`${d.scheduledSendAt}\`\n  > ${d.replyText.slice(0, 180)}${d.lastError ? `\n  *Note:* ${d.lastError}` : ''}`,
              )
            : ['Dispatch queue is empty.']),
        ].join('\n');
        return ok(md, { count: items.length, autoDispatchEnabled: isAutoDispatchEnabled(deps.store), items });
      } catch (err) {
        return fail(err instanceof Error ? err.message : String(err));
      }
    },
  );

  // =========================================================================
  // 8. 48h Phoenix Closed-Loop Optimizer (Phase D)
  // =========================================================================
  server.registerTool(
    'x_phoenix_optimize',
    {
      title: '48h Phoenix Closed-Loop Optimizer (Hooks, Pillars & Watchlist Auto-Tuning)',
      description:
        'Records 24h/48h outcomes (bookmarks, replies, quotes, author reply-backs) and computes weekly closed-loop optimization recommendations: winning [H##] hooks, top content pillars, high-dialogue accounts to promote to your watchlist, and dead handles to retire.',
      inputSchema: {
        action: z.enum(['report', 'record_outcome', 'apply_watchlist', 'send_telegram']).optional().describe('Default: report'),
        handle: z.string().optional().describe('Optional account filter (required for record_outcome & apply_watchlist)'),
        dry_run: z.boolean().optional().describe('For action="apply_watchlist": preview changes without mutating watchlist'),
        outcome: z
          .object({
            source_type: z.enum(['campaign_post', 'outbound_reply', 'inbound_reply']),
            source_id: z.string().min(1),
            post_id: z.string().optional(),
            hook_code: z.string().optional(),
            content_pillar: z.string().optional(),
            target_author_handle: z.string().optional(),
            author_replied_back: z.boolean().optional(),
            bookmarks: z.number().int().min(0).optional(),
            replies: z.number().int().min(0).optional(),
            quotes: z.number().int().min(0).optional(),
            impressions: z.number().int().min(0).optional(),
            profile_clicks: z.number().int().min(0).optional(),
          })
          .optional()
          .describe('Required when action="record_outcome"'),
      },
    },
    async (args) => {
      try {
        const action = args.action ?? 'report';

        if (action === 'record_outcome') {
          if (!args.handle || !args.outcome) {
            return fail('handle and outcome are required when action="record_outcome".');
          }
          const rec = recordFeedbackOutcome(deps.store, {
            handle: args.handle,
            sourceType: args.outcome.source_type,
            sourceId: args.outcome.source_id,
            postId: args.outcome.post_id,
            hookCode: args.outcome.hook_code,
            contentPillar: args.outcome.content_pillar,
            targetAuthorHandle: args.outcome.target_author_handle,
            authorRepliedBack: args.outcome.author_replied_back,
            bookmarks: args.outcome.bookmarks,
            replies: args.outcome.replies,
            quotes: args.outcome.quotes,
            impressions: args.outcome.impressions,
            profileClicks: args.outcome.profile_clicks,
            now: deps.now(),
          });
          return ok(
            `Recorded 48h Phoenix outcome for **${rec.accountHandle}** (\`${rec.sourceType}\` \`${rec.sourceId}\`) → Phoenix score **${rec.phoenixScore}** (${rec.bookmarks} bm · ${rec.replies} rep · ${rec.quotes} qt${rec.authorRepliedBack ? ' · author replied back ✓' : ''}).`,
            { feedback: rec },
          );
        }

        if (action === 'apply_watchlist') {
          const targetHandle = args.handle ?? 'samywalters';
          const res = applyWatchlistOptimization(deps.store, targetHandle, {
            dryRun: args.dry_run,
          });
          const md = [
            `## Watchlist Optimization (${res.account})${res.dryRun ? ' [DRY RUN]' : ''}`,
            `- **Promoted:** ${res.promoted.length > 0 ? res.promoted.join(', ') : 'None'}`,
            `- **Retired:** ${res.retired.length > 0 ? res.retired.join(', ') : 'None'}`,
            `- **Watchlist size:** ${res.updatedWatchlist.length}`,
          ].join('\n');
          return ok(md, res as unknown as Record<string, unknown>);
        }

        const report = buildClosedLoopOptimizationReport(deps.store, { handle: args.handle });

        if (action === 'send_telegram') {
          const bot = deps.getTelegramBot();
          if (!bot) return fail('Telegram bot is not configured.');
          const messageId = await bot.sendMessage(formatOptimizationTelegramHtml(report));
          return ok(`Sent Phoenix optimization digest to Telegram (messageId=${messageId}).`, {
            sent: true,
            messageId,
            report,
          });
        }

        const md = [
          `## 48h Phoenix Closed-Loop Optimization Report${report.accountFilter ? ` (${report.accountFilter})` : ''}`,
          `- **Samples tracked:** ${report.totalSamples} · **Outbound reply-back rate:** ${report.overallReplyBackRatePct}%`,
          '',
          '### Top Hooks (Phoenix Score)',
          ...(report.topHooks.length > 0
            ? report.topHooks.map(
                (h) => `- \`${h.key}\`: avg **${h.avgPhoenixScore}** (${h.samples} samples · ${h.totalBookmarks} bm · ${h.totalReplies} rep · ${h.totalQuotes} qt)`,
              )
            : ['- No hook samples recorded yet.']),
          '',
          '### Top Content Pillars',
          ...(report.topPillars.length > 0
            ? report.topPillars.map((p) => `- **${p.key}**: avg **${p.avgPhoenixScore}** (${p.samples} samples)`)
            : ['- No pillar samples recorded yet.']),
          '',
          '### Watchlist Tuning',
          `- **Promote:** ${report.watchlist.promoteCandidates.length > 0 ? report.watchlist.promoteCandidates.map((p) => `${p.handle} (${p.replyBackRate}%)`).join(', ') : 'None yet'}`,
          `- **Retire:** ${report.watchlist.retireCandidates.length > 0 ? report.watchlist.retireCandidates.map((r) => `${r.handle} (0/${r.ourReplies})`).join(', ') : 'None yet'}`,
          '',
          '### Recommendations',
          ...report.recommendations.map((r) => `- ${r}`),
        ].join('\n');

        return ok(md, report as unknown as Record<string, unknown>);
      } catch (err) {
        return fail(err instanceof Error ? err.message : String(err));
      }
    },
  );

  // =========================================================================
  // 10. GitHub Build-in-Public Auto-Post Engine
  // =========================================================================
  server.registerTool(
    'x_github_build_in_public',
    {
      title: 'GitHub Build-in-Public Repo & Major-Push Post Generator',
      description:
        'Connect GitHub repositories (public or private) so every major push or release automatically generates a build-in-public X post draft (and Telegram alert). Supports action="list_repos", "connect_repo", "remove_repo", "scan_now", "list_events", and "generate_for_event".',
      inputSchema: {
        action: z
          .enum(['list_repos', 'connect_repo', 'remove_repo', 'scan_now', 'list_events', 'generate_for_event'])
          .optional()
          .describe('Default: list_events'),
        repo: z.string().optional().describe('GitHub repo "owner/repo" or URL (required for connect_repo)'),
        repo_id: z.string().optional().describe('Repo ID for remove_repo or targeted scan_now'),
        event_id: z.string().optional().describe('Push event ID for generate_for_event'),
        branch: z.string().optional().describe('Tracked branch (default: main)'),
        project_name: z.string().optional().describe('Display name, e.g. "BaseTree" or "Setova"'),
        project_url: z.string().optional().describe('Project URL, e.g. "https://basetree.app"'),
        account_handle: z.string().optional().describe('Target X handle (default: samywalters)'),
        campaign_id: z.string().optional().describe('Optional campaign ID to also insert drafts into'),
        min_files_changed: z.number().int().min(1).max(100).optional().describe('Default: 3 code files'),
        min_lines_changed: z.number().int().min(10).max(5000).optional().describe('Default: 80 lines'),
        auto_push_postiz_draft: z.boolean().optional().describe('Auto-create Postiz draft on major push (never auto-publishes)'),
      },
    },
    async (args) => {
      try {
        const action = args.action ?? 'list_events';

        if (action === 'connect_repo') {
          if (!args.repo) return fail('repo ("owner/repo" or GitHub URL) is required.');
          const { owner, repo } = parseGitHubRepoInput(args.repo);
          const saved = deps.store.upsertGitHubRepo({
            owner,
            repo,
            branch: args.branch ?? 'main',
            projectName: args.project_name ?? repo,
            projectUrl: args.project_url ?? null,
            accountHandle: args.account_handle ?? 'samywalters',
            campaignId: args.campaign_id ?? null,
            minFilesChanged: args.min_files_changed ?? 3,
            minLinesChanged: args.min_lines_changed ?? 80,
            autoPushPostizDraft: args.auto_push_postiz_draft ?? false,
            enabled: true,
          });
          return ok(
            `Connected GitHub repo **${saved.fullName}** (branch \`${saved.branch}\`) → **@${saved.accountHandle}** for project **${saved.projectName}** (\`${saved.id}\`).\n- Webhook URL: \`https://xgrowth.ai-cdn.xyz/webhooks/github\` (or automatic 30m polling).\n- Major threshold: >= ${saved.minFilesChanged} code files & >= ${saved.minLinesChanged} lines (or \`feat:\` / release).`,
            { repo: saved },
          );
        }

        if (action === 'remove_repo') {
          if (!args.repo_id) return fail('repo_id is required.');
          const deleted = deps.store.deleteGitHubRepo(args.repo_id);
          return ok(deleted ? `Removed GitHub repo \`${args.repo_id}\`.` : `Repo \`${args.repo_id}\` not found.`, {
            deleted,
          });
        }

        if (action === 'list_repos') {
          const repos = deps.store.listGitHubRepos(false);
          const md =
            repos.length > 0
              ? [
                  `## Connected GitHub Repos (${repos.length})`,
                  ...repos.map(
                    (r) =>
                      `- **${r.fullName}** (\`${r.branch}\`) → **@${r.accountHandle}** · ${r.projectName}${r.projectUrl ? ` (${r.projectUrl})` : ''} · ${r.enabled ? 'ENABLED' : 'PAUSED'} (\`${r.id}\`)`,
                  ),
                ].join('\n')
              : 'No GitHub repos connected yet. Call `x_github_build_in_public` with `action="connect_repo"` or use the Dashboard GitHub tab.';
          return ok(md, { repos });
        }

        if (action === 'scan_now') {
          const res = await pollAllGitHubRepos({
            store: deps.store,
            repoId: args.repo_id,
            getPostizClient: deps.getPostizClient,
            getTelegramBot: deps.getTelegramBot,
            getGeminiApiKey: deps.getGeminiApiKey,
            geminiJson: deps.geminiJson,
          });
          const md = [
            `## GitHub Scan Complete (${res.checkedRepos} repo(s))`,
            `- **New pushes detected:** ${res.newPushes} · **Major posts generated:** ${res.generatedPosts}`,
            ...res.results.map(
              (r) =>
                `- **${r.repo}**: ${r.error ? `ERROR (${r.error})` : r.generated ? 'MAJOR push → draft generated ✓' : r.newPushFound ? 'Minor push (ignored)' : 'No new commits'}`,
            ),
          ].join('\n');
          return ok(md, res as unknown as Record<string, unknown>);
        }

        if (action === 'generate_for_event') {
          if (!args.event_id) return fail('event_id is required.');
          const ev = deps.store.getGitHubPushEvent(args.event_id);
          if (!ev) return fail(`GitHub push event not found: ${args.event_id}`);
          const repo =
            (ev.repoId ? deps.store.getGitHubRepoById(ev.repoId) : null) ??
            deps.store.getGitHubRepoByFullName(ev.repoFullName) ?? {
              fullName: ev.repoFullName,
              projectName: ev.repoFullName.split('/')[1] ?? ev.repoFullName,
              projectUrl: null,
              branch: ev.branch,
            };
          const acct = deps.store.getAccountByHandle(ev.accountHandle) ?? deps.store.listAccounts()[0]!;
          const draft = await generateBuildInPublicPost({
            repo,
            push: {
              repoFullName: ev.repoFullName,
              branch: ev.branch,
              headSha: ev.headSha,
              compareUrl: ev.compareUrl,
              commitCount: ev.commitCount,
              filesChanged: ev.filesChanged,
              additions: ev.additions,
              deletions: ev.deletions,
              commitMessages: ev.commitMessages,
              changedFiles: ev.changedFiles,
            },
            account: acct,
            store: deps.store,
            geminiApiKey: deps.getGeminiApiKey?.() ?? '',
            geminiJson: deps.geminiJson,
          });
          const updated = deps.store.updateGitHubPushEvent(ev.id, {
            generatedPostText: draft.text,
            isMajor: true,
            status: 'draft_ready',
          });
          return ok(`Generated build-in-public draft for **${ev.repoFullName}** (\`${ev.headSha.slice(0, 7)}\`):\n\n\`\`\`\n${draft.text}\n\`\`\``, {
            event: updated,
            auditStatus: draft.auditStatus,
          });
        }

        const events = deps.store.listGitHubPushEvents(20);
        const md =
          events.length > 0
            ? [
                `## Recent GitHub Pushes & Generated Posts (${events.length})`,
                ...events.map(
                  (e) =>
                    `- **[${e.isMajor ? 'MAJOR' : 'MINOR'} · ${e.status}]** \`${e.repoFullName}\` (\`${e.headSha.slice(0, 7)}\`, +${e.additions}/-${e.deletions}, ${e.filesChanged} files) — ${e.generatedPostText ? `"${e.generatedPostText.slice(0, 140)}"` : e.majorReason} (\`${e.id}\`)`,
                ),
              ].join('\n')
            : 'No GitHub push events recorded yet.';
        return ok(md, { events });
      } catch (err) {
        return fail(err instanceof Error ? err.message : String(err));
      }
    },
  );

  // =========================================================================
  // 11. Dynamic Ecosystem Playbooks (Base, Solana, AI, etc.) & Watchlist Sync
  // =========================================================================
  server.registerTool(
    'x_community_playbook',
    {
      title: 'Dynamic Community Playbooks (Base, etc.) & Liked/Engaged Watchlist Sync',
      description:
        'Manage dynamic ecosystem playbooks (like Base Builders: target mentions, keywords, community watchlist, prompt rules), generate ecosystem-native posts, OR sync accounts you liked/engaged >= 2 times into your watchlist.',
      inputSchema: {
        action: z
          .enum([
            'list_playbooks',
            'upsert_playbook',
            'generate_post',
            'sync_playbook_watchlist',
            'sync_watchlist_from_likes',
            'sync_watchlist_from_engagements',
          ])
          .optional()
          .describe('Default: list_playbooks'),
        slug: z.string().optional().describe('Playbook slug, e.g. "base"'),
        name: z.string().optional().describe('Playbook name, e.g. "Base Builders"'),
        description: z.string().optional(),
        mention_handles: z.array(z.string()).optional(),
        tags_keywords: z.array(z.string()).optional(),
        community_watchlist: z.array(z.string()).optional(),
        content_angles: z.array(z.string()).optional(),
        prompt_rules: z.string().optional(),
        handle: z.string().optional().describe('X handle (default: samywalters)'),
        topic: z.string().optional().describe('Topic or milestone to draft a playbook post about'),
        min_threshold: z.number().int().min(1).max(20).optional().describe('Minimum likes/interactions to auto-add to watchlist (default: 2)'),
      },
    },
    async (args) => {
      try {
        const action = args.action ?? 'list_playbooks';
        const handle = args.handle ?? 'samywalters';

        if (action === 'sync_watchlist_from_likes') {
          const r = await syncWatchlistFromLikes({
            store: deps.store,
            handle,
            minLikes: args.min_threshold ?? 2,
          });
          return ok(
            `## Liked-Posts Watchlist Sync (${r.account})\n- Scanned **${r.scannedItems}** liked tweets (est. API cost ~\$${r.estimatedApiCostUsd})\n- Qualified (>= ${r.minThreshold} likes): **${r.qualifiedAuthors.length}**\n- Added to watchlist: ${r.addedHandles.length > 0 ? r.addedHandles.join(', ') : 'none new'}`,
            r as unknown as Record<string, unknown>,
          );
        }

        if (action === 'sync_watchlist_from_engagements') {
          const r = await syncWatchlistFromEngagements({
            store: deps.store,
            provider: deps.provider,
            handle,
            minInteractions: args.min_threshold ?? 2,
          });
          return ok(
            `## Engagement Watchlist Sync (${r.account} · \$0 Apify)\n- Scanned **${r.scannedItems}** recent replies/quotes\n- Qualified (>= ${r.minThreshold} interactions): **${r.qualifiedAuthors.length}**\n- Added to watchlist: ${r.addedHandles.length > 0 ? r.addedHandles.join(', ') : 'none new'}`,
            r as unknown as Record<string, unknown>,
          );
        }

        if (action === 'upsert_playbook') {
          if (!args.name && !args.slug) return fail('name or slug is required.');
          const pb = deps.store.upsertPlaybook({
            slug: args.slug,
            name: args.name ?? args.slug!,
            description: args.description,
            mentionHandles: args.mention_handles,
            tagsKeywords: args.tags_keywords,
            communityWatchlist: args.community_watchlist,
            contentAngles: args.content_angles,
            promptRules: args.prompt_rules,
          });
          return ok(`Saved community playbook **${pb.name}** (\`${pb.slug}\`, ${pb.mentionHandles.join(', ')}).`, {
            playbook: pb,
          });
        }

        if (action === 'sync_playbook_watchlist') {
          const pb = deps.store.getPlaybookBySlug(args.slug ?? 'base') ?? deps.store.listPlaybooks()[0];
          if (!pb) return fail('Playbook not found.');
          const res = syncPlaybookWatchlistToAccounts(deps.store, pb.id);
          return ok(
            `Synced **${res.playbook}** watchlist into ${res.accountsUpdated.join(', ')} (+${res.addedTotal} handles added).`,
            res as unknown as Record<string, unknown>,
          );
        }

        if (action === 'generate_post') {
          const pb = deps.store.getPlaybookBySlug(args.slug ?? 'base') ?? deps.store.listPlaybooks()[0];
          if (!pb) return fail('Playbook not found.');
          const acct = deps.store.getAccountByHandle(handle) ?? deps.store.listAccounts()[0]!;
          const options = await generatePlaybookPostOptions({
            store: deps.store,
            playbook: pb,
            account: acct,
            topic: args.topic,
            geminiApiKey: deps.getGeminiApiKey?.() ?? '',
            geminiJson: deps.geminiJson,
          });
          const md = [
            `## ${pb.name} Post Drafts for @${acct.handle}`,
            ...options.map(
              (o, i) =>
                `### Option ${i + 1}: ${o.angle} (${o.charCount} chars · ${o.auditStatus})\n\`\`\`\n${o.text}\n\`\`\`${o.selfReplyNote ? `\n*+15m self-reply:* ${o.selfReplyNote}` : ''}`,
            ),
          ].join('\n\n');
          return ok(md, { playbook: pb.slug, account: `@${acct.handle}`, options });
        }

        const list = deps.store.listPlaybooks(false);
        const md = [
          `## Community Playbooks (${list.length})`,
          ...list.map(
            (p) =>
              `- **${p.name}** (\`${p.slug}\`, ${p.enabled ? 'ACTIVE' : 'PAUSED'}): mentions ${p.mentionHandles.join(', ')} · watchlist ${p.communityWatchlist.length} handles`,
          ),
        ].join('\n');
        return ok(md, { playbooks: list });
      } catch (err) {
        return fail(err instanceof Error ? err.message : String(err));
      }
    },
  );

  // =========================================================================
  // 12. Account Post Corpus, Voice Cloning RAG & Skip-Reason Learning Loop
  // =========================================================================
  server.registerTool(
    'x_voice_corpus_and_learning',
    {
      title: 'Voice Studio, Weighted Inspiration Blend, Corpus & Skip-Learning Engine',
      description:
        'Ingests historical posts & replies with multi-window deep backfill (`deep`/`older`/`latest`, up to 500 posts), inspects or updates each account’s Voice Profile + Weighted Inspiration Blend (e.g. 50% owner + 30% @jessepollak + 20% @elonmusk) + Style Controls, searches past posts for anti-repetition, logs skip reasons/notes, and tracks Autonomy Readiness.',
      inputSchema: {
        action: z
          .enum([
            'ingest_corpus',
            'browser_ingest_corpus',
            'search_corpus',
            'semantic_search',
            'sync_vectors',
            'collect_metrics',
            'check_overlap',
            'get_voice_profile',
            'update_voice_blend',
            'learning_report',
            'record_skip_feedback',
            'unmute_author',
          ])
          .optional()
          .describe('Default: learning_report'),
        handle: z.string().optional().describe('X handle (e.g. samywalters, setova_xyz, or any reference account)'),
        corpus_role: z.enum(['own', 'reference']).optional().describe('Default: own'),
        backfill_mode: z
          .enum(['deep', 'latest', 'older'])
          .optional()
          .describe('deep (multi-slice + Top winners, default), older (resume before oldest stored date), latest (recent slice only)'),
        max_posts: z.number().int().min(15).max(1000).optional().describe('Target posts (15..1000, default: 100 for Apify or 500 for VM browser)'),
        include_replies: z.boolean().optional().describe('Default: true (backfills both originals and replies)'),
        query: z.string().optional().describe('Text or topic to search historical posts, check overlap, or preview Voice RAG'),
        post_type: z.enum(['original', 'reply', 'quote', 'thread_part']).optional(),
        inspiration_mix: z
          .array(
            z.object({
              handle: z.string().min(1),
              weight_pct: z.number().min(0).max(100),
              note: z.string().optional(),
            }),
          )
          .optional()
          .describe('Weighted blend across owner & reference accounts (auto-normalized to 100%, e.g. [{"handle":"samywalters","weight_pct":50},{"handle":"jessepollak","weight_pct":30},{"handle":"elonmusk","weight_pct":20}])'),
        style_settings: z
          .object({
            reply_posture: z.enum(['peer_builder', 'product_educator', 'contrarian_analyst', 'supportive_founder']).optional(),
            target_reply_words_min: z.number().int().min(3).max(40).optional(),
            target_reply_words_max: z.number().int().min(5).max(60).optional(),
            lowercase_replies_mode: z.enum(['auto', 'always', 'never']).optional(),
            trailing_period_mode: z.enum(['auto', 'omit', 'keep']).optional(),
            allow_hashtags: z.boolean().optional(),
            allow_emojis: z.enum(['none', 'sparingly', 'moderate']).optional(),
            custom_voice_notes: z.string().optional(),
          })
          .optional(),
        role: z.string().optional().describe('Voice role / persona description'),
        tone: z.array(z.string()).optional(),
        preferred_topics: z.array(z.string()).optional(),
        topics_to_avoid: z.array(z.string()).optional(),
        vocabulary_rules: z.array(z.string()).optional(),
        product_knowledge: z.array(z.string()).optional(),
        audience_profile: z.string().optional(),
        conversation_id: z.string().optional().describe('Conversation ID for record_skip_feedback'),
        skip_reason_code: z
          .enum([
            'off_topic',
            'too_ai_or_wrong_tone',
            'low_value_author',
            'non_english',
            'already_covered',
            'too_late_stale',
            'not_worth_replying',
            'other',
          ])
          .optional(),
        skip_note: z.string().optional().describe('Free-text note explaining why this post was skipped'),
      },
    },
    async (args) => {
      try {
        const action = args.action ?? 'learning_report';
        const handle = args.handle ?? 'samywalters';

        if (action === 'ingest_corpus') {
          const r = await ingestAccountCorpus({
            store: deps.store,
            provider: deps.provider,
            vectorStore: deps.vectorStore,
            handle,
            corpusRole: args.corpus_role ?? 'own',
            backfillMode: args.backfill_mode ?? 'deep',
            maxPosts: args.max_posts ?? 100,
            includeReplies: args.include_replies !== false,
          });
          const md = [
            `## Historical Corpus Synced: ${r.handle} (${r.corpusRole} · mode=${r.backfillMode} · ${r.slicesRun} slice(s))`,
            `- **Fetched:** ${r.fetchedCount} · **New:** ${r.insertedCount} · **Refreshed:** ${r.updatedCount} · **Vectors indexed:** ${r.vectorsIndexedCount}`,
            `- **Stored Breakdown:** ${r.originalsCount} originals · ${r.repliesCount} replies · ${r.quotesCount} quotes`,
            ...(r.oldestPostedAt && r.newestPostedAt
              ? [`- **Span:** ${r.oldestPostedAt.slice(0, 10)} → ${r.newestPostedAt.slice(0, 10)}`]
              : []),
            `- **Voice DNA:** median reply ${r.voiceDna.medianReplyWords}w (${r.voiceDna.replyLowercasePct}% lowercase, ${r.voiceDna.replyNoPeriodPct}% no period), median post ${r.voiceDna.medianOriginalChars}c`,
            ...(r.voiceDna.topVocabularyTerms.length > 0
              ? [`- **Signature vocabulary:** ${r.voiceDna.topVocabularyTerms.slice(0, 8).join(', ')}`]
              : []),
          ].join('\n');
          return ok(md, r as unknown as Record<string, unknown>);
        }

        if (action === 'sync_vectors') {
          if (!deps.vectorStore) return fail('PgVector database is not configured (set X_GROWTH_VECTOR_DATABASE_URL).');
          const syncRes = await syncWorkspaceVectorsFromSqlite({
            store: deps.store,
            vectorStore: deps.vectorStore,
          });
          return ok(
            `Synced **${syncRes.syncedPosts}** posts + **${syncRes.syncedSkips}** skip patterns into \`pgvector\` (768d Vertex AI). Skipped ${syncRes.skippedAlreadyIndexed} already indexed. Total vectors: **${syncRes.totalVectors}**.`,
            syncRes as unknown as Record<string, unknown>,
          );
        }

        if (action === 'semantic_search') {
          if (!args.query) return fail('query is required for semantic_search.');
          if (!deps.vectorStore || !resolveVertexConfig().enabled) {
            const lex = findRelevantHistoricalPosts(deps.store, handle, args.query, { postType: args.post_type ?? 'any', limit: 6 });
            return ok('PgVector/Vertex not configured — fell back to lexical hybrid matches.', lex as unknown as Record<string, unknown>);
          }
          const [qVec] = await embedTextsWithVertex([args.query], { taskType: 'RETRIEVAL_QUERY', dimensionality: 768 });
          const hits = await deps.vectorStore.searchSimilar({
            queryEmbedding: qVec!,
            sourceKind: 'account_post',
            accountHandle: args.handle,
            postType: args.post_type ?? 'any',
            limit: 8,
          });
          const md = [
            `## Semantic PgVector Search (${hits.length} hits · 768d Vertex AI)`,
            ...hits.map((h) => `- **[${Math.round(h.cosineSimilarity * 100)}% sim · Phoenix ${h.phoenixScore} · @${h.accountHandle}]** ${h.textPreview.slice(0, 170)}`),
          ].join('\n');
          return ok(md, { hits });
        }

        if (action === 'collect_metrics') {
          const metricsRes = await collectPublishedMetricsTick({
            store: deps.store,
            provider: deps.provider,
            now: deps.now(),
          });
          return ok(
            `Collected live 48h X metrics across **${metricsRes.ownAccountsScanned}** own accounts: refreshed **${metricsRes.postsRefreshed}** post(s), recorded **${metricsRes.feedbackRecorded}** Phoenix feedback rows.`,
            metricsRes as unknown as Record<string, unknown>,
          );
        }

        if (action === 'get_voice_profile') {
          const acct = deps.store.getAccountByHandle(handle);
          if (!acct) return fail(`Account not found: @${handle.replace(/^@/, '')}`);
          const summary = buildVoiceProfileSummary(deps.store, acct);
          const ragRes = await buildSemanticVoiceCloningRagBlock({
            store: deps.store,
            vectorStore: deps.vectorStore,
            accountHandle: acct.handle,
            queryText: args.query ?? acct.voiceProfile.preferredTopics.slice(0, 3).join(' '),
            mode: 'reply',
          });
          const ragPreview = ragRes.ragBlock;
          const md = [
            `## Voice Studio Profile: ${summary.handle} (${summary.accountType})`,
            `- **Role:** ${acct.voiceProfile.role}`,
            `- **Weighted Inspiration Blend:** ${summary.inspirationMix.map((m) => `**${m.weightPct}%** @${m.handle}`).join(' · ')}`,
            `- **Posture:** ${summary.styleSettings.replyPosture} · **Target Reply:** ${summary.styleSettings.targetReplyWords.min}-${summary.styleSettings.targetReplyWords.max} words · lowercase=${summary.styleSettings.lowercaseRepliesMode} · period=${summary.styleSettings.trailingPeriodMode}`,
            ...(summary.ownDna
              ? [`- **Own Corpus (${summary.ownDna.totalStored}):** ${summary.ownDna.originalsCount} orig / ${summary.ownDna.repliesCount} replies`]
              : ['- **Own Corpus:** 0 stored yet']),
            ...(ragPreview ? ['', '### Blended RAG Prompt Preview', '```', ragPreview, '```'] : []),
          ].join('\n');
          return ok(md, { account: acct, summary, ragPreview });
        }

        if (action === 'update_voice_blend') {
          const acct = deps.store.getAccountByHandle(handle);
          if (!acct) return fail(`Account not found: @${handle.replace(/^@/, '')}`);
          const nextMix = args.inspiration_mix
            ? normalizeInspirationMix(
                acct.handle,
                args.inspiration_mix.map((m) => ({
                  handle: m.handle,
                  weightPct: m.weight_pct,
                  note: m.note,
                })),
              )
            : undefined;
          const prevStyle = resolveVoiceStyleSettings(acct.accountType, acct.voiceProfile.styleSettings);
          const nextStyle = args.style_settings
            ? resolveVoiceStyleSettings(acct.accountType, {
                ...prevStyle,
                ...(args.style_settings.reply_posture ? { replyPosture: args.style_settings.reply_posture } : {}),
                ...(args.style_settings.target_reply_words_min !== undefined ||
                args.style_settings.target_reply_words_max !== undefined
                  ? {
                      targetReplyWords: {
                        min: args.style_settings.target_reply_words_min ?? prevStyle.targetReplyWords.min,
                        max: args.style_settings.target_reply_words_max ?? prevStyle.targetReplyWords.max,
                      },
                    }
                  : {}),
                ...(args.style_settings.lowercase_replies_mode
                  ? { lowercaseRepliesMode: args.style_settings.lowercase_replies_mode }
                  : {}),
                ...(args.style_settings.trailing_period_mode
                  ? { trailingPeriodMode: args.style_settings.trailing_period_mode }
                  : {}),
                ...(args.style_settings.allow_hashtags !== undefined
                  ? { allowHashtags: args.style_settings.allow_hashtags }
                  : {}),
                ...(args.style_settings.allow_emojis ? { allowEmojis: args.style_settings.allow_emojis } : {}),
                ...(args.style_settings.custom_voice_notes !== undefined
                  ? { customVoiceNotes: args.style_settings.custom_voice_notes }
                  : {}),
              })
            : undefined;

          const updated = deps.store.upsertAccount({
            handle: acct.handle,
            voiceProfile: {
              ...(nextMix ? { inspirationMix: nextMix } : {}),
              ...(nextStyle ? { styleSettings: nextStyle } : {}),
              ...(args.role !== undefined ? { role: args.role.trim() } : {}),
              ...(args.tone !== undefined ? { tone: args.tone } : {}),
              ...(args.preferred_topics !== undefined ? { preferredTopics: args.preferred_topics } : {}),
              ...(args.topics_to_avoid !== undefined ? { topicsToAvoid: args.topics_to_avoid } : {}),
              ...(args.vocabulary_rules !== undefined ? { vocabularyRules: args.vocabulary_rules } : {}),
              ...(args.product_knowledge !== undefined ? { productKnowledge: args.product_knowledge } : {}),
              ...(args.audience_profile !== undefined ? { audienceProfile: args.audience_profile.trim() } : {}),
            },
          });
          const resolvedMix = normalizeInspirationMix(updated.handle, updated.voiceProfile.inspirationMix);
          const ragPreview = buildVoiceCloningRagBlock(
            deps.store,
            updated.handle,
            args.query ?? updated.voiceProfile.preferredTopics.slice(0, 3).join(' '),
            'reply',
          );
          return ok(
            `Updated Voice Studio configuration for **@${updated.handle}**.\n- **Blend (100%):** ${resolvedMix.map((m) => `${m.weightPct}% @${m.handle}`).join(' · ')}`,
            { account: updated, inspirationMix: resolvedMix, ragPreview },
          );
        }

        if (action === 'browser_ingest_corpus') {
          const r = await ingestAccountCorpusFromBrowser({
            store: deps.store,
            vectorStore: deps.vectorStore,
            handle,
            corpusRole: args.corpus_role ?? 'own',
            maxPosts: args.max_posts ?? 500,
            includeReplies: args.include_replies !== false,
          });
          const md = [
            `## VM Browser Timeline Synced: ${r.handle}`,
            `- **GraphQL Batches:** ${r.graphqlResponsesCaptured} · **Scroll Steps:** ${r.scrollStepsExecuted}`,
            `- **Fetched:** ${r.fetchedCount} · **New:** ${r.insertedCount} · **Refreshed:** ${r.updatedCount} · **Vectors indexed:** ${r.vectorsIndexedCount}`,
            `- **Stored Breakdown:** ${r.originalsCount} originals · ${r.repliesCount} replies · ${r.quotesCount} quotes`,
          ].join('\n');
          return ok(md, r as unknown as Record<string, unknown>);
        }

        if (action === 'search_corpus') {
          const posts = deps.store.listAccountPosts({
            accountHandle: args.handle,
            postType: args.post_type,
            search: args.query,
            orderBy: args.query ? 'recent' : 'phoenix',
            limit: 15,
          });
          const md =
            posts.length > 0
              ? [
                  `## Stored Historical Posts (${posts.length})`,
                  ...posts.map(
                    (p) =>
                      `- **[${p.postType} · Phoenix ${p.phoenixScore} · ${p.postedAt.slice(0, 10)}]** (${p.accountHandle}): ${p.cleanText.slice(0, 180)}`,
                  ),
                ].join('\n')
              : 'No matching stored posts found. Run `action="ingest_corpus"` first.';
          return ok(md, { posts });
        }

        if (action === 'check_overlap') {
          if (!args.query) return fail('query (draft text or topic) is required for check_overlap.');
          const match = findRelevantHistoricalPosts(deps.store, handle, args.query, {
            postType: 'any',
            limit: 5,
          });
          const md = [
            `## Historical Overlap Check for @${handle.replace(/^@/, '')}`,
            match.recentOverlapWarning
              ? `- **OVERLAP WARNING (${match.recentOverlapWarning.similarityPct}%):** You posted something very close on ${match.recentOverlapWarning.postedAt.slice(0, 10)}: "${match.recentOverlapWarning.text.slice(0, 160)}"`
              : '- **Clear:** No recent duplicate angle found in stored history.',
            '',
            '### Closest Past Posts (for voice & context)',
            ...match.similarPosts.map(
              (p) => `- [${p.postType} · sim ${Math.round(p.similarity * 100)}%] ${p.cleanText.slice(0, 160)}`,
            ),
          ].join('\n');
          return ok(md, match as unknown as Record<string, unknown>);
        }

        if (action === 'record_skip_feedback') {
          if (!args.conversation_id) return fail('conversation_id is required for record_skip_feedback.');
          const reasonCode: SkipReasonCode =
            args.skip_reason_code && VALID_SKIP_REASON_CODES.has(args.skip_reason_code)
              ? args.skip_reason_code
              : 'other';
          const updated = deps.store.updateConversationStatus(args.conversation_id, 'skipped', {
            skipReasonCode: reasonCode,
            skipNote: args.skip_note,
          });
          if (!updated) return fail(`Conversation not found: ${args.conversation_id}`);
          return ok(
            `Recorded skip feedback for \`${args.conversation_id}\` (\`${reasonCode}\`)${args.skip_note ? ` — "${args.skip_note}"` : ''}.`,
            { conversation: updated },
          );
        }

        if (action === 'unmute_author') {
          if (!args.handle) return fail('handle is required for unmute_author.');
          const sig = deps.store.setAuthorMuted(args.handle, false);
          return ok(`Unmuted @${args.handle.replace(/^@/, '')} for outbound discovery.`, { authorSignal: sig });
        }

        const rep = buildAutonomyReadinessReport(deps.store, args.handle);
        const corpusCounts = deps.store.countAccountPostsByHandle();
        const md = [
          `## Autonomy Readiness & Skip-Learning Report${rep.accountFilter ? ` (${rep.accountFilter})` : ''}`,
          `- **Status:** **${rep.autonomyLabel}**`,
          `- **Decisions:** ${rep.totalDecisions} (${rep.approvedOrPublishedCount} approved/published · ${rep.skippedCount} skipped · ${rep.editedCount} edited)`,
          `- **Approval Rate:** ${rep.approvalRatePct}% · **Zero-Edit Rate:** ${rep.zeroEditRatePct}% · **Muted Authors:** ${rep.mutedAuthorsCount}`,
          `- **Next Milestone:** ${rep.nextMilestoneHint}`,
          '',
          '### Stored Account Corpus',
          ...(corpusCounts.length > 0
            ? corpusCounts.map(
                (c) => `- **${c.handle}** (${c.corpusRole}): ${c.total} posts (${c.originals} orig · ${c.replies} replies · ${c.quotes} quotes)`,
              )
            : ['- No historical corpus ingested yet (`action="ingest_corpus"`).']),
        ].join('\n');
        return ok(md, { learning: rep, corpusCounts });
      } catch (err) {
        return fail(err instanceof Error ? err.message : String(err));
      }
    },
  );

  // =========================================================================
  // 16. Phase 4 — BullMQ Workflow Queues, DLQ & Weekly Self-Tuning Digest
  // =========================================================================
  server.registerTool(
    'x_queue_and_digest',
    {
      title: 'BullMQ Workflow Queues, DLQ & Weekly Self-Tuning Digest',
      description:
        'Inspects Redis/BullMQ scheduler queues, triggers workflow ticks (inbound_scan, outbound_discover, github_poll, metrics_and_vectors, weekly_tuning_digest), retries/clears dead-letter queue (DLQ) jobs, or builds/sends the Weekly Self-Tuning Digest (skip notes, edit diffs, 48h Phoenix winners). Keeps Auto-Pilot OFF unless explicitly enabled.',
      inputSchema: {
        action: z
          .enum(['telemetry', 'trigger_job', 'retry_dlq', 'clear_dlq', 'weekly_digest'])
          .default('telemetry'),
        job_name: z
          .enum(['inbound_scan', 'outbound_discover', 'github_poll', 'metrics_and_vectors', 'dispatch_tick', 'weekly_tuning_digest'])
          .optional()
          .describe('Workflow job to enqueue when action="trigger_job".'),
        dlq_job_id: z.string().optional().describe('DLQ job id for action="retry_dlq".'),
        handle: z.string().optional().describe('Optional @handle filter for digest or outbound trigger.'),
        window_days: z.number().int().min(1).max(90).optional().describe('Lookback days for weekly_digest (default 7).'),
        send_telegram: z.boolean().optional().describe('Send the digest to Telegram when action="weekly_digest".'),
      },
    },
    async (args) => {
      try {
        const scheduler = deps.getScheduler?.() ?? null;
        if (args.action === 'weekly_digest') {
          if (args.send_telegram) {
            const sent = await sendWeeklySelfTuningDigest({
              store: deps.store,
              bot: deps.getTelegramBot(),
              sendTelegram: true,
              handle: args.handle,
              windowDays: args.window_days,
              now: deps.now(),
            });
            return ok(
              `${sent.digest.summaryMarkdown}\n\n- **Telegram:** ${sent.telegramSent ? `Sent (messageId=${sent.messageId})` : `Not sent (${sent.skippedReason ?? 'failed'})`}`,
              sent as unknown as Record<string, unknown>,
            );
          }
          const digest = buildWeeklySelfTuningDigest(deps.store, {
            handle: args.handle,
            windowDays: args.window_days,
            now: deps.now(),
          });
          return ok(digest.summaryMarkdown, { digest });
        }

        if (args.action === 'trigger_job') {
          if (!args.job_name) return fail('job_name is required for action="trigger_job".');
          if (!scheduler?.runJobNow) {
            return fail('Background scheduler is not active in this process (MCP HTTP server starts it when X_GROWTH_AUTO_SCHEDULER=1).');
          }
          const res = await scheduler.runJobNow(args.job_name as WorkflowJobName, {
            accountHandle: args.handle,
          });
          return ok(
            `Triggered \`${args.job_name}\` via **${res.mode}** (jobId=\`${res.jobId}\`, queued=${res.queued}).`,
            res as unknown as Record<string, unknown>,
          );
        }

        if (args.action === 'retry_dlq') {
          if (!args.dlq_job_id) return fail('dlq_job_id is required for action="retry_dlq".');
          if (!scheduler?.retryDlqJob) return fail('DLQ retry requires an active Redis/BullMQ scheduler.');
          const res = await scheduler.retryDlqJob(args.dlq_job_id);
          if (!res.ok) return fail(res.error ?? 'Failed to retry DLQ job.');
          return ok(`Requeued DLQ job \`${args.dlq_job_id}\` as \`${res.requeuedJobId}\`.`, res as unknown as Record<string, unknown>);
        }

        if (args.action === 'clear_dlq') {
          if (!scheduler?.clearDlq) return fail('DLQ clear requires an active Redis/BullMQ scheduler.');
          const cleared = await scheduler.clearDlq();
          return ok(`Cleared **${cleared}** job(s) from dead-letter queue.`, { cleared });
        }

        const telemetry = scheduler?.getTelemetry ? await scheduler.getTelemetry() : null;
        if (!telemetry) {
          return ok(
            '## Scheduler Queue Telemetry\n- Scheduler is currently offline or running via standalone stdio MCP (`X_GROWTH_AUTO_SCHEDULER=1` runs on the HTTP worker).',
            { telemetry: null },
          );
        }
        const md = [
          `## BullMQ & Scheduler Telemetry (\`${telemetry.mode}\`)`,
          `- **Redis:** ${telemetry.redisConnected ? 'Connected' : telemetry.redisConfigured ? 'Configured / Reconnecting' : 'Not configured'} · **Copilot Gate:** ${telemetry.autoDispatchEnabled ? 'Auto-Dispatch ON' : 'Copilot Only (Auto-Pilot OFF)'}`,
          `- **Counts:** waiting=${telemetry.counts.waiting} · active=${telemetry.counts.active} · delayed=${telemetry.counts.delayed} · completed=${telemetry.counts.completed} · dlq=${telemetry.counts.dlq}`,
          `- **Weekly Digest Cron:** \`${telemetry.weeklyDigestCron}\` (last sent: ${telemetry.lastWeeklyDigestAt ?? 'never'})`,
          '',
          '### Repeatable Schedules',
          ...(telemetry.repeatableJobs.length > 0
            ? telemetry.repeatableJobs.map(
                (j) =>
                  `- **${j.name}**: ${j.pattern ? `cron \`${j.pattern}\`` : `every ${Math.round((j.everyMs ?? 0) / 60_000)}m`}${j.nextRunAt ? ` · next ${j.nextRunAt}` : ''}`,
              )
            : ['- None registered']),
        ].join('\n');
        return ok(md, { telemetry });
      } catch (err) {
        return fail(err instanceof Error ? err.message : String(err));
      }
    },
  );

  // =========================================================================
  // 17. Safety-Locked VM Browser Like Tool (Disabled by Default)
  // =========================================================================
  server.registerTool(
    'x_browser_like_post',
    {
      title: 'VM Browser Post Like (Safety-Locked OFF by Default)',
      description:
        'Checks browser like safety lock / rate-limit usage (`action="status"`) or likes a post via VM Chromium (`action="like"`). Strictly disabled by default until both X_BROWSER_LIKE_ENABLED=1 and workspace browser_like_enabled=1 are explicitly enabled.',
      inputSchema: {
        action: z.enum(['status', 'like']).default('status'),
        account_handle: z.string().optional().describe('Connected account handle (default: samywalters)'),
        conversation_id: z.string().optional().describe('Optional conversation ID to resolve tweetId & URL'),
        tweet_id: z.string().optional().describe('X post ID'),
        post_url: z.string().optional().describe('X post URL'),
      },
    },
    async (args) => {
      try {
        const handle = cleanXHandle(args.account_handle ?? 'samywalters') || 'samywalters';
        if (args.action === 'status') {
          const st = getBrowserLikeSafetyStatus(deps.store, handle, deps.now());
          const md = [
            `## Browser Like Safety Status (@${handle})`,
            `- **State:** **${st.fullyEnabled ? 'ENABLED' : 'LOCKED OFF (Disabled by Default)'}**${st.lockedReason ? ` — ${st.lockedReason}` : ''}`,
            `- **Caps:** ${st.likesLastHour}/${st.maxLikesPerHour} per hour · ${st.likesLast24h}/${st.maxLikesPerDay} per 24h`,
            `- **Audit entries:** ${st.recentLikes.length}`,
          ].join('\n');
          return ok(md, { safety: st });
        }

        let tweetId = args.tweet_id?.trim() ?? '';
        let postUrl = args.post_url?.trim() ?? '';
        if (args.conversation_id) {
          const conv = deps.store.getConversation(args.conversation_id);
          if (conv) {
            tweetId = tweetId || conv.sourcePostId;
            postUrl = postUrl || conv.originalPostUrl;
          }
        }
        if (!tweetId || !postUrl) {
          return fail('Provide conversation_id or both tweet_id and post_url for action="like".');
        }
        const res = await likePostViaBrowser({
          store: deps.store,
          accountHandle: handle,
          tweetId,
          postUrl,
          conversationId: args.conversation_id ?? null,
          now: deps.now(),
        });
        if (!res.ok) {
          return ok(
            `Browser like blocked (${res.status}): ${res.message}`,
            res as unknown as Record<string, unknown>,
          );
        }
        return ok(res.message, res as unknown as Record<string, unknown>);
      } catch (err) {
        return fail(err instanceof Error ? err.message : String(err));
      }
    },
  );

  server.registerTool(
    'x_fetch_website_data',
    {
      title: 'Fetch Website Data & Classify Profile Link Relationship',
      description:
        'SSRF-safe tool that fetches readable metadata (title, description, headline, excerpt) from any public website URL. If author_handle or author_bio is provided, also classifies the link relationship (built_project, founder_company, personal_site, social_profile, github_profile, newsletter_blog, community_link, or other).',
      inputSchema: {
        url: z.string().min(3).describe('Public website URL or domain (e.g. https://basetree.app or basetree.app)'),
        author_handle: z.string().optional().describe('Optional X handle to classify how this link relates to the author'),
        author_display_name: z.string().optional().describe('Optional X display name'),
        author_bio: z.string().optional().describe('Optional X bio text to classify builder/founder/personal/social relationship'),
      },
    },
    async (args) => {
      try {
        const site = await fetchWebsiteData(args.url);
        const relationship = args.author_handle
          ? classifyProfileLinkRelationship({
              url: args.url,
              finalUrl: site.finalUrl,
              siteData: site.ok ? site : null,
              authorHandle: args.author_handle,
              authorDisplayName: args.author_display_name,
              authorBio: args.author_bio,
            })
          : null;

        const md = [
          `## Website Data: ${site.finalUrl || args.url}`,
          `- **Status:** ${site.ok ? 'OK' : `Failed (${site.error ?? 'unknown'})`}`,
          ...(site.title ? [`- **Title:** ${site.title}`] : []),
          ...(site.description ? [`- **Description:** ${site.description}`] : []),
          ...(site.headline && site.headline !== site.title ? [`- **Headline:** ${site.headline}`] : []),
          ...(relationship
            ? [`- **Relationship to @${cleanXHandle(args.author_handle ?? '')}:** ${relationship.relationshipLabel} (${relationship.relationship}) — ${relationship.relationshipReason}`]
            : []),
          ...(site.excerpt ? [`\n**Excerpt:**\n${site.excerpt.slice(0, 600)}`] : []),
        ].join('\n');

        return ok(md, { site, relationship });
      } catch (err) {
        return fail(err instanceof Error ? err.message : String(err));
      }
    },
  );

  server.registerTool(
    'x_enrich_author_profile',
    {
      title: 'Enrich X Author Profile (Bio, Link Intel & Pinned Post) via VM Browser',
      description:
        'Uses the VM Chromium browser session to fetch an X author\'s bio, website link, bio links, location, follower/following counts, and pinned post, performs 1 SSRF-safe website fetch on their primary link with relationship classification, and saves everything into the Relationship CRM (`people`) for smarter reply context.',
      inputSchema: {
        handle: z.string().min(1).describe('X handle to enrich (e.g. jessepollak or @jessepollak)'),
        force_refresh: z.boolean().optional().describe('Bypass the 7-day cache and re-scrape live via VM browser'),
        session_handle: z.string().optional().describe('Connected VM browser session handle (default: samywalters)'),
      },
    },
    async (args) => {
      try {
        const res = await enrichAuthorProfileViaBrowser({
          store: deps.store,
          authorHandle: args.handle,
          sessionHandle: args.session_handle ?? 'samywalters',
          forceRefresh: args.force_refresh === true,
        });
        if (!res.ok || !res.person) {
          return fail(res.error ?? 'Failed to enrich author profile.');
        }
        const p = res.person;
        const md = [
          `## Author Profile Enriched: @${p.handle}${res.cached ? ' (cached)' : ' (live VM browser)'}`,
          `- **Name:** ${p.displayName || '—'} · **Followers:** ${p.followers.toLocaleString()} · **Following:** ${p.followingCount.toLocaleString()}${p.location ? ` · **Location:** ${p.location}` : ''}`,
          `- **Bio:** ${p.bio || '—'}`,
          ...(p.linkIntel
            ? [
                `- **Primary Link [${p.linkIntel.relationshipLabel}]:** ${p.linkIntel.finalUrl}`,
                `  - **Site Summary:** ${p.linkIntel.summary}`,
                `  - **Why:** ${p.linkIntel.relationshipReason}`,
              ]
            : p.websiteUrl
              ? [`- **Primary Link:** ${p.websiteUrl}`]
              : []),
          ...(p.pinnedPostText
            ? [`- **Pinned Post:** "${p.pinnedPostText.slice(0, 260)}"${p.pinnedPostUrl ? ` (${p.pinnedPostUrl})` : ''}`]
            : []),
        ].join('\n');
        return ok(md, { cached: res.cached, person: p });
      } catch (err) {
        return fail(err instanceof Error ? err.message : String(err));
      }
    },
  );

  server.registerTool(
    'x_gbrain_memory',
    {
      title: 'GBrain Social Knowledge Graph Memory (Status, Sync, Query & Add Doc)',
      description:
        'Manages and queries the GBrain Social Knowledge Graph (typed pages for product docs, people, linked projects, winning posts, and steering preferences). Actions: status, sync, query, upsert_doc.',
      inputSchema: {
        action: z.enum(['status', 'sync', 'query', 'upsert_doc']).default('status'),
        question: z.string().optional().describe('Search question for action="query"'),
        limit: z.number().int().min(1).max(10).optional().describe('Max hits for action="query" (default 4)'),
        slug: z.string().optional().describe('Page slug for action="upsert_doc" (e.g. docs/setova-overview)'),
        title: z.string().optional().describe('Title for action="upsert_doc"'),
        project: z.string().optional().describe('Project tag (e.g. setova, basetree)'),
        tags: z.array(z.string()).optional().describe('Optional tags for action="upsert_doc"'),
        content: z.string().optional().describe('Markdown content for action="upsert_doc"'),
      },
    },
    async (args) => {
      try {
        const action = args.action ?? 'status';
        if (action === 'status') {
          const st = await getGbrainStatus(deps.store);
          const md = [
            `## GBrain Social Knowledge Graph Status`,
            `- **Available:** ${st.available ? 'YES' : 'NO'} · **Initialized:** ${st.initialized ? 'YES' : 'NO'} · **Backend:** \`${st.backend}\``,
            `- **Embedding Model:** \`${st.embeddingModel}\` · **Home:** \`${st.homeDir}\``,
            ...(st.pageCount !== null ? [`- **Pages:** ${st.pageCount} · **Links:** ${st.linkCount ?? 0}`] : []),
            ...(st.lastSync
              ? [`- **Last Sync:** ${st.lastSync.syncedAt} (people=${st.lastSync.peopleSynced}, projects=${st.lastSync.projectsSynced}, posts=${st.lastSync.postsSynced}, links=${st.lastSync.linksCreated}, timeline=${st.lastSync.timelineEntriesAdded})`]
              : []),
            ...(st.error ? [`- **Note:** ${st.error}`] : []),
          ].join('\n');
          return ok(md, { status: st });
        }
        if (action === 'sync') {
          const res = await syncStoreToGbrain(deps.store);
          const md = res.ok
            ? `GBrain sync complete in ${res.durationMs}ms: ${res.peopleSynced} people, ${res.projectsSynced} projects, ${res.postsSynced} posts, ${res.steeringPagesSynced} steering logs, ${res.linksCreated} links, ${res.timelineEntriesAdded} timeline entries (${res.skippedUnchanged} unchanged skipped).`
            : `GBrain sync failed: ${res.error ?? 'unknown error'}`;
          return ok(md, { sync: res });
        }
        if (action === 'upsert_doc') {
          const slug = args.slug?.trim() ?? '';
          const content = args.content?.trim() ?? '';
          if (!slug || !content) return fail('slug and content are required for action="upsert_doc".');
          const res = await upsertGbrainDoc({
            slug,
            title: args.title?.trim() || slug,
            project: args.project?.trim() || undefined,
            tags: args.tags,
            content,
          });
          if (!res.ok) return fail(res.error ?? 'Failed to upsert GBrain doc.');
          return ok(`Saved GBrain doc \`${res.slug}\`${res.embedded ? ' and refreshed embeddings' : ''}.`, { result: res });
        }
        const q = args.question?.trim() ?? '';
        if (!q) return fail('question is required for action="query".');
        const res = await queryGbrainMemory(q, { limit: args.limit ?? 4 });
        const md = res.hits.length
          ? [
              `## GBrain Memory Hits (${res.hits.length}) for "${q}"`,
              ...res.hits.map((h, i) => `${i + 1}. **[${h.slug || h.title}]** ${h.snippet}`),
            ].join('\n')
          : `No GBrain memory hits for "${q}"${res.error ? ` (${res.error})` : ''}.`;
        return ok(md, { query: q, ok: res.ok, hits: res.hits, error: res.error });
      } catch (err) {
        return fail(err instanceof Error ? err.message : String(err));
      }
    },
  );

  server.registerTool(
    'x_browser_reply',
    {
      title: 'VM Browser Post, Reply & Quote (Safety-Locked & Rate-Capped)',
      description:
        'Checks VM Chromium write safety status & caps, or publishes an original post, reply, or quote-tweet via authenticated VM Chromium. Requires X_BROWSER_REPLY_ENABLED=1 AND browser_reply_enabled=1, and enforces hourly/daily caps + cooldown.',
      inputSchema: {
        action: z.enum(['status', 'reply', 'quote', 'post']).default('status'),
        accountHandle: z.string().default('samywalters'),
        conversationId: z.string().optional().describe('Optional conversation ID to resolve tweetId and postUrl'),
        tweetId: z.string().optional().describe('Target X post ID (for reply/quote)'),
        postUrl: z.string().optional().describe('Target X post URL (for reply/quote)'),
        text: z.string().optional().describe('Approved post, reply, or quote text'),
        mediaUrls: z.array(z.string()).optional().describe('Optional public media URLs (up to 4) for action="post"'),
      },
    },
    async (args) => {
      try {
        const cleanAccount = cleanXHandle(args.accountHandle ?? 'samywalters') || 'samywalters';
        const action = args.action ?? 'status';
        if (action === 'status') {
          const safety = getBrowserReplySafetyStatus(deps.store, cleanAccount);
          const md = [
            `## VM Browser Post / Reply / Quote Safety Status (@${cleanAccount})`,
            `- **Fully Enabled:** ${safety.fullyEnabled ? 'YES' : 'NO'}${safety.lockedReason ? ` (${safety.lockedReason})` : ''}`,
            `- **Caps:** ${safety.repliesLastHour}/${safety.maxRepliesPerHour} hr · ${safety.repliesLast24h}/${safety.maxRepliesPerDay} day · ${safety.cooldownSec}s cooldown`,
          ].join('\n');
          return ok(md, { safety });
        }
        const text = args.text?.trim() ?? '';
        if (action === 'post') {
          if (!text) return fail('text is required for action="post".');
          const res = await publishPostViaBrowser({
            store: deps.store,
            accountHandle: cleanAccount,
            text,
            mediaUrls: args.mediaUrls,
          });
          if (!res.ok) return fail(res.message);
          return ok(res.message, { result: res });
        }
        let tweetId = args.tweetId?.trim() ?? '';
        let postUrl = args.postUrl?.trim() ?? '';
        if (args.conversationId && (!tweetId || !postUrl)) {
          const conv = deps.store.getConversation(args.conversationId.trim());
          if (conv) {
            tweetId = tweetId || conv.sourcePostId;
            postUrl = postUrl || conv.originalPostUrl;
          }
        }
        if (!tweetId || !postUrl || !text) {
          return fail(`tweetId, postUrl, and text are required for action="${action}".`);
        }
        const fn = action === 'quote' ? quotePostViaBrowser : replyPostViaBrowser;
        const res = await fn({
          store: deps.store,
          accountHandle: cleanAccount,
          tweetId,
          postUrl,
          text,
          conversationId: args.conversationId ?? null,
        });
        if (!res.ok) return fail(res.message);
        return ok(res.message, { result: res });
      } catch (err) {
        return fail(err instanceof Error ? err.message : String(err));
      }
    },
  );

  server.registerTool(
    'x_post_detail',
    {
      title: 'Read X Post Detail + Replies Below (VM Browser + Apify)',
      description:
        'Reads an X post by URL or 19-digit ID PLUS top human replies below it via VM Chromium and optional author profile enrichment.',
      inputSchema: {
        post_ref: z.string().describe('X post URL or 19-digit tweet ID'),
        include_replies: z.boolean().default(true).describe('Scan top human replies below the post via VM Chromium'),
        include_author_profile: z.boolean().default(false).describe('Enrich author bio, pinned post, and website link'),
        force_refresh: z.boolean().default(false),
      },
    },
    async (args) => {
      try {
        const res = await fetchPostDetailWithReplies({
          store: deps.store,
          provider: deps.provider,
          postRef: args.post_ref,
          includeReplies: args.include_replies,
          includeAuthorProfile: args.include_author_profile,
          forceRefresh: args.force_refresh,
        });
        if (!res.ok) return fail(res.error ?? 'Could not fetch X post detail.');
        const replyLines = (res.replies?.peerReplies ?? [])
          .slice(0, 6)
          .map((r, i) => `${i + 1}. **@${r.authorHandle}** (${r.likes}♥): ${r.text}`);
        const md = [
          `## X Post Detail (\`${res.tweetId}\`)`,
          res.post
            ? `- **Author:** @${res.post.authorHandle} (${res.post.likes}♥ · ${res.post.replies}💬 · ${res.post.reposts}🔁)\n- **Text:** ${res.post.text}`
            : `- **URL:** ${res.postUrl}`,
          ...(replyLines.length ? ['', '### Top Replies Below', ...replyLines] : []),
        ].join('\n');
        return ok(md, { detail: res });
      } catch (err) {
        return fail(err instanceof Error ? err.message : String(err));
      }
    },
  );

  server.registerTool(
    'x_ticker_pulse',
    {
      title: 'X Ticker / Topic Narrative Pulse',
      description:
        'Searches live X discussions for a ticker or topic (e.g. NVDA, SOL, Base, Hyperliquid), filters bot/shill noise, ranks by Phoenix engagement, and returns sentiment breakdown + top authors.',
      inputSchema: {
        symbol: z.string().describe('Ticker or topic (e.g. "NVDA", "SOL", "Base", "Hyperliquid")'),
        hours_back: z.number().int().min(1).max(168).default(24),
        max_items: z.number().int().min(5).max(50).default(20),
        min_faves: z.number().int().min(0).max(500).default(5),
        query_type: z.enum(['Top', 'Latest']).default('Top'),
      },
    },
    async (args) => {
      try {
        const pulse = await fetchTickerPulse({
          provider: deps.provider,
          symbolOrTopic: args.symbol,
          hoursBack: args.hours_back,
          maxItems: args.max_items,
          minFaves: args.min_faves,
          queryType: args.query_type,
        });
        const md = [
          `## X Pulse: ${pulse.symbol} (${pulse.hoursBack}h · lean: **${pulse.sentiment.lean}**)`,
          `- **Scanned:** ${pulse.scannedCount} · **Bots filtered:** ${pulse.filteredBotCount} · **Sentiment:** ${pulse.sentiment.bullish} bullish / ${pulse.sentiment.bearish} bearish / ${pulse.sentiment.neutral} neutral`,
          ...pulse.posts.slice(0, 6).map((p, i) => `${i + 1}. **@${p.authorHandle}** (score ${p.phoenixScore}, ${p.sentiment}): ${p.text.slice(0, 180)} (${p.url})`),
        ].join('\n');
        return ok(md, { pulse });
      } catch (err) {
        return fail(err instanceof Error ? err.message : String(err));
      }
    },
  );

  server.registerTool(
    'x_accounts_feed',
    {
      title: 'Curated Multi-Account X Feed',
      description:
        'Fetches recent posts across a list of X handles (up to 15) in one call, deduplicated and sorted by recency or Phoenix engagement.',
      inputSchema: {
        handles: z.array(z.string()).min(1).max(15).describe('X handles to fetch (e.g. ["jessepollak", "base"])'),
        hours_back: z.number().int().min(1).max(168).default(24),
        max_items: z.number().int().min(1).max(60).default(20),
        include_replies: z.boolean().default(false),
        sort_by: z.enum(['latest', 'engagement']).default('latest'),
      },
    },
    async (args) => {
      try {
        const feed = await fetchAccountsFeed({
          provider: deps.provider,
          handles: args.handles,
          hoursBack: args.hours_back,
          maxItems: args.max_items,
          includeReplies: args.include_replies,
          sortBy: args.sort_by,
        });
        const md = [
          `## Curated Accounts Feed (${feed.count} posts · ${feed.handles.map((h) => '@' + h).join(', ')})`,
          ...feed.posts.slice(0, 8).map((p, i) => `${i + 1}. **@${p.authorHandle}** (${p.likes}♥ · ${p.replies}💬): ${p.text.slice(0, 180)} (${p.url})`),
        ].join('\n');
        return ok(md, { feed });
      } catch (err) {
        return fail(err instanceof Error ? err.message : String(err));
      }
    },
  );

  server.registerTool(
    'x_home_feed',
    {
      title: 'Read Authenticated X Bookmarks or Home Feed (VM Browser)',
      description:
        'Reads the authenticated VM account X Bookmarks (/i/bookmarks) or Home timeline (/home) via Chromium GraphQL interception.',
      inputSchema: {
        feed: z.enum(['bookmarks', 'home']).default('bookmarks'),
        account_handle: z.string().default('samywalters'),
        max_items: z.number().int().min(1).max(60).default(20),
      },
    },
    async (args) => {
      try {
        const res = await fetchBookmarksOrHomeViaBrowser({
          store: deps.store,
          accountHandle: args.account_handle,
          feed: args.feed,
          maxItems: args.max_items,
        });
        if (!res.ok) return fail(res.error ?? `Failed to load ${args.feed}.`);
        const md = [
          `## X ${res.feed === 'bookmarks' ? 'Bookmarks' : 'Home Feed'} (@${res.accountHandle} · ${res.tweets.length} items)`,
          ...res.tweets.slice(0, 8).map((t, i) => `${i + 1}. **@${t.authorHandle}** (${t.likes}♥): ${t.text.slice(0, 180)} (${t.url})`),
        ].join('\n');
        return ok(md, { result: res });
      } catch (err) {
        return fail(err instanceof Error ? err.message : String(err));
      }
    },
  );

  server.registerTool(
    'x_browser_thread',
    {
      title: 'Publish Multi-Tweet Thread via VM Browser (Safety-Locked)',
      description:
        'Publishes a multi-tweet thread (up to 8 tweets) via VM Chromium by posting tweet 1 and chaining each subsequent tweet as a self-reply. Shares VM safety lock and caps.',
      inputSchema: {
        account_handle: z.string().default('samywalters'),
        tweets: z.array(z.string().min(1)).min(1).max(8).describe('Ordered list of tweet texts in the thread'),
        dedup_key: z.string().optional(),
      },
    },
    async (args) => {
      try {
        const res = await publishThreadViaBrowser({
          store: deps.store,
          accountHandle: args.account_handle,
          tweets: args.tweets.map((text) => ({ text })),
          dedupKey: args.dedup_key ?? null,
        });
        if (!res.ok) return fail(res.error ?? 'Thread publish failed.');
        const md = [
          `## Published Thread (${res.publishedCount}/${res.totalCount} tweets via VM Browser)`,
          ...res.posts.map((p) => `${p.index + 1}. ${p.postUrl ?? p.postId ?? '(sent)'} — ${p.text.slice(0, 100)}`),
        ].join('\n');
        return ok(md, { result: res });
      } catch (err) {
        return fail(err instanceof Error ? err.message : String(err));
      }
    },
  );

  server.registerTool(
    'x_verify_engagement',
    {
      title: 'Verify Follow / Repost / Like on X via VM Browser',
      description:
        'Checks whether a user handle follows a target account (default setova_xyz) and reposted (plus liked when target session is available) its pinned tweet.',
      inputSchema: {
        user_handle: z.string().min(1).describe('X handle to check (without or with @)'),
        target_handle: z.string().default('setova_xyz'),
        post_id: z.string().optional().describe('Explicit tweet ID instead of resolving pinned post'),
        check_follow: z.boolean().default(true),
        check_repost: z.boolean().default(true),
      },
    },
    async (args) => {
      try {
        const res = await verifyEngagementViaBrowser({
          store: deps.store,
          userHandle: args.user_handle,
          targetHandle: args.target_handle,
          postId: args.post_id ?? null,
          checkFollow: args.check_follow,
          checkRepost: args.check_repost,
        });
        if (!res.ok) return fail(res.error ?? 'Engagement verification failed.');
        return ok(
          `@${res.userHandle} → @${res.targetHandle}: following=${res.following}, reposted=${res.reposted}, liked=${res.liked} (pinned=${res.pinnedPostId ?? 'none'})`,
          { result: res },
        );
      } catch (err) {
        return fail(err instanceof Error ? err.message : String(err));
      }
    },
  );
}
