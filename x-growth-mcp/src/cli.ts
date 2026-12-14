import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buildDailyComplaintsQuery,
  buildDailyDebatesQuery,
  buildOwnPostsQuery,
  buildReplyRadarQuery,
  buildSwipeFileQuery,
  filterQualifyingRadarTweets,
  runApifyXSearch,
} from './apify.js';
import { DEFAULT_RADAR_LOOKBACK_MINUTES, requireRuntimeEnv } from './config.js';
import { draftDailyPlaybook, draftRepliesForTweet, draftSundayReview } from './draft.js';
import {
  formatDailyBriefHtml,
  formatReplyAlertHtml,
  formatSundayReviewHtml,
  sendTelegramHtml,
} from './telegram.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const STATE_DIR = path.resolve(here, '../.state');
const SEEN_FILE = path.join(STATE_DIR, 'seen-tweets.json');

function loadSeenIds(): Record<string, number> {
  if (!fs.existsSync(SEEN_FILE)) return {};
  try {
    return JSON.parse(fs.readFileSync(SEEN_FILE, 'utf8')) as Record<string, number>;
  } catch {
    return {};
  }
}

function saveSeenIds(seen: Record<string, number>): void {
  const cutoff = Date.now() - 7 * 86_400_000;
  const pruned: Record<string, number> = {};
  for (const [id, ts] of Object.entries(seen)) {
    if (ts >= cutoff) pruned[id] = ts;
  }
  fs.mkdirSync(STATE_DIR, { recursive: true });
  fs.writeFileSync(SEEN_FILE, JSON.stringify(pruned, null, 2));
}

function parseFlagNumber(args: string[], flag: string): number | undefined {
  const idx = args.indexOf(flag);
  if (idx === -1) return undefined;
  const raw = args[idx + 1];
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
}

async function runRadarCli(args: string[]): Promise<void> {
  const dryRun = args.includes('--dry-run');
  const ignoreSeen = args.includes('--ignore-seen');
  const lookbackHours = parseFlagNumber(args, '--lookback-hours');
  const lookbackMins =
    parseFlagNumber(args, '--lookback-mins') ??
    (lookbackHours ? lookbackHours * 60 : DEFAULT_RADAR_LOOKBACK_MINUTES);
  const limit = parseFlagNumber(args, '--limit') ?? 5;

  const env = requireRuntimeEnv({ requireTelegram: !dryRun });
  const nowMs = Date.now();
  const sinceDate = new Date(nowMs - lookbackMins * 60_000);
  const query = buildReplyRadarQuery(env.replyHandles, sinceDate);

  console.log(`[radar] Scanning ${env.replyHandles.length} handles (last ${lookbackMins}m)...`);
  const raw = await runApifyXSearch({
    token: env.apifyToken,
    searchTerms: [query],
    queryType: 'Latest',
    maxItems: Math.max(25, limit * 5),
  });

  const qualifying = filterQualifyingRadarTweets(raw, {
    allowedHandles: env.replyHandles,
    sinceMs: sinceDate.getTime(),
  });

  const seen = ignoreSeen ? {} : loadSeenIds();
  const candidates = qualifying.filter((t) => !seen[t.id]);

  console.log(
    `[radar] Fetched ${raw.length} raw, ${qualifying.length} qualifying, ${candidates.length} unseen to check (minScore=${env.minRelevanceScore}/10).`,
  );

  let alerted = 0;
  for (const tweet of candidates) {
    if (alerted >= limit) break;
    console.log(`[radar] Checking relevance for @${tweet.authorHandle} (${tweet.url})...`);
    const drafts = await draftRepliesForTweet(env.geminiApiKey, tweet, env.minRelevanceScore);
    if (!drafts.shouldReply) {
      console.log(
        `[radar] Skipped @${tweet.authorHandle} (score=${drafts.relevanceScore}/10: ${drafts.skipReason ?? 'not relevant enough'}).`,
      );
      if (!dryRun && !ignoreSeen) seen[tweet.id] = Date.now();
      continue;
    }

    const html = formatReplyAlertHtml(tweet, drafts);
    if (dryRun) {
      console.log('\n--- DRY RUN TELEGRAM ALERT ---\n' + html + '\n------------------------------\n');
    } else {
      const sent = await sendTelegramHtml({
        botToken: env.telegramBotToken,
        fallbackBotToken: env.fallbackTelegramBotToken,
        chatId: env.telegramChatId,
        html,
      });
      console.log(
        `[radar] Sent Telegram alert (${drafts.recommendedAction}, score=${drafts.relevanceScore}/10, fallbackBot=${sent.usedFallbackBot}, messageIds=${sent.messageIds.join(',')}).`,
      );
      seen[tweet.id] = Date.now();
    }
    alerted += 1;
  }

  if (!dryRun && !ignoreSeen && candidates.length > 0) {
    saveSeenIds(seen);
  }
}

async function runBriefCli(args: string[]): Promise<void> {
  const dryRun = args.includes('--dry-run');
  const env = requireRuntimeEnv({ requireTelegram: !dryRun });
  const now = new Date();
  const debatesSince = new Date(now.getTime() - 36 * 3_600_000);
  const complaintsSince = new Date(now.getTime() - 14 * 86_400_000);

  console.log('[brief] Fetching live 24-36h debates & recent buyer complaints via Apify...');
  const [debatesRaw, complaintsRaw] = await Promise.all([
    runApifyXSearch({
      token: env.apifyToken,
      searchTerms: [buildDailyDebatesQuery(debatesSince)],
      queryType: 'Top',
      maxItems: 30,
    }),
    runApifyXSearch({
      token: env.apifyToken,
      searchTerms: [buildDailyComplaintsQuery(complaintsSince)],
      queryType: 'Top',
      maxItems: 25,
    }),
  ]);

  const debates = debatesRaw.filter((t) => !t.isRetweet);
  const complaints = complaintsRaw.filter((t) => !t.isRetweet && !t.isReply);
  console.log(
    `[brief] Scanned ${debates.length} debate tweets + ${complaints.length} complaint tweets. Drafting 4-slot pack via Gemini...`,
  );

  const playbook = await draftDailyPlaybook(env.geminiApiKey, debates, complaints, env.dailySlots);
  const dateLabel = now.toISOString().slice(0, 10);
  const html = formatDailyBriefHtml(playbook, dateLabel);

  if (dryRun) {
    console.log('\n--- DRY RUN DAILY BRIEF ---\n' + html + '\n---------------------------\n');
  } else {
    const sent = await sendTelegramHtml({
      botToken: env.telegramBotToken,
      fallbackBotToken: env.fallbackTelegramBotToken,
      chatId: env.telegramChatId,
      html,
    });
    console.log(
      `[brief] Sent Telegram Daily Brief (fallbackBot=${sent.usedFallbackBot}, messageIds=${sent.messageIds.join(',')}).`,
    );
  }
}

async function runSundayCli(args: string[]): Promise<void> {
  const dryRun = args.includes('--dry-run');
  const env = requireRuntimeEnv({ requireTelegram: !dryRun });
  const now = new Date();
  const sevenDaysAgo = new Date(now.getTime() - 7 * 86_400_000);

  console.log(`[sunday] Fetching 7d posts for ${env.ownHandles.join(', ')} + niche swipe file...`);
  const [ownRaw, swipeRaw] = await Promise.all([
    runApifyXSearch({
      token: env.apifyToken,
      searchTerms: [buildOwnPostsQuery(env.ownHandles, sevenDaysAgo)],
      queryType: 'Latest',
      maxItems: 40,
    }),
    runApifyXSearch({
      token: env.apifyToken,
      searchTerms: [buildSwipeFileQuery(sevenDaysAgo)],
      queryType: 'Top',
      maxItems: 30,
    }),
  ]);

  const ownHandlesLower = new Set(env.ownHandles.map((h) => h.toLowerCase()));
  const ownPosts = ownRaw.filter(
    (t) => !t.isRetweet && !t.isReply && ownHandlesLower.has(t.authorHandle.toLowerCase()),
  );
  const swipePosts = swipeRaw.filter((t) => !t.isRetweet && !t.isReply);
  console.log(
    `[sunday] Scanned ${ownPosts.length} own posts + ${swipePosts.length} swipe candidates. Drafting review via Gemini...`,
  );

  const review = await draftSundayReview(env.geminiApiKey, ownPosts, swipePosts);
  const dateLabel = now.toISOString().slice(0, 10);
  const html = formatSundayReviewHtml(review, dateLabel);

  if (dryRun) {
    console.log('\n--- DRY RUN SUNDAY REVIEW ---\n' + html + '\n-----------------------------\n');
  } else {
    const sent = await sendTelegramHtml({
      botToken: env.telegramBotToken,
      fallbackBotToken: env.fallbackTelegramBotToken,
      chatId: env.telegramChatId,
      html,
    });
    console.log(
      `[sunday] Sent Telegram Sunday Review (fallbackBot=${sent.usedFallbackBot}, messageIds=${sent.messageIds.join(',')}).`,
    );
  }
}

async function main(): Promise<void> {
  const [cmd, ...rest] = process.argv.slice(2);
  if (cmd === 'radar') {
    await runRadarCli(rest);
  } else if (cmd === 'brief') {
    await runBriefCli(rest);
  } else if (cmd === 'sunday') {
    await runSundayCli(rest);
  } else {
    console.error(
      'Usage: tsx src/cli.ts <radar|brief|sunday> [--dry-run] [--lookback-hours N] [--limit N] [--ignore-seen]',
    );
    process.exit(1);
  }
}

main().catch((err: unknown) => {
  console.error('[x-growth-monitor] Failed:', err instanceof Error ? err.message : err);
  process.exit(1);
});
