import { escapeHtml } from '../telegram.js';
import { buildAnalyticsReport } from './analytics.js';
import type { ConversationRecord, GrowthStore, SkipReasonCode } from './db.js';
import {
  approveAndQueueDispatch,
  isAutoDispatchEnabled,
} from './dispatcher.js';
import { SKIP_REASON_LABELS, VALID_SKIP_REASON_CODES } from './learning.js';
import {
  buildClosedLoopOptimizationReport,
  formatOptimizationTelegramHtml,
} from './optimizer.js';
import {
  buildWeeklySelfTuningDigest,
  formatWeeklyDigestTelegramHtml,
} from './digest.js';

export interface TelegramInlineButton {
  text: string;
  url?: string;
  callback_data?: string;
}

export interface TelegramBotConfig {
  botToken: string;
  authorizedChatId: string;
  store: GrowthStore;
  autoDispatchEnabled?: boolean;
  fetchImpl?: typeof fetch;
}

/**
 * Formats an inbound reply/mention or outbound opportunity matching Handoff §6
 * with safe human-in-the-loop buttons (never auto-publishes without an explicit human tap).
 */
export function buildConversationTelegramCard(
  conv: ConversationRecord,
  options?: { warmthTier?: string | null; isMutual?: boolean; autoDispatchEnabled?: boolean },
): {
  html: string;
  buttons: TelegramInlineButton[][];
} {
  const isInbound = conv.conversationType !== 'outbound';
  const alts = conv.suggestion?.alternativeSuggestions ?? [];
  const suggested = conv.suggestion?.suggestedText || alts[0]?.text || '(generate suggestion via MCP)';
  const topGrox = alts[0]?.groxScore;
  const groxLabel = topGrox !== undefined ? ` · Grox ${topGrox}/3` : '';
  const actionLabel =
    !isInbound && conv.recommendedAction === 'quote_tweet' ? ' · QUOTE-TWEET' : '';
  const crmLabel = options?.warmthTier && options.warmthTier !== 'stranger'
    ? ` · ${escapeHtml(options.warmthTier)}${options.isMutual ? ' 🤝' : ''}`
    : '';
  const safeUrl = escapeHtml(conv.originalPostUrl);
  const lines: string[] = [];

  if (isInbound) {
    const badge =
      conv.inboundRelevance === 'direct_reply'
        ? 'DIRECT REPLY'
        : conv.inboundRelevance === 'meaningful_mention'
          ? 'MEANINGFUL MENTION'
          : conv.conversationType === 'inbound_reply'
            ? 'DIRECT REPLY'
            : 'MENTION';
    lines.push(
      `<b>${badge} — ${escapeHtml(conv.accountHandle)}</b> (${escapeHtml(conv.inboundCategory ?? 'mention')}${groxLabel})`,
      '',
      `<b>Author:</b> @${escapeHtml(conv.authorHandle)} (${conv.authorFollowers.toLocaleString()} followers${crmLabel})`,
      `<b>Link:</b> <a href="${safeUrl}">${safeUrl}</a>`,
    );
    if (conv.parentPostText) {
      lines.push('', '<b>In reply to:</b>', `<blockquote>${escapeHtml(conv.parentPostText.slice(0, 240))}</blockquote>`);
    }
    lines.push(
      '',
      '<b>Original post:</b>',
      `<blockquote>${escapeHtml(conv.originalPostText.slice(0, 380))}</blockquote>`,
      '',
      `<b>Why relevant:</b> ${escapeHtml(conv.whyRelevant ?? 'Relevant inbound conversation')}`,
      '',
      '<b>Suggested response:</b>',
      `<code>${escapeHtml(suggested)}</code>`,
    );
  } else {
    lines.push(
      `<b>OUTBOUND OPPORTUNITY — ${escapeHtml(conv.accountHandle)}</b> (score ${conv.relevanceScore}${groxLabel}${actionLabel})`,
      '',
      `<b>Author:</b> @${escapeHtml(conv.authorHandle)} (${conv.authorFollowers.toLocaleString()} followers${crmLabel})`,
      `<b>Topic:</b> ${escapeHtml(conv.topic ?? 'Crypto & DeFi')}`,
      `<b>Link:</b> <a href="${safeUrl}">${safeUrl}</a>`,
      '',
      '<b>Original post:</b>',
      `<blockquote>${escapeHtml(conv.originalPostText.slice(0, 380))}</blockquote>`,
      '',
      `<b>Why relevant:</b> ${escapeHtml(conv.whyRelevant ?? 'High relevance match')}`,
      '',
      '<b>Suggested response:</b>',
      `<code>${escapeHtml(suggested)}</code>`,
    );
  }

  if (alts.length > 1) {
    lines.push('', '<b>Other angles:</b>');
    alts.slice(1, 3).forEach((opt, idx) => {
      const g = opt.groxScore !== undefined ? ` [${opt.groxScore}/3]` : '';
      lines.push(`${idx + 2}. <i>${escapeHtml(opt.style)}${g}:</i> ${escapeHtml(opt.text)}`);
    });
  }

  const buttons: TelegramInlineButton[][] = [
    [
      { text: 'Open Original Post ↗', url: conv.originalPostUrl },
      { text: 'Copy Suggested', callback_data: `copy:${conv.id}` },
    ],
  ];

  const enableDispatch = options?.autoDispatchEnabled ?? isAutoDispatchEnabled();
  if (enableDispatch) {
    const dispatchRow: TelegramInlineButton[] = [
      { text: 'Approve & Queue #1 ✓', callback_data: `send1:${conv.id}` },
    ];
    if (alts[1]?.text) {
      dispatchRow.push({ text: 'Queue #2 ✓', callback_data: `send2:${conv.id}` });
    }
    if (alts[2]?.text) {
      dispatchRow.push({ text: 'Queue #3 ✓', callback_data: `send3:${conv.id}` });
    }
    buttons.push(dispatchRow);
  }

  if (alts.length > 1) {
    const altRow: TelegramInlineButton[] = [];
    if (alts[1]?.text) {
      altRow.push({ text: `Copy #2 (${alts[1].style})`, callback_data: `copy2:${conv.id}` });
    }
    if (alts[2]?.text) {
      altRow.push({ text: `Copy #3 (${alts[2].style})`, callback_data: `copy3:${conv.id}` });
    }
    if (altRow.length > 0) buttons.push(altRow);
  }

  buttons.push([
    { text: 'Mark Published ✓', callback_data: `pub:${conv.id}` },
    { text: 'Save Later', callback_data: `save:${conv.id}` },
    { text: 'Remind +4h', callback_data: `rem:${conv.id}` },
    { text: 'Skip', callback_data: `skip:${conv.id}` },
  ]);

  buttons.push([
    { text: 'Skip: Off-Topic', callback_data: `skipr:${conv.id}:off_topic` },
    { text: 'Skip: Too AI', callback_data: `skipr:${conv.id}:too_ai_or_wrong_tone` },
    { text: 'Skip: Low-Val Author', callback_data: `skipr:${conv.id}:low_value_author` },
  ]);

  return { html: lines.join('\n'), buttons };
}

export class GrowthTelegramBot {
  private readonly botToken: string;
  private readonly authorizedChatId: string;
  private readonly store: GrowthStore;
  private readonly autoDispatchEnabled?: boolean;
  private readonly fetchImpl: typeof fetch;
  private running = false;
  private offset = 0;

  constructor(config: TelegramBotConfig) {
    this.botToken = config.botToken.trim();
    this.authorizedChatId = config.authorizedChatId.trim();
    this.store = config.store;
    this.autoDispatchEnabled = config.autoDispatchEnabled;
    this.fetchImpl = config.fetchImpl ?? fetch;
  }

  private async apiCall<T>(method: string, payload: Record<string, unknown>): Promise<T> {
    const res = await this.fetchImpl(
      `https://api.telegram.org/bot${encodeURIComponent(this.botToken)}/${method}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: AbortSignal.timeout(35_000),
        body: JSON.stringify(payload),
      },
    );
    const data = (await res.json()) as { ok?: boolean; result?: T; description?: string };
    if (!res.ok || !data.ok) {
      throw new Error(`Telegram ${method} failed (${res.status}): ${data.description ?? 'unknown'}`);
    }
    return data.result as T;
  }

  async sendMessage(
    html: string,
    options?: { buttons?: TelegramInlineButton[][]; chatId?: string },
  ): Promise<number> {
    const result = await this.apiCall<{ message_id: number }>('sendMessage', {
      chat_id: options?.chatId ?? this.authorizedChatId,
      text: html.slice(0, 3900),
      parse_mode: 'HTML',
      disable_web_page_preview: true,
      ...(options?.buttons ? { reply_markup: { inline_keyboard: options.buttons } } : {}),
    });
    return result.message_id;
  }

  async sendConversationAlert(
    conv: ConversationRecord,
    notificationType: 'inbound_alert' | 'outbound_opportunity',
  ): Promise<{ sent: boolean; skippedReason?: string; messageId?: number }> {
    if (this.store.isNotificationsPaused()) {
      return { sent: false, skippedReason: 'Notifications are paused (/resume to re-enable).' };
    }
    if (
      conv.inboundRelevance === 'spam' ||
      conv.inboundRelevance === 'tag_only' ||
      conv.inboundRelevance === 'unrelated_mention'
    ) {
      return { sent: false, skippedReason: `Filtered out (${conv.inboundRelevance}).` };
    }
    if (this.store.hasNotificationBeenSent(conv.id, notificationType)) {
      return { sent: false, skippedReason: 'Already notified (deduplicated).' };
    }
    const person = this.store.getPerson(conv.authorHandle);
    const card = buildConversationTelegramCard(conv, {
      warmthTier: person?.warmthTier,
      isMutual: person?.isMutual,
      autoDispatchEnabled: this.autoDispatchEnabled,
    });
    const messageId = await this.sendMessage(card.html, { buttons: card.buttons });
    this.store.recordNotification({
      conversationId: conv.id,
      telegramMessageId: String(messageId),
      notificationType,
      status: 'sent',
    });
    return { sent: true, messageId };
  }

  /**
   * Handles /today, /queue, /mentions, /stats, /pause, /resume deterministically.
   * Rejects unauthorized chat IDs silently so strangers cannot query or mutate state.
   */
  async handleCommand(commandText: string, chatId: string): Promise<string | null> {
    if (String(chatId) !== this.authorizedChatId) return null;
    const cmd = commandText.trim().split(/\s+/)[0]?.toLowerCase() ?? '';

    if (cmd === '/pause') {
      this.store.setNotificationsPaused(true);
      return 'Notifications <b>paused</b>. Run /resume anytime to turn alerts back on.';
    }
    if (cmd === '/resume') {
      this.store.setNotificationsPaused(false);
      return 'Notifications <b>resumed</b>. High-priority replies and opportunities will alert here.';
    }
    if (cmd === '/stats') {
      const report = buildAnalyticsReport(this.store);
      const lines = [
        `<b>Setova Social Growth Stats</b> (Alerts: ${report.notificationsPaused ? 'PAUSED' : 'ACTIVE'})`,
        '',
        ...report.accounts.map(
          (a) =>
            `<b>${escapeHtml(a.handle)}</b> (${a.accountType})\n` +
            `• Campaign: ${a.campaignPosts.scheduled} scheduled, ${a.campaignPosts.published} published (${a.campaignPosts.total} total)\n` +
            `• Outbound queue: ${a.outboundQueue.pending + a.outboundQueue.saved} open, ${a.outboundQueue.publishedManually} sent manually (${a.outboundQueue.approvalRatePct}% approve)\n` +
            `• Inbound: ${a.inbound.pending} pending (${a.inbound.highPriorityPending} high priority)\n` +
            `• Metrics: ${a.metrics.bookmarks} bm · ${a.metrics.replies} rep · ${a.metrics.impressions} imp`,
        ),
      ];
      return lines.join('\n');
    }
    if (cmd === '/mentions') {
      const items = this.store.listConversations({
        conversationType: ['inbound_reply', 'inbound_mention'],
        status: ['new', 'saved', 'remind_later'],
        limit: 5,
      });
      if (items.length === 0) return '<b>Inbox zero</b> — no pending replies or mentions right now.';
      for (const item of items) {
        const person = this.store.getPerson(item.authorHandle);
        const card = buildConversationTelegramCard(item, {
          warmthTier: person?.warmthTier,
          isMutual: person?.isMutual,
        });
        await this.sendMessage(card.html, { buttons: card.buttons });
      }
      return null;
    }
    if (cmd === '/queue') {
      const items = this.store.listConversations({
        conversationType: 'outbound',
        status: ['new', 'saved'],
        limit: 4,
      });
      if (items.length === 0) {
        return 'Outbound queue is empty. Run <code>x_outbound_discover</code> from MCP to queue fresh posts.';
      }
      for (const item of items) {
        const person = this.store.getPerson(item.authorHandle);
        const card = buildConversationTelegramCard(item, {
          warmthTier: person?.warmthTier,
          isMutual: person?.isMutual,
          autoDispatchEnabled: this.autoDispatchEnabled,
        });
        await this.sendMessage(card.html, { buttons: card.buttons });
      }
      return null;
    }
    if (cmd === '/dispatch') {
      const items = this.store.listDispatchQueue({ limit: 10 });
      if (items.length === 0) {
        return `<b>Dispatch Queue is empty</b> (Auto-dispatch: ${(this.autoDispatchEnabled ?? isAutoDispatchEnabled()) ? 'ENABLED' : 'OFF — copy-only mode'}).`;
      }
      return [
        `<b>Human-Approved Dispatch Queue (${items.length})</b>`,
        `Paused: <b>${this.store.isNotificationsPaused() ? 'YES (halted)' : 'NO'}</b>`,
        '',
        ...items.map(
          (d) =>
            `• [<code>${escapeHtml(d.status)}</code>] ${escapeHtml(d.accountHandle)} ${escapeHtml(d.actionType)} → ${escapeHtml(d.scheduledSendAt.slice(0, 16))}Z\n  <i>${escapeHtml(d.replyText.slice(0, 110))}</i>`,
        ),
      ].join('\n');
    }
    if (cmd === '/optimize') {
      const report = buildClosedLoopOptimizationReport(this.store);
      return formatOptimizationTelegramHtml(report);
    }
    if (cmd === '/digest') {
      const digest = buildWeeklySelfTuningDigest(this.store);
      return formatWeeklyDigestTelegramHtml(digest);
    }
    if (cmd === '/crm') {
      const people = this.store.listPeople({ limit: 10 });
      if (people.length === 0) {
        return '<b>Community CRM is empty</b> — contacts are tracked automatically as you discover and reply.';
      }
      return [
        `<b>Top Community Relationships (${people.length})</b>`,
        '',
        ...people.map(
          (p) =>
            `• <b>@${escapeHtml(p.handle)}</b> [<code>${escapeHtml(p.warmthTier)}</code>${p.isMutual ? ' 🤝' : ''}] · us:${p.ourRepliesCount} / them:${p.theirRepliesCount} (${Math.round(p.replyBackRate * 100)}%)`,
        ),
      ].join('\n');
    }
    if (cmd === '/today' || cmd === '/start' || cmd === '/help') {
      const inbound = this.store.listConversations({
        conversationType: ['inbound_reply', 'inbound_mention'],
        status: ['new', 'remind_later'],
        limit: 10,
      });
      const outbound = this.store.listConversations({
        conversationType: 'outbound',
        status: ['new', 'saved'],
        limit: 10,
      });
      const scheduled = this.store.listCampaignPosts({ status: 'scheduled' }).slice(0, 5);
      const crmTotal = this.store.listPeople({ limit: 200 }).length;
      return [
        `<b>Today's Social Operating Inbox</b>`,
        `• Pending inbound replies/mentions: <b>${inbound.length}</b> (${inbound.filter((i) => i.priority === 'high').length} high priority)`,
        `• Outbound reply queue ready: <b>${outbound.length}</b>`,
        `• Scheduled campaign posts: <b>${scheduled.length}</b>`,
        `• Tracked community contacts: <b>${crmTotal}</b>`,
        `• Alerts status: <b>${this.store.isNotificationsPaused() ? 'PAUSED' : 'ACTIVE'}</b>`,
        '',
        'Commands: /today · /queue · /mentions · /crm · /dispatch · /optimize · /digest · /stats · /pause · /resume',
      ].join('\n');
    }
    return 'Unknown command. Try /today, /queue, /mentions, /crm, /dispatch, /optimize, /digest, /stats, /pause, or /resume.';
  }

  /**
   * Handles inline approval button taps. NEVER auto-publishes a reply to X;
   * "copy" sends clean tap-to-copy text, and "pub" records manual publication.
   */
  async handleCallback(
    callbackId: string,
    data: string,
    chatId: string,
  ): Promise<{ handled: boolean; summary: string }> {
    if (String(chatId) !== this.authorizedChatId) {
      return { handled: false, summary: 'Unauthorized chat' };
    }
    const parts = data.split(':');
    const action = parts[0];
    const convId = parts[1];
    const extraArg = parts[2];
    if (!action || !convId) {
      return { handled: false, summary: 'Malformed callback data' };
    }
    const conv = this.store.getConversation(convId);
    if (!conv) {
      await this.apiCall('answerCallbackQuery', {
        callback_query_id: callbackId,
        text: 'Conversation not found.',
      });
      return { handled: false, summary: 'Not found' };
    }

    let toast = 'Updated';
    if (action === 'copy' || action === 'copy2' || action === 'copy3') {
      const idx = action === 'copy2' ? 1 : action === 'copy3' ? 2 : 0;
      const alts = conv.suggestion?.alternativeSuggestions ?? [];
      const text =
        idx === 0
          ? (conv.suggestion?.suggestedText ?? alts[0]?.text ?? '')
          : (alts[idx]?.text ?? conv.suggestion?.suggestedText ?? '');
      this.store.updateConversationStatus(convId, 'copied');
      if (text) {
        await this.sendMessage(`<code>${escapeHtml(text)}</code>`);
      }
      toast = `Sent copyable reply #${idx + 1} below (manual post only)`;
    } else if (action === 'send1' || action === 'send2' || action === 'send3') {
      const idx = action === 'send2' ? 1 : action === 'send3' ? 2 : 0;
      try {
        const queued = approveAndQueueDispatch({
          store: this.store,
          conversationId: convId,
          optionIndex: idx,
          approvedBy: 'telegram',
        });
        const mins = Math.max(1, Math.round((Date.parse(queued.scheduledSendAt) - Date.now()) / 60_000));
        await this.sendMessage(
          `<b>Approved & Queued (${escapeHtml(queued.actionType)})</b> for ${escapeHtml(queued.accountHandle)}\n` +
            `• Scheduled: <code>${escapeHtml(queued.scheduledSendAt.slice(0, 16))}Z</code> (~${mins}m human delay, awake-hours safe)\n` +
            `• Text: <code>${escapeHtml(queued.replyText)}</code>\n` +
            `Run /pause anytime to halt queued sends.`,
        );
        toast = `Queued #${idx + 1} (~${mins}m delay) ✓`;
      } catch (err) {
        toast = err instanceof Error ? err.message.slice(0, 180) : 'Could not queue reply';
      }
    } else if (action === 'pub') {
      this.store.updateConversationStatus(convId, 'published');
      toast = 'Marked as published manually ✓';
    } else if (action === 'save') {
      this.store.updateConversationStatus(convId, 'saved');
      toast = 'Saved for later';
    } else if (action === 'rem') {
      const remindAt = new Date(Date.now() + 4 * 3_600_000).toISOString();
      this.store.updateConversationStatus(convId, 'remind_later', { remindAt });
      toast = 'Snoozed for 4 hours';
    } else if (action === 'skip') {
      this.store.updateConversationStatus(convId, 'skipped', {
        skipReasonCode: 'other',
      });
      toast = 'Skipped';
    } else if (action === 'skipr') {
      const reasonCode: SkipReasonCode =
        extraArg && VALID_SKIP_REASON_CODES.has(extraArg as SkipReasonCode)
          ? (extraArg as SkipReasonCode)
          : 'other';
      this.store.updateConversationStatus(convId, 'skipped', {
        skipReasonCode: reasonCode,
      });
      toast = `Skipped (${SKIP_REASON_LABELS[reasonCode]}) ✓`;
    }

    await this.apiCall('answerCallbackQuery', {
      callback_query_id: callbackId,
      text: toast,
    });
    return { handled: true, summary: toast };
  }

  startPolling(): void {
    if (this.running || !this.botToken || !this.authorizedChatId) return;
    this.running = true;
    console.error('[x-growth-telegram] long-polling bot started');

    const pollLoop = async () => {
      let consecutiveErrors = 0;
      while (this.running) {
        try {
          const updates = await this.apiCall<
            Array<{
              update_id: number;
              message?: { chat: { id: number | string }; text?: string };
              callback_query?: {
                id: string;
                data?: string;
                message?: { chat: { id: number | string } };
              };
            }>
          >('getUpdates', { offset: this.offset, timeout: 25, allowed_updates: ['message', 'callback_query'] });
          consecutiveErrors = 0;

          for (const u of updates) {
            this.offset = Math.max(this.offset, u.update_id + 1);
            if (u.message?.text) {
              const reply = await this.handleCommand(u.message.text, String(u.message.chat.id));
              if (reply) await this.sendMessage(reply, { chatId: String(u.message.chat.id) });
            } else if (u.callback_query?.data && u.callback_query.message) {
              await this.handleCallback(
                u.callback_query.id,
                u.callback_query.data,
                String(u.callback_query.message.chat.id),
              );
            }
          }
        } catch (err) {
          consecutiveErrors += 1;
          const msg = err instanceof Error ? err.message : String(err);
          if (consecutiveErrors === 1 || consecutiveErrors % 5 === 0) {
            console.error(`[x-growth-telegram] poll error (#${consecutiveErrors}):`, msg);
          }
          const delayMs = Math.min(30_000, 5_000 * Math.pow(2, Math.min(3, consecutiveErrors - 1)));
          await new Promise((r) => setTimeout(r, delayMs));
        }
      }
    };

    void pollLoop();
  }

  stopPolling(): void {
    this.running = false;
  }
}
