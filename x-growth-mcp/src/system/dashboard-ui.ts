/**
 * Interactive 6-tab Setova Social Growth OS Command Center UI.
 * Zero external CDN dependencies; all dynamic strings are HTML-escaped on render.
 */

export function renderDashboardLoginHtml(): string {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>Sign In · Setova Social Growth OS</title>
  <style>
    :root {
      --bg:#090C0A; --surface:#111613; --border:rgba(242,245,239,.1);
      --ink:#F2F5EF; --muted:#8FA096; --lime:#D8FF40; --jade:#3FBF8A; --danger:#F87171;
    }
    * { box-sizing:border-box; }
    body {
      margin:0; min-height:100vh; display:grid; place-items:center; padding:24px;
      background:radial-gradient(circle at 50% 0%, rgba(216,255,64,.08), transparent 55%), var(--bg);
      color:var(--ink); font:14px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",Inter,sans-serif;
    }
    .card {
      width:100%; max-width:420px; background:var(--surface); border:1px solid var(--border);
      border-radius:16px; padding:28px; box-shadow:0 24px 60px rgba(0,0,0,.5);
    }
    .brand { display:flex; align-items:center; gap:10px; margin-bottom:14px; }
    .dot { width:10px; height:10px; border-radius:999px; background:var(--lime); box-shadow:0 0 14px var(--lime); }
    h1 { font-size:20px; margin:0; letter-spacing:-.02em; }
    p { margin:8px 0 20px; color:var(--muted); font-size:13px; }
    label { display:block; font-size:12px; color:var(--muted); margin-bottom:6px; text-transform:uppercase; letter-spacing:.05em; }
    input {
      width:100%; padding:11px 13px; border-radius:10px; border:1px solid var(--border);
      background:#0A0E0C; color:var(--ink); font:13.5px ui-monospace,Menlo,monospace; outline:none;
    }
    input:focus { border-color:var(--lime); }
    button {
      margin-top:14px; width:100%; padding:11px 16px; border-radius:10px; border:none;
      background:var(--lime); color:#090C0A; font-weight:700; font-size:14px; cursor:pointer;
    }
    button:disabled { opacity:.6; cursor:not-allowed; }
    .err { margin-top:12px; color:var(--danger); font-size:12.5px; min-height:18px; }
  </style>
</head>
<body>
  <form class="card" id="loginForm">
    <div class="brand"><span class="dot"></span><h1>Setova Social Growth OS</h1></div>
    <p>Enter your <code>X_GROWTH_MCP_API_KEY</code> to open the Command Center. Your browser receives an HttpOnly session cookie so the key never stays in the URL.</p>
    <label for="apiKey">MCP API Key</label>
    <input id="apiKey" type="password" autocomplete="current-password" placeholder="Paste X_GROWTH_MCP_API_KEY..." required />
    <button type="submit" id="submitBtn">Unlock Command Center</button>
    <div class="err" id="err"></div>
  </form>
  <script>
    const form = document.getElementById('loginForm');
    const err = document.getElementById('err');
    const btn = document.getElementById('submitBtn');
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      err.textContent = '';
      btn.disabled = true;
      btn.textContent = 'Verifying...';
      try {
        const res = await fetch('/api/dashboard/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ apiKey: document.getElementById('apiKey').value.trim() }),
        });
        const data = await res.json();
        if (!res.ok || !data.ok) {
          throw new Error(data.error || 'Authentication failed');
        }
        window.location.href = '/dashboard';
      } catch (ex) {
        err.textContent = ex.message || 'Sign in failed';
        btn.disabled = false;
        btn.textContent = 'Unlock Command Center';
      }
    });
  </script>
</body>
</html>`;
}

export function renderDashboardAppHtml(initialState?: unknown): string {
  const initialJson =
    initialState !== undefined
      ? JSON.stringify(initialState).replace(/</g, '\\u003c').replace(/-->/g, '--\\u003e')
      : 'null';
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>Setova Social Growth OS · Command Center</title>
  <style>
    :root {
      --bg:#090C0A; --surface:#111613; --surface2:#161D19; --inset:#0B0F0D;
      --line:rgba(242,245,239,.09); --line-strong:rgba(242,245,239,.18);
      --ink:#F2F5EF; --muted:#8EA096; --lime:#D8FF40; --jade:#3FBF8A;
      --amber:#FBBF24; --red:#F87171; --blue:#60A5FA; --purple:#C084FC;
    }
    * { box-sizing:border-box; }
    body {
      margin:0; background:var(--bg); color:var(--ink);
      font:13.5px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",Inter,sans-serif;
      padding-bottom:80px;
    }
    a { color:var(--jade); text-decoration:none; }
    a:hover { text-decoration:underline; }
    code { font-family:ui-monospace,Menlo,monospace; background:rgba(255,255,255,.06); padding:1px 5px; border-radius:4px; font-size:12px; }

    /* Sticky Topbar */
    .topbar {
      position:sticky; top:0; z-index:40; backdrop-filter:blur(14px);
      background:rgba(9,12,10,.88); border-bottom:1px solid var(--line);
    }
    .topbar-inner {
      max-width:1280px; margin:0 auto; padding:12px 20px;
      display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:12px;
    }
    .brand { display:flex; align-items:center; gap:10px; }
    .brand-dot { width:9px; height:9px; border-radius:999px; background:var(--lime); box-shadow:0 0 12px var(--lime); }
    .brand-title { font-weight:700; font-size:15.5px; letter-spacing:-.02em; }
    .brand-sub { color:var(--muted); font-size:12px; }

    .pills { display:flex; flex-wrap:wrap; gap:6px; align-items:center; }
    .pill {
      display:inline-flex; align-items:center; gap:5px; padding:3px 9px; border-radius:999px;
      font-size:11.5px; font-weight:600; border:1px solid var(--line); background:var(--surface);
      color:var(--muted);
    }
    .pill.ok { color:var(--jade); border-color:rgba(63,191,138,.35); background:rgba(63,191,138,.1); }
    .pill.warn { color:var(--amber); border-color:rgba(251,191,36,.35); background:rgba(251,191,36,.1); }
    .pill.danger { color:var(--red); border-color:rgba(248,113,113,.4); background:rgba(248,113,113,.12); }
    .pill.lime { color:var(--lime); border-color:rgba(216,255,64,.35); background:rgba(216,255,64,.1); }
    .pill.blue { color:var(--blue); border-color:rgba(96,165,250,.35); background:rgba(96,165,250,.1); }
    .pill.purple { color:var(--purple); border-color:rgba(192,132,252,.35); background:rgba(192,132,252,.1); }

    .actions { display:flex; flex-wrap:wrap; gap:7px; align-items:center; }
    button, .btn {
      display:inline-flex; align-items:center; justify-content:center; gap:6px;
      padding:7px 12px; border-radius:9px; border:1px solid var(--line-strong);
      background:var(--surface2); color:var(--ink); font:600 12.5px/1.2 inherit;
      cursor:pointer; transition:border-color .15s, background .15s, opacity .15s;
    }
    button:hover, .btn:hover { border-color:rgba(242,245,239,.35); background:#1C2520; text-decoration:none; }
    button:disabled { opacity:.5; cursor:not-allowed; }
    button.primary { background:var(--lime); color:#090C0A; border-color:var(--lime); }
    button.primary:hover { background:#E2FF6A; }
    button.jade { background:rgba(63,191,138,.16); color:var(--jade); border-color:rgba(63,191,138,.4); }
    button.jade:hover { background:rgba(63,191,138,.25); }
    button.danger { background:rgba(248,113,113,.14); color:var(--red); border-color:rgba(248,113,113,.38); }
    button.danger:hover { background:rgba(248,113,113,.24); }
    button.sm { padding:5px 9px; font-size:12px; border-radius:7px; }
    button.ghost { background:transparent; border-color:var(--line); color:var(--muted); }
    button.ghost:hover { color:var(--ink); }

    /* Tabs */
    .tabs-wrap { max-width:1280px; margin:0 auto; padding:0 20px; border-top:1px solid var(--line); display:flex; gap:4px; overflow-x:auto; }
    .tab-btn {
      border:none; border-bottom:2px solid transparent; border-radius:0; background:transparent;
      color:var(--muted); padding:11px 14px; font-weight:600; font-size:13px; white-space:nowrap;
    }
    .tab-btn:hover { color:var(--ink); background:transparent; }
    .tab-btn.active { color:var(--lime); border-bottom-color:var(--lime); }
    .tab-cnt {
      display:inline-block; padding:1px 6px; border-radius:999px; font-size:11px;
      background:rgba(255,255,255,.08); color:var(--ink); margin-left:4px;
      font-variant-numeric:tabular-nums;
    }
    .tab-btn.active .tab-cnt { background:rgba(216,255,64,.16); color:var(--lime); }

    /* Main Container */
    .wrap { max-width:1280px; margin:20px auto 0; padding:0 20px; }
    .grid4 { display:grid; grid-template-columns:repeat(auto-fit,minmax(210px,1fr)); gap:12px; }
    .grid2 { display:grid; grid-template-columns:repeat(auto-fit,minmax(420px,1fr)); gap:14px; }
    @media (max-width:520px) { .grid2 { grid-template-columns:1fr; } }

    .card {
      background:var(--surface); border:1px solid var(--line); border-radius:14px;
      padding:16px 18px;
    }
    .card + .card { margin-top:14px; }
    .section-title {
      font-size:12px; font-weight:700; text-transform:uppercase; letter-spacing:.07em;
      color:var(--muted); margin:20px 0 10px; display:flex; align-items:center; justify-content:space-between;
    }
    .kpi-label { font-size:11.5px; color:var(--muted); text-transform:uppercase; letter-spacing:.05em; }
    .kpi-val { font-size:24px; font-weight:700; margin-top:4px; font-variant-numeric:tabular-nums; letter-spacing:-.02em; }
    .kpi-sub { font-size:12px; color:var(--muted); margin-top:2px; }

    .row { display:flex; align-items:center; gap:8px; flex-wrap:wrap; }
    .between { justify-content:space-between; }
    .muted { color:var(--muted); font-size:12.5px; }
    .mono { font-family:ui-monospace,Menlo,monospace; font-size:12px; }

    /* Filter Bar */
    .filters {
      display:flex; flex-wrap:wrap; gap:8px; align-items:center; margin-bottom:14px;
      padding:10px 12px; background:var(--surface); border:1px solid var(--line); border-radius:12px;
    }
    select, input[type="text"], input[type="number"], input[type="datetime-local"], input[type="date"], textarea {
      background:var(--inset); color:var(--ink); border:1px solid var(--line-strong);
      border-radius:8px; padding:7px 10px; font:13px/1.4 inherit; outline:none;
    }
    select:focus, input:focus, textarea:focus { border-color:var(--lime); }
    textarea { width:100%; resize:vertical; min-height:76px; font-family:ui-monospace,Menlo,monospace; font-size:12.5px; }

    /* Conversation / Post Item */
    .item-card {
      background:var(--surface); border:1px solid var(--line); border-radius:14px;
      padding:16px 18px; margin-bottom:12px;
    }
    .item-card.high { border-color:rgba(248,113,113,.38); }
    .parent-box {
      margin:8px 0; padding:8px 11px; border-left:2px solid var(--muted);
      background:rgba(255,255,255,.025); border-radius:0 8px 8px 0; font-size:12.5px; color:var(--muted);
    }
    .post-text { margin:9px 0; font-size:13.8px; color:#E4ECE7; white-space:pre-wrap; }
    .why-line { font-size:12px; color:var(--jade); margin:4px 0 10px; }

    .variant-tabs { display:flex; flex-wrap:wrap; gap:6px; margin:10px 0 8px; }
    .var-btn {
      padding:4px 10px; border-radius:999px; font-size:11.5px; font-weight:600;
      background:var(--inset); border:1px solid var(--line); color:var(--muted);
    }
    .var-btn.active { background:rgba(216,255,64,.14); border-color:rgba(216,255,64,.45); color:var(--lime); }

    .char-counter { font-family:ui-monospace,Menlo,monospace; font-size:11.5px; color:var(--muted); }
    .char-counter.over { color:var(--red); font-weight:700; }

    /* Table */
    .table-wrap { overflow-x:auto; border:1px solid var(--line); border-radius:12px; background:var(--surface); }
    table { width:100%; border-collapse:collapse; font-size:12.8px; }
    th, td { padding:10px 12px; text-align:left; border-bottom:1px solid var(--line); vertical-align:top; }
    th { font-size:11px; text-transform:uppercase; letter-spacing:.06em; color:var(--muted); background:rgba(255,255,255,.02); }
    tr:last-child td { border-bottom:none; }

    /* Meter Bar */
    .meter { height:7px; background:rgba(255,255,255,.08); border-radius:999px; overflow:hidden; margin-top:5px; }
    .meter > div { height:100%; background:var(--lime); border-radius:999px; transition:width .25s; }
    .meter.jade > div { background:var(--jade); }
    .meter.danger > div { background:var(--red); }

    /* Toast */
    .toast {
      position:fixed; bottom:20px; right:20px; z-index:90; max-width:420px;
      padding:11px 15px; border-radius:11px; border:1px solid var(--line-strong);
      background:#161E19; color:var(--ink); font-size:13px; box-shadow:0 16px 40px rgba(0,0,0,.55);
      display:none;
    }
    .toast.show { display:block; }
    .toast.ok { border-color:rgba(63,191,138,.5); }
    .toast.err { border-color:rgba(248,113,113,.6); color:#FECACA; }

    /* Modal */
    .modal-bg {
      position:fixed; inset:0; z-index:80; background:rgba(0,0,0,.72);
      display:none; place-items:center; padding:20px;
    }
    .modal-bg.open { display:grid; }
    .modal {
      width:100%; max-width:640px; max-height:85vh; overflow:auto;
      background:var(--surface); border:1px solid var(--line-strong); border-radius:16px; padding:20px;
    }
    .turn { padding:10px 12px; border-radius:10px; margin-bottom:8px; border:1px solid var(--line); }
    .turn.us { background:rgba(216,255,64,.07); border-color:rgba(216,255,64,.25); }
    .turn.them { background:var(--inset); }
    .empty { padding:26px; text-align:center; color:var(--muted); border:1px dashed var(--line); border-radius:12px; }
    .chips { display:flex; flex-wrap:wrap; gap:5px; margin-top:8px; }
    .chip { padding:2px 8px; border-radius:999px; font-size:11.5px; background:rgba(255,255,255,.06); color:#D5DFD9; }
  </style>
</head>
<body>
  <header class="topbar">
    <div class="topbar-inner">
      <div class="brand">
        <span class="brand-dot"></span>
        <div>
          <div class="brand-title">Setova Social Growth OS</div>
          <div class="brand-sub" id="subMeta">Loading live status...</div>
        </div>
      </div>

      <div class="pills" id="statusPills"></div>

      <div class="actions">
        <button class="sm jade" id="btnScanInbound" onclick="runScanInbound()">Scan Inbound</button>
        <button class="sm jade" id="btnDiscoverOutbound" onclick="runDiscoverOutbound()">Discover Outbound</button>
        <button class="sm" id="btnSyncPostiz" onclick="runSyncPostiz()">Sync Postiz</button>
        <button class="sm" id="btnPauseToggle" onclick="togglePause()">Pause All</button>
        <button class="sm ghost" onclick="loadState(true)">Refresh</button>
        <a class="btn sm ghost" id="postizLink" href="https://postiz.ai-cdn.xyz" target="_blank" rel="noreferrer">Postiz ↗</a>
        <button class="sm ghost" onclick="logout()">Sign Out</button>
      </div>
    </div>

    <nav class="tabs-wrap" id="tabsNav">
      <button class="tab-btn active" data-tab="overview" onclick="switchTab('overview')">Overview</button>
      <button class="tab-btn" data-tab="inbound" onclick="switchTab('inbound')">Inbound <span class="tab-cnt" id="cnt-inbound">0</span></button>
      <button class="tab-btn" data-tab="outbound" onclick="switchTab('outbound')">Outbound <span class="tab-cnt" id="cnt-outbound">0</span></button>
      <button class="tab-btn" data-tab="campaigns" onclick="switchTab('campaigns')">Campaigns <span class="tab-cnt" id="cnt-campaigns">0</span></button>
      <button class="tab-btn" data-tab="crm" onclick="switchTab('crm')">CRM <span class="tab-cnt" id="cnt-crm">0</span></button>
      <button class="tab-btn" data-tab="dispatch" onclick="switchTab('dispatch')">Dispatch &amp; Optimizer <span class="tab-cnt" id="cnt-dispatch">0</span></button>
    </nav>
  </header>

  <main class="wrap" id="appRoot">
    <div class="empty">Loading Command Center...</div>
  </main>

  <div class="toast" id="toast"></div>

  <div class="modal-bg" id="threadModal" onclick="if(event.target===this) closeModal()">
    <div class="modal">
      <div class="row between" style="margin-bottom:12px;">
        <strong id="modalTitle">Thread History</strong>
        <button class="sm ghost" onclick="closeModal()">Close</button>
      </div>
      <div id="modalBody"></div>
    </div>
  </div>

<script>
// Strip ?key=... from URL bar immediately once HttpOnly session cookie is set
if (window.location.search.includes('key=')) {
  try { window.history.replaceState(null, '', '/dashboard'); } catch {}
}
let STATE = ${initialJson};
let ACTIVE_TAB = localStorage.getItem('xgrowth_tab') || 'overview';
const FILTERS = {
  inboundAccount: 'all',
  inboundStatus: 'open',
  inboundSearch: '',
  outboundAccount: 'all',
  outboundStatus: 'open',
  outboundAction: 'all',
  outboundSearch: '',
  campaignId: '',
  postStatus: 'all',
  crmTier: 'all',
  crmSearch: '',
};
const DRAFT_STATE = {}; // convId -> { variantIdx, text }
const POST_EDIT_OPEN = {}; // postId -> bool
let SHOW_ADD_POST = false;

function esc(v) {
  return String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function fmtRel(iso) {
  if (!iso) return 'never';
  const ms = Date.now() - Date.parse(iso);
  if (!Number.isFinite(ms)) return iso;
  const abs = Math.abs(ms);
  const mins = Math.round(abs / 60000);
  const suffix = ms >= 0 ? 'ago' : 'from now';
  if (mins < 1) return 'just now';
  if (mins < 60) return mins + 'm ' + suffix;
  const hrs = Math.round(mins / 60);
  if (hrs < 48) return hrs + 'h ' + suffix;
  return Math.round(hrs / 24) + 'd ' + suffix;
}

function fmtDate(iso) {
  if (!iso) return '—';
  try {
    return new Date(iso).toLocaleString(undefined, { month:'short', day:'numeric', hour:'2-digit', minute:'2-digit' });
  } catch { return iso; }
}

let toastTimer = null;
function toast(msg, kind = 'ok') {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.className = 'toast show ' + kind;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.className = 'toast'; }, 4200);
}

async function api(path, options = {}) {
  const res = await fetch(path, {
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
    ...options,
  });
  if (res.status === 401) {
    window.location.href = '/dashboard';
    throw new Error('Session expired');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.ok === false) {
    throw new Error(data.error || ('Request failed (' + res.status + ')'));
  }
  return data;
}

async function loadState(showToast = false) {
  try {
    STATE = await api('/api/dashboard/state');
    if (!FILTERS.campaignId && STATE.campaigns.length > 0) {
      FILTERS.campaignId = STATE.campaigns[0].id;
    }
    renderTopbar();
    renderCurrentTab();
    if (showToast) toast('Dashboard refreshed');
  } catch (err) {
    toast(err.message || 'Failed to load state', 'err');
  }
}

function switchTab(tab) {
  ACTIVE_TAB = tab;
  localStorage.setItem('xgrowth_tab', tab);
  document.querySelectorAll('.tab-btn').forEach((b) => {
    b.classList.toggle('active', b.dataset.tab === tab);
  });
  renderCurrentTab();
}

function renderTopbar() {
  if (!STATE) return;
  const s = STATE.server;
  document.getElementById('subMeta').textContent =
    'v' + s.version + ' · ' + s.tools + ' MCP tools · updated ' + fmtRel(s.generatedAt);
  document.getElementById('postizLink').href = s.postizUrl || 'https://postiz.ai-cdn.xyz';

  const linkedCount = STATE.accounts.filter((a) => a.connectedIntegrationId).length;
  const pills = [];
  pills.push(linkedCount === STATE.accounts.length
    ? '<span class="pill ok">Postiz ' + linkedCount + '/' + STATE.accounts.length + ' X</span>'
    : '<span class="pill warn">Postiz ' + linkedCount + '/' + STATE.accounts.length + ' X</span>');
  pills.push(s.notificationsPaused
    ? '<span class="pill danger">PAUSED</span>'
    : '<span class="pill ok">Telegram Active</span>');
  pills.push(s.autoDispatchEnabled
    ? '<span class="pill lime">Phase C Auto-Dispatch ON</span>'
    : '<span class="pill">Copy-Only Mode</span>');
  if (s.schedulerEnabled) {
    pills.push('<span class="pill blue">Cron ' + s.inboundIntervalMinutes + 'm / ' + s.outboundIntervalHours + 'h</span>');
  }
  document.getElementById('statusPills').innerHTML = pills.join('');

  const pauseBtn = document.getElementById('btnPauseToggle');
  if (s.notificationsPaused) {
    pauseBtn.textContent = 'Resume All';
    pauseBtn.className = 'sm primary';
  } else {
    pauseBtn.textContent = 'Pause All';
    pauseBtn.className = 'sm danger';
  }

  // Tab counts
  const openIn = STATE.inbound.filter((c) => ['new', 'saved', 'remind_later'].includes(c.status)).length;
  const openOut = STATE.outbound.filter((c) => ['new', 'saved', 'remind_later'].includes(c.status)).length;
  const queuedDisp = STATE.dispatch.items.filter((d) => d.status === 'queued').length;
  document.getElementById('cnt-inbound').textContent = openIn;
  document.getElementById('cnt-outbound').textContent = openOut;
  document.getElementById('cnt-campaigns').textContent = STATE.campaignPosts.length;
  document.getElementById('cnt-crm').textContent = STATE.people.length;
  document.getElementById('cnt-dispatch').textContent = queuedDisp;

  document.querySelectorAll('.tab-btn').forEach((b) => {
    b.classList.toggle('active', b.dataset.tab === ACTIVE_TAB);
  });
}

function renderCurrentTab() {
  if (!STATE) return;
  const root = document.getElementById('appRoot');
  if (ACTIVE_TAB === 'overview') root.innerHTML = renderOverview();
  else if (ACTIVE_TAB === 'inbound') root.innerHTML = renderConversationsTab('inbound');
  else if (ACTIVE_TAB === 'outbound') root.innerHTML = renderConversationsTab('outbound');
  else if (ACTIVE_TAB === 'campaigns') root.innerHTML = renderCampaignsTab();
  else if (ACTIVE_TAB === 'crm') root.innerHTML = renderCrmTab();
  else if (ACTIVE_TAB === 'dispatch') root.innerHTML = renderDispatchOptimizerTab();
}

/* ==================== TAB 1: OVERVIEW ==================== */
function renderOverview() {
  const t = STATE.report.totals;
  const accountsHtml = STATE.report.accounts.map((a) => {
    const raw = STATE.accounts.find((x) => x.handle.toLowerCase() === a.handle.toLowerCase());
    const wl = raw ? raw.watchlist : [];
    return \`
      <div class="card">
        <div class="row between">
          <div class="row">
            <span class="pill \${a.accountType === 'personal' ? 'lime' : 'ok'}">\${esc(a.accountType.toUpperCase())}</span>
            <strong style="font-size:17px;">\${esc(a.handle)}</strong>
          </div>
          <span class="pill \${a.connectedIntegrationId ? 'ok' : 'warn'}">\${a.connectedIntegrationId ? 'Postiz Linked' : 'Not Linked'}</span>
        </div>
        <p class="muted" style="margin:8px 0 12px;">\${esc(raw ? raw.voiceRole : '')}</p>
        <div class="grid4" style="grid-template-columns:repeat(auto-fit,minmax(130px,1fr));">
          <div class="card" style="padding:10px 12px;background:var(--inset);">
            <div class="kpi-label">Campaign</div>
            <div style="font-size:16px;font-weight:700;margin-top:3px;">\${a.campaignPosts.scheduled} sched / \${a.campaignPosts.published} pub</div>
            <div class="muted">\${a.campaignPosts.approved} approved · \${a.campaignPosts.total} total</div>
          </div>
          <div class="card" style="padding:10px 12px;background:var(--inset);">
            <div class="kpi-label">Outbound</div>
            <div style="font-size:16px;font-weight:700;margin-top:3px;">\${a.outboundQueue.pending + a.outboundQueue.saved} open</div>
            <div class="muted">\${a.outboundQueue.publishedManually} sent · \${a.outboundQueue.approvalRatePct}% approve</div>
          </div>
          <div class="card" style="padding:10px 12px;background:var(--inset);">
            <div class="kpi-label">Inbound</div>
            <div style="font-size:16px;font-weight:700;margin-top:3px;">\${a.inbound.pending} pending</div>
            <div class="muted">\${a.inbound.highPriorityPending} high priority</div>
          </div>
          <div class="card" style="padding:10px 12px;background:var(--inset);">
            <div class="kpi-label">Phoenix Score</div>
            <div style="font-size:16px;font-weight:700;margin-top:3px;">\${a.metrics.phoenixQualityScore}</div>
            <div class="muted">\${a.metrics.bookmarks} bm · \${a.metrics.replies} rep</div>
          </div>
        </div>
        <div style="margin-top:12px;">
          <div class="muted">Watchlist (\${wl.length} handles):</div>
          <div class="chips">\${wl.slice(0, 14).map((h) => '<span class="chip">@' + esc(h) + '</span>').join('')}\${wl.length > 14 ? '<span class="chip">+' + (wl.length - 14) + ' more</span>' : ''}</div>
        </div>
      </div>\`;
  }).join('');

  const cursorsHtml = STATE.cursors.length
    ? \`<div class="table-wrap"><table>
        <thead><tr><th>Monitor Cursor</th><th>Last Success</th><th>Failures</th><th>Last Error</th></tr></thead>
        <tbody>\${STATE.cursors.map((c) => \`
          <tr>
            <td class="mono">\${esc(c.cursorKey)}</td>
            <td>\${esc(fmtRel(c.lastSuccessAt))} <span class="muted">(\${esc(fmtDate(c.lastSuccessAt))})</span></td>
            <td>\${c.consecutiveFailures > 0 ? '<span class="pill danger">' + c.consecutiveFailures + '</span>' : '<span class="pill ok">0</span>'}</td>
            <td class="muted">\${c.lastError ? esc(c.lastError) : '—'}</td>
          </tr>\`).join('')}
        </tbody></table></div>\`
    : '<div class="empty">No sync cursors recorded yet. Click <strong>Scan Inbound</strong> or <strong>Discover Outbound</strong> above to run your first scan.</div>';

  const notifsHtml = STATE.notifications.length
    ? \`<div class="table-wrap"><table>
        <thead><tr><th>Sent</th><th>Type</th><th>Account</th><th>Author</th><th>Status</th><th>Link</th></tr></thead>
        <tbody>\${STATE.notifications.map((n) => \`
          <tr>
            <td class="muted">\${esc(fmtRel(n.sentAt))}</td>
            <td><span class="pill">\${esc(n.notificationType)}</span></td>
            <td>\${esc(n.accountHandle)}</td>
            <td>@\${esc(n.authorHandle)}</td>
            <td><span class="pill \${n.status === 'failed' ? 'danger' : 'ok'}">\${esc(n.status)}</span></td>
            <td><a href="\${esc(n.originalPostUrl)}" target="_blank" rel="noreferrer">Open X ↗</a></td>
          </tr>\`).join('')}
        </tbody></table></div>\`
    : '<div class="empty">No Telegram alerts sent yet. High-priority inbound replies and top outbound picks appear here automatically.</div>';

  return \`
    <div class="grid4">
      <div class="card"><div class="kpi-label">Scheduled / Published</div><div class="kpi-val">\${t.postsScheduled} / \${t.postsPublished}</div><div class="kpi-sub">\${STATE.campaigns.length} campaign(s) · \${STATE.campaignPosts.length} posts</div></div>
      <div class="card"><div class="kpi-label">Outbound Queue Open</div><div class="kpi-val">\${t.outboundQueuePending}</div><div class="kpi-sub">Target 3–4 quality replies/day</div></div>
      <div class="card"><div class="kpi-label">Inbound Pending</div><div class="kpi-val">\${t.inboundPending}</div><div class="kpi-sub">\${t.manualRepliesSent} total replies sent</div></div>
      <div class="card"><div class="kpi-label">CRM &amp; Dispatch</div><div class="kpi-val">\${STATE.people.length} people</div><div class="kpi-sub">\${STATE.dispatch.items.filter((d) => d.status === 'queued').length} queued · \${t.totalBookmarks} bookmarks</div></div>
    </div>

    <div class="section-title"><span>Connected Accounts</span></div>
    <div class="grid2">\${accountsHtml}</div>

    <div class="section-title"><span>Scheduler &amp; Monitor Health</span></div>
    \${cursorsHtml}

    <div class="section-title"><span>Recent Telegram Alert Activity</span></div>
    \${notifsHtml}
  \`;
}

/* ==================== TABS 2 & 3: INBOUND & OUTBOUND ==================== */
function getConversationOptions(conv) {
  const alts = (conv.suggestion && conv.suggestion.alternativeSuggestions) || [];
  if (alts.length > 0) return alts;
  if (conv.suggestion && conv.suggestion.suggestedText) {
    return [{ style: 'insightful', text: conv.suggestion.suggestedText, charCount: conv.suggestion.suggestedText.length, auditStatus: 'PASS' }];
  }
  return [];
}

function getDraftForConv(conv) {
  if (!DRAFT_STATE[conv.id]) {
    const opts = getConversationOptions(conv);
    DRAFT_STATE[conv.id] = {
      variantIdx: 0,
      text: (conv.suggestion && conv.suggestion.suggestedText) || (opts[0] && opts[0].text) || '',
    };
  }
  return DRAFT_STATE[conv.id];
}

function renderConversationsTab(kind) {
  const isInbound = kind === 'inbound';
  const rawList = isInbound ? STATE.inbound : STATE.outbound;
  const acctFilter = isInbound ? FILTERS.inboundAccount : FILTERS.outboundAccount;
  const statusFilter = isInbound ? FILTERS.inboundStatus : FILTERS.outboundStatus;
  const search = (isInbound ? FILTERS.inboundSearch : FILTERS.outboundSearch).toLowerCase().trim();
  const actionFilter = FILTERS.outboundAction;

  const peopleByHandle = {};
  for (const p of STATE.people) peopleByHandle[p.handle.toLowerCase()] = p;

  const filtered = rawList.filter((c) => {
    if (acctFilter !== 'all' && c.accountHandle.toLowerCase() !== acctFilter.toLowerCase()) return false;
    if (statusFilter === 'open' && !['new', 'saved', 'remind_later'].includes(c.status)) return false;
    if (statusFilter !== 'open' && statusFilter !== 'all' && c.status !== statusFilter) return false;
    if (!isInbound && actionFilter !== 'all' && (c.recommendedAction || 'reply') !== actionFilter) return false;
    if (search) {
      const hay = (c.authorHandle + ' ' + c.originalPostText + ' ' + (c.topic || '') + ' ' + (c.whyRelevant || '')).toLowerCase();
      if (!hay.includes(search)) return false;
    }
    return true;
  });

  const filterBar = \`
    <div class="filters">
      <select onchange="FILTERS.\${isInbound ? 'inboundAccount' : 'outboundAccount'}=this.value; renderCurrentTab();">
        <option value="all" \${acctFilter === 'all' ? 'selected' : ''}>All Accounts</option>
        \${STATE.accounts.map((a) => '<option value="' + esc(a.handle) + '" ' + (acctFilter === a.handle ? 'selected' : '') + '>' + esc(a.handle) + '</option>').join('')}
      </select>
      <select onchange="FILTERS.\${isInbound ? 'inboundStatus' : 'outboundStatus'}=this.value; renderCurrentTab();">
        <option value="open" \${statusFilter === 'open' ? 'selected' : ''}>Open (New + Saved)</option>
        <option value="new" \${statusFilter === 'new' ? 'selected' : ''}>New Only</option>
        <option value="saved" \${statusFilter === 'saved' ? 'selected' : ''}>Saved</option>
        <option value="published" \${statusFilter === 'published' ? 'selected' : ''}>Published</option>
        <option value="skipped" \${statusFilter === 'skipped' ? 'selected' : ''}>Skipped</option>
        <option value="all" \${statusFilter === 'all' ? 'selected' : ''}>All Statuses</option>
      </select>
      \${!isInbound ? \`
      <select onchange="FILTERS.outboundAction=this.value; renderCurrentTab();">
        <option value="all" \${actionFilter === 'all' ? 'selected' : ''}>All Actions</option>
        <option value="reply" \${actionFilter === 'reply' ? 'selected' : ''}>Reply</option>
        <option value="quote_tweet" \${actionFilter === 'quote_tweet' ? 'selected' : ''}>Quote Tweet</option>
      </select>\` : ''}
      <input type="text" placeholder="Search author, topic, text..." value="\${esc(search)}"
        oninput="FILTERS.\${isInbound ? 'inboundSearch' : 'outboundSearch'}=this.value; renderCurrentTab();" style="min-width:220px;flex:1;" />
      <span class="muted">\${filtered.length} shown</span>
    </div>\`;

  if (!filtered.length) {
    return filterBar + \`<div class="empty">No \${isInbound ? 'inbound interactions' : 'outbound opportunities'} match this filter. Try clicking <strong>\${isInbound ? 'Scan Inbound' : 'Discover Outbound'}</strong> in the top bar.</div>\`;
  }

  const cards = filtered.map((c) => {
    const person = peopleByHandle[c.authorHandle.toLowerCase()];
    const opts = getConversationOptions(c);
    const draft = getDraftForConv(c);
    const chars = draft.text.length;
    const actionBadge = c.recommendedAction === 'quote_tweet'
      ? '<span class="pill purple">QUOTE TWEET</span>'
      : '<span class="pill blue">REPLY</span>';

    const variantBtns = opts.map((o, idx) => {
      const grox = typeof o.groxScore === 'number' ? ' · Grox ' + o.groxScore + '/3' : '';
      return \`<button class="var-btn \${draft.variantIdx === idx ? 'active' : ''}" onclick="selectVariant('\${esc(c.id)}', \${idx})">#\${idx + 1} \${esc(o.style)}\${esc(grox)}</button>\`;
    }).join('');

    const breakdownEntries = Object.entries(c.scoreBreakdown || {});
    const breakdownText = breakdownEntries.length
      ? breakdownEntries.map(([k, v]) => k + ': ' + v).join(' · ')
      : '';

    return \`
      <div class="item-card \${c.priority === 'high' ? 'high' : ''}">
        <div class="row between">
          <div class="row">
            <strong>@\${esc(c.authorHandle)}</strong>
            <span class="muted">(\${Number(c.authorFollowers || 0).toLocaleString()} followers)</span>
            <span class="muted">→</span>
            <span class="pill \${c.accountHandle === '@samywalters' ? 'lime' : 'ok'}">\${esc(c.accountHandle)}</span>
            \${person ? '<span class="pill purple">CRM: ' + esc(person.warmthTier.toUpperCase()) + (person.inCooldown ? ' · 48h cooldown' : '') + '</span>' : ''}
            \${isInbound && c.inboundCategory ? '<span class="pill ' + (c.priority === 'high' ? 'danger' : 'warn') + '">' + esc(c.inboundCategory.toUpperCase()) + '</span>' : ''}
            \${isInbound && c.inboundRelevance ? '<span class="pill">' + esc(c.inboundRelevance) + '</span>' : ''}
            \${!isInbound ? actionBadge : ''}
          </div>
          <div class="row">
            <span class="pill \${c.status === 'published' ? 'ok' : c.status === 'skipped' ? 'danger' : ''}">\${esc(c.status.toUpperCase())}</span>
            <span class="mono" style="color:var(--jade);">Score \${Math.round(c.relevanceScore)}</span>
            <span class="muted">\${esc(fmtRel(c.discoveredAt))}</span>
          </div>
        </div>

        \${c.parentPostText ? '<div class="parent-box"><strong>Original post:</strong> ' + esc(c.parentPostText.slice(0, 260)) + '</div>' : ''}
        <div class="post-text">\${esc(c.originalPostText)}</div>
        \${c.whyRelevant ? '<div class="why-line">Why relevant: ' + esc(c.whyRelevant) + (breakdownText ? ' (' + esc(breakdownText) + ')' : '') + '</div>' : ''}

        <div class="variant-tabs">\${variantBtns}</div>
        <textarea id="ta-\${esc(c.id)}" oninput="onDraftEdit('\${esc(c.id)}', this.value)">\${esc(draft.text)}</textarea>

        <div class="row between" style="margin-top:9px;">
          <div class="row">
            <button class="sm primary" onclick="copyDraft('\${esc(c.id)}')">Copy Reply</button>
            <button class="sm jade" onclick="queueDispatch('\${esc(c.id)}', '\${esc(c.recommendedAction === 'quote_tweet' ? 'quote_tweet' : 'reply')}')">Approve &amp; Queue</button>
            <button class="sm" onclick="updateConv('\${esc(c.id)}', 'published')">Mark Published</button>
            <button class="sm ghost" onclick="updateConv('\${esc(c.id)}', 'saved')">Save</button>
            <button class="sm ghost" onclick="updateConv('\${esc(c.id)}', 'remind_later')">Remind +4h</button>
            <button class="sm danger" onclick="updateConv('\${esc(c.id)}', 'skipped')">Skip</button>
          </div>
          <div class="row">
            <span class="char-counter \${chars > 280 ? 'over' : ''}" id="cc-\${esc(c.id)}">\${chars}/280</span>
            <button class="sm ghost" onclick="openThread('\${esc(c.id)}', '\${esc(c.authorHandle)}')">Thread</button>
            <a class="btn sm ghost" href="\${esc(c.originalPostUrl)}" target="_blank" rel="noreferrer">Open X ↗</a>
          </div>
        </div>
      </div>\`;
  }).join('');

  return filterBar + cards;
}

function selectVariant(convId, idx) {
  const conv = [...STATE.inbound, ...STATE.outbound].find((c) => c.id === convId);
  if (!conv) return;
  const opts = getConversationOptions(conv);
  const opt = opts[idx];
  if (!opt) return;
  DRAFT_STATE[convId] = { variantIdx: idx, text: opt.text };
  renderCurrentTab();
}

function onDraftEdit(convId, val) {
  if (!DRAFT_STATE[convId]) DRAFT_STATE[convId] = { variantIdx: 0, text: val };
  else DRAFT_STATE[convId].text = val;
  const cc = document.getElementById('cc-' + convId);
  if (cc) {
    cc.textContent = val.length + '/280';
    cc.className = 'char-counter' + (val.length > 280 ? ' over' : '');
  }
}

async function copyDraft(convId) {
  const ta = document.getElementById('ta-' + convId);
  const text = ta ? ta.value.trim() : '';
  if (!text) return toast('Reply text is empty', 'err');
  try {
    await navigator.clipboard.writeText(text);
    toast('Copied to clipboard — open X to paste');
  } catch {
    toast('Clipboard blocked — select text in box to copy', 'err');
  }
}

async function updateConv(convId, status) {
  const ta = document.getElementById('ta-' + convId);
  const editedSuggestionText = ta ? ta.value.trim() : undefined;
  try {
    await api('/api/dashboard/conversations/update', {
      method: 'POST',
      body: JSON.stringify({ id: convId, status, editedSuggestionText }),
    });
    toast('Marked ' + status);
    await loadState();
  } catch (err) {
    toast(err.message, 'err');
  }
}

async function queueDispatch(convId, actionType) {
  const ta = document.getElementById('ta-' + convId);
  const customText = ta ? ta.value.trim() : '';
  if (!customText) return toast('Reply text is empty', 'err');
  try {
    const res = await api('/api/dashboard/conversations/queue-dispatch', {
      method: 'POST',
      body: JSON.stringify({ conversationId: convId, customText, actionType }),
    });
    toast('Queued for ' + fmtDate(res.dispatchItem.scheduledSendAt) + ' (' + actionType + ')');
    await loadState();
  } catch (err) {
    toast(err.message, 'err');
  }
}

async function openThread(convId, handle) {
  document.getElementById('modalTitle').textContent = 'Thread & CRM · @' + handle;
  document.getElementById('modalBody').innerHTML = '<div class="muted">Loading history...</div>';
  document.getElementById('threadModal').classList.add('open');
  try {
    const qs = new URLSearchParams();
    if (convId) qs.set('conversationId', convId);
    if (handle) qs.set('handle', handle);
    const data = await api('/api/dashboard/conversations/thread?' + qs.toString());
    const p = data.person;
    let html = '';
    if (p) {
      html += \`<div class="card" style="margin-bottom:12px;background:var(--inset);">
        <div class="row between">
          <strong>@\${esc(p.handle)}</strong>
          <span class="pill purple">\${esc(p.warmthTier.toUpperCase())}</span>
        </div>
        <div class="muted" style="margin-top:4px;">Our replies: \${p.ourRepliesCount} · Their replies: \${p.theirRepliesCount} · Reply-back: \${Math.round(p.replyBackRate * 100)}%</div>
        \${p.notes ? '<div style="margin-top:6px;">' + esc(p.notes) + '</div>' : ''}
      </div>\`;
    }
    if (data.turns && data.turns.length) {
      html += data.turns.map((t) => \`
        <div class="turn \${t.speaker === 'us' ? 'us' : 'them'}">
          <div class="row between">
            <strong>\${t.speaker === 'us' ? 'Us (@' + esc(t.authorHandle) + ')' : '@' + esc(t.authorHandle)}</strong>
            <span class="muted">Turn #\${t.turnNumber} · \${esc(fmtDate(t.createdAt))}</span>
          </div>
          <div style="margin-top:5px;white-space:pre-wrap;">\${esc(t.text)}</div>
        </div>\`).join('');
    } else {
      html += '<div class="empty">No recorded back-and-forth turns yet for this thread.</div>';
    }
    document.getElementById('modalBody').innerHTML = html;
  } catch (err) {
    document.getElementById('modalBody').innerHTML = '<div class="empty">' + esc(err.message) + '</div>';
  }
}

function closeModal() {
  document.getElementById('threadModal').classList.remove('open');
}

/* ==================== TAB 4: CAMPAIGNS ==================== */
function renderCampaignsTab() {
  const campaigns = STATE.campaigns;
  const selectedId = FILTERS.campaignId || (campaigns[0] && campaigns[0].id) || '';
  const posts = STATE.campaignPosts.filter((p) => {
    if (selectedId && p.campaignId !== selectedId) return false;
    if (FILTERS.postStatus !== 'all' && p.status !== FILTERS.postStatus) return false;
    return true;
  });

  const approvedCount = STATE.campaignPosts.filter(
    (p) => (!selectedId || p.campaignId === selectedId) && p.status === 'approved',
  ).length;

  const controls = \`
    <div class="filters">
      <select onchange="FILTERS.campaignId=this.value; renderCurrentTab();">
        \${campaigns.length ? campaigns.map((c) => '<option value="' + esc(c.id) + '" ' + (c.id === selectedId ? 'selected' : '') + '>' + esc(c.name) + ' (' + esc(c.startDate) + ')</option>').join('') : '<option value="">No campaigns yet</option>'}
      </select>
      <select onchange="FILTERS.postStatus=this.value; renderCurrentTab();">
        \${['all', 'idea', 'draft', 'needs_review', 'approved', 'scheduled', 'published', 'failed'].map((st) => '<option value="' + st + '" ' + (FILTERS.postStatus === st ? 'selected' : '') + '>' + (st === 'all' ? 'All Statuses' : st.replace('_', ' ')) + '</option>').join('')}
      </select>
      <button class="sm primary" onclick="SHOW_ADD_POST=!SHOW_ADD_POST; renderCurrentTab();">\${SHOW_ADD_POST ? 'Close Composer' : '+ Add Post'}</button>
      <button class="sm" onclick="createNewCampaign()">+ Create 30-Day Campaign</button>
      \${approvedCount > 0 ? \`
        <button class="sm jade" onclick="pushApprovedToPostiz('draft')">Push \${approvedCount} Approved as Drafts</button>
        <button class="sm primary" onclick="pushApprovedToPostiz('schedule')">Schedule \${approvedCount} Approved in Postiz</button>
      \` : ''}
    </div>\`;

  const composer = SHOW_ADD_POST ? \`
    <div class="card" style="margin-bottom:14px;border-color:rgba(216,255,64,.35);">
      <strong style="display:block;margin-bottom:10px;">Add New Post to Campaign</strong>
      <div class="row" style="margin-bottom:8px;">
        <select id="npHandle">
          \${STATE.accounts.map((a) => '<option value="' + esc(a.rawHandle) + '">' + esc(a.handle) + ' (' + esc(a.accountType) + ')</option>').join('')}
        </select>
        <select id="npPillar">
          <option value="product_demo">product_demo</option>
          <option value="defi_education">defi_education</option>
          <option value="opinion_contrarian">opinion_contrarian</option>
          <option value="market_commentary">market_commentary</option>
          <option value="founder_update">founder_update</option>
          <option value="christmas">christmas</option>
        </select>
        <select id="npStatus">
          <option value="draft">draft</option>
          <option value="approved">approved</option>
          <option value="idea">idea</option>
        </select>
        <input type="datetime-local" id="npSchedule" />
      </div>
      <input type="text" id="npTitle" placeholder="Post title (internal label)" style="width:100%;margin-bottom:8px;" />
      <textarea id="npContent" placeholder="Write post copy (max 280 chars, zero hashtags/links/em-dashes)..." oninput="document.getElementById('npChars').textContent=this.value.length + '/280'"></textarea>
      <div class="row between" style="margin-top:8px;">
        <span class="char-counter" id="npChars">0/280</span>
        <div class="row">
          <button class="sm" onclick="auditNewPost()">Run Audit</button>
          <button class="sm primary" onclick="submitNewPost()">Save Post</button>
        </div>
      </div>
      <div id="npAuditOut" class="muted" style="margin-top:6px;"></div>
    </div>\` : '';

  if (!campaigns.length) {
    return controls + composer + '<div class="empty">No 30-day campaign yet. Click <strong>+ Create 30-Day Campaign</strong> to seed a full 30-post Setova calendar (19 @samywalters + 11 @setova_xyz, Dec 25 pinned).</div>';
  }

  const listHtml = posts.length
    ? posts.map((p) => {
        const isEditing = Boolean(POST_EDIT_OPEN[p.id]);
        const auditClass = p.auditStatus === 'PASS' ? 'ok' : p.auditStatus === 'FAIL' ? 'danger' : p.auditStatus === 'WARN' ? 'warn' : '';
        return \`
          <div class="item-card">
            <div class="row between">
              <div class="row">
                <span class="pill">Day \${p.dayNumber}</span>
                <span class="pill \${p.accountType === 'personal' ? 'lime' : 'ok'}">\${esc(p.accountHandle)}</span>
                <span class="pill">\${esc(p.contentPillar)}</span>
                \${p.hookCode ? '<span class="pill blue">' + esc(p.hookCode) + '</span>' : ''}
                \${p.auditStatus ? '<span class="pill ' + auditClass + '">Audit: ' + esc(p.auditStatus) + '</span>' : ''}
              </div>
              <div class="row">
                <span class="pill \${p.status === 'scheduled' || p.status === 'published' ? 'ok' : p.status === 'failed' ? 'danger' : p.status === 'approved' ? 'lime' : ''}">\${esc(p.status.toUpperCase())}</span>
                <span class="muted">\${p.scheduledAt ? esc(fmtDate(p.scheduledAt)) : 'Flexible'}</span>
              </div>
            </div>

            <div style="font-weight:600;margin-top:8px;">\${esc(p.title)}</div>
            \${isEditing ? \`
              <input type="text" id="pe-title-\${esc(p.id)}" value="\${esc(p.title)}" style="width:100%;margin-top:8px;" />
              <textarea id="pe-content-\${esc(p.id)}" style="margin-top:6px;">\${esc(p.content)}</textarea>
              <div class="row" style="margin-top:6px;">
                <select id="pe-status-\${esc(p.id)}">
                  \${['idea', 'draft', 'needs_review', 'approved', 'scheduled', 'published', 'archived'].map((st) => '<option value="' + st + '" ' + (p.status === st ? 'selected' : '') + '>' + st + '</option>').join('')}
                </select>
                <input type="text" id="pe-sched-\${esc(p.id)}" value="\${esc(p.scheduledAt || '')}" placeholder="ISO date e.g. 2026-12-20T14:00:00Z" style="min-width:240px;" />
                <button class="sm primary" onclick="savePostEdit('\${esc(p.id)}')">Save &amp; Audit</button>
                <button class="sm ghost" onclick="POST_EDIT_OPEN['\${esc(p.id)}']=false; renderCurrentTab();">Cancel</button>
              </div>
            \` : \`
              <div class="post-text">\${esc(p.content)}</div>
              \${p.lastError ? '<div class="muted" style="color:var(--red);">Error: ' + esc(p.lastError) + '</div>' : ''}
              <div class="row between" style="margin-top:10px;">
                <div class="row">
                  <button class="sm" onclick="POST_EDIT_OPEN['\${esc(p.id)}']=true; renderCurrentTab();">Edit</button>
                  \${p.status !== 'approved' && p.status !== 'scheduled' && p.status !== 'published'
                    ? '<button class="sm jade" onclick="quickPostStatus(\\'' + esc(p.id) + '\\', \\'approved\\')">Approve</button>' : ''}
                  \${p.status !== 'scheduled' && p.status !== 'published'
                    ? '<button class="sm" onclick="pushSinglePost(\\'' + esc(p.id) + '\\', \\'draft\\')">Postiz Draft</button><button class="sm primary" onclick="pushSinglePost(\\'' + esc(p.id) + '\\', \\'schedule\\')">Schedule in Postiz</button>' : ''}
                </div>
                <span class="muted">\${p.postizPostId ? 'Postiz ID: ' + esc(p.postizPostId) : (p.content.length + ' chars')}</span>
              </div>
            \`}
          </div>\`;
      }).join('')
    : '<div class="empty">No posts in this status filter.</div>';

  return controls + composer + listHtml;
}

async function createNewCampaign() {
  const startDate = new Date().toISOString().slice(0, 10);
  try {
    const res = await api('/api/dashboard/campaigns/create', {
      method: 'POST',
      body: JSON.stringify({ startDate }),
    });
    FILTERS.campaignId = res.campaign.id;
    toast('Created campaign with ' + res.postsCount + ' posts');
    await loadState();
  } catch (err) { toast(err.message, 'err'); }
}

async function auditNewPost() {
  const text = document.getElementById('npContent').value;
  try {
    const res = await api('/api/dashboard/audit-draft', { method: 'POST', body: JSON.stringify({ text }) });
    const a = res.audit;
    const out = document.getElementById('npAuditOut');
    out.textContent = 'Audit ' + a.status + ' (' + a.charCount + ' chars) · Blockers: ' + (a.blockers.join('; ') || 'none') + ' · Warnings: ' + (a.warnings.join('; ') || 'none');
  } catch (err) { toast(err.message, 'err'); }
}

async function submitNewPost() {
  const schedRaw = document.getElementById('npSchedule').value;
  const scheduledAt = schedRaw ? new Date(schedRaw).toISOString() : null;
  try {
    await api('/api/dashboard/campaigns/add-post', {
      method: 'POST',
      body: JSON.stringify({
        campaignId: FILTERS.campaignId || undefined,
        handle: document.getElementById('npHandle').value,
        contentPillar: document.getElementById('npPillar').value,
        status: document.getElementById('npStatus').value,
        title: document.getElementById('npTitle').value,
        content: document.getElementById('npContent').value,
        scheduledAt,
      }),
    });
    SHOW_ADD_POST = false;
    toast('Post added to campaign');
    await loadState();
  } catch (err) { toast(err.message, 'err'); }
}

async function savePostEdit(postId) {
  try {
    await api('/api/dashboard/campaigns/update-post', {
      method: 'POST',
      body: JSON.stringify({
        postId,
        title: document.getElementById('pe-title-' + postId).value,
        content: document.getElementById('pe-content-' + postId).value,
        status: document.getElementById('pe-status-' + postId).value,
        scheduledAt: document.getElementById('pe-sched-' + postId).value,
      }),
    });
    POST_EDIT_OPEN[postId] = false;
    toast('Post updated & audited');
    await loadState();
  } catch (err) { toast(err.message, 'err'); }
}

async function quickPostStatus(postId, status) {
  try {
    await api('/api/dashboard/campaigns/update-post', {
      method: 'POST',
      body: JSON.stringify({ postId, status }),
    });
    toast('Post marked ' + status);
    await loadState();
  } catch (err) { toast(err.message, 'err'); }
}

async function pushSinglePost(postId, mode) {
  try {
    const res = await api('/api/dashboard/campaigns/schedule-postiz', {
      method: 'POST',
      body: JSON.stringify({ postIds: [postId], mode }),
    });
    if (res.failed && res.failed.length) throw new Error(res.failed[0].error);
    if (res.skipped && res.skipped.length) throw new Error(res.skipped[0].reason);
    toast('Sent to Postiz (' + mode + ')');
    await loadState();
  } catch (err) { toast(err.message, 'err'); }
}

async function pushApprovedToPostiz(mode) {
  try {
    const res = await api('/api/dashboard/campaigns/schedule-postiz', {
      method: 'POST',
      body: JSON.stringify({ campaignId: FILTERS.campaignId || undefined, mode }),
    });
    toast('Scheduled: ' + res.scheduled.length + ' · Skipped: ' + res.skipped.length + ' · Failed: ' + res.failed.length);
    await loadState();
  } catch (err) { toast(err.message, 'err'); }
}

/* ==================== TAB 5: CRM ==================== */
function renderCrmTab() {
  const personalAcct = STATE.accounts.find((a) => a.accountType === 'personal') || STATE.accounts[0];
  const wlSet = new Set((personalAcct ? personalAcct.watchlist : []).map((h) => h.toLowerCase()));
  const q = FILTERS.crmSearch.toLowerCase().trim();
  const list = STATE.people.filter((p) => {
    if (FILTERS.crmTier !== 'all' && p.warmthTier !== FILTERS.crmTier) return false;
    if (q) {
      const hay = (p.handle + ' ' + p.displayName + ' ' + p.notes + ' ' + p.topics.join(' ')).toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const bar = \`
    <div class="filters">
      <select onchange="FILTERS.crmTier=this.value; renderCurrentTab();">
        <option value="all" \${FILTERS.crmTier === 'all' ? 'selected' : ''}>All Tiers</option>
        \${['vip', 'advocate', 'mutual', 'warm', 'engaged', 'stranger'].map((t) => '<option value="' + t + '" ' + (FILTERS.crmTier === t ? 'selected' : '') + '>' + t.toUpperCase() + '</option>').join('')}
      </select>
      <input type="text" placeholder="Search handle, topic, notes..." value="\${esc(FILTERS.crmSearch)}"
        oninput="FILTERS.crmSearch=this.value; renderCurrentTab();" style="min-width:220px;flex:1;" />
      <input type="text" id="newCrmHandle" placeholder="@handle to add" style="width:160px;" />
      <select id="newCrmTier">
        <option value="warm">warm</option>
        <option value="vip">vip</option>
        <option value="mutual">mutual</option>
        <option value="advocate">advocate</option>
      </select>
      <button class="sm primary" onclick="addCrmPerson()">+ Add Contact</button>
    </div>\`;

  if (!list.length) {
    return bar + '<div class="empty">No CRM contacts yet. Contacts are added automatically whenever you scan inbound replies or mark outbound replies published, or you can add VIP handles above.</div>';
  }

  const rows = list.map((p) => {
    const inWl = wlSet.has(p.handle.toLowerCase());
    return \`
      <tr>
        <td>
          <div><a href="https://x.com/\${esc(p.handle)}" target="_blank" rel="noreferrer"><strong>@\${esc(p.handle)}</strong></a></div>
          <div class="muted">\${Number(p.followers || 0).toLocaleString()} followers</div>
        </td>
        <td>
          <select onchange="updateCrmTier('\${esc(p.handle)}', this.value)" style="padding:4px 8px;font-size:12px;">
            \${['stranger', 'engaged', 'warm', 'mutual', 'advocate', 'vip'].map((t) => '<option value="' + t + '" ' + (p.warmthTier === t ? 'selected' : '') + '>' + t + '</option>').join('')}
          </select>
        </td>
        <td class="mono">\${p.ourRepliesCount} / \${p.theirRepliesCount} <span class="muted">(\${Math.round(p.replyBackRate * 100)}%)</span></td>
        <td>
          \${p.inCooldown
            ? '<span class="pill warn">Cooldown ' + esc(fmtRel(p.cooldownUntil)) + '</span> <button class="sm ghost" onclick="clearCooldown(\\'' + esc(p.handle) + '\\')">Clear</button>'
            : '<span class="pill ok">Ready</span>'}
        </td>
        <td>
          <button class="sm \${inWl ? 'jade' : 'ghost'}" onclick="toggleWatchlist('\${esc(personalAcct ? personalAcct.rawHandle : 'samywalters')}', '\${esc(p.handle)}', '\${inWl ? 'remove' : 'add'}')">\${inWl ? 'Watchlist ✓' : '+ Watchlist'}</button>
        </td>
        <td>
          <div class="row">
            <input type="text" id="note-\${esc(p.handle)}" value="\${esc(p.notes)}" placeholder="Add note..." style="width:180px;padding:4px 8px;font-size:12px;" />
            <button class="sm ghost" onclick="saveCrmNote('\${esc(p.handle)}')">Save</button>
            <button class="sm ghost" onclick="openThread('', '\${esc(p.handle)}')">Thread</button>
          </div>
        </td>
      </tr>\`;
  }).join('');

  return bar + \`
    <div class="table-wrap">
      <table>
        <thead><tr><th>Account</th><th>Warmth Tier</th><th>Us / Them (Rate)</th><th>48h Cooldown</th><th>Watchlist</th><th>Notes &amp; History</th></tr></thead>
        <tbody>\${rows}</tbody>
      </table>
    </div>\`;
}

async function addCrmPerson() {
  const handle = document.getElementById('newCrmHandle').value.trim();
  const warmthTier = document.getElementById('newCrmTier').value;
  if (!handle) return toast('Enter a handle', 'err');
  try {
    await api('/api/dashboard/crm/upsert', { method: 'POST', body: JSON.stringify({ handle, warmthTier }) });
    toast('Saved @' + handle.replace(/^@/, ''));
    await loadState();
  } catch (err) { toast(err.message, 'err'); }
}

async function updateCrmTier(handle, warmthTier) {
  try {
    await api('/api/dashboard/crm/upsert', { method: 'POST', body: JSON.stringify({ handle, warmthTier }) });
    toast('@' + handle + ' → ' + warmthTier);
    await loadState();
  } catch (err) { toast(err.message, 'err'); }
}

async function clearCooldown(handle) {
  try {
    await api('/api/dashboard/crm/upsert', { method: 'POST', body: JSON.stringify({ handle, clearCooldown: true }) });
    toast('Cleared 48h cooldown for @' + handle);
    await loadState();
  } catch (err) { toast(err.message, 'err'); }
}

async function saveCrmNote(handle) {
  const notes = document.getElementById('note-' + handle).value;
  try {
    await api('/api/dashboard/crm/upsert', { method: 'POST', body: JSON.stringify({ handle, notes }) });
    toast('Note saved');
  } catch (err) { toast(err.message, 'err'); }
}

async function toggleWatchlist(accountHandle, targetHandle, action) {
  try {
    await api('/api/dashboard/crm/watchlist', {
      method: 'POST',
      body: JSON.stringify({ accountHandle, targetHandle, action }),
    });
    toast((action === 'add' ? 'Added @' : 'Removed @') + targetHandle + ' watchlist');
    await loadState();
  } catch (err) { toast(err.message, 'err'); }
}

/* ==================== TAB 6: DISPATCH & OPTIMIZER ==================== */
function renderDispatchOptimizerTab() {
  const d = STATE.dispatch;
  const s = d.safety;
  const opt = STATE.optimizer;

  const capCards = Object.entries(d.usageByAccount).map(([handle, u]) => {
    const hrPct = Math.min(100, Math.round((u.lastHour / s.maxRepliesPerHour) * 100));
    const dayPct = Math.min(100, Math.round((u.lastDay / s.maxRepliesPerDay) * 100));
    return \`
      <div class="card" style="background:var(--inset);padding:12px 14px;">
        <strong>\${esc(handle)}</strong>
        <div style="margin-top:8px;" class="row between"><span class="muted">Last 1h</span><span class="mono">\${u.lastHour} / \${s.maxRepliesPerHour}</span></div>
        <div class="meter \${hrPct >= 100 ? 'danger' : 'jade'}"><div style="width:\${hrPct}%"></div></div>
        <div style="margin-top:8px;" class="row between"><span class="muted">Last 24h</span><span class="mono">\${u.lastDay} / \${s.maxRepliesPerDay}</span></div>
        <div class="meter \${dayPct >= 100 ? 'danger' : ''}"><div style="width:\${dayPct}%"></div></div>
      </div>\`;
  }).join('');

  const dispRows = d.items.length
    ? \`<div class="table-wrap" style="margin-top:12px;"><table>
        <thead><tr><th>Account</th><th>Action</th><th>Reply Text</th><th>Scheduled</th><th>Status</th><th></th></tr></thead>
        <tbody>\${d.items.map((item) => \`
          <tr>
            <td><strong>\${esc(item.accountHandle)}</strong></td>
            <td><span class="pill \${item.actionType === 'quote_tweet' ? 'purple' : 'blue'}">\${esc(item.actionType)}</span></td>
            <td>
              <div>\${esc(item.replyText.slice(0, 140))}</div>
              <div class="muted"><a href="\${esc(item.targetPostUrl)}" target="_blank" rel="noreferrer">Target post ↗</a>\${item.lastError ? ' · <span style="color:var(--red);">' + esc(item.lastError) + '</span>' : ''}</div>
            </td>
            <td class="muted">\${esc(fmtDate(item.scheduledSendAt))}</td>
            <td><span class="pill \${item.status === 'sent' ? 'ok' : item.status === 'failed' ? 'danger' : item.status === 'queued' ? 'lime' : 'warn'}">\${esc(item.status)}</span></td>
            <td>\${item.status === 'queued' ? '<button class="sm danger" onclick="cancelDispatch(\\'' + esc(item.id) + '\\')">Cancel</button>' : ''}</td>
          </tr>\`).join('')}
        </tbody></table></div>\`
    : '<div class="empty" style="margin-top:12px;">Dispatch queue is empty. Click <strong>Approve &amp; Queue</strong> on any Inbound or Outbound card to queue an approved reply with human jitter.</div>';

  const hooksHtml = opt.topHooks.length
    ? opt.topHooks.map((h) => \`
        <div style="margin-bottom:9px;">
          <div class="row between"><strong class="mono">\${esc(h.key)}</strong><span class="mono">avg \${h.avgPhoenixScore} (\${h.totalBookmarks} bm · \${h.totalReplies} rep · \${h.samples}x)</span></div>
          <div class="meter jade"><div style="width:\${Math.min(100, Math.round((h.avgPhoenixScore / Math.max(opt.topHooks[0].avgPhoenixScore, 1)) * 100))}%"></div></div>
        </div>\`).join('')
    : '<div class="muted">No hook outcomes logged yet.</div>';

  const pillarsHtml = opt.topPillars.length
    ? opt.topPillars.map((p) => \`
        <div style="margin-bottom:9px;">
          <div class="row between"><strong>\${esc(p.key)}</strong><span class="mono">avg \${p.avgPhoenixScore} (\${p.samples} posts)</span></div>
          <div class="meter"><div style="width:\${Math.min(100, Math.round((p.avgPhoenixScore / Math.max(opt.topPillars[0].avgPhoenixScore, 1)) * 100))}%"></div></div>
        </div>\`).join('')
    : '<div class="muted">No pillar outcomes logged yet.</div>';

  return \`
    <div class="card">
      <div class="row between">
        <div>
          <strong style="font-size:16px;">Phase C · Approved Dispatch Queue &amp; Guardrails</strong>
          <div class="muted">Awake hours: \${s.activeHoursStart}:00–\${s.activeHoursEnd}:00 (UTC+\${(s.timezoneOffsetMinutes/60).toFixed(1)}) · Jitter: \${s.minJitterMinutes}–\${s.maxJitterMinutes}m · Background auto-dispatch: <strong>\${d.enabled ? 'ENABLED' : 'COPY-ONLY (manual trigger available)'}</strong></div>
        </div>
        <div class="row">
          <button class="sm jade" onclick="processDispatchNow()">Process Due Now</button>
          <button class="sm danger" onclick="cancelDispatch()">Cancel All Queued</button>
        </div>
      </div>
      <div class="grid2" style="margin-top:12px;">\${capCards}</div>
      \${dispRows}
    </div>

    <div class="card" style="margin-top:16px;">
      <div class="row between">
        <div>
          <strong style="font-size:16px;">Phase D · Phoenix Closed-Loop Optimizer</strong>
          <div class="muted">Samples tracked: <strong>\${opt.totalSamples}</strong> · Outbound reply-back rate: <strong>\${opt.overallReplyBackRatePct}%</strong></div>
        </div>
        <div class="row">
          \${STATE.accounts.map((a) => '<button class="sm jade" onclick="applyWatchlistOpt(\\'' + esc(a.rawHandle) + '\\')">Auto-Tune ' + esc(a.handle) + ' Watchlist</button>').join('')}
        </div>
      </div>

      <div class="grid2" style="margin-top:14px;">
        <div class="card" style="background:var(--inset);">
          <div class="kpi-label" style="margin-bottom:10px;">Top Winning Hooks</div>
          \${hooksHtml}
        </div>
        <div class="card" style="background:var(--inset);">
          <div class="kpi-label" style="margin-bottom:10px;">Top Winning Pillars</div>
          \${pillarsHtml}
        </div>
      </div>

      <div class="grid2" style="margin-top:12px;">
        <div class="card" style="background:var(--inset);">
          <div class="kpi-label">Watchlist Tuning Candidates</div>
          <div style="margin-top:8px;"><strong>Promote:</strong> \${opt.watchlist.promoteCandidates.length ? opt.watchlist.promoteCandidates.map((p) => esc(p.handle) + ' (' + p.replyBackRate + '%)').join(', ') : '<span class="muted">none yet</span>'}</div>
          <div style="margin-top:6px;"><strong>Retire:</strong> \${opt.watchlist.retireCandidates.length ? opt.watchlist.retireCandidates.map((r) => esc(r.handle)).join(', ') : '<span class="muted">none</span>'}</div>
          <div style="margin-top:10px;" class="muted">\${opt.recommendations.map((r) => '→ ' + esc(r)).join('<br/>')}</div>
        </div>

        <div class="card" style="background:var(--inset);">
          <div class="kpi-label" style="margin-bottom:8px;">Log 48h Performance Outcome</div>
          <div class="row" style="margin-bottom:6px;">
            <select id="fbHandle">\${STATE.accounts.map((a) => '<option value="' + esc(a.rawHandle) + '">' + esc(a.handle) + '</option>').join('')}</select>
            <select id="fbType">
              <option value="campaign_post">campaign_post</option>
              <option value="outbound_reply">outbound_reply</option>
              <option value="inbound_reply">inbound_reply</option>
            </select>
            <input type="text" id="fbSourceId" placeholder="Post / Conv ID" style="flex:1;min-width:130px;" />
          </div>
          <div class="row" style="margin-bottom:8px;">
            <input type="number" id="fbBm" placeholder="Bookmarks" style="width:95px;" />
            <input type="number" id="fbRep" placeholder="Replies" style="width:85px;" />
            <input type="number" id="fbQt" placeholder="Quotes" style="width:85px;" />
            <input type="number" id="fbImp" placeholder="Impressions" style="width:110px;" />
            <label class="row muted" style="font-size:12px;"><input type="checkbox" id="fbRepliedBack" /> Replied back</label>
          </div>
          <button class="sm primary" onclick="submitOutcome()">Record Outcome</button>
        </div>
      </div>
    </div>
  \`;
}

async function processDispatchNow() {
  try {
    const res = await api('/api/dashboard/actions/process-dispatch', { method: 'POST', body: '{}' });
    if (res.paused) toast('System is PAUSED — resume first', 'err');
    else toast('Sent: ' + res.sent.length + ' · Deferred: ' + res.deferred.length + ' · Manual fallback: ' + res.manualFallback.length);
    await loadState();
  } catch (err) { toast(err.message, 'err'); }
}

async function cancelDispatch(id) {
  try {
    const res = await api('/api/dashboard/dispatch/cancel', { method: 'POST', body: JSON.stringify(id ? { id } : {}) });
    toast('Cancelled ' + res.cancelled + ' queued item(s)');
    await loadState();
  } catch (err) { toast(err.message, 'err'); }
}

async function applyWatchlistOpt(handle) {
  try {
    const res = await api('/api/dashboard/optimizer/apply-watchlist', { method: 'POST', body: JSON.stringify({ handle, dryRun: false }) });
    toast(res.account + ': promoted ' + res.promoted.length + ', retired ' + res.retired.length);
    await loadState();
  } catch (err) { toast(err.message, 'err'); }
}

async function submitOutcome() {
  try {
    const res = await api('/api/dashboard/optimizer/record-outcome', {
      method: 'POST',
      body: JSON.stringify({
        handle: document.getElementById('fbHandle').value,
        sourceType: document.getElementById('fbType').value,
        sourceId: document.getElementById('fbSourceId').value.trim(),
        bookmarks: Number(document.getElementById('fbBm').value) || 0,
        replies: Number(document.getElementById('fbRep').value) || 0,
        quotes: Number(document.getElementById('fbQt').value) || 0,
        impressions: Number(document.getElementById('fbImp').value) || 0,
        authorRepliedBack: document.getElementById('fbRepliedBack').checked,
      }),
    });
    toast('Recorded outcome · Phoenix score ' + res.record.phoenixScore);
    await loadState();
  } catch (err) { toast(err.message, 'err'); }
}

/* ==================== GLOBAL TOPBAR ACTIONS ==================== */
async function withBtn(id, label, fn) {
  const btn = document.getElementById(id);
  const orig = btn.textContent;
  btn.disabled = true;
  btn.textContent = label;
  try { await fn(); } finally { btn.disabled = false; btn.textContent = orig; }
}

function runScanInbound() {
  return withBtn('btnScanInbound', 'Scanning...', async () => {
    try {
      const r = await api('/api/dashboard/actions/scan-inbound', { method: 'POST', body: '{}' });
      toast('Inbound scan done: ' + r.actionable + ' actionable, ' + r.filteredOut + ' filtered, ' + r.alertsSent + ' Telegram alerts');
      await loadState();
    } catch (err) { toast(err.message, 'err'); }
  });
}

function runDiscoverOutbound() {
  return withBtn('btnDiscoverOutbound', 'Discovering...', async () => {
    try {
      const r = await api('/api/dashboard/actions/discover-outbound', {
        method: 'POST',
        body: JSON.stringify({ handle: 'samywalters', targetAddCount: 6 }),
      });
      toast('Outbound discovery: +' + r.insertedCount + ' new (' + r.queueTotalPending + ' open)');
      await loadState();
    } catch (err) { toast(err.message, 'err'); }
  });
}

function runSyncPostiz() {
  return withBtn('btnSyncPostiz', 'Syncing...', async () => {
    try {
      const r = await api('/api/dashboard/actions/sync-postiz', { method: 'POST', body: '{}' });
      toast('Postiz synced: ' + r.matched.length + ' matched of ' + r.integrationsCount + ' channel(s)');
      await loadState();
    } catch (err) { toast(err.message, 'err'); }
  });
}

async function togglePause() {
  if (!STATE) return;
  const next = !STATE.server.notificationsPaused;
  try {
    await api('/api/dashboard/actions/pause', { method: 'POST', body: JSON.stringify({ paused: next }) });
    toast(next ? 'PAUSED Telegram alerts & Phase C dispatch' : 'RESUMED Telegram alerts & dispatch');
    await loadState();
  } catch (err) { toast(err.message, 'err'); }
}

async function logout() {
  await fetch('/api/dashboard/logout', { method: 'POST' });
  window.location.href = '/dashboard';
}

if (STATE) {
  if (!FILTERS.campaignId && STATE.campaigns && STATE.campaigns.length > 0) {
    FILTERS.campaignId = STATE.campaigns[0].id;
  }
  renderTopbar();
  renderCurrentTab();
} else {
  loadState();
}
setInterval(() => { if (!document.hidden) loadState(false); }, 60000);
</script>
</body>
</html>`;
}
