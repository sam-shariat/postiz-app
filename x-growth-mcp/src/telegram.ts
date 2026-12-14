import type { XTweet } from './apify.js';
import type { DailyPlaybookResult, ReplyDraftSet, SundayReviewResult } from './draft.js';

const TELEGRAM_MAX_CHARS = 3_900;

export function escapeHtml(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export function formatAgeMinutes(createdAtMs: number, nowMs = Date.now()): string {
  if (!createdAtMs || createdAtMs > nowMs) return 'just now';
  const mins = Math.max(1, Math.round((nowMs - createdAtMs) / 60_000));
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  const rem = mins % 60;
  return rem > 0 ? `${hours}h ${rem}m ago` : `${hours}h ago`;
}

export function formatReplyAlertHtml(
  tweet: XTweet,
  replySet: ReplyDraftSet,
  nowMs = Date.now(),
): string {
  const age = formatAgeMinutes(tweet.createdAtMs, nowMs);
  const snippet =
    tweet.text.length > 340 ? `${tweet.text.slice(0, 337)}...` : tweet.text;
  const actionBadge =
    replySet.recommendedAction === 'quote' ? 'QUOTE-POST (10x)' : 'REPLY (10x)';

  const lines: string[] = [
    `<b>X Radar · ${actionBadge} · @${escapeHtml(tweet.authorHandle)}</b> (${escapeHtml(age)} · ${replySet.relevanceScore}/10 fit)`,
    `<i>${escapeHtml(replySet.whyReply)}</i>`,
    '',
    `<blockquote>${escapeHtml(snippet)}</blockquote>`,
    `<a href="${escapeHtml(tweet.url)}">Open post on X</a> · Post from <b>${escapeHtml(replySet.recommendedAccount)}</b>`,
    '',
  ];

  replySet.drafts.forEach((d, idx) => {
    lines.push(`<b>${idx + 1}. ${escapeHtml(d.label)}</b> (tap to copy):`);
    lines.push(`<code>${escapeHtml(d.text)}</code>`);
    lines.push('');
  });

  return lines.join('\n').trim();
}

export function formatDailyBriefHtml(brief: DailyPlaybookResult, dateLabel: string): string {
  const lines: string[] = [
    `<b>Daily X Growth Pack · ${escapeHtml(dateLabel)}</b>`,
    '',
    '<b>1. Top Live Debates (Last 24–36h)</b>',
  ];

  brief.debates.forEach((d, i) => {
    const handles = d.sourceHandles.length > 0 ? ` (${d.sourceHandles.join(', ')})` : '';
    lines.push(
      `${i + 1}) <b>${escapeHtml(d.topic)}</b>${escapeHtml(handles)}\n` +
        `• Winning side: ${escapeHtml(d.winningSide)}\n` +
        `• Setova angle: ${escapeHtml(d.setovaAngle)}`,
    );
  });

  if (brief.complaints.length > 0) {
    lines.push('', '<b>2. Real Buyer Frustrations (Their Words)</b>');
    brief.complaints.forEach((c) => {
      lines.push(
        `• <a href="${escapeHtml(c.url)}">${escapeHtml(c.handle)}</a>: "${escapeHtml(c.quote)}"`,
      );
    });
  }

  lines.push(
    '',
    `<b>3. Today's Big Post — ${escapeHtml(brief.bigPost.slotLabel)} (${escapeHtml(brief.bigPost.account)})</b>`,
    '<i>Pick 1 of these 3 variations (10-hook filtered). Stay online 30m after posting to answer every reply.</i>',
    '',
  );

  brief.bigPost.variations.forEach((v, idx) => {
    const hookTag = v.hookCode ? ` [${escapeHtml(v.hookCode)}]` : '';
    lines.push(
      `<b>Option ${idx + 1} · ${escapeHtml(v.label)}${hookTag}</b> (hook ${v.hookWordCount ?? 0}w · ${v.text.length}c):`,
    );
    lines.push(`<code>${escapeHtml(v.text)}</code>`);
    lines.push('');
  });

  lines.push(
    '<b>+15 min self-reply (link):</b>',
    `<code>${escapeHtml(brief.bigPost.selfReplyReminder)}</code>`,
  );

  if (brief.lightSlots.length > 0) {
    lines.push('', '<b>4. Fixed Light / Follow-up Slots</b>');
    brief.lightSlots.forEach((slot) => {
      const hookTag = slot.hookCode ? ` [${escapeHtml(slot.hookCode)}]` : '';
      lines.push(
        `<b>${escapeHtml(slot.slotLabel)} · ${escapeHtml(slot.account)}${hookTag}</b> (${escapeHtml(slot.angle)} · ${slot.text.length}c):`,
      );
      lines.push(`<code>${escapeHtml(slot.text)}</code>`);
      lines.push('');
    });
  }

  return lines.join('\n').trim();
}

export function formatSundayReviewHtml(review: SundayReviewResult, dateLabel: string): string {
  const lines: string[] = [
    `<b>Sunday 20-Min X Winner Review · ${escapeHtml(dateLabel)}</b>`,
    '',
    '<b>1. Your Week\'s Top Posts (Ranked by Bookmarks/Replies/Quotes)</b>',
  ];

  if (review.topOwnPosts.length === 0) {
    lines.push('• No original posts found in the last 7 days yet.');
  } else {
    review.topOwnPosts.forEach((p, idx) => {
      lines.push(
        `${idx + 1}) <a href="${escapeHtml(p.url)}">${escapeHtml(p.handle)}</a> — ${escapeHtml(p.statsLine)}\n` +
          `• Why it worked: ${escapeHtml(p.whyItWorked)}`,
      );
    });
  }

  lines.push(
    '',
    '<b>2. Repackage Your #1 Winner Next Week (3 Fresh Formats)</b>',
    `<i>Core idea: ${escapeHtml(review.repackagedWinner.coreIdea)}</i>`,
    '',
  );

  review.repackagedWinner.variations.forEach((v, idx) => {
    const hookTag = v.hookCode ? ` [${escapeHtml(v.hookCode)}]` : '';
    lines.push(
      `<b>Repackage ${idx + 1} · ${escapeHtml(v.label)}${hookTag}</b> (hook ${v.hookWordCount ?? 0}w · ${v.text.length}c):`,
    );
    lines.push(`<code>${escapeHtml(v.text)}</code>`);
    lines.push('');
  });

  if (review.swipeFile.length > 0) {
    lines.push('<b>3. 5 Niche Swipe-File Winners This Week</b>');
    review.swipeFile.forEach((s, idx) => {
      lines.push(
        `${idx + 1}) <a href="${escapeHtml(s.url)}">${escapeHtml(s.handle)}</a>: ${escapeHtml(s.whyItBlewUp)}`,
      );
    });
    lines.push('');
  }

  const giveawayHookTag = review.weeklyGiveaway.hookCode
    ? ` [${escapeHtml(review.weeklyGiveaway.hookCode)}]`
    : '';
  lines.push(
    `<b>4. Next Week's Free Giveaway Idea (Tobi Step 03)${giveawayHookTag}</b>`,
    `• <b>${escapeHtml(review.weeklyGiveaway.assetTitle)}</b>: ${escapeHtml(review.weeklyGiveaway.whatToGiveAway)}`,
    `• One ask: ${escapeHtml(review.weeklyGiveaway.oneAskCta)}`,
    `<code>${escapeHtml(review.weeklyGiveaway.draftPost)}</code>`,
  );

  return lines.join('\n').trim();
}

export function chunkTelegramHtml(html: string, maxLen = TELEGRAM_MAX_CHARS): string[] {
  if (html.length <= maxLen) return [html];
  const chunks: string[] = [];
  let current = '';
  for (const para of html.split('\n\n')) {
    if (current.length + para.length + 2 > maxLen && current.length > 0) {
      chunks.push(current.trim());
      current = para;
    } else {
      current = current ? `${current}\n\n${para}` : para;
    }
  }
  if (current.trim()) chunks.push(current.trim());
  return chunks;
}

async function postTelegramChunks(
  botToken: string,
  chatId: string,
  chunks: string[],
): Promise<{ ok: true; messageIds: number[] } | { ok: false; status: number; description: string }> {
  const messageIds: number[] = [];
  for (const chunk of chunks) {
    const res = await fetch(
      `https://api.telegram.org/bot${encodeURIComponent(botToken)}/sendMessage`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: AbortSignal.timeout(15_000),
        body: JSON.stringify({
          chat_id: chatId,
          text: chunk,
          parse_mode: 'HTML',
          disable_web_page_preview: true,
        }),
      },
    );
    const data = (await res.json()) as {
      ok?: boolean;
      description?: string;
      result?: { message_id?: number };
    };
    if (!res.ok || !data.ok) {
      return {
        ok: false,
        status: res.status,
        description: data.description ?? 'unknown',
      };
    }
    if (data.result?.message_id) messageIds.push(data.result.message_id);
  }
  return { ok: true, messageIds };
}

export async function sendTelegramHtml(params: {
  botToken: string;
  fallbackBotToken?: string | null;
  chatId: string;
  html: string;
}): Promise<{ messageIds: number[]; usedFallbackBot: boolean }> {
  const chunks = chunkTelegramHtml(params.html);
  const primary = await postTelegramChunks(params.botToken, params.chatId, chunks);
  if (primary.ok) {
    return { messageIds: primary.messageIds, usedFallbackBot: false };
  }

  // If the new dedicated autopost bot hasn't received /start yet ("chat not found" / "can't initiate"),
  // automatically fall back to the existing bot so zero alerts are lost.
  const canFallback =
    Boolean(params.fallbackBotToken) &&
    /chat not found|initiate conversation|bot was blocked/i.test(primary.description);

  if (canFallback && params.fallbackBotToken) {
    const fallback = await postTelegramChunks(params.fallbackBotToken, params.chatId, chunks);
    if (fallback.ok) {
      return { messageIds: fallback.messageIds, usedFallbackBot: true };
    }
    throw new Error(
      `Telegram sendMessage failed on primary (${primary.description}) and fallback (${fallback.description})`,
    );
  }

  throw new Error(`Telegram sendMessage failed (${primary.status}): ${primary.description}`);
}
