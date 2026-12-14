import { escapeHtml } from '../telegram.js';
import type { GrowthStore } from './db.js';

export interface AccountAnalyticsSummary {
  handle: string;
  accountType: 'personal' | 'brand';
  connectedIntegrationId: string | null;
  campaignPosts: {
    total: number;
    idea: number;
    draft: number;
    approved: number;
    scheduled: number;
    published: number;
    failed: number;
  };
  outboundQueue: {
    totalDiscovered: number;
    pending: number;
    saved: number;
    publishedManually: number;
    skipped: number;
    approvalRatePct: number;
  };
  inbound: {
    totalReceived: number;
    pending: number;
    repliedManually: number;
    highPriorityPending: number;
  };
  metrics: {
    trackedPosts: number;
    impressions: number;
    likes: number;
    replies: number;
    reposts: number;
    quotes: number;
    bookmarks: number;
    profileVisits: number;
    latestFollowers: number;
    engagementRatePct: number;
    phoenixQualityScore: number;
  };
}

export interface SystemAnalyticsReport {
  generatedAt: string;
  notificationsPaused: boolean;
  campaignsCount: number;
  accounts: AccountAnalyticsSummary[];
  totals: {
    postsPublished: number;
    postsScheduled: number;
    manualRepliesSent: number;
    outboundQueuePending: number;
    inboundPending: number;
    totalBookmarks: number;
    totalImpressions: number;
  };
}

export function buildAnalyticsReport(store: GrowthStore): SystemAnalyticsReport {
  const accounts = store.listAccounts();
  const campaigns = store.listCampaigns();
  const summaries: AccountAnalyticsSummary[] = [];

  let postsPublished = 0;
  let postsScheduled = 0;
  let manualRepliesSent = 0;
  let outboundQueuePending = 0;
  let inboundPending = 0;
  let totalBookmarks = 0;
  let totalImpressions = 0;

  for (const acct of accounts) {
    const cposts = store.listCampaignPosts({ handle: acct.handle });
    const countPostStatus = (s: string) => cposts.filter((p) => p.status === s).length;
    const published = countPostStatus('published');
    const scheduled = countPostStatus('scheduled');

    const outbound = store.listConversations({
      conversationType: 'outbound',
      handle: acct.handle,
      limit: 200,
    });
    const outPending = outbound.filter((c) => c.status === 'new' || c.status === 'remind_later').length;
    const outSaved = outbound.filter((c) => c.status === 'saved').length;
    const outPublished = outbound.filter((c) => c.status === 'published' || c.status === 'copied').length;
    const outSkipped = outbound.filter((c) => c.status === 'skipped').length;
    const decided = outPublished + outSkipped;
    const approvalRatePct = decided > 0 ? Math.round((outPublished / decided) * 100) : 0;

    const inbound = store.listConversations({
      conversationType: ['inbound_reply', 'inbound_mention'],
      handle: acct.handle,
      limit: 200,
    });
    const inPending = inbound.filter((c) => c.status === 'new' || c.status === 'saved' || c.status === 'remind_later').length;
    const inReplied = inbound.filter((c) => c.status === 'published' || c.status === 'copied').length;
    const inHighPending = inbound.filter(
      (c) => c.priority === 'high' && (c.status === 'new' || c.status === 'remind_later'),
    ).length;

    const metricsRows = store.listLatestMetricsByAccount(acct.id);
    const impressions = metricsRows.reduce((s, m) => s + m.impressions, 0);
    const likes = metricsRows.reduce((s, m) => s + m.likes, 0);
    const replies = metricsRows.reduce((s, m) => s + m.replies, 0);
    const reposts = metricsRows.reduce((s, m) => s + m.reposts, 0);
    const quotes = metricsRows.reduce((s, m) => s + m.quotes, 0);
    const bookmarks = metricsRows.reduce((s, m) => s + m.bookmarks, 0);
    const profileVisits = metricsRows.reduce((s, m) => s + m.profileVisits, 0);
    const latestFollowers = metricsRows[0]?.followersCount ?? 0;
    const engagementEvents = likes + replies + reposts + quotes + bookmarks;
    const engagementRatePct =
      impressions > 0 ? Math.round((engagementEvents / impressions) * 10_000) / 100 : 0;
    const phoenixQualityScore =
      bookmarks * 15 + replies * 10 + quotes * 10 + reposts * 2 + likes;

    postsPublished += published;
    postsScheduled += scheduled;
    manualRepliesSent += outPublished + inReplied;
    outboundQueuePending += outPending + outSaved;
    inboundPending += inPending;
    totalBookmarks += bookmarks;
    totalImpressions += impressions;

    summaries.push({
      handle: `@${acct.handle}`,
      accountType: acct.accountType,
      connectedIntegrationId: acct.connectedIntegrationId,
      campaignPosts: {
        total: cposts.length,
        idea: countPostStatus('idea'),
        draft: countPostStatus('draft') + countPostStatus('needs_review'),
        approved: countPostStatus('approved'),
        scheduled,
        published,
        failed: countPostStatus('failed'),
      },
      outboundQueue: {
        totalDiscovered: outbound.length,
        pending: outPending,
        saved: outSaved,
        publishedManually: outPublished,
        skipped: outSkipped,
        approvalRatePct,
      },
      inbound: {
        totalReceived: inbound.length,
        pending: inPending,
        repliedManually: inReplied,
        highPriorityPending: inHighPending,
      },
      metrics: {
        trackedPosts: metricsRows.length,
        impressions,
        likes,
        replies,
        reposts,
        quotes,
        bookmarks,
        profileVisits,
        latestFollowers,
        engagementRatePct,
        phoenixQualityScore,
      },
    });
  }

  return {
    generatedAt: new Date().toISOString(),
    notificationsPaused: store.isNotificationsPaused(),
    campaignsCount: campaigns.length,
    accounts: summaries,
    totals: {
      postsPublished,
      postsScheduled,
      manualRepliesSent,
      outboundQueuePending,
      inboundPending,
      totalBookmarks,
      totalImpressions,
    },
  };
}

export function renderAnalyticsDashboardHtml(store: GrowthStore): string {
  const report = buildAnalyticsReport(store);
  const topOutbound = store.listConversations({
    conversationType: 'outbound',
    status: ['new', 'saved'],
    limit: 8,
  });
  const pendingInbound = store.listConversations({
    conversationType: ['inbound_reply', 'inbound_mention'],
    status: ['new', 'saved'],
    limit: 8,
  });

  const accountCards = report.accounts
    .map(
      (a) => `
      <div class="card">
        <div class="row between">
          <div>
            <span class="badge ${a.accountType}">${escapeHtml(a.accountType.toUpperCase())}</span>
            <h2>${escapeHtml(a.handle)}</h2>
          </div>
          <span class="muted">${a.connectedIntegrationId ? 'Postiz connected' : 'Postiz not linked'}</span>
        </div>
        <div class="grid4">
          <div class="stat"><div class="label">Campaign</div><div class="val">${a.campaignPosts.scheduled} sched / ${a.campaignPosts.published} pub</div><div class="sub">${a.campaignPosts.total} total</div></div>
          <div class="stat"><div class="label">Outbound Queue</div><div class="val">${a.outboundQueue.pending + a.outboundQueue.saved} open</div><div class="sub">${a.outboundQueue.publishedManually} sent · ${a.outboundQueue.approvalRatePct}% approve</div></div>
          <div class="stat"><div class="label">Inbound Inbox</div><div class="val">${a.inbound.pending} pending</div><div class="sub">${a.inbound.highPriorityPending} high priority</div></div>
          <div class="stat"><div class="label">Phoenix Score</div><div class="val">${a.metrics.phoenixQualityScore}</div><div class="sub">${a.metrics.bookmarks} bm · ${a.metrics.impressions} imp</div></div>
        </div>
      </div>`,
    )
    .join('\n');

  const queueRows =
    topOutbound.length > 0
      ? topOutbound
          .map(
            (q) => `
          <div class="item">
            <div class="row between">
              <strong>@${escapeHtml(q.authorHandle)} → ${escapeHtml(q.accountHandle)}</strong>
              <span class="score">Score ${q.relevanceScore} · ${escapeHtml(q.topic ?? 'DeFi')}</span>
            </div>
            <p class="post">${escapeHtml(q.originalPostText.slice(0, 220))}</p>
            ${q.suggestion ? `<pre class="sug">${escapeHtml(q.suggestion.suggestedText)}</pre>` : ''}
            <a href="${escapeHtml(q.originalPostUrl)}" target="_blank" rel="noreferrer">Open on X ↗</a>
          </div>`,
          )
          .join('\n')
      : '<p class="muted">No pending outbound opportunities yet. Run <code>x_outbound_discover</code> from MCP.</p>';

  const inboundRows =
    pendingInbound.length > 0
      ? pendingInbound
          .map(
            (m) => `
          <div class="item">
            <div class="row between">
              <strong>@${escapeHtml(m.authorHandle)} → ${escapeHtml(m.accountHandle)}</strong>
              <span class="badge ${m.priority}">${escapeHtml((m.inboundCategory ?? 'mention').toUpperCase())}</span>
            </div>
            <p class="post">${escapeHtml(m.originalPostText.slice(0, 220))}</p>
            ${m.suggestion ? `<pre class="sug">${escapeHtml(m.suggestion.suggestedText)}</pre>` : ''}
            <a href="${escapeHtml(m.originalPostUrl)}" target="_blank" rel="noreferrer">Open thread ↗</a>
          </div>`,
          )
          .join('\n')
      : '<p class="muted">Inbox zero — no pending replies or mentions.</p>';

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>Setova Social Growth OS</title>
  <style>
    :root { --bg:#0B0E0C; --card:#121714; --line:rgba(242,245,239,.1); --ink:#F2F5EF; --muted:#8FA096; --lime:#D8FF40; --jade:#3FBF8A; }
    * { box-sizing:border-box; }
    body { margin:0; padding:32px 24px 64px; background:var(--bg); color:var(--ink); font:14px/1.5 -apple-system,BlinkMacSystemFont,Segoe UI,sans-serif; max-width:1120px; margin-inline:auto; }
    h1 { font-size:24px; margin:0 0 6px; letter-spacing:-.02em; }
    h2 { font-size:18px; margin:4px 0 0; }
    h3 { font-size:15px; margin:28px 0 12px; color:#D5DFD9; text-transform:uppercase; letter-spacing:.06em; }
    .muted { color:var(--muted); font-size:12.5px; }
    .row { display:flex; align-items:center; gap:12px; }
    .between { justify-content:space-between; }
    .card { background:var(--card); border:1px solid var(--line); border-radius:14px; padding:18px 20px; margin-top:16px; }
    .grid4 { display:grid; grid-template-columns:repeat(auto-fit,minmax(190px,1fr)); gap:12px; margin-top:14px; }
    .stat { background:rgba(255,255,255,.025); border:1px solid var(--line); border-radius:10px; padding:12px; }
    .label { color:var(--muted); font-size:11.5px; text-transform:uppercase; letter-spacing:.05em; }
    .val { font-size:18px; font-weight:600; margin-top:4px; }
    .sub { color:var(--muted); font-size:12px; margin-top:2px; }
    .badge { display:inline-block; padding:2px 8px; border-radius:999px; font-size:11px; font-weight:600; background:rgba(63,191,138,.15); color:var(--jade); }
    .badge.personal { background:rgba(216,255,64,.14); color:var(--lime); }
    .badge.high { background:rgba(248,113,113,.16); color:#FCA5A5; }
    .cols { display:grid; grid-template-columns:repeat(auto-fit,minmax(420px,1fr)); gap:18px; margin-top:8px; }
    .item { background:var(--card); border:1px solid var(--line); border-radius:12px; padding:14px 16px; margin-bottom:12px; }
    .post { margin:8px 0; color:#D8E2DC; }
    .sug { margin:8px 0; padding:10px 12px; background:#0A0D0B; border:1px solid var(--line); border-radius:8px; white-space:pre-wrap; font-family:ui-monospace,Menlo,monospace; font-size:12.5px; color:var(--lime); }
    .score { font-family:ui-monospace,Menlo,monospace; font-size:12px; color:var(--jade); }
    a { color:var(--jade); text-decoration:none; font-size:12.5px; }
    code { font-family:ui-monospace,Menlo,monospace; background:rgba(255,255,255,.06); padding:2px 5px; border-radius:4px; }
  </style>
</head>
<body>
  <div class="row between">
    <div>
      <h1>Setova Social Growth OS</h1>
      <div class="muted">Updated ${escapeHtml(report.generatedAt)} · Telegram alerts: <strong>${report.notificationsPaused ? 'PAUSED' : 'ACTIVE'}</strong> · Manual replies sent: <strong>${report.totals.manualRepliesSent}</strong></div>
    </div>
    <div class="muted">Campaigns: ${report.campaignsCount} · Queue open: ${report.totals.outboundQueuePending} · Inbound open: ${report.totals.inboundPending}</div>
  </div>

  ${accountCards}

  <div class="cols">
    <div>
      <h3>Inbound Replies &amp; Mentions</h3>
      ${inboundRows}
    </div>
    <div>
      <h3>Outbound Reply Queue (Top Ranked)</h3>
      ${queueRows}
    </div>
  </div>
</body>
</html>`;
}
