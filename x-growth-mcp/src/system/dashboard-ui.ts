/**
 * Interactive 7-tab Setova Social Growth OS Command Center UI.
 * Zero external CDN dependencies; all dynamic strings are HTML-escaped on render.
 */

export function renderDashboardLoginHtml(): string {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>Sign In · Social Growth OS</title>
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
    <div class="brand"><span class="dot"></span><h1>Social Growth OS</h1></div>
    <p>Enter your <code>X_GROWTH_MCP_API_KEY</code> to open the Command Center. Sets an HttpOnly session cookie so the key never stays in the URL.</p>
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
        if (!res.ok || !data.ok) throw new Error(data.error || 'Authentication failed');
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
  <title>Setova Social Growth OS · Workbench</title>
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
  <link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=JetBrains+Mono:wght@400;600&family=Space+Grotesk:wght@600;700&display=swap" rel="stylesheet" />
  <style>
    :root {
      --bg:#090C0A; --rail:#0C100D; --surface:#111613; --surface2:#171F1A; --inset:#0A0E0B;
      --line:rgba(242,245,239,.08); --line-strong:rgba(242,245,239,.16);
      --ink:#F2F5EF; --ink2:#D0DBD4; --muted:#7D8E84;
      --lime:#D8FF40; --jade:#3FBF8A; --amber:#FBBF24; --red:#F87171; --blue:#60A5FA; --purple:#C084FC;
    }
    * { box-sizing:border-box; }
    body {
      margin:0;
      background:var(--bg);
      color:var(--ink);
      font:13.5px/1.52 "Inter",-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;
      -webkit-font-smoothing:antialiased;
    }
    details.accordion {
      background:var(--surface); border:1px solid var(--line); border-radius:12px;
      padding:14px 18px; margin-top:14px;
    }
    details.accordion > summary {
      cursor:pointer; font-weight:700; font-size:14px; list-style:none;
      display:flex; align-items:center; justify-content:space-between; user-select:none;
      font-family:"Space Grotesk","Inter",sans-serif;
    }
    details.accordion > summary::-webkit-details-marker { display:none; }
    details.accordion > summary::after { content:"▾"; color:var(--muted); font-size:13px; transition:transform .15s; }
    details.accordion[open] > summary::after { transform:rotate(180deg); }
    details.accordion[open] > summary { margin-bottom:14px; padding-bottom:10px; border-bottom:1px solid var(--line); }
    a { color:var(--jade); text-decoration:none; }
    a:hover { text-decoration:underline; }
    code { font-family:"JetBrains Mono",ui-monospace,Menlo,monospace; background:rgba(255,255,255,.06); padding:1px 5px; border-radius:4px; font-size:11.8px; }

    /* Shell Architecture: Persistent Left Rail + Operational Top Strip + Workspace */
    .app-shell { display:flex; min-height:100vh; }
    .sidebar {
      width:240px; flex-shrink:0; background:var(--rail); border-right:1px solid var(--line);
      display:flex; flex-direction:column; position:sticky; top:0; height:100vh; overflow-y:auto;
      z-index:50; transition:transform .18s ease;
    }
    .sidebar-head {
      padding:16px 16px 14px; border-bottom:1px solid var(--line);
      display:flex; align-items:center; justify-content:space-between; gap:10px;
    }
    .brand { display:flex; align-items:center; gap:10px; }
    .brand-dot { width:8px; height:8px; border-radius:999px; background:var(--lime); flex-shrink:0; }
    .brand-title { font-family:"Space Grotesk","Inter",sans-serif; font-weight:700; font-size:14.5px; letter-spacing:-.025em; }
    .brand-sub { color:var(--muted); font-size:11px; margin-top:2px; font-family:"JetBrains Mono",ui-monospace,monospace; }
    .nav-scroll { flex:1; padding:10px 10px 14px; }
    .nav-group { font-size:10px; font-weight:700; text-transform:uppercase; letter-spacing:.1em; color:var(--muted); padding:12px 10px 5px; }
    .tab-btn {
      width:100%; display:flex; align-items:center; justify-content:space-between;
      border:1px solid transparent; border-radius:8px; background:transparent;
      color:var(--muted); padding:8px 10px; font-weight:500; font-size:13px; text-align:left;
      margin-bottom:2px; transition:background .12s, color .12s, border-color .12s;
    }
    .tab-btn:hover { color:var(--ink); background:rgba(255,255,255,.035); border-color:transparent; }
    .tab-btn.active {
      color:#090C0A; background:var(--lime); border-color:var(--lime); font-weight:700;
    }
    .tab-cnt {
      display:inline-block; padding:1px 6px; border-radius:999px; font-size:10.5px;
      background:rgba(255,255,255,.08); color:var(--ink2);
      font-family:"JetBrains Mono",ui-monospace,monospace; font-variant-numeric:tabular-nums;
    }
    .tab-btn.active .tab-cnt { background:rgba(9,12,10,.16); color:#090C0A; }
    .sidebar-foot {
      padding:10px 12px 14px; border-top:1px solid var(--line);
    }
    .quick-voice {
      display:flex; align-items:center; justify-content:space-between; width:100%;
      padding:6px 8px; border-radius:7px; background:var(--inset); border:1px solid var(--line);
      color:var(--ink2); font-size:12px; margin-top:5px; text-align:left;
    }
    .quick-voice:hover { border-color:var(--lime); color:var(--ink); background:var(--surface2); }

    .main-col { flex:1; min-width:0; display:flex; flex-direction:column; padding-bottom:84px; }
    .topbar {
      position:sticky; top:0; z-index:40; backdrop-filter:blur(12px);
      background:rgba(9,12,10,.9); border-bottom:1px solid var(--line);
    }
    .topbar-inner {
      padding:10px 22px;
      display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:10px;
    }
    .nav-mobile-btn { display:none; }
    .nav-backdrop { display:none; position:fixed; inset:0; background:rgba(0,0,0,.6); z-index:45; }

    .pills { display:flex; flex-wrap:wrap; gap:6px; align-items:center; }
    .pill {
      display:inline-flex; align-items:center; gap:5px; padding:2.5px 8.5px; border-radius:999px;
      font-size:11px; font-weight:600; border:1px solid var(--line); background:var(--surface);
      color:var(--muted); letter-spacing:.01em;
    }
    .pill.ok { color:var(--jade); border-color:rgba(63,191,138,.32); background:rgba(63,191,138,.1); }
    .pill.warn { color:var(--amber); border-color:rgba(251,191,36,.32); background:rgba(251,191,36,.1); }
    .pill.danger { color:var(--red); border-color:rgba(248,113,113,.38); background:rgba(248,113,113,.12); }
    .pill.lime { color:var(--lime); border-color:rgba(216,255,64,.32); background:rgba(216,255,64,.1); }
    .pill.blue { color:var(--blue); border-color:rgba(96,165,250,.32); background:rgba(96,165,250,.1); }
    .pill.purple { color:var(--purple); border-color:rgba(192,132,252,.32); background:rgba(192,132,252,.1); }

    .actions { display:flex; flex-wrap:wrap; gap:6px; align-items:center; }
    button, .btn {
      display:inline-flex; align-items:center; justify-content:center; gap:5px;
      padding:7px 12px; border-radius:8px; border:1px solid var(--line-strong);
      background:var(--surface2); color:var(--ink); font:600 12.2px/1.2 inherit;
      cursor:pointer; transition:border-color .14s, background .14s, transform .08s;
    }
    button:hover, .btn:hover { border-color:rgba(242,245,239,.34); background:#1D2620; text-decoration:none; }
    button:active { transform:translateY(0.5px); }
    button:disabled { opacity:.48; cursor:not-allowed; }
    button.primary { background:var(--lime); color:#090C0A; border-color:var(--lime); }
    button.primary:hover { background:#E3FF6B; }
    button.jade { background:rgba(63,191,138,.14); color:var(--jade); border-color:rgba(63,191,138,.36); }
    button.jade:hover { background:rgba(63,191,138,.24); }
    button.purple { background:rgba(192,132,252,.14); color:var(--purple); border-color:rgba(192,132,252,.36); }
    button.purple:hover { background:rgba(192,132,252,.24); }
    button.danger { background:rgba(248,113,113,.12); color:var(--red); border-color:rgba(248,113,113,.34); }
    button.danger:hover { background:rgba(248,113,113,.22); }
    button.sm { padding:5px 9.5px; font-size:11.8px; border-radius:7px; }
    button.xs { padding:3px 7.5px; font-size:11px; border-radius:6px; }
    button.ghost { background:transparent; border-color:var(--line); color:var(--muted); }
    button.ghost:hover { color:var(--ink); border-color:var(--line-strong); }

    /* Layout */
    .wrap { max-width:1180px; width:100%; margin:20px auto 0; padding:0 24px; }
    .grid4 { display:grid; grid-template-columns:repeat(auto-fit,minmax(200px,1fr)); gap:12px; }
    .grid3 { display:grid; grid-template-columns:repeat(auto-fit,minmax(250px,1fr)); gap:12px; }
    .grid2 { display:grid; grid-template-columns:repeat(auto-fit,minmax(410px,1fr)); gap:14px; }
    @media (max-width:960px) {
      .sidebar { position:fixed; left:0; top:0; bottom:0; transform:translateX(-100%); }
      .sidebar.open { transform:translateX(0); }
      .nav-backdrop.open { display:block; }
      .nav-mobile-btn { display:inline-flex; }
    }
    @media (max-width:560px) { .grid2 { grid-template-columns:1fr; } .topbar-inner, .wrap { padding-inline:14px; } }

    .card {
      background:linear-gradient(180deg, rgba(255,255,255,.018), rgba(255,255,255,0)), var(--surface);
      border:1px solid var(--line); border-radius:15px;
      padding:17px 19px; box-shadow:0 8px 24px rgba(0,0,0,.22);
    }
    .card + .card { margin-top:14px; }
    .subcard { background:var(--inset); border:1px solid var(--line); border-radius:11px; padding:12px 14px; }
    .section-title {
      font-size:11.5px; font-weight:700; text-transform:uppercase; letter-spacing:.08em;
      color:var(--muted); margin:22px 0 10px; display:flex; align-items:center; justify-content:space-between;
    }
    .kpi-label { font-size:11px; color:var(--muted); text-transform:uppercase; letter-spacing:.06em; font-weight:600; }
    .kpi-val { font-size:23px; font-weight:700; margin-top:4px; font-variant-numeric:tabular-nums; letter-spacing:-.02em; }
    .kpi-sub { font-size:12px; color:var(--muted); margin-top:2px; }

    .row { display:flex; align-items:center; gap:8px; flex-wrap:wrap; }
    .between { justify-content:space-between; }
    .muted { color:var(--muted); font-size:12.2px; }
    .mono { font-family:ui-monospace,Menlo,monospace; font-size:12px; }

    /* Filters */
    .filters {
      display:flex; flex-wrap:wrap; gap:8px; align-items:center; margin-bottom:14px;
      padding:10px 12px; background:var(--surface); border:1px solid var(--line); border-radius:12px;
    }
    select, input[type="text"], input[type="url"], input[type="number"], input[type="datetime-local"], input[type="date"], textarea {
      background:var(--inset); color:var(--ink); border:1px solid var(--line-strong);
      border-radius:8px; padding:7px 10px; font:13px/1.4 inherit; outline:none;
    }
    select:focus, input:focus, textarea:focus { border-color:var(--lime); }
    textarea { width:100%; resize:vertical; min-height:66px; font-family:ui-monospace,Menlo,monospace; font-size:12.5px; }
    label.field { display:block; margin-bottom:10px; }
    label.field > span { display:block; font-size:11.5px; color:var(--muted); margin-bottom:4px; font-weight:600; text-transform:uppercase; letter-spacing:.04em; }

    /* Post Cards (Polished + Clamped) */
    .item-card {
      background:var(--surface); border:1px solid var(--line); border-radius:14px;
      padding:15px 17px; margin-bottom:12px; transition:border-color .15s;
    }
    .item-card:hover { border-color:rgba(242,245,239,.18); }
    .item-card.high { border-left:3px solid var(--red); }

    .post-box {
      margin:10px 0 8px; padding:11px 13px; background:var(--inset);
      border:1px solid var(--line); border-radius:10px;
    }
    .parent-box {
      margin-bottom:8px; padding:7px 10px; border-left:2px solid var(--muted);
      background:rgba(255,255,255,.025); border-radius:0 7px 7px 0; font-size:12px; color:var(--muted);
    }
    .post-text { font-size:13.6px; color:#E7EFEA; white-space:pre-wrap; line-height:1.52; }
    .post-text.clamped {
      display:-webkit-box; -webkit-line-clamp:3; -webkit-box-orient:vertical; overflow:hidden;
    }
    .expand-link {
      background:none; border:none; padding:4px 0 0; color:var(--lime); font-size:11.8px; font-weight:600;
      cursor:pointer;
    }
    .expand-link:hover { background:none; text-decoration:underline; }

    .why-line { font-size:11.8px; color:var(--jade); margin:6px 0 0; }

    .reply-zone {
      margin-top:10px; padding:10px 12px; background:rgba(216,255,64,.025);
      border:1px solid rgba(216,255,64,.12); border-radius:10px;
    }
    .variant-tabs { display:flex; flex-wrap:wrap; gap:6px; margin-bottom:8px; align-items:center; justify-content:space-between; }
    .var-btn {
      padding:4px 10px; border-radius:999px; font-size:11.3px; font-weight:600;
      background:var(--inset); border:1px solid var(--line); color:var(--muted);
    }
    .var-btn.active { background:rgba(216,255,64,.15); border-color:rgba(216,255,64,.48); color:var(--lime); }
    .char-counter { font-family:ui-monospace,Menlo,monospace; font-size:11.5px; color:var(--muted); }
    .char-counter.over { color:var(--red); font-weight:700; }

    /* Prompt Pre */
    pre.prompt-view {
      margin:0; padding:14px; background:var(--inset); border:1px solid var(--line);
      border-radius:10px; white-space:pre-wrap; word-break:break-word;
      font:12px/1.55 ui-monospace,Menlo,monospace; color:#CFE3D7; max-height:420px; overflow:auto;
    }

    /* Table */
    .table-wrap { overflow-x:auto; border:1px solid var(--line); border-radius:12px; background:var(--surface); }
    table { width:100%; border-collapse:collapse; font-size:12.6px; }
    th, td { padding:10px 12px; text-align:left; border-bottom:1px solid var(--line); vertical-align:middle; }
    th { font-size:10.8px; text-transform:uppercase; letter-spacing:.06em; color:var(--muted); background:rgba(255,255,255,.02); }
    tr:last-child td { border-bottom:none; }

    /* Meter */
    .meter { height:7px; background:rgba(255,255,255,.08); border-radius:999px; overflow:hidden; margin-top:5px; }
    .meter > div { height:100%; background:var(--lime); border-radius:999px; transition:width .25s; }
    .meter.jade > div { background:var(--jade); }
    .meter.danger > div { background:var(--red); }

    /* Toast */
    .toast {
      position:fixed; bottom:20px; right:20px; z-index:90; max-width:440px;
      padding:11px 15px; border-radius:11px; border:1px solid var(--line-strong);
      background:#151E19; color:var(--ink); font-size:12.8px; box-shadow:0 16px 40px rgba(0,0,0,.55);
      display:none;
    }
    .toast.show { display:block; }
    .toast.ok { border-color:rgba(63,191,138,.55); }
    .toast.err { border-color:rgba(248,113,113,.65); color:#FECACA; }

    /* Modal */
    .modal-bg {
      position:fixed; inset:0; z-index:80; background:rgba(0,0,0,.74);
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
    .chip { padding:2px 8px; border-radius:999px; font-size:11.3px; background:rgba(255,255,255,.06); color:var(--ink2); }
  </style>
</head>
<body>
  <div class="nav-backdrop" id="navBackdrop" onclick="toggleMobileNav(false)"></div>
  <div class="app-shell">
    <aside class="sidebar" id="sidebar">
      <div class="sidebar-head">
        <div class="brand">
          <span class="brand-dot"></span>
          <div>
            <div class="brand-title">Setova Social</div>
            <div class="brand-sub" id="subMeta">Loading live status...</div>
          </div>
        </div>
        <button class="xs ghost nav-mobile-btn" onclick="toggleMobileNav(false)" aria-label="Close navigation">✕</button>
      </div>

      <nav class="nav-scroll" id="tabsNav" aria-label="Primary workbench sections">
        <div class="nav-group">Daily</div>
        <button class="tab-btn active" data-tab="overview" onclick="switchTab('overview')"><span>Overview</span></button>
        <button class="tab-btn" data-tab="inbound" onclick="switchTab('inbound')"><span>Replies to Me</span><span class="tab-cnt" id="cnt-inbound">0</span></button>
        <button class="tab-btn" data-tab="outbound" onclick="switchTab('outbound')"><span>Posts to Reply To</span><span class="tab-cnt" id="cnt-outbound">0</span></button>
        <button class="tab-btn" data-tab="dispatch" onclick="switchTab('dispatch')"><span>Scheduled Queue</span><span class="tab-cnt" id="cnt-dispatch">0</span></button>

        <div class="nav-group">Create</div>
        <button class="tab-btn" data-tab="voices" onclick="switchTab('voices')"><span>Voices</span><span class="tab-cnt" id="cnt-voices">0</span></button>
        <button class="tab-btn" data-tab="campaigns" onclick="switchTab('campaigns')"><span>Campaigns</span><span class="tab-cnt" id="cnt-campaigns">0</span></button>
        <button class="tab-btn" data-tab="playbooks" onclick="switchTab('playbooks')"><span>Playbooks</span><span class="tab-cnt" id="cnt-playbooks">0</span></button>
        <button class="tab-btn" data-tab="github" onclick="switchTab('github')"><span>Projects</span><span class="tab-cnt" id="cnt-github">0</span></button>

        <div class="nav-group">Memory &amp; Settings</div>
        <button class="tab-btn" data-tab="crm" onclick="switchTab('crm')"><span>People</span><span class="tab-cnt" id="cnt-crm">0</span></button>
        <button class="tab-btn" data-tab="learning" onclick="switchTab('learning')"><span>Memory &amp; Learning</span><span class="tab-cnt" id="cnt-learning">0</span></button>
        <button class="tab-btn" data-tab="config" onclick="switchTab('config')"><span>Settings &amp; Rules</span></button>
      </nav>

      <div class="sidebar-foot">
        <div class="nav-group" style="padding:0 0 4px;">Voice Profiles</div>
        <div id="sidebarVoices"></div>
      </div>
    </aside>

    <div class="main-col">
      <header class="topbar">
        <div class="topbar-inner">
          <div class="row">
            <button class="sm ghost nav-mobile-btn" onclick="toggleMobileNav(true)">☰ Menu</button>
            <div class="pills" id="statusPills"></div>
          </div>

          <div class="actions">
            <button class="sm jade" id="btnScanInbound" onclick="runScanInbound()">Check Replies</button>
            <button class="sm jade" id="btnDiscoverOutbound" onclick="runDiscoverOutbound()">Find Posts</button>
            <button class="sm" id="btnSyncPostiz" onclick="runSyncPostiz()">Sync Accounts</button>
            <button class="sm" id="btnPauseToggle" onclick="togglePause()">Pause Sending</button>
            <button class="sm ghost" onclick="loadState(true)">Refresh</button>
            <a class="btn sm ghost" id="postizLink" href="https://postiz.ai-cdn.xyz" target="_blank" rel="noreferrer">Postiz ↗</a>
            <button class="sm ghost" onclick="logout()">Sign Out</button>
          </div>
        </div>
      </header>

      <main class="wrap" id="appRoot">
        <div class="empty">Loading your workspace...</div>
      </main>
    </div>
  </div>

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
// Handle OAuth 2.0 redirect toast & clean URL params
if (window.location.search.includes('oauth=')) {
  try {
    const qp = new URLSearchParams(window.location.search);
    const h = qp.get('handle') || '';
    window.history.replaceState(null, '', '/dashboard');
    setTimeout(() => toast('Connected @' + h + ' for 1-click Auto-Reply (auto-refresh enabled)'), 250);
  } catch {}
} else if (window.location.search.includes('oauth_error=')) {
  try {
    const qp = new URLSearchParams(window.location.search);
    const err = qp.get('oauth_error') || 'OAuth failed';
    window.history.replaceState(null, '', '/dashboard');
    setTimeout(() => toast('X OAuth error: ' + err, 'err'), 250);
  } catch {}
} else if (window.location.search.includes('key=')) {
  try { window.history.replaceState(null, '', '/dashboard'); } catch {}
}
let STATE = ${initialJson};
let ACTIVE_TAB = localStorage.getItem('xgrowth_tab') || 'overview';
const FILTERS = {
  inboundAccount: 'all',
  inboundStatus: 'review',
  inboundSearch: '',
  outboundAccount: 'all',
  outboundStatus: 'review',
  outboundAction: 'all',
  outboundSearch: '',
  campaignId: '',
  postStatus: 'all',
  crmTier: 'all',
  crmSearch: '',
  promptPreviewHandle: '@samywalters',
  promptPreviewKind: 'reply',
  voiceEditHandle: 'samywalters',
  playbookId: '',
  corpusHandle: 'all',
  corpusType: 'all',
  corpusSort: 'recent',
  corpusSearch: '',
  dispatchStatus: 'queued',
};
let PLAYBOOK_DRAFTS = null;
let SHOW_NEW_PLAYBOOK = false;
let OVERLAP_RESULT = null;
let VOICE_RAG_PREVIEW = null;
let GBRAIN_QUERY_RESULT = null;
let BR_HARVEST_JOB = (STATE && STATE.browserHarvestJob) || null;
let BR_POLL_TIMER = null;
const VOICE_MIX_DRAFTS = {};
const DRAFT_STATE = {};
const EXPANDED_POSTS = {};
const SKIP_DRAWER_OPEN = {};
const SKIP_REASON_SELECTED = {};
const REGEN_DRAWER_OPEN = {};
const REGEN_PRESETS_SELECTED = {};
const REGEN_CUSTOM_NOTES = {};
const REGEN_SCAN_THREAD = {};
const POST_EDIT_OPEN = {};
let SHOW_ADD_POST = false;
let SHOW_NEW_CAMPAIGN = false;

function esc(v) {
  return String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function getRegenPresetsForSurface(surface) {
  const all = (STATE && STATE.learning && STATE.learning.regeneratePresets) || [];
  return all.filter((p) => !p.surfaces || p.surfaces.indexOf(surface) !== -1);
}

function getSelectedRegenPresets(key) {
  const map = REGEN_PRESETS_SELECTED[key] || {};
  return Object.keys(map).filter((k) => !!map[k]);
}

function toggleRegenDrawer(key) {
  REGEN_DRAWER_OPEN[key] = !REGEN_DRAWER_OPEN[key];
  renderCurrentTab();
}

function toggleRegenPreset(key, presetKey) {
  if (!REGEN_PRESETS_SELECTED[key]) REGEN_PRESETS_SELECTED[key] = {};
  REGEN_PRESETS_SELECTED[key][presetKey] = !REGEN_PRESETS_SELECTED[key][presetKey];
  renderCurrentTab();
}

function setRegenCustomNote(key, val) {
  REGEN_CUSTOM_NOTES[key] = val;
}

function setRegenScanThread(key, checked) {
  REGEN_SCAN_THREAD[key] = !!checked;
}

function clearRegenConfig(key) {
  REGEN_PRESETS_SELECTED[key] = {};
  REGEN_CUSTOM_NOTES[key] = '';
  REGEN_DRAWER_OPEN[key] = false;
}

function renderRegenConfigDrawer(surface, id, submitFnName, quickFnCall) {
  const key = surface + ':' + id;
  if (!REGEN_DRAWER_OPEN[key]) return '';
  const presets = getRegenPresetsForSurface(surface);
  const selected = REGEN_PRESETS_SELECTED[key] || {};
  const noteVal = REGEN_CUSTOM_NOTES[key] || '';
  const scanChecked = !!REGEN_SCAN_THREAD[key];

  const pillsHtml = presets.map((p) => {
    const active = !!selected[p.key];
    return '<button type="button" class="var-btn ' + (active ? 'active' : '') + '" title="' + esc(p.directive) + '" onclick="toggleRegenPreset(\\'' + esc(key) + '\\', \\'' + esc(p.key) + '\\')">' + esc(p.label) + '</button>';
  }).join('');

  const scanHtml = surface === 'reply'
    ? '<label class="row muted" style="font-size:12px;margin-bottom:8px;"><input type="checkbox" ' + (scanChecked ? 'checked' : '') + ' onchange="setRegenScanThread(\\'' + esc(key) + '\\', this.checked)" /> Also scan live thread peer replies via VM browser</label>'
    : '';

  const btnId = 'regen-go-' + esc(surface) + '-' + esc(id);
  return '<div class="subcard" style="margin-top:10px;border-color:rgba(96,165,250,.45);background:rgba(15,23,42,.55);">'
    + '<div class="row between" style="margin-bottom:7px;">'
    + '<strong style="font-size:12.2px;color:#93C5FD;">How should we rewrite this? (Saved to your style)</strong>'
    + '<button type="button" class="xs ghost" onclick="toggleRegenDrawer(\\'' + esc(key) + '\\')">Close</button>'
    + '</div>'
    + '<div class="row" style="margin-bottom:8px;flex-wrap:wrap;gap:6px;">' + pillsHtml + '</div>'
    + scanHtml
    + '<div class="row" style="gap:8px;">'
    + '<input type="text" id="regennote-' + esc(key) + '" value="' + esc(noteVal) + '" oninput="setRegenCustomNote(\\'' + esc(key) + '\\', this.value)" placeholder="Add a custom note (e.g. focus on Base speed, keep under 110 chars)" style="flex:1;min-width:220px;" />'
    + '<button type="button" class="sm primary" id="' + btnId + '" onclick="' + submitFnName + '(\\'' + esc(id) + '\\', false)">Rewrite with Note</button>'
    + '<button type="button" class="sm ghost" onclick="' + quickFnCall + '">Quick Rewrite</button>'
    + '</div>'
    + '</div>';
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
    throw new Error(data.error || data.message || ('Request failed (' + res.status + ')'));
  }
  return data;
}

async function loadState(showToast = false) {
  try {
    STATE = await api('/api/dashboard/state');
    if (STATE.campaigns.length > 0 && !STATE.campaigns.some((c) => c.id === FILTERS.campaignId)) {
      FILTERS.campaignId = STATE.campaigns[0].id;
    }
    renderTopbar();
    renderCurrentTab();
    if (showToast) toast('Dashboard refreshed');
  } catch (err) {
    toast(err.message || 'Failed to load state', 'err');
  }
}

function toggleMobileNav(open) {
  const sb = document.getElementById('sidebar');
  const bd = document.getElementById('navBackdrop');
  if (sb) sb.classList.toggle('open', Boolean(open));
  if (bd) bd.classList.toggle('open', Boolean(open));
}

function switchTab(tab) {
  ACTIVE_TAB = tab;
  localStorage.setItem('xgrowth_tab', tab);
  document.querySelectorAll('.tab-btn').forEach((b) => {
    b.classList.toggle('active', b.dataset.tab === tab);
  });
  toggleMobileNav(false);
  renderCurrentTab();
}

function renderTopbar() {
  if (!STATE) return;
  const s = STATE.server;
  document.getElementById('subMeta').textContent =
    'v' + s.version + ' · ' + s.tools + ' MCP tools · model: ' + (s.draftModel || 'gemini') + ' · ' + fmtRel(s.generatedAt);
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
    ? '<span class="pill lime">Phase C Auto-Dispatch</span>'
    : '<span class="pill">Copy-Only</span>');
  if (s.schedulerEnabled) {
    const sch = STATE.scheduler || {};
    if (sch.mode === 'bullmq' && sch.redisConnected) {
      const dlqN = (sch.counts && sch.counts.dlq) || 0;
      pills.push('<span class="pill blue">BullMQ · Redis' + (dlqN > 0 ? (' (' + dlqN + ' DLQ)') : '') + '</span>');
    } else {
      pills.push('<span class="pill blue">Cron ' + s.inboundIntervalMinutes + 'm/' + s.outboundIntervalHours + 'h</span>');
    }
  }
  const vdb = STATE.vectorDb || {};
  if (s.vertexEnabled) {
    pills.push('<span class="pill purple">Vertex · ' + (vdb.connected ? ('pgvector ' + (vdb.totalVectors || 0)) : '768d Ready') + '</span>');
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

  const queuedConvIds = new Set(
    ((STATE.dispatch && STATE.dispatch.items) || [])
      .filter((d) => ['queued', 'sending', 'needs_manual_post'].includes(d.status))
      .map((d) => d.conversationId),
  );
  const openIn = STATE.inbound.filter((c) => ['new', 'saved', 'remind_later'].includes(c.status) && !queuedConvIds.has(c.id)).length;
  const openOut = STATE.outbound.filter((c) => ['new', 'saved', 'remind_later'].includes(c.status) && !c.archivedAt && !queuedConvIds.has(c.id)).length;
  const queuedDisp = STATE.dispatch.items.filter((d) => d.status === 'queued').length;
  const ghDrafts = STATE.github ? STATE.github.events.filter((e) => e.status === 'draft_ready').length : 0;
  const pbCount = STATE.playbooks ? STATE.playbooks.filter((p) => p.enabled).length : 0;
  const corpusTotal = STATE.corpus && STATE.corpus.countsByHandle
    ? STATE.corpus.countsByHandle.reduce((s, c) => s + (c.total || 0), 0)
    : 0;
  document.getElementById('cnt-inbound').textContent = openIn;
  document.getElementById('cnt-outbound').textContent = openOut;
  document.getElementById('cnt-campaigns').textContent = STATE.campaigns.length;
  document.getElementById('cnt-playbooks').textContent = pbCount;
  document.getElementById('cnt-voices').textContent = STATE.accounts.length;
  document.getElementById('cnt-github').textContent = ghDrafts;
  document.getElementById('cnt-crm').textContent = STATE.people.length;
  document.getElementById('cnt-learning').textContent = corpusTotal;
  document.getElementById('cnt-dispatch').textContent = queuedDisp;

  const sv = document.getElementById('sidebarVoices');
  if (sv) {
    sv.innerHTML = STATE.accounts.map((a) => '<button class="quick-voice" onclick="FILTERS.voiceEditHandle=\\'' + esc(a.rawHandle) + '\\'; switchTab(\\'voices\\');"><span>' + esc(a.handle) + '</span><span class="pill ' + (a.accountType === 'personal' ? 'lime' : 'blue') + '" style="padding:1px 6px;font-size:10px;">' + esc(a.accountType === 'personal' ? 'FOUNDER' : 'BRAND') + '</span></button>').join('');
  }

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
  else if (ACTIVE_TAB === 'playbooks') root.innerHTML = renderPlaybooksTab();
  else if (ACTIVE_TAB === 'voices') root.innerHTML = renderVoicesTab();
  else if (ACTIVE_TAB === 'github') root.innerHTML = renderGitHubTab();
  else if (ACTIVE_TAB === 'crm') root.innerHTML = renderCrmTab();
  else if (ACTIVE_TAB === 'learning') root.innerHTML = renderLearningTab();
  else if (ACTIVE_TAB === 'dispatch') root.innerHTML = renderDispatchOptimizerTab();
  else if (ACTIVE_TAB === 'config') root.innerHTML = renderConfigTab();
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
            <strong style="font-size:16.5px;">\${esc(a.handle)}</strong>
          </div>
          <span class="pill \${a.connectedIntegrationId ? 'ok' : 'warn'}">\${a.connectedIntegrationId ? 'Postiz Linked' : 'Not Linked'}</span>
        </div>
        <p class="muted" style="margin:8px 0 12px;">\${esc(raw ? raw.voiceRole : '')}</p>
        <div class="grid4" style="grid-template-columns:repeat(auto-fit,minmax(125px,1fr));">
          <div class="subcard">
            <div class="kpi-label">Campaign</div>
            <div style="font-size:15.5px;font-weight:700;margin-top:3px;">\${a.campaignPosts.scheduled} sched / \${a.campaignPosts.published} pub</div>
            <div class="muted">\${a.campaignPosts.total} posts</div>
          </div>
          <div class="subcard">
            <div class="kpi-label">Posts to Reply To</div>
            <div style="font-size:15.5px;font-weight:700;margin-top:3px;">\${a.outboundQueue.pending + a.outboundQueue.saved} open</div>
            <div class="muted">\${a.outboundQueue.publishedManually} sent</div>
          </div>
          <div class="subcard">
            <div class="kpi-label">Replies to Me</div>
            <div style="font-size:15.5px;font-weight:700;margin-top:3px;">\${a.inbound.pending} pending</div>
            <div class="muted">\${a.inbound.highPriorityPending} high priority</div>
          </div>
          <div class="subcard">
            <div class="kpi-label">Engagement Score</div>
            <div style="font-size:15.5px;font-weight:700;margin-top:3px;">\${a.metrics.phoenixQualityScore}</div>
            <div class="muted">\${a.metrics.bookmarks} saves · \${a.metrics.replies} replies</div>
          </div>
        </div>
        <div style="margin-top:12px;">
          <div class="muted">Priority Accounts (\${wl.length}):</div>
          <div class="chips">\${wl.slice(0, 12).map((h) => '<span class="chip">@' + esc(h) + '</span>').join('')}\${wl.length > 12 ? '<span class="chip">+' + (wl.length - 12) + ' more</span>' : ''}</div>
        </div>
      </div>\`;
  }).join('');

  const cursorsHtml = STATE.cursors.length
    ? \`<div class="table-wrap"><table>
        <thead><tr><th>Feed</th><th>Last Checked</th><th>Errors</th><th>Details</th></tr></thead>
        <tbody>\${STATE.cursors.map((c) => \`
          <tr>
            <td class="mono">\${esc(c.cursorKey)}</td>
            <td>\${esc(fmtRel(c.lastSuccessAt))} <span class="muted">(\${esc(fmtDate(c.lastSuccessAt))})</span></td>
            <td>\${c.consecutiveFailures > 0 ? '<span class="pill danger">' + c.consecutiveFailures + '</span>' : '<span class="pill ok">0</span>'}</td>
            <td class="muted">\${c.lastError ? esc(c.lastError) : '—'}</td>
          </tr>\`).join('')}
        </tbody></table></div>\`
    : '<div class="empty">No sync activity yet. Click <strong>Check Replies</strong> or <strong>Find Posts</strong> above to start.</div>';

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
    : '<div class="empty">No Telegram alerts yet. Important replies and top post picks will appear here automatically.</div>';

  return \`
    <div class="grid4">
      <div class="card"><div class="kpi-label">Campaigns</div><div class="kpi-val">\${STATE.campaigns.length}</div><div class="kpi-sub">\${t.postsScheduled} scheduled · \${t.postsPublished} published · \${STATE.campaignPosts.length} posts</div></div>
      <div class="card"><div class="kpi-label">Posts to Reply To</div><div class="kpi-val">\${t.outboundQueuePending}</div><div class="kpi-sub">Goal: 3–4 thoughtful replies/day</div></div>
      <div class="card"><div class="kpi-label">Replies to Me</div><div class="kpi-val">\${t.inboundPending}</div><div class="kpi-sub">\${t.manualRepliesSent} replies sent</div></div>
      <div class="card"><div class="kpi-label">People &amp; Examples</div><div class="kpi-val">\${STATE.people.length} people</div><div class="kpi-sub">\${STATE.config.replyPatterns.examples.length} real X reply examples</div></div>
    </div>

    <div class="section-title"><span>Connected Accounts</span><button class="xs ghost" onclick="switchTab('config')">Edit Rules &amp; Settings →</button></div>
    <div class="grid2">\${accountsHtml}</div>

    <div class="section-title"><span>Sync Status</span></div>
    \${cursorsHtml}

    <div class="section-title"><span>Recent Telegram Alerts</span></div>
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

function togglePostExpand(convId) {
  EXPANDED_POSTS[convId] = !EXPANDED_POSTS[convId];
  renderCurrentTab();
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

  const dispatchByConvId = {};
  const dispItems = (STATE.dispatch && STATE.dispatch.items) || [];
  const dispRank = { queued: 5, sending: 4, sent: 3, needs_manual_post: 2, failed: 1, cancelled: 0 };
  for (const d of dispItems) {
    const cur = dispatchByConvId[d.conversationId];
    if (!cur || (dispRank[d.status] || 0) >= (dispRank[cur.status] || 0)) {
      dispatchByConvId[d.conversationId] = d;
    }
  }

  const convMatchesBucket = (c, bucket) => {
    const disp = dispatchByConvId[c.id] || null;
    const isQueuedOrPending = Boolean(disp && ['queued', 'sending', 'needs_manual_post'].includes(disp.status));
    const isPub = c.status === 'published' || Boolean(disp && disp.status === 'sent');
    const isArchived = Boolean(c.archivedAt);
    if (bucket === 'review' || bucket === 'open') {
      return ['new', 'saved', 'remind_later'].includes(c.status) && !isArchived && !isQueuedOrPending && !isPub;
    }
    if (bucket === 'approved') {
      return isQueuedOrPending && c.status !== 'published' && c.status !== 'skipped';
    }
    if (bucket === 'published') return isPub;
    if (bucket === 'skipped') return c.status === 'skipped';
    if (bucket === 'archived') return isArchived && !isPub && !isQueuedOrPending && c.status !== 'skipped';
    if (bucket === 'all') return true;
    return c.status === bucket;
  };

  const acctScoped = rawList.filter((c) => {
    if (acctFilter !== 'all' && c.accountHandle.toLowerCase() !== acctFilter.toLowerCase()) return false;
    if (!isInbound && actionFilter !== 'all' && (c.recommendedAction || 'reply') !== actionFilter) return false;
    if (search) {
      const hay = (c.authorHandle + ' ' + c.originalPostText + ' ' + (c.topic || '') + ' ' + (c.whyRelevant || '')).toLowerCase();
      if (!hay.includes(search)) return false;
    }
    return true;
  });

  const filtered = acctScoped.filter((c) => convMatchesBucket(c, statusFilter));
  const cntReview = acctScoped.filter((c) => convMatchesBucket(c, 'review')).length;
  const cntApproved = acctScoped.filter((c) => convMatchesBucket(c, 'approved')).length;
  const cntPublished = acctScoped.filter((c) => convMatchesBucket(c, 'published')).length;
  const cntSkipped = acctScoped.filter((c) => convMatchesBucket(c, 'skipped')).length;
  const cntArchived = !isInbound ? acctScoped.filter((c) => convMatchesBucket(c, 'archived')).length : 0;
  const cntAll = acctScoped.length;

  const statusKey = isInbound ? 'inboundStatus' : 'outboundStatus';
  const subTabsBar = \`
    <div class="row" style="gap:6px;margin-bottom:10px;flex-wrap:wrap;">
      \${[
        ['review', 'For Review (' + cntReview + ')'],
        ['approved', 'Approved / Queued (' + cntApproved + ')'],
        ['published', 'Published (' + cntPublished + ')'],
        ['skipped', 'Skipped (' + cntSkipped + ')'],
        ...(!isInbound ? [['archived', 'Archived (>24h) (' + cntArchived + ')']] : []),
        ['all', 'All (' + cntAll + ')'],
      ].map(([val, label]) => '<button class="var-btn ' + (statusFilter === val ? 'active' : '') + '" onclick="FILTERS.' + statusKey + '=\\'' + val + '\\'; renderCurrentTab();">' + label + '</button>').join('')}
    </div>\`;

  const filterBar = subTabsBar + \`
    <div class="filters">
      <select onchange="FILTERS.\${isInbound ? 'inboundAccount' : 'outboundAccount'}=this.value; renderCurrentTab();">
        <option value="all" \${acctFilter === 'all' ? 'selected' : ''}>All Accounts</option>
        \${STATE.accounts.map((a) => '<option value="' + esc(a.handle) + '" ' + (acctFilter === a.handle ? 'selected' : '') + '>' + esc(a.handle) + '</option>').join('')}
      </select>
      \${!isInbound ? \`
      <select onchange="FILTERS.outboundAction=this.value; renderCurrentTab();">
        <option value="all" \${actionFilter === 'all' ? 'selected' : ''}>All Actions</option>
        <option value="reply" \${actionFilter === 'reply' ? 'selected' : ''}>Reply</option>
        <option value="quote_tweet" \${actionFilter === 'quote_tweet' ? 'selected' : ''}>Quote Tweet</option>
      </select>
      <button class="xs ghost" onclick="purgeNonEnglishOutbound()" title="Hide non-English posts from For Review">Hide Non-English</button>\` : ''}
      <input type="text" placeholder="Search author, topic, keywords..." value="\${esc(search)}"
        oninput="FILTERS.\${isInbound ? 'inboundSearch' : 'outboundSearch'}=this.value; renderCurrentTab();" style="min-width:220px;flex:1;" />
      <span class="muted">\${filtered.length} shown</span>
    </div>\`;

  if (!filtered.length) {
    const emptyMsg = statusFilter === 'review'
      ? ('All caught up! Check <strong>Approved / Scheduled (' + cntApproved + ')</strong> or click <strong>' + (isInbound ? 'Check Replies' : 'Find Posts') + '</strong>.')
      : ('No ' + (isInbound ? 'replies' : 'posts') + ' in this view.');
    return filterBar + '<div class="empty">' + emptyMsg + '</div>';
  }

  const maxReply = (STATE.config && STATE.config.promptConfig && STATE.config.promptConfig.maxReplyChars) || 165;

  const cards = filtered.map((c) => {
    const person = peopleByHandle[c.authorHandle.toLowerCase()];
    const disp = dispatchByConvId[c.id] || null;
    const isQueued = Boolean(disp && disp.status === 'queued');
    const isSentDisp = Boolean(disp && disp.status === 'sent');
    const opts = getConversationOptions(c);
    const draft = getDraftForConv(c);
    const chars = draft.text.length;
    const isLongPost = c.originalPostText.length > 200 || (c.originalPostText.match(/\\n/g) || []).length >= 3;
    const isExpanded = Boolean(EXPANDED_POSTS[c.id]);
    const actionBadge = c.recommendedAction === 'quote_tweet'
      ? '<span class="pill purple">QUOTE TWEET</span>'
      : '<span class="pill blue">REPLY</span>';

    const styleLabels = { insightful: 'Insightful', opinionated: 'Builder Take', conversational: 'Question' };
    const peerRec = STATE.threadPeerRepliesByPostId ? STATE.threadPeerRepliesByPostId[c.sourcePostId] : null;
    const likeSafe = STATE.browserLikeSafety || { fullyEnabled: false, lockedReason: 'Disabled by default (Safety Lock)' };
    const peerVibeHtml = peerRec && peerRec.peerReplies && peerRec.peerReplies.length
      ? \`<details style="margin-top:7px;">
          <summary class="muted" style="cursor:pointer;font-size:11.5px;">Thread Vibe: <strong>\${peerRec.peerReplies.length} human replies</strong> (~\${(peerRec.vibeSummary && peerRec.vibeSummary.medianWords) || 12}w · \${esc((peerRec.vibeSummary && peerRec.vibeSummary.dominantTone) || 'casual')})</summary>
          <div style="margin-top:6px;display:grid;gap:4px;">
            \${peerRec.peerReplies.slice(0, 4).map((p) => '<div class="subcard" style="padding:6px 9px;font-size:12px;"><strong>@' + esc(p.authorHandle) + '</strong> <span class="muted">(' + (p.likes || 0) + '♥' + (p.authorEngaged ? ' · Author Replied' : '') + ')</span>: "' + esc(p.text.slice(0, 140)) + '"</div>').join('')}
          </div>
        </details>\`
      : '';
    const authorIntelHtml = person && (person.bio || person.linkIntel || person.pinnedPostText)
      ? '<details style="margin-top:7px;">'
        + '<summary class="muted" style="cursor:pointer;font-size:11.5px;">Author Intel: '
        + (person.linkIntel ? '<span class="pill blue" style="padding:1px 6px;font-size:10.5px;">' + esc(person.linkIntel.relationshipLabel) + '</span> ' : '')
        + (person.bio ? esc(person.bio.slice(0, 90)) + (person.bio.length > 90 ? '…' : '') : 'Profile enriched')
        + '</summary>'
        + '<div class="subcard" style="margin-top:6px;padding:7px 10px;font-size:12px;display:grid;gap:4px;">'
        + (person.bio ? '<div><strong>Bio:</strong> ' + esc(person.bio) + '</div>' : '')
        + (person.linkIntel
          ? '<div><strong>Link (' + esc(person.linkIntel.relationshipLabel) + '):</strong> <a href="' + esc(person.linkIntel.finalUrl) + '" target="_blank" rel="noreferrer">' + esc(person.linkIntel.finalUrl) + ' ↗</a> — ' + esc(person.linkIntel.summary.slice(0, 180)) + '</div>'
          : (person.websiteUrl ? '<div><strong>Link:</strong> <a href="' + esc(person.websiteUrl) + '" target="_blank" rel="noreferrer">' + esc(person.websiteUrl) + ' ↗</a></div>' : ''))
        + (person.pinnedPostText ? '<div><strong>Pinned Post:</strong> "' + esc(person.pinnedPostText.slice(0, 200)) + (person.pinnedPostText.length > 200 ? '…' : '') + '"</div>' : '')
        + '</div></details>'
      : '';
    const modePill = opts[0] && opts[0].replyMode === 'short_admiration'
      ? '<span class="pill jade">SHORT REACTION</span>'
      : opts[0] && opts[0].replyMode === 'self_build'
        ? '<span class="pill lime">MY BUILD</span>'
        : '';
    const genModel = (c.suggestion && c.suggestion.generatedByModel) || (opts[0] && opts[0].generatedByModel) || '';
    const genSource = (c.suggestion && c.suggestion.generatedSource) || (opts[0] && opts[0].generatedSource) || '';
    const shortModel = genModel ? genModel.replace(/^(vertex|gemini|openrouter|fallback):/i, '') : '';
    const modelPill = (shortModel || genSource)
      ? '<span class="pill" title="Model: ' + esc(genModel || 'n/a') + ' | Source: ' + esc(genSource || 'n/a') + '">' + esc([shortModel, genSource].filter(Boolean).join(' · ')) + '</span>'
      : '';
    const variantBtns = opts.map((o, idx) => {
      const grox = typeof o.groxScore === 'number' ? ' · ' + o.groxScore + '/3' : '';
      return \`<button class="var-btn \${draft.variantIdx === idx ? 'active' : ''}" onclick="selectVariant('\${esc(c.id)}', \${idx})">\${esc(styleLabels[o.style] || o.style)}\${esc(grox)}</button>\`;
    }).join('');

    return \`
      <div class="item-card \${c.priority === 'high' ? 'high' : ''}">
        <div class="row between">
          <div class="row">
            <a href="https://x.com/\${esc(c.authorHandle)}" target="_blank" rel="noreferrer"><strong>@\${esc(c.authorHandle)}</strong></a>
            <span class="muted">\${Number(c.authorFollowers || 0).toLocaleString()} flw</span>
            <span class="muted">→</span>
            <span class="pill \${c.accountHandle === '@samywalters' ? 'lime' : 'ok'}">\${esc(c.accountHandle)}</span>
            \${person ? '<span class="pill purple">' + esc(person.warmthTier.toUpperCase()) + (person.inCooldown ? ' · cooldown' : '') + '</span>' : ''}
            \${isInbound && c.inboundCategory ? '<span class="pill ' + (c.priority === 'high' ? 'danger' : 'warn') + '">' + esc(c.inboundCategory.toUpperCase()) + '</span>' : ''}
            \${!isInbound ? actionBadge : ''}
            \${modePill}
            \${modelPill}
            \${isQueued ? '<span class="pill ok">QUEUED · ' + esc(fmtDate(disp.scheduledSendAt)) + '</span>' : ''}
            \${isSentDisp ? '<span class="pill jade">SENT · ' + esc(fmtRel(disp.sentAt || disp.updatedAt)) + '</span>' : ''}
            \${c.archivedAt ? '<span class="pill warn">ARCHIVED (&gt;24h)</span>' : ''}
            \${disp && disp.status === 'needs_manual_post' ? '<span class="pill warn">NEEDS MANUAL</span>' : ''}
          </div>
          <div class="row">
            <span class="mono" style="color:var(--jade);">\${Math.round(c.relevanceScore)}% match</span>
            <span class="muted">\${esc(fmtRel(c.postCreatedAt || c.discoveredAt))}</span>
            <a class="btn xs ghost" href="\${esc(c.originalPostUrl)}" target="_blank" rel="noreferrer">View on X ↗</a>
          </div>
        </div>

        <div class="post-box">
          \${c.parentPostText ? '<div class="parent-box"><strong>In reply to:</strong> ' + esc(c.parentPostText.slice(0, 160)) + (c.parentPostText.length > 160 ? '…' : '') + '</div>' : ''}
          <div class="post-text \${isLongPost && !isExpanded ? 'clamped' : ''}">\${esc(c.originalPostText)}</div>
          \${isLongPost ? '<button class="expand-link" onclick="togglePostExpand(\\'' + esc(c.id) + '\\')">' + (isExpanded ? 'Show less ▲' : 'Show full post (' + c.originalPostText.length + ' chars) ▼') + '</button>' : ''}
          \${c.whyRelevant ? '<div class="why-line">' + esc(c.whyRelevant) + '</div>' : ''}
          \${peerVibeHtml}
          \${authorIntelHtml}
        </div>

        <div class="reply-zone">
          <div class="variant-tabs">
            <div class="row">\${variantBtns}</div>
            <div class="row">
              <span class="char-counter \${chars > maxReply ? 'over' : ''}" id="cc-\${esc(c.id)}">\${chars}/\${maxReply} chars</span>
              <button class="xs ghost" id="regen-scan-\${esc(c.id)}" onclick="regenerateReplies('\${esc(c.id)}', true, false)" title="Read other replies on this post and write a fresh response">Read Thread &amp; Rewrite</button>
              <button class="xs ghost" id="regen-\${esc(c.id)}" onclick="toggleRegenDrawer('reply:\${esc(c.id)}')">↻ Rewrite ▾</button>
            </div>
          </div>
          <textarea id="ta-\${esc(c.id)}" oninput="onDraftEdit('\${esc(c.id)}', this.value, \${maxReply})">\${esc(draft.text)}</textarea>

          \${renderRegenConfigDrawer('reply', c.id, 'submitRegenerateReplies', "regenerateReplies('" + esc(c.id) + "', false, false)")}

          <div class="row between" style="margin-top:9px;">
            <div class="row">
              <button class="sm primary" onclick="copyDraft('\${esc(c.id)}')">Copy</button>
              <button class="sm \${isQueued ? 'ok' : 'jade'}" onclick="queueDispatch('\${esc(c.id)}', '\${esc(c.recommendedAction === 'quote_tweet' ? 'quote_tweet' : 'reply')}')">\${isQueued ? 'Update Scheduled' : 'Approve &amp; Schedule'}</button>
              <button class="sm" onclick="updateConv('\${esc(c.id)}', 'published')">Mark Sent</button>
            </div>
            <div class="row">
              <button class="sm ghost" onclick="likeConvViaBrowser('\${esc(c.id)}')" title="\${esc(likeSafe.fullyEnabled ? 'Like this post on X' : (likeSafe.lockedReason || 'Auto-like is turned off for safety'))}" style="\${likeSafe.fullyEnabled ? '' : 'opacity:.6;'}">\${likeSafe.fullyEnabled ? '♡ Like' : '♡ Like (Off)'}</button>
              <button class="sm ghost" onclick="updateConv('\${esc(c.id)}', 'saved')">Save</button>
              <button class="sm ghost" onclick="enrichCrmProfile('\${esc(c.authorHandle)}', true)" title="Load author bio, website link, and pinned post">\${person && person.profileFetchedAt ? '↻ Profile' : 'Load Profile'}</button>
              <button class="sm ghost" onclick="openThread('\${esc(c.id)}', '\${esc(c.authorHandle)}')">History</button>
              <button class="sm danger" onclick="toggleSkipDrawer('\${esc(c.id)}')">Skip ▾</button>
            </div>
          </div>

          \${isQueued ? \`
            <div class="subcard" style="margin-top:9px;border-color:rgba(63,191,138,.45);background:rgba(16,42,35,.32);">
              <div class="row between" style="margin-bottom:6px;">
                <span style="font-size:12px;color:var(--jade);"><strong>Queued for Publish:</strong> \${esc(fmtDate(disp.scheduledSendAt))} (\${esc(fmtRel(disp.scheduledSendAt))}) · Auto-Pilot: <strong>\${(STATE.dispatch && STATE.dispatch.enabled) ? 'ON' : 'OFF (Copilot)'}</strong></span>
                <button class="xs danger" onclick="cancelDispatch('\${esc(disp.id)}')">Cancel Queue</button>
              </div>
              <div class="row" style="gap:6px;flex-wrap:wrap;">
                <input type="datetime-local" id="qtime-\${esc(disp.id)}" value="\${esc(toLocalDatetimeInput(disp.scheduledSendAt))}" style="font-size:12px;padding:4px 8px;" />
                <button class="xs primary" onclick="saveQueuePublishTime('\${esc(disp.id)}', '\${esc(c.id)}')">Save Publish Time</button>
                <button class="xs ghost" onclick="shiftQueuePublishTime('\${esc(disp.id)}', 5)">+5m</button>
                <button class="xs ghost" onclick="shiftQueuePublishTime('\${esc(disp.id)}', 30)">+30m</button>
                <button class="xs ghost" onclick="shiftQueuePublishTime('\${esc(disp.id)}', 120)">+2h</button>
              </div>
            </div>
          \` : ''}

          \${SKIP_DRAWER_OPEN[c.id] ? \`
            <div class="subcard" style="margin-top:10px;border-color:rgba(248,113,113,.38);">
              <div class="row between" style="margin-bottom:7px;">
                <strong style="font-size:12.2px;color:#FCA5A5;">Why skip this post? (Helps improve future picks)</strong>
                <button class="xs ghost" onclick="toggleSkipDrawer('\${esc(c.id)}')">Cancel</button>
              </div>
              <div class="row" style="margin-bottom:8px;">
                \${[
                  ['off_topic', 'Off-topic'],
                  ['too_ai_or_wrong_tone', 'Too AI / wrong tone'],
                  ['low_value_author', 'Low-value / bait author'],
                  ['non_english', 'Non-English'],
                  ['already_covered', 'Already covered'],
                  ['too_late_stale', 'Too stale'],
                  ['not_worth_replying', 'Nothing additive'],
                  ['other', 'Other'],
                ].map(([code, label]) => {
                  const sel = (SKIP_REASON_SELECTED[c.id] || 'off_topic') === code;
                  return '<button class="var-btn ' + (sel ? 'active' : '') + '" onclick="pickSkipReason(\\'' + esc(c.id) + '\\', \\'' + code + '\\')">' + label + '</button>';
                }).join('')}
              </div>
              <div class="row">
                <input type="text" id="skipnote-\${esc(c.id)}" placeholder="Optional note (e.g. 'avoid airdrop threads' or 'make reply shorter')" style="flex:1;min-width:220px;" />
                <button class="sm danger" onclick="confirmSkipConv('\${esc(c.id)}')">Save Reason &amp; Skip</button>
                <button class="sm ghost" onclick="updateConv('\${esc(c.id)}', 'skipped')">Quick Skip</button>
              </div>
            </div>
          \` : ''}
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

function onDraftEdit(convId, val, maxChars = 165) {
  if (!DRAFT_STATE[convId]) DRAFT_STATE[convId] = { variantIdx: 0, text: val };
  else DRAFT_STATE[convId].text = val;
  const cc = document.getElementById('cc-' + convId);
  if (cc) {
    cc.textContent = val.length + '/' + maxChars + ' chars';
    cc.className = 'char-counter' + (val.length > maxChars ? ' over' : '');
  }
}

async function submitRegenerateReplies(convId) {
  const key = 'reply:' + convId;
  await regenerateReplies(convId, !!REGEN_SCAN_THREAD[key], true);
}

async function regenerateReplies(convId, scanThread, useSteering) {
  const key = 'reply:' + convId;
  const presets = useSteering ? getSelectedRegenPresets(key) : [];
  const customNote = useSteering ? String(REGEN_CUSTOM_NOTES[key] || '').trim() : '';
  const btn = document.getElementById(
    useSteering ? ('regen-go-reply-' + convId) : (scanThread ? 'regen-scan-' + convId : 'regen-' + convId)
  );
  const origLabel = btn ? btn.textContent : '';
  if (btn) { btn.disabled = true; btn.textContent = scanThread ? 'Scanning thread...' : 'Generating...'; }
  try {
    const res = await api('/api/dashboard/conversations/regenerate', {
      method: 'POST',
      body: JSON.stringify({
        conversationId: convId,
        scanThread: !!scanThread,
        forceRescan: !!scanThread,
        presets,
        customNote: customNote || undefined,
      }),
    });
    DRAFT_STATE[convId] = { variantIdx: 0, text: res.suggestion.suggestedText };
    if (useSteering) clearRegenConfig(key);
    const peerCnt = (res.threadPeerReplies && res.threadPeerReplies.peerReplies && res.threadPeerReplies.peerReplies.length) || 0;
    const steeredMsg = (presets.length || customNote) ? ' (steered & saved to learning)' : '';
    toast((scanThread ? ('Scanned ' + peerCnt + ' human peer replies & regenerated') : 'Regenerated 3 replies') + steeredMsg);
    await loadState();
  } catch (err) {
    toast(err.message, 'err');
    if (btn) { btn.disabled = false; btn.textContent = origLabel || (scanThread ? 'Scan Thread + Regen' : '↻ Regenerate ▾'); }
  }
}

async function likeConvViaBrowser(convId) {
  try {
    const res = await api('/api/dashboard/browser/like-post', {
      method: 'POST',
      body: JSON.stringify({ conversationId: convId }),
    });
    toast(res.message || 'Liked via VM browser');
    await loadState();
  } catch (err) {
    toast(err.message, 'err');
  }
}

async function copyDraft(convId) {
  const ta = document.getElementById('ta-' + convId);
  const text = ta ? ta.value.trim() : '';
  if (!text) return toast('Reply text is empty', 'err');
  try {
    await navigator.clipboard.writeText(text);
    toast('Copied to clipboard — paste on X');
  } catch {
    toast('Select text in box to copy', 'err');
  }
}

async function updateConv(convId, status, extra) {
  const ta = document.getElementById('ta-' + convId);
  const editedSuggestionText = ta ? ta.value.trim() : undefined;
  try {
    await api('/api/dashboard/conversations/update', {
      method: 'POST',
      body: JSON.stringify({
        id: convId,
        status,
        editedSuggestionText,
        ...(extra || {}),
      }),
    });
    SKIP_DRAWER_OPEN[convId] = false;
    toast(extra && extra.skipReasonCode ? ('Skipped & logged feedback (' + extra.skipReasonCode + ')') : ('Marked ' + status));
    await loadState();
  } catch (err) { toast(err.message, 'err'); }
}

function toggleSkipDrawer(convId) {
  SKIP_DRAWER_OPEN[convId] = !SKIP_DRAWER_OPEN[convId];
  if (!SKIP_REASON_SELECTED[convId]) SKIP_REASON_SELECTED[convId] = 'off_topic';
  renderCurrentTab();
}

function pickSkipReason(convId, code) {
  SKIP_REASON_SELECTED[convId] = code;
  renderCurrentTab();
}

function confirmSkipConv(convId) {
  const noteEl = document.getElementById('skipnote-' + convId);
  const skipNote = noteEl ? noteEl.value.trim() : '';
  const skipReasonCode = SKIP_REASON_SELECTED[convId] || 'off_topic';
  return updateConv(convId, 'skipped', { skipReasonCode, skipNote });
}

function toLocalDatetimeInput(iso) {
  const d = iso ? new Date(iso) : new Date();
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n) => String(n).padStart(2, '0');
  return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + 'T' + pad(d.getHours()) + ':' + pad(d.getMinutes());
}

async function saveQueuePublishTime(dispatchId, convId) {
  const inp = document.getElementById('qtime-' + dispatchId);
  const val = inp ? inp.value : '';
  if (!val) return toast('Pick a publish date & time first', 'err');
  const parsed = new Date(val);
  if (Number.isNaN(parsed.getTime())) return toast('Invalid date/time', 'err');
  const ta = convId ? document.getElementById('ta-' + convId) : null;
  const replyText = ta ? ta.value.trim() : undefined;
  try {
    const res = await api('/api/dashboard/dispatch/update-time', {
      method: 'POST',
      body: JSON.stringify({ id: dispatchId, scheduledSendAt: parsed.toISOString(), replyText }),
    });
    toast('Updated publish time → ' + fmtDate(res.dispatchItem.scheduledSendAt));
    await loadState();
  } catch (err) { toast(err.message, 'err'); }
}

async function shiftQueuePublishTime(dispatchId, minutesFromNow) {
  try {
    const res = await api('/api/dashboard/dispatch/update-time', {
      method: 'POST',
      body: JSON.stringify({ id: dispatchId, minutesFromNow }),
    });
    toast('Rescheduled → ' + fmtDate(res.dispatchItem.scheduledSendAt));
    await loadState();
  } catch (err) { toast(err.message, 'err'); }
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
  } catch (err) { toast(err.message, 'err'); }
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
      html += \`<div class="subcard" style="margin-bottom:12px;">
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

/* ==================== TAB 4: MULTI-PROJECT CAMPAIGNS ==================== */
function renderCampaignsTab() {
  const campaigns = STATE.campaigns;
  const selectedId = FILTERS.campaignId || (campaigns[0] && campaigns[0].id) || '';
  const activeCamp = campaigns.find((c) => c.id === selectedId) || null;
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
      <select onchange="FILTERS.campaignId=this.value; renderCurrentTab();" style="min-width:240px;">
        \${campaigns.length ? campaigns.map((c) => '<option value="' + esc(c.id) + '" ' + (c.id === selectedId ? 'selected' : '') + '>' + esc(c.projectName ? '[' + c.projectName + '] ' : '') + esc(c.name) + '</option>').join('') : '<option value="">No campaigns yet</option>'}
      </select>
      <select onchange="FILTERS.postStatus=this.value; renderCurrentTab();">
        \${['all', 'idea', 'draft', 'needs_review', 'approved', 'scheduled', 'published', 'failed'].map((st) => '<option value="' + st + '" ' + (FILTERS.postStatus === st ? 'selected' : '') + '>' + (st === 'all' ? 'All Statuses' : st.replace('_', ' ')) + '</option>').join('')}
      </select>
      <button class="sm primary" onclick="SHOW_NEW_CAMPAIGN=!SHOW_NEW_CAMPAIGN; SHOW_ADD_POST=false; renderCurrentTab();">\${SHOW_NEW_CAMPAIGN ? 'Close' : '+ New Campaign'}</button>
      \${activeCamp ? '<button class="sm jade" onclick="SHOW_ADD_POST=!SHOW_ADD_POST; SHOW_NEW_CAMPAIGN=false; renderCurrentTab();">' + (SHOW_ADD_POST ? 'Close Composer' : '+ Add Post') + '</button>' : ''}
      \${approvedCount > 0 ? \`
        <button class="sm" onclick="pushApprovedToPostiz('draft')">Push \${approvedCount} Drafts</button>
        <button class="sm primary" onclick="pushApprovedToPostiz('schedule')">Schedule \${approvedCount} in Postiz</button>
      \` : ''}
      \${activeCamp ? '<button class="sm danger" style="margin-left:auto;" onclick="deleteActiveCampaign(\\'' + esc(activeCamp.id) + '\\', \\'' + esc(activeCamp.name) + '\\')">Delete Campaign</button>' : ''}
    </div>\`;

  const today = new Date().toISOString().slice(0, 10);
  const newCampaignDrawer = SHOW_NEW_CAMPAIGN ? \`
    <div class="card" style="margin-bottom:14px;border-color:rgba(216,255,64,.4);">
      <strong style="display:block;margin-bottom:10px;">New Campaign</strong>
      <div class="grid3">
        <label class="field"><span>Campaign Template</span>
          <select id="ncMode" style="width:100%;">
            <option value="project_launch_7day">Project Launch Sprint (7-Day Blueprint)</option>
            <option value="custom_blank">Blank Custom Campaign (Add posts yourself)</option>
            <option value="setova_30day">Setova 30-Day Blueprint (30 posts)</option>
          </select>
        </label>
        <label class="field"><span>Project Name</span>
          <input type="text" id="ncProject" placeholder="e.g. BaseTree" style="width:100%;" />
        </label>
        <label class="field"><span>Project URL (optional)</span>
          <input type="url" id="ncUrl" placeholder="https://basetree.app" style="width:100%;" />
        </label>
      </div>
      <div class="grid3">
        <label class="field"><span>Campaign Name</span>
          <input type="text" id="ncName" placeholder="e.g. BaseTree Launch Week" style="width:100%;" />
        </label>
        <label class="field"><span>Primary Account</span>
          <select id="ncHandle" style="width:100%;">
            \${STATE.accounts.map((a) => '<option value="' + esc(a.rawHandle) + '">' + esc(a.handle) + '</option>').join('')}
          </select>
        </label>
        <label class="field"><span>Start Date</span>
          <input type="date" id="ncStart" value="\${today}" style="width:100%;" />
        </label>
      </div>
      <label class="field"><span>Description / Positioning Notes (optional)</span>
        <input type="text" id="ncDesc" placeholder="What BaseTree does, target audience, key launch message..." style="width:100%;" />
      </label>
      <div class="row">
        <button class="sm primary" onclick="submitNewCampaign()">Create Campaign</button>
        <button class="sm ghost" onclick="SHOW_NEW_CAMPAIGN=false; renderCurrentTab();">Cancel</button>
      </div>
    </div>\` : '';

  const campMeta = activeCamp ? \`
    <div class="card" style="margin-bottom:14px;padding:12px 16px;">
      <div class="row between">
        <div class="row">
          <strong style="font-size:15px;">\${esc(activeCamp.name)}</strong>
          \${activeCamp.projectName ? '<span class="pill lime">' + esc(activeCamp.projectName) + '</span>' : ''}
          \${activeCamp.projectUrl ? '<a class="mono" href="' + esc(activeCamp.projectUrl) + '" target="_blank" rel="noreferrer">' + esc(activeCamp.projectUrl) + ' ↗</a>' : ''}
        </div>
        <span class="muted">\${esc(activeCamp.startDate)} → \${esc(activeCamp.endDate)} · \${posts.length} post(s) shown</span>
      </div>
      \${activeCamp.description ? '<div class="muted" style="margin-top:4px;">' + esc(activeCamp.description) + '</div>' : ''}
    </div>\` : '';

  const composer = SHOW_ADD_POST ? \`
    <div class="card" style="margin-bottom:14px;border-color:rgba(63,191,138,.4);">
      <strong style="display:block;margin-bottom:10px;">Add New Post to "\${esc(activeCamp ? activeCamp.name : '')}"</strong>
      <div class="row" style="margin-bottom:8px;">
        <select id="npHandle">
          \${STATE.accounts.map((a) => '<option value="' + esc(a.rawHandle) + '">' + esc(a.handle) + ' (' + esc(a.accountType) + ')</option>').join('')}
        </select>
        <select id="npPillar">
          <option value="product_demo">product_demo</option>
          <option value="founder_update">founder_update</option>
          <option value="defi_education">defi_education</option>
          <option value="opinion_contrarian">opinion_contrarian</option>
          <option value="market_commentary">market_commentary</option>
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
    return controls + newCampaignDrawer + '<div class="empty">No campaigns yet. Click <strong>+ New Campaign</strong> to plan and schedule a series of posts.</div>';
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
              <div class="post-box" style="margin-top:8px;"><div class="post-text">\${esc(p.content)}</div></div>
              \${p.lastError ? '<div class="muted" style="color:var(--red);">Error: ' + esc(p.lastError) + '</div>' : ''}
              <div class="row between" style="margin-top:10px;">
                <div class="row">
                  <button class="sm" onclick="POST_EDIT_OPEN['\${esc(p.id)}']=true; renderCurrentTab();">Edit</button>
                  \${p.status !== 'approved' && p.status !== 'scheduled' && p.status !== 'published'
                    ? '<button class="sm jade" onclick="quickPostStatus(\\'' + esc(p.id) + '\\', \\'approved\\')">Approve</button>' : ''}
                  \${p.status !== 'scheduled' && p.status !== 'published'
                    ? '<button class="sm" onclick="pushSinglePost(\\'' + esc(p.id) + '\\', \\'draft\\')">Postiz Draft</button><button class="sm primary" onclick="pushSinglePost(\\'' + esc(p.id) + '\\', \\'schedule\\')">Schedule</button><button class="sm jade" onclick="pushSinglePost(\\'' + esc(p.id) + '\\', \\'browser_now\\')">Post via VM</button>' : ''}
                  \${p.status === 'scheduled' && p.postizPostId === 'browser:queued'
                    ? '<button class="sm jade" onclick="pushSinglePost(\\'' + esc(p.id) + '\\', \\'browser_now\\')">Send Now (VM)</button>' : ''}
                </div>
                <span class="muted">\${p.postizPostId === 'browser:queued' ? '<span class="pill jade">VM QUEUED</span>' : (p.postizPostId ? 'ID: ' + esc(p.postizPostId) : (p.content.length + ' chars'))}</span>
              </div>
            \`}
          </div>\`;
      }).join('')
    : '<div class="empty">No posts in this campaign yet. Click <strong>+ Add Post</strong> above or draft one from chat.</div>';

  return controls + newCampaignDrawer + campMeta + composer + listHtml;
}

async function submitNewCampaign() {
  const mode = document.getElementById('ncMode').value;
  const projectName = document.getElementById('ncProject').value.trim();
  const projectUrl = document.getElementById('ncUrl').value.trim();
  const name = document.getElementById('ncName').value.trim();
  const handle = document.getElementById('ncHandle').value;
  const startDate = document.getElementById('ncStart').value;
  const description = document.getElementById('ncDesc').value.trim();
  try {
    const res = await api('/api/dashboard/campaigns/create', {
      method: 'POST',
      body: JSON.stringify({ mode, projectName, projectUrl, name, handle, startDate, description }),
    });
    FILTERS.campaignId = res.campaign.id;
    SHOW_NEW_CAMPAIGN = false;
    toast('Created campaign "' + res.campaign.name + '" (' + res.postsCount + ' posts)');
    await loadState();
  } catch (err) { toast(err.message, 'err'); }
}

async function deleteActiveCampaign(campaignId, name) {
  if (!confirm('Delete campaign "' + name + '" and all its local draft rows? (Scheduled posts already inside Postiz are untouched.)')) return;
  try {
    await api('/api/dashboard/campaigns/delete', { method: 'POST', body: JSON.stringify({ campaignId }) });
    FILTERS.campaignId = '';
    toast('Deleted campaign');
    await loadState();
  } catch (err) { toast(err.message, 'err'); }
}

async function auditNewPost() {
  const text = document.getElementById('npContent').value;
  try {
    const res = await api('/api/dashboard/audit-draft', { method: 'POST', body: JSON.stringify({ text }) });
    const a = res.audit;
    document.getElementById('npAuditOut').textContent =
      'Audit ' + a.status + ' (' + a.charCount + ' chars) · Blockers: ' + (a.blockers.join('; ') || 'none') + ' · Warnings: ' + (a.warnings.join('; ') || 'none');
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
    const via = res.scheduled && res.scheduled[0] && res.scheduled[0].via;
    toast(via === 'vm_browser' ? (mode === 'browser_now' ? 'Published via VM Browser' : 'Queued for VM Browser fallback') : ('Sent to Postiz (' + mode + ')'));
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

/* ==================== TAB: ECOSYSTEM PLAYBOOKS (BASE, ETC.) ==================== */
function renderPlaybooksTab() {
  const list = STATE.playbooks || [];
  if (!FILTERS.playbookId && list.length > 0) FILTERS.playbookId = list[0].id;
  const active = list.find((p) => p.id === FILTERS.playbookId) || list[0] || null;

  const topBar = \`
    <div class="filters">
      <div class="row" style="flex:1;">
        \${list.map((p) => '<button class="sm ' + (active && active.id === p.id ? 'primary' : 'ghost') + '" onclick="FILTERS.playbookId=\\'' + esc(p.id) + '\\'; PLAYBOOK_DRAFTS=null; renderCurrentTab();">' + esc(p.name) + (p.enabled ? '' : ' (OFF)') + '</button>').join('')}
      </div>
      <button class="sm jade" onclick="SHOW_NEW_PLAYBOOK=!SHOW_NEW_PLAYBOOK; renderCurrentTab();">\${SHOW_NEW_PLAYBOOK ? 'Close' : '+ New Ecosystem Playbook'}</button>
    </div>\`;

  const newDrawer = SHOW_NEW_PLAYBOOK ? \`
    <div class="card" style="margin-bottom:14px;border-color:rgba(96,165,250,.4);">
      <strong style="display:block;margin-bottom:10px;">New Community Playbook</strong>
      <div class="grid3">
        <label class="field"><span>Name</span><input type="text" id="npbName" placeholder="e.g. Solana Builders or AI Agents" style="width:100%;" /></label>
        <label class="field"><span>Natural Mentions (comma-separated)</span><input type="text" id="npbMentions" placeholder="@solana, @toly" style="width:100%;" /></label>
        <label class="field"><span>Keywords / Tags (comma-separated)</span><input type="text" id="npbTags" placeholder="Solana, Blinks, DeFi" style="width:100%;" /></label>
      </div>
      <label class="field"><span>Description</span><input type="text" id="npbDesc" placeholder="How to show up authentically in this community..." style="width:100%;" /></label>
      <label class="field"><span>Community Watchlist Handles (comma-separated)</span><input type="text" id="npbWatchlist" placeholder="toly, mert, solana" style="width:100%;" /></label>
      <label class="field"><span>Playbook Prompt Rules</span><textarea id="npbRules" placeholder="Tone, mention etiquette, proof style..."></textarea></label>
      <button class="sm primary" onclick="createNewPlaybook()">Create Playbook</button>
    </div>\` : '';

  if (!active) {
    return topBar + newDrawer + '<div class="empty">No community playbooks yet. Create one above.</div>';
  }

  const draftsHtml = PLAYBOOK_DRAFTS && PLAYBOOK_DRAFTS.options && PLAYBOOK_DRAFTS.options.length
    ? \`<div class="card" style="margin-top:14px;border-color:rgba(216,255,64,.35);">
        <div class="row between" style="margin-bottom:10px;">
          <strong>Generated \${esc(PLAYBOOK_DRAFTS.playbook)} Drafts for \${esc(PLAYBOOK_DRAFTS.account)}</strong>
          <button class="xs ghost" onclick="PLAYBOOK_DRAFTS=null; renderCurrentTab();">Clear</button>
        </div>
        \${PLAYBOOK_DRAFTS.options.map((o, idx) => \`
          <div class="subcard" style="margin-bottom:10px;">
            <div class="row between" style="margin-bottom:6px;">
              <span class="pill blue">\${esc(o.angle)}</span>
              <span class="pill \${o.auditStatus === 'PASS' ? 'ok' : o.auditStatus === 'FAIL' ? 'danger' : 'warn'}">\${esc(o.auditStatus)} · \${o.charCount}/280</span>
            </div>
            <textarea id="pbdraft-\${idx}">\${esc(o.text)}</textarea>
            \${o.selfReplyNote ? '<div class="muted" style="margin-top:5px;"><strong>+15m self-reply:</strong> ' + esc(o.selfReplyNote) + '</div>' : ''}
            <div class="row" style="margin-top:8px;">
              <button class="xs primary" onclick="copyPlaybookDraft(\${idx})">Copy</button>
              <button class="xs jade" onclick="pushPlaybookDraft(\${idx}, 'draft')">Postiz Draft</button>
              <button class="xs primary" onclick="pushPlaybookDraft(\${idx}, 'schedule')">Schedule</button>
              <button class="xs jade" onclick="pushPlaybookDraft(\${idx}, 'browser_now')">Post via VM</button>
              <button class="xs" onclick="pushPlaybookDraft(\${idx}, 'campaign')">Add to Campaign</button>
            </div>
          </div>\`).join('')}
      </div>\`
    : '';

  return topBar + newDrawer + \`
    <div class="card" style="border-color:rgba(96,165,250,.32);margin-bottom:14px;">
      <div class="row between" style="margin-bottom:10px;">
        <div>
          <div class="row">
            <strong style="font-size:16px;">Draft \${esc(active.name)} Posts</strong>
            <span class="pill blue">\${esc(active.mentionHandles.slice(0, 4).join(' · '))}</span>
          </div>
          <div class="muted">Creates 3 post options in this community's style, with natural mentions (max \${active.maxMentionsPerPost}) and a follow-up link note.</div>
        </div>
        <button class="sm jade" onclick="syncPlaybookWatchlist('\${esc(active.id)}')">Add \${active.communityWatchlist.length} Builders to Priority List</button>
      </div>
      <div class="row">
        <select id="pbGenAcct">
          \${STATE.accounts.map((a) => '<option value="' + esc(a.rawHandle) + '">' + esc(a.handle) + '</option>').join('')}
        </select>
        <input type="text" id="pbGenTopic" placeholder="What are you shipping or sharing? (leave blank for a fresh idea)" style="flex:1;min-width:260px;" />
        <button class="sm ghost" onclick="toggleRegenDrawer('playbook:\${esc(active.id)}')">⚙ Tone &amp; Note\${(getSelectedRegenPresets('playbook:' + active.id).length || (REGEN_CUSTOM_NOTES['playbook:' + active.id] || '').trim()) ? ' (' + (getSelectedRegenPresets('playbook:' + active.id).length + ((REGEN_CUSTOM_NOTES['playbook:' + active.id] || '').trim() ? 1 : 0)) + ')' : ''} ▾</button>
        <button class="sm primary" id="btnGenPb" onclick="generatePlaybookPosts('\${esc(active.id)}', true)">Draft 3 Posts</button>
      </div>
      \${renderRegenConfigDrawer('playbook', active.id, 'submitGeneratePlaybookPosts', "generatePlaybookPosts('" + esc(active.id) + "', false)")}
    </div>
    \${draftsHtml}

    <div class="card">
      <div class="row between" style="margin-bottom:12px;">
        <div>
          <strong style="font-size:15.5px;">Edit Playbook: \${esc(active.name)}</strong>
          <div class="muted">Active playbooks automatically feed outbound discovery keywords/watchlists, reply context, and GitHub build-in-public drafts.</div>
        </div>
        <div class="row">
          <label class="row muted"><input type="checkbox" id="pbEnabled" \${active.enabled ? 'checked' : ''} /> Enabled</label>
          <button class="xs danger" onclick="deletePlaybook('\${esc(active.id)}', '\${esc(active.name)}')">Delete</button>
        </div>
      </div>

      <div class="grid2">
        <div>
          <label class="field"><span>Playbook Name</span><input type="text" id="pbName" value="\${esc(active.name)}" style="width:100%;" /></label>
          <label class="field"><span>Description &amp; Community Culture</span><textarea id="pbDesc" style="min-height:60px;">\${esc(active.description)}</textarea></label>
          <label class="field"><span>Target Accounts (comma-separated)</span><input type="text" id="pbAccts" value="\${esc(active.targetAccounts.join(', '))}" style="width:100%;" /></label>
          <label class="field"><span>Natural Mention Handles (comma-separated)</span><input type="text" id="pbMentions" value="\${esc(active.mentionHandles.join(', '))}" style="width:100%;" /></label>
          <div class="row" style="margin-bottom:10px;">
            <label class="row muted" style="font-size:12px;">Max mentions/post <input type="number" id="pbMaxMentions" value="\${active.maxMentionsPerPost}" min="0" max="5" style="width:62px;" /></label>
            <label class="row muted" style="font-size:12px;"><input type="checkbox" id="pbInReplies" \${active.includeInReplies ? 'checked' : ''} /> Inject into replies</label>
            <label class="row muted" style="font-size:12px;"><input type="checkbox" id="pbInGithub" \${active.includeInGithub ? 'checked' : ''} /> Inject into GitHub posts</label>
          </div>
        </div>
        <div>
          <label class="field"><span>Discovery Keywords &amp; Tags (comma-separated)</span><input type="text" id="pbTags" value="\${esc(active.tagsKeywords.join(', '))}" style="width:100%;" /></label>
          <label class="field"><span>Community Watchlist Handles (comma-separated)</span><textarea id="pbWatchlist" style="min-height:56px;">\${esc(active.communityWatchlist.join(', '))}</textarea></label>
          <label class="field"><span>Winning Content Angles (one per line)</span><textarea id="pbAngles" style="min-height:76px;">\${esc(active.contentAngles.join('\\n'))}</textarea></label>
          <label class="field"><span>Playbook Prompt Rules</span><textarea id="pbRules" style="min-height:76px;">\${esc(active.promptRules)}</textarea></label>
        </div>
      </div>
      <button class="sm primary" onclick="savePlaybook('\${esc(active.id)}', '\${esc(active.slug)}')">Save Playbook Changes</button>
    </div>
  \`;
}

async function createNewPlaybook() {
  const name = document.getElementById('npbName').value.trim();
  if (!name) return toast('Enter a playbook name', 'err');
  try {
    const res = await api('/api/dashboard/playbooks/upsert', {
      method: 'POST',
      body: JSON.stringify({
        name,
        description: document.getElementById('npbDesc').value,
        mentionHandles: document.getElementById('npbMentions').value,
        tagsKeywords: document.getElementById('npbTags').value,
        communityWatchlist: document.getElementById('npbWatchlist').value,
        promptRules: document.getElementById('npbRules').value,
      }),
    });
    FILTERS.playbookId = res.playbook.id;
    SHOW_NEW_PLAYBOOK = false;
    toast('Created playbook "' + res.playbook.name + '"');
    await loadState();
  } catch (err) { toast(err.message, 'err'); }
}

async function savePlaybook(id, slug) {
  try {
    await api('/api/dashboard/playbooks/upsert', {
      method: 'POST',
      body: JSON.stringify({
        id,
        slug,
        name: document.getElementById('pbName').value,
        enabled: document.getElementById('pbEnabled').checked,
        description: document.getElementById('pbDesc').value,
        targetAccounts: document.getElementById('pbAccts').value,
        mentionHandles: document.getElementById('pbMentions').value,
        tagsKeywords: document.getElementById('pbTags').value,
        communityWatchlist: document.getElementById('pbWatchlist').value,
        contentAngles: document.getElementById('pbAngles').value,
        promptRules: document.getElementById('pbRules').value,
        maxMentionsPerPost: Number(document.getElementById('pbMaxMentions').value) || 2,
        includeInReplies: document.getElementById('pbInReplies').checked,
        includeInGithub: document.getElementById('pbInGithub').checked,
      }),
    });
    toast('Playbook saved');
    await loadState();
  } catch (err) { toast(err.message, 'err'); }
}

async function deletePlaybook(id, name) {
  if (!confirm('Delete playbook "' + name + '"?')) return;
  try {
    await api('/api/dashboard/playbooks/delete', { method: 'POST', body: JSON.stringify({ id }) });
    FILTERS.playbookId = '';
    toast('Deleted playbook');
    await loadState();
  } catch (err) { toast(err.message, 'err'); }
}

async function syncPlaybookWatchlist(id) {
  try {
    const r = await api('/api/dashboard/playbooks/sync-watchlist', { method: 'POST', body: JSON.stringify({ id }) });
    toast('Synced ' + r.playbook + ' → ' + r.accountsUpdated.join(', ') + ' (+' + r.addedTotal + ' handles)');
    await loadState();
  } catch (err) { toast(err.message, 'err'); }
}

async function submitGeneratePlaybookPosts(id) {
  await generatePlaybookPosts(id, true);
}

async function generatePlaybookPosts(id, useSteering) {
  const key = 'playbook:' + id;
  const presets = useSteering !== false ? getSelectedRegenPresets(key) : [];
  const customNote = useSteering !== false ? String(REGEN_CUSTOM_NOTES[key] || '').trim() : '';
  const btn = document.getElementById('btnGenPb');
  if (btn) { btn.disabled = true; btn.textContent = 'Drafting...'; }
  try {
    const r = await api('/api/dashboard/playbooks/generate-post', {
      method: 'POST',
      body: JSON.stringify({
        id,
        handle: document.getElementById('pbGenAcct').value,
        topic: document.getElementById('pbGenTopic').value.trim(),
        presets,
        customNote: customNote || undefined,
      }),
    });
    PLAYBOOK_DRAFTS = r;
    if (presets.length || customNote) clearRegenConfig(key);
    toast('Drafted ' + r.options.length + ' posts' + ((presets.length || customNote) ? ' (steered & saved to learning)' : ''));
    renderCurrentTab();
  } catch (err) {
    toast(err.message, 'err');
    if (btn) { btn.disabled = false; btn.textContent = 'Draft 3 Posts'; }
  }
}

async function copyPlaybookDraft(idx) {
  const ta = document.getElementById('pbdraft-' + idx);
  if (!ta) return;
  try { await navigator.clipboard.writeText(ta.value.trim()); toast('Copied draft'); }
  catch { toast('Select text to copy', 'err'); }
}

async function pushPlaybookDraft(idx, mode) {
  const ta = document.getElementById('pbdraft-' + idx);
  if (!ta || !PLAYBOOK_DRAFTS) return;
  try {
    const res = await api('/api/dashboard/playbooks/push-post', {
      method: 'POST',
      body: JSON.stringify({
        handle: PLAYBOOK_DRAFTS.account,
        text: ta.value.trim(),
        mode,
        title: PLAYBOOK_DRAFTS.playbook + ' draft',
      }),
    });
    toast(mode === 'campaign' ? 'Added to campaign' : (res.via === 'vm_browser' ? 'Published via VM Browser' : ('Sent to Postiz (' + mode + ')')));
    await loadState();
  } catch (err) { toast(err.message, 'err'); }
}

/* ==================== TAB: DEDICATED VOICE STUDIO ==================== */
const BLEND_COLORS = ['#D8FF40', '#60A5FA', '#C084FC', '#3FBF8A', '#FBBF24', '#F87171'];

function getVoiceMixDraft(acct) {
  const key = acct.rawHandle.toLowerCase();
  if (!VOICE_MIX_DRAFTS[key]) {
    const existing = (acct.voiceProfile && acct.voiceProfile.inspirationMix && acct.voiceProfile.inspirationMix.length)
      ? acct.voiceProfile.inspirationMix
      : [{ handle: acct.rawHandle, role: 'owner', weightPct: 100, note: '' }];
    VOICE_MIX_DRAFTS[key] = existing.map((e) => ({
      handle: String(e.handle || '').replace(/^@/, ''),
      role: String(e.handle || '').replace(/^@/, '').toLowerCase() === key ? 'owner' : 'reference',
      weightPct: Number(e.weightPct) || 0,
      note: e.note || '',
    }));
  }
  return VOICE_MIX_DRAFTS[key];
}

function setBlendWeight(ownerHandle, idx, val) {
  const acct = STATE.accounts.find((a) => a.rawHandle.toLowerCase() === ownerHandle.toLowerCase());
  if (!acct) return;
  const mix = getVoiceMixDraft(acct);
  if (!mix[idx]) return;
  mix[idx].weightPct = Math.max(0, Math.min(100, Math.round(Number(val) || 0)));
  renderCurrentTab();
}

function setBlendNote(ownerHandle, idx, val) {
  const acct = STATE.accounts.find((a) => a.rawHandle.toLowerCase() === ownerHandle.toLowerCase());
  if (!acct) return;
  const mix = getVoiceMixDraft(acct);
  if (mix[idx]) mix[idx].note = val;
}

function removeBlendSource(ownerHandle, idx) {
  const acct = STATE.accounts.find((a) => a.rawHandle.toLowerCase() === ownerHandle.toLowerCase());
  if (!acct) return;
  const mix = getVoiceMixDraft(acct);
  if (mix[idx] && mix[idx].role === 'owner') return toast('Cannot remove primary owner voice (set weight to 0% instead)', 'err');
  mix.splice(idx, 1);
  renderCurrentTab();
}

function normalizeBlendDraft(ownerHandle) {
  const acct = STATE.accounts.find((a) => a.rawHandle.toLowerCase() === ownerHandle.toLowerCase());
  if (!acct) return;
  const mix = getVoiceMixDraft(acct);
  const sum = mix.reduce((s, x) => s + (Number(x.weightPct) || 0), 0);
  if (sum <= 0) {
    mix.forEach((x) => { x.weightPct = x.role === 'owner' ? 100 : 0; });
    renderCurrentTab();
    return;
  }
  const scaled = mix.map((x) => {
    const exact = (x.weightPct / sum) * 100;
    return { item: x, floor: Math.floor(exact), rem: exact - Math.floor(exact) };
  });
  let rem = 100 - scaled.reduce((s, a) => s + a.floor, 0);
  scaled.slice().sort((a, b) => b.rem - a.rem).forEach((a) => {
    if (rem > 0) { a.floor += 1; rem -= 1; }
  });
  scaled.forEach((a) => { a.item.weightPct = a.floor; });
  renderCurrentTab();
}

function addBlendReference(ownerHandle) {
  const acct = STATE.accounts.find((a) => a.rawHandle.toLowerCase() === ownerHandle.toLowerCase());
  if (!acct) return;
  const rawPick = document.getElementById('blendAddPick') ? document.getElementById('blendAddPick').value : '';
  const rawInput = document.getElementById('blendAddHandle') ? document.getElementById('blendAddHandle').value : '';
  const handle = (rawInput || rawPick).trim().replace(/^@+/, '').split(/[/?#\s]/)[0];
  if (!handle) return toast('Enter or select a reference @handle', 'err');
  const weight = Math.max(5, Math.min(100, Math.round(Number(document.getElementById('blendAddWeight').value) || 25)));
  const mix = getVoiceMixDraft(acct);
  const existingIdx = mix.findIndex((x) => x.handle.toLowerCase() === handle.toLowerCase());
  if (existingIdx >= 0) {
    mix[existingIdx].weightPct = weight;
  } else {
    mix.push({
      handle,
      role: handle.toLowerCase() === acct.rawHandle.toLowerCase() ? 'owner' : 'reference',
      weightPct: weight,
      note: '',
    });
  }
  // Auto-rebalance owner weight if user added on top of 100% owner
  const ownerRow = mix.find((x) => x.role === 'owner');
  const sumAll = mix.reduce((s, x) => s + (Number(x.weightPct) || 0), 0);
  if (ownerRow && sumAll > 100) {
    ownerRow.weightPct = Math.max(0, ownerRow.weightPct - (sumAll - 100));
  }
  renderCurrentTab();
}

async function previewVoiceRag(handle) {
  const qEl = document.getElementById('voiceRagQuery');
  const mEl = document.getElementById('voiceRagMode');
  const queryText = qEl ? qEl.value.trim() : 'AI agents and non-custodial crypto wallets on Base';
  const mode = mEl ? mEl.value : 'reply';
  try {
    const r = await api('/api/dashboard/voices/preview-rag', {
      method: 'POST',
      body: JSON.stringify({ handle, queryText, mode }),
    });
    VOICE_RAG_PREVIEW = r;
    renderCurrentTab();
  } catch (err) { toast(err.message, 'err'); }
}

function renderVoicesTab() {
  const accounts = STATE.accounts || [];
  if (!accounts.length) return '<div class="empty">No accounts configured yet.</div>';
  const activeAcct = accounts.find((a) => a.rawHandle.toLowerCase() === FILTERS.voiceEditHandle.toLowerCase()) || accounts[0];
  const vp = activeAcct.voiceProfile || {};
  const styleCfg = vp.styleSettings || {
    replyPosture: activeAcct.accountType === 'personal' ? 'peer_builder' : 'product_educator',
    targetReplyWords: { min: activeAcct.accountType === 'personal' ? 2 : 10, max: activeAcct.accountType === 'personal' ? 18 : 28 },
    lowercaseRepliesMode: 'auto',
    trailingPeriodMode: activeAcct.accountType === 'personal' ? 'auto' : 'keep',
    allowHashtags: false,
    allowEmojis: activeAcct.accountType === 'personal' ? 'sparingly' : 'none',
    customVoiceNotes: '',
  };
  const lenChars = vp.typicalLengthChars || { min: 60, max: 260 };
  const corpusCounts = (STATE.corpus && STATE.corpus.countsByHandle) || [];
  const dnaMap = (STATE.corpus && STATE.corpus.voiceDnaByHandle) || {};
  const countByLower = {};
  corpusCounts.forEach((c) => { countByLower[c.handle.toLowerCase().replace(/^@/, '')] = c; });

  const switcherCards = accounts.map((acct) => {
    const isSel = acct.rawHandle.toLowerCase() === activeAcct.rawHandle.toLowerCase();
    const mix = (acct.voiceProfile && acct.voiceProfile.inspirationMix) || [{ handle: acct.rawHandle, role: 'owner', weightPct: 100 }];
    const cnt = countByLower[acct.rawHandle.toLowerCase()];
    return '<div class="card" style="cursor:pointer;' + (isSel ? 'border-color:var(--lime);box-shadow:0 0 0 1px rgba(216,255,64,.25);' : 'opacity:.84;') + '" onclick="FILTERS.voiceEditHandle=\\'' + esc(acct.rawHandle) + '\\'; VOICE_RAG_PREVIEW=null; renderCurrentTab();">'
      + '<div class="row between">'
      + '<div class="row"><strong style="font-size:15.5px;">' + esc(acct.handle) + '</strong><span class="pill ' + (acct.accountType === 'personal' ? 'lime' : 'blue') + '">' + esc(acct.accountType.toUpperCase()) + '</span></div>'
      + '<span class="pill ' + (cnt && cnt.total > 0 ? 'ok' : 'warn') + '">' + (cnt ? cnt.total + ' stored' : '0 corpus') + '</span>'
      + '</div>'
      + '<div class="muted" style="margin-top:6px;">' + esc((acct.voiceProfile && acct.voiceProfile.role) || '').slice(0, 110) + '</div>'
      + '<div class="chips" style="margin-top:8px;">' + mix.map((m, i) => '<span class="chip" style="border:1px solid ' + BLEND_COLORS[i % BLEND_COLORS.length] + '55;">' + m.weightPct + '% @' + esc(m.handle) + '</span>').join('') + '</div>'
      + '</div>';
  }).join('');

  const mix = getVoiceMixDraft(activeAcct);
  const totalPct = mix.reduce((s, x) => s + (Number(x.weightPct) || 0), 0);

  const stackedBar = mix.map((m, i) => {
    const w = totalPct > 0 ? ((m.weightPct / Math.max(100, totalPct)) * 100) : 0;
    if (w <= 0) return '';
    return '<div title="@' + esc(m.handle) + ': ' + m.weightPct + '%" style="width:' + w.toFixed(1) + '%;height:12px;background:' + BLEND_COLORS[i % BLEND_COLORS.length] + ';transition:width .15s;"></div>';
  }).join('');

  const knownRefs = corpusCounts
    .map((c) => c.handle.replace(/^@/, ''))
    .filter((h) => !mix.some((m) => m.handle.toLowerCase() === h.toLowerCase()));

  const mixRowsHtml = mix.map((m, i) => {
    const cnt = countByLower[m.handle.toLowerCase()];
    const col = BLEND_COLORS[i % BLEND_COLORS.length];
    return '<div class="subcard" style="margin-bottom:8px;border-left:3px solid ' + col + ';">'
      + '<div class="row between" style="margin-bottom:6px;">'
      + '<div class="row">'
      + '<strong>@' + esc(m.handle) + '</strong>'
      + '<span class="pill ' + (m.role === 'owner' ? 'lime' : 'purple') + '">' + (m.role === 'owner' ? 'OWNER' : 'INSPIRATION') + '</span>'
      + (cnt ? '<span class="pill ok">' + cnt.total + ' posts (' + cnt.originals + 'o/' + cnt.replies + 'r)</span>' : '<span class="pill warn">0 stored</span> <button class="xs jade" onclick="ingestCorpus(\\'' + esc(m.handle) + '\\', \\'' + (m.role === 'owner' ? 'own' : 'reference') + '\\', \\'deep\\', 150)">Backfill 150</button>')
      + '</div>'
      + '<div class="row">'
      + '<input type="number" min="0" max="100" value="' + m.weightPct + '" onchange="setBlendWeight(\\'' + esc(activeAcct.rawHandle) + '\\', ' + i + ', this.value)" style="width:66px;text-align:right;font-weight:700;" />'
      + '<span class="muted">%</span>'
      + (m.role === 'reference' ? '<button class="xs danger" onclick="removeBlendSource(\\'' + esc(activeAcct.rawHandle) + '\\', ' + i + ')">✕</button>' : '')
      + '</div>'
      + '</div>'
      + '<div class="row" style="gap:10px;">'
      + '<input type="range" min="0" max="100" value="' + m.weightPct + '" oninput="setBlendWeight(\\'' + esc(activeAcct.rawHandle) + '\\', ' + i + ', this.value)" style="flex:2;min-width:160px;accent-color:' + col + ';" />'
      + '<input type="text" value="' + esc(m.note || '') + '" placeholder="What to borrow (e.g. punchy 1-line hooks, builder framing)..." oninput="setBlendNote(\\'' + esc(activeAcct.rawHandle) + '\\', ' + i + ', this.value)" style="flex:3;min-width:180px;font-size:12px;" />'
      + '</div>'
      + '</div>';
  }).join('');

  const ownerDna = dnaMap[activeAcct.handle];
  const blendDnaCards = mix.map((m) => {
    const d = dnaMap['@' + m.handle] || dnaMap['@' + m.handle.toLowerCase()];
    if (!d) return '';
    return '<div class="subcard">'
      + '<div class="row between"><strong>@' + esc(m.handle) + '</strong><span class="pill">' + m.weightPct + '% weight · ' + d.totalStored + ' posts</span></div>'
      + '<div class="muted" style="margin-top:5px;">Replies: median <strong>' + d.medianReplyWords + 'w</strong> (' + d.replyLowercasePct + '% lower, ' + d.replyNoPeriodPct + '% no period) · Orig: median <strong>' + d.medianOriginalChars + 'c</strong></div>'
      + (d.topVocabularyTerms && d.topVocabularyTerms.length ? '<div class="chips">' + d.topVocabularyTerms.slice(0, 7).map((t) => '<span class="chip">' + esc(t) + '</span>').join('') + '</div>' : '')
      + '</div>';
  }).filter(Boolean).join('');

  const ragOutHtml = VOICE_RAG_PREVIEW
    ? '<div class="row" style="margin-top:10px;">'
      + '<span class="pill ' + (VOICE_RAG_PREVIEW.mode === 'semantic_pgvector' ? 'purple' : '') + '">'
      + (VOICE_RAG_PREVIEW.mode === 'semantic_pgvector' ? ('Semantic PgVector 768d · ' + (VOICE_RAG_PREVIEW.semanticHits || 0) + ' hits') : 'Lexical Hybrid RAG')
      + '</span></div>'
      + '<pre class="prompt-view" style="margin-top:6px;max-height:290px;">' + esc(VOICE_RAG_PREVIEW.ragBlock || '(No corpus or custom voice blend yet)') + '</pre>'
    : '';

  return '<div class="grid2" style="margin-bottom:14px;">' + switcherCards + '</div>'
    + '<div class="grid2">'
    + '<div class="card">'
    + '<div class="row between" style="margin-bottom:8px;">'
    + '<div><strong style="font-size:15.5px;">Voice Blend — ' + esc(activeAcct.handle) + '</strong><div class="muted">Mix your own writing style with accounts you admire (e.g. 50% self + 30% @jessepollak + 20% @elonmusk). Delivery matches the blend; facts stay 100% yours.</div></div>'
    + '<span class="pill ' + (totalPct === 100 ? 'ok' : 'warn') + '">Total: ' + totalPct + '%</span>'
    + '</div>'
    + '<div style="display:flex;width:100%;border-radius:999px;overflow:hidden;background:var(--inset);border:1px solid var(--line);margin-bottom:12px;">' + stackedBar + '</div>'
    + mixRowsHtml
    + '<div class="row between" style="margin-top:10px;padding-top:10px;border-top:1px solid var(--line);">'
    + '<div class="row">'
    + (knownRefs.length ? '<select id="blendAddPick"><option value="">Pick ingested account...</option>' + knownRefs.map((h) => '<option value="' + esc(h) + '">@' + esc(h) + '</option>').join('') + '</select>' : '')
    + '<input type="text" id="blendAddHandle" placeholder="or @handle (e.g. jessepollak)" style="width:165px;" />'
    + '<input type="number" id="blendAddWeight" value="25" min="5" max="100" style="width:68px;" title="Weight %" />'
    + '<button class="sm" onclick="addBlendReference(\\'' + esc(activeAcct.rawHandle) + '\\')">+ Add Voice</button>'
    + '</div>'
    + '<button class="sm ghost" onclick="normalizeBlendDraft(\\'' + esc(activeAcct.rawHandle) + '\\')">Normalize 100%</button>'
    + '</div>'
    + '<div class="section-title" style="margin-top:18px;"><span>Writing Style</span></div>'
    + '<div class="grid2" style="grid-template-columns:repeat(auto-fit,minmax(175px,1fr));gap:10px;">'
    + '<label class="field"><span>Reply Posture</span><select id="vsPosture" style="width:100%;">'
    + '<option value="peer_builder"' + (styleCfg.replyPosture === 'peer_builder' ? ' selected' : '') + '>Peer Builder (Web3/AI)</option>'
    + '<option value="product_educator"' + (styleCfg.replyPosture === 'product_educator' ? ' selected' : '') + '>Product Educator</option>'
    + '<option value="contrarian_analyst"' + (styleCfg.replyPosture === 'contrarian_analyst' ? ' selected' : '') + '>Contrarian Analyst</option>'
    + '<option value="supportive_founder"' + (styleCfg.replyPosture === 'supportive_founder' ? ' selected' : '') + '>Supportive Founder</option>'
    + '</select></label>'
    + '<label class="field"><span>Lowercase Replies</span><select id="vsLower" style="width:100%;">'
    + '<option value="auto"' + (styleCfg.lowercaseRepliesMode === 'auto' ? ' selected' : '') + '>Auto (Match Voice DNA %)</option>'
    + '<option value="always"' + (styleCfg.lowercaseRepliesMode === 'always' ? ' selected' : '') + '>Always lowercase</option>'
    + '<option value="never"' + (styleCfg.lowercaseRepliesMode === 'never' ? ' selected' : '') + '>Standard capitalization</option>'
    + '</select></label>'
    + '<label class="field"><span>Trailing Periods</span><select id="vsPeriod" style="width:100%;">'
    + '<option value="auto"' + (styleCfg.trailingPeriodMode === 'auto' ? ' selected' : '') + '>Auto (Match Voice DNA %)</option>'
    + '<option value="omit"' + (styleCfg.trailingPeriodMode === 'omit' ? ' selected' : '') + '>Omit on crisp 1-liners</option>'
    + '<option value="keep"' + (styleCfg.trailingPeriodMode === 'keep' ? ' selected' : '') + '>Always keep punctuation</option>'
    + '</select></label>'
    + '<label class="field"><span>Emojis Policy</span><select id="vsEmoji" style="width:100%;">'
    + '<option value="none"' + (styleCfg.allowEmojis === 'none' ? ' selected' : '') + '>None (Clean Text)</option>'
    + '<option value="sparingly"' + (styleCfg.allowEmojis === 'sparingly' ? ' selected' : '') + '>Sparingly</option>'
    + '<option value="moderate"' + (styleCfg.allowEmojis === 'moderate' ? ' selected' : '') + '>Moderate</option>'
    + '</select></label>'
    + '<label class="field"><span>Reply Words (Min / Max)</span><div class="row"><input type="number" id="vsWordMin" value="' + styleCfg.targetReplyWords.min + '" min="2" max="30" style="width:72px;" /><input type="number" id="vsWordMax" value="' + styleCfg.targetReplyWords.max + '" min="6" max="60" style="width:72px;" /></div></label>'
    + '<label class="field"><span>Post Chars (Min / Max)</span><div class="row"><input type="number" id="vsCharMin" value="' + lenChars.min + '" min="20" max="200" style="width:72px;" /><input type="number" id="vsCharMax" value="' + lenChars.max + '" min="80" max="280" style="width:72px;" /></div></label>'
    + '</div>'
    + '<label class="row muted" style="margin:4px 0 10px;font-size:12.5px;"><input type="checkbox" id="vsHashtags" ' + (styleCfg.allowHashtags ? 'checked' : '') + ' /> Allow hashtags (kept OFF for native builder replies)</label>'
    + '<label class="field"><span>Custom Voice Styling Notes</span><textarea id="vsNotes" style="min-height:56px;" placeholder="e.g. Never sound like PR. Prefer sharp product mechanics over hype...">' + esc(styleCfg.customVoiceNotes || '') + '</textarea></label>'
    + '</div>'

    + '<div class="card">'
    + '<div class="row between" style="margin-bottom:10px;"><strong style="font-size:15.5px;">Topics &amp; Boundaries — ' + esc(activeAcct.handle) + '</strong><button class="sm primary" onclick="saveVoiceProfile(\\'' + esc(activeAcct.rawHandle) + '\\')">Save Voice</button></div>'
    + '<label class="field"><span>Role / Persona</span><textarea id="vpRole" style="min-height:54px;">' + esc(vp.role || '') + '</textarea></label>'
    + '<label class="field"><span>Audience Profile</span><input type="text" id="vpAudience" value="' + esc(vp.audienceProfile || '') + '" style="width:100%;" /></label>'
    + '<label class="field"><span>Tone Rules (one per line)</span><textarea id="vpTone" style="min-height:68px;">' + esc((vp.tone || []).join('\\n')) + '</textarea></label>'
    + '<label class="field"><span>Preferred Topics (one per line)</span><textarea id="vpTopics" style="min-height:68px;">' + esc((vp.preferredTopics || []).join('\\n')) + '</textarea></label>'
    + '<label class="field"><span>Topics &amp; Phrases to Avoid (one per line)</span><textarea id="vpAvoid" style="min-height:58px;">' + esc((vp.topicsToAvoid || []).join('\\n')) + '</textarea></label>'
    + '<label class="field"><span>Vocabulary Rules (one per line)</span><textarea id="vpVocab" style="min-height:64px;">' + esc((vp.vocabularyRules || []).join('\\n')) + '</textarea></label>'
    + '<label class="field"><span>Product Knowledge (leave EMPTY for personal founder voice!)</span><textarea id="vpProd" style="min-height:58px;">' + esc((vp.productKnowledge || []).join('\\n')) + '</textarea></label>'
    + '<div class="row between" style="margin-top:10px;">'
    + '<button class="sm primary" onclick="saveVoiceProfile(\\'' + esc(activeAcct.rawHandle) + '\\')">Save Voice Studio &amp; Blend</button>'
    + '<div class="row">'
    + '<button class="xs jade" onclick="ingestCorpus(\\'' + esc(activeAcct.rawHandle) + '\\', \\'own\\', \\'deep\\', 150)">Deep Backfill 150</button>'
    + '<button class="xs" onclick="ingestCorpus(\\'' + esc(activeAcct.rawHandle) + '\\', \\'own\\', \\'older\\', 200)">Load Older +200</button>'
    + '</div></div></div></div>'

    + '<div class="card" style="margin-top:14px;">'
    + '<div class="row between" style="margin-bottom:8px;"><strong>Active Blend Corpus DNA &amp; Live RAG Prompt Tester</strong>'
    + (ownerDna ? '<span class="muted">Own corpus: ' + ownerDna.originalsCount + ' orig · ' + ownerDna.repliesCount + ' replies · ' + ownerDna.quotesCount + ' quotes</span>' : '<span class="muted">Run Deep Backfill above to populate Voice DNA</span>')
    + '</div>'
    + (blendDnaCards ? '<div class="grid3" style="margin-bottom:12px;">' + blendDnaCards + '</div>' : '')
    + '<div class="row">'
    + '<select id="voiceRagMode"><option value="reply">Reply Mode</option><option value="post">Original Post Mode</option></select>'
    + '<input type="text" id="voiceRagQuery" placeholder="Sample tweet or topic to test how the weighted blend + anti-repetition prompt compiles..." value="smart wallets session keys autonomous agents on Base" style="flex:1;min-width:240px;" />'
    + '<button class="sm jade" onclick="previewVoiceRag(\\'' + esc(activeAcct.rawHandle) + '\\')">Preview Blended Prompt</button>'
    + '</div>'
    + ragOutHtml
    + '</div>';
}

/* ==================== TAB 5: PROJECTS (GITHUB BUILD-IN-PUBLIC) ==================== */
function renderGitHubTab() {
  const gh = STATE.github || { webhookUrl: '', tokenConfigured: false, webhookSecretConfigured: false, repos: [], events: [] };

  const repoRows = gh.repos.length
    ? \`<div class="table-wrap" style="margin-top:12px;"><table>
        <thead><tr><th>Repository</th><th>Project &amp; Account</th><th>Major Threshold</th><th>Last Checked</th><th>Actions</th></tr></thead>
        <tbody>\${gh.repos.map((r) => \`
          <tr>
            <td>
              <div><a href="https://github.com/\${esc(r.fullName)}" target="_blank" rel="noreferrer"><strong>\${esc(r.fullName)}</strong></a> <span class="pill">\${esc(r.branch)}</span></div>
              <div class="muted">\${r.lastCommitSha ? 'HEAD ' + esc(r.lastCommitSha.slice(0, 7)) : 'Not scanned yet'}\${r.autoPushPostizDraft ? ' · Auto Postiz Draft' : ''}</div>
            </td>
            <td>
              <div><strong>\${esc(r.projectName)}</strong> → <span class="pill \${r.accountHandle === 'samywalters' ? 'lime' : 'ok'}">@\${esc(r.accountHandle)}</span></div>
              \${r.projectUrl ? '<div class="muted">' + esc(r.projectUrl) + '</div>' : ''}
            </td>
            <td class="mono">&gt;= \${r.minFilesChanged} files · &gt;= \${r.minLinesChanged} lines</td>
            <td class="muted">\${esc(fmtRel(r.lastCheckedAt))}</td>
            <td>
              <div class="row">
                <button class="xs jade" onclick="scanGitHubNow('\${esc(r.id)}')">Scan</button>
                <button class="xs ghost" onclick="toggleGitHubRepo('\${esc(r.id)}', \${!r.enabled})">\${r.enabled ? 'Pause' : 'Enable'}</button>
                <button class="xs danger" onclick="removeGitHubRepo('\${esc(r.id)}', '\${esc(r.fullName)}')">Remove</button>
              </div>
            </td>
          </tr>\`).join('')}
        </tbody></table></div>\`
    : '<div class="empty" style="margin-top:12px;">No project repositories connected yet. Add your first repo below (e.g. <code>sam-shariat/basetree-app</code>, <code>sam-shariat/setova</code>, or <code>sam-shariat/postiz-app</code>).</div>';

  const eventsHtml = gh.events.length
    ? gh.events.map((ev) => {
        const text = ev.generatedPostText || '';
        const stats = ev.additions + ev.deletions > 0
          ? '+' + ev.additions + '/-' + ev.deletions + ' · ' + ev.filesChanged + ' files'
          : ev.commitCount + ' commit(s) · ' + ev.filesChanged + ' files';
        return \`
          <div class="item-card">
            <div class="row between">
              <div class="row">
                <span class="pill \${ev.isMajor ? 'lime' : ''}">\${ev.isMajor ? 'MAJOR PUSH' : 'MINOR'}</span>
                <strong>\${esc(ev.repoFullName)}</strong>
                <span class="mono muted">\${esc(ev.branch)}@\${esc(ev.headSha.slice(0, 7))}</span>
                <span class="pill blue">\${esc(stats)}</span>
                <span class="pill \${ev.status === 'scheduled' || ev.status === 'posted' ? 'ok' : ev.status === 'draft_ready' ? 'lime' : ''}">\${esc(ev.status.toUpperCase())}</span>
              </div>
              <div class="row">
                <span class="muted">\${esc(fmtRel(ev.createdAt))}</span>
                \${ev.compareUrl ? '<a class="btn xs ghost" href="' + esc(ev.compareUrl) + '" target="_blank" rel="noreferrer">View Diff ↗</a>' : ''}
              </div>
            </div>

            <div class="post-box">
              <div class="muted" style="margin-bottom:4px;"><strong>Detection:</strong> \${esc(ev.majorReason)}</div>
              <div class="mono" style="color:var(--ink2);">\${ev.commitMessages.slice(0, 5).map((m) => '• ' + esc(m.split('\\n')[0])).join('<br/>')}</div>
            </div>

            \${text ? \`
              <div class="reply-zone">
                <div class="row between" style="margin-bottom:6px;">
                  <span class="pill \${ev.accountHandle === 'samywalters' ? 'lime' : 'ok'}">Build-in-Public Draft · @\${esc(ev.accountHandle)}</span>
                  <div class="row">
                    <span class="char-counter \${text.length > 280 ? 'over' : ''}" id="ghcc-\${esc(ev.id)}">\${text.length}/280</span>
                    <button class="xs ghost" onclick="toggleRegenDrawer('github:\${esc(ev.id)}')">↻ Rewrite ▾</button>
                  </div>
                </div>
                <textarea id="ghta-\${esc(ev.id)}" oninput="const c=document.getElementById('ghcc-\${esc(ev.id)}'); if(c){c.textContent=this.value.length+'/280'; c.className='char-counter'+(this.value.length>280?' over':'');}">\${esc(text)}</textarea>
                \${renderRegenConfigDrawer('github', ev.id, 'submitGenerateGitHubPost', "generateGitHubPost('" + esc(ev.id) + "', false)")}
                <div class="row between" style="margin-top:8px;">
                  <div class="row">
                    <button class="sm primary" onclick="copyGhDraft('\${esc(ev.id)}')">Copy Post</button>
                    <button class="sm jade" onclick="updateGhEvent('\${esc(ev.id)}', { sendToPostiz: 'draft' })">Postiz Draft</button>
                    <button class="sm primary" onclick="updateGhEvent('\${esc(ev.id)}', { sendToPostiz: 'schedule' })">Schedule</button>
                    <button class="sm jade" onclick="updateGhEvent('\${esc(ev.id)}', { sendToPostiz: 'browser_now' })">Post via VM</button>
                  </div>
                  <div class="row">
                    <button class="sm" onclick="updateGhEvent('\${esc(ev.id)}', { status: 'posted' })">Mark Posted</button>
                    <button class="sm danger" onclick="updateGhEvent('\${esc(ev.id)}', { status: 'skipped' })">Skip</button>
                  </div>
                </div>
                \${ev.postizPostId ? '<div class="muted" style="margin-top:6px;">Postiz ID: <code>' + esc(ev.postizPostId) + '</code></div>' : ''}
              </div>
            \` : \`
              <div class="row" style="margin-top:8px;">
                <button class="sm jade" onclick="toggleRegenDrawer('github:\${esc(ev.id)}')">Draft Post ▾</button>
              </div>
              \${renderRegenConfigDrawer('github', ev.id, 'submitGenerateGitHubPost', "generateGitHubPost('" + esc(ev.id) + "', false)")}
            \`}
          </div>\`;
      }).join('')
    : '<div class="empty">No project updates detected yet. Connect a repo above and click <strong>Check for New Updates</strong> to draft your first build-in-public post.</div>';

  return \`
    <div class="section-title"><span>Projects &amp; Shipped Updates</span></div>
    <div class="grid2">
      <div class="card">
        <div class="row between" style="margin-bottom:8px;">
          <strong style="font-size:15px;">1. Connect GitHub (Auto-drafts posts when you ship)</strong>
          <div class="row">
            <span class="pill \${gh.tokenConfigured ? 'ok' : 'warn'}">\${gh.tokenConfigured ? 'PAT Set (Private OK)' : 'Public Repos Only'}</span>
            <span class="pill \${gh.webhookSecretConfigured ? 'ok' : ''}">\${gh.webhookSecretConfigured ? 'Webhook Secret Set' : 'Secret Optional'}</span>
          </div>
        </div>
        <div class="subcard" style="margin-bottom:10px;">
          <div class="kpi-label">Instant Webhook URL (GitHub Repo → Settings → Webhooks)</div>
          <div class="row between" style="margin-top:4px;">
            <code style="font-size:12.5px;">\${esc(gh.webhookUrl)}</code>
            <button class="xs" onclick="navigator.clipboard.writeText('\${esc(gh.webhookUrl)}'); toast('Copied webhook URL');">Copy URL</button>
          </div>
          <div class="muted" style="margin-top:5px;">Content type: <code>application/json</code> · Events: <code>push</code> + <code>release</code>. Even without a webhook, connected repos auto-poll every 30 min.</div>
        </div>
        <div class="row" style="margin-bottom:8px;">
          <input type="text" id="ghTokenInput" placeholder="GitHub PAT (only needed for private repos)" style="flex:1;min-width:200px;" />
          <input type="text" id="ghSecretInput" placeholder="Optional webhook secret" style="flex:1;min-width:170px;" />
        </div>
        <button class="sm primary" onclick="saveGitHubCredentials()">Save Credentials (Stored Safely in SQLite)</button>
      </div>

      <div class="card">
        <strong style="display:block;font-size:15px;margin-bottom:10px;">2. Track a Repository</strong>
        <div class="row" style="margin-bottom:8px;">
          <input type="text" id="ghRepoInput" placeholder="owner/repo (e.g. sam-shariat/postiz-app)" style="flex:2;min-width:210px;" />
          <input type="text" id="ghBranchInput" value="main" placeholder="Branch" style="width:100px;" />
        </div>
        <div class="row" style="margin-bottom:8px;">
          <input type="text" id="ghProjName" placeholder="Project Name (e.g. BaseTree)" style="flex:1;min-width:140px;" />
          <input type="url" id="ghProjUrl" placeholder="https://basetree.app" style="flex:1;min-width:160px;" />
        </div>
        <div class="row" style="margin-bottom:8px;">
          <select id="ghAcctHandle">
            \${STATE.accounts.map((a) => '<option value="' + esc(a.rawHandle) + '">' + esc(a.handle) + '</option>').join('')}
          </select>
          <select id="ghCampId" style="flex:1;min-width:160px;">
            <option value="">No campaign link (GitHub feed only)</option>
            \${STATE.campaigns.map((c) => '<option value="' + esc(c.id) + '">Link → ' + esc(c.name) + '</option>').join('')}
          </select>
        </div>
        <div class="row" style="margin-bottom:10px;">
          <label class="row muted" style="font-size:12px;">Min files <input type="number" id="ghMinFiles" value="3" min="1" style="width:64px;" /></label>
          <label class="row muted" style="font-size:12px;">Min lines <input type="number" id="ghMinLines" value="80" min="10" style="width:74px;" /></label>
          <label class="row muted" style="font-size:12px;"><input type="checkbox" id="ghAutoPostiz" /> Auto-send Postiz Draft</label>
        </div>
        <button class="sm primary" onclick="connectGitHubRepo()">+ Add Project Repo</button>
      </div>
    </div>

    <div class="section-title">
      <span>Connected Projects (\${gh.repos.length})</span>
      <button class="sm jade" id="btnScanAllGh" onclick="scanGitHubNow()">Check for New Updates</button>
    </div>
    \${repoRows}

    <div class="section-title"><span>Recent Project Pushes &amp; Build-in-Public Drafts (\${gh.events.length})</span></div>
    \${eventsHtml}
  \`;
}

async function saveGitHubCredentials() {
  const githubToken = document.getElementById('ghTokenInput').value.trim();
  const webhookSecret = document.getElementById('ghSecretInput').value.trim();
  if (!githubToken && !webhookSecret) return toast('Enter a GitHub PAT or webhook secret first', 'err');
  try {
    const payload = {};
    if (githubToken) payload.githubToken = githubToken;
    if (webhookSecret) payload.webhookSecret = webhookSecret;
    await api('/api/dashboard/github/save-settings', { method: 'POST', body: JSON.stringify(payload) });
    toast('Saved GitHub credentials');
    await loadState();
  } catch (err) { toast(err.message, 'err'); }
}

async function connectGitHubRepo() {
  const repo = document.getElementById('ghRepoInput').value.trim();
  if (!repo) return toast('Enter owner/repo or GitHub URL', 'err');
  try {
    await api('/api/dashboard/github/connect-repo', {
      method: 'POST',
      body: JSON.stringify({
        repo,
        branch: document.getElementById('ghBranchInput').value.trim() || 'main',
        projectName: document.getElementById('ghProjName').value.trim(),
        projectUrl: document.getElementById('ghProjUrl').value.trim(),
        accountHandle: document.getElementById('ghAcctHandle').value,
        campaignId: document.getElementById('ghCampId').value || null,
        minFilesChanged: Number(document.getElementById('ghMinFiles').value) || 3,
        minLinesChanged: Number(document.getElementById('ghMinLines').value) || 80,
        autoPushPostizDraft: document.getElementById('ghAutoPostiz').checked,
      }),
    });
    toast('Connected ' + repo);
    await loadState();
  } catch (err) { toast(err.message, 'err'); }
}

async function toggleGitHubRepo(id, enabled) {
  try {
    await api('/api/dashboard/github/toggle-repo', { method: 'POST', body: JSON.stringify({ id, enabled }) });
    toast(enabled ? 'Repo enabled' : 'Repo paused');
    await loadState();
  } catch (err) { toast(err.message, 'err'); }
}

async function removeGitHubRepo(id, fullName) {
  if (!confirm('Disconnect ' + fullName + '?')) return;
  try {
    await api('/api/dashboard/github/remove-repo', { method: 'POST', body: JSON.stringify({ id }) });
    toast('Removed ' + fullName);
    await loadState();
  } catch (err) { toast(err.message, 'err'); }
}

async function scanGitHubNow(repoId) {
  try {
    toast('Scanning GitHub commits...');
    const r = await api('/api/dashboard/github/scan-now', { method: 'POST', body: JSON.stringify(repoId ? { repoId } : {}) });
    const errs = (r.results || []).filter((x) => x.error).map((x) => x.repo + ': ' + x.error);
    if (errs.length) toast(errs[0], 'err');
    else toast('Checked ' + r.checkedRepos + ' repo(s) · ' + r.newPushes + ' new push(es) · ' + r.generatedPosts + ' post(s) drafted');
    await loadState();
  } catch (err) { toast(err.message, 'err'); }
}

async function submitGenerateGitHubPost(eventId) {
  await generateGitHubPost(eventId, true);
}

async function generateGitHubPost(eventId, useSteering) {
  const key = 'github:' + eventId;
  const presets = useSteering ? getSelectedRegenPresets(key) : [];
  const customNote = useSteering ? String(REGEN_CUSTOM_NOTES[key] || '').trim() : '';
  try {
    toast('Generating build-in-public post...');
    await api('/api/dashboard/github/generate-post', {
      method: 'POST',
      body: JSON.stringify({
        eventId,
        presets,
        customNote: customNote || undefined,
      }),
    });
    if (useSteering) clearRegenConfig(key);
    toast('Generated post draft' + ((presets.length || customNote) ? ' (steered & saved to learning)' : ''));
    await loadState();
  } catch (err) { toast(err.message, 'err'); }
}

async function copyGhDraft(eventId) {
  const ta = document.getElementById('ghta-' + eventId);
  if (!ta || !ta.value.trim()) return toast('Draft is empty', 'err');
  try { await navigator.clipboard.writeText(ta.value.trim()); toast('Copied post to clipboard'); }
  catch { toast('Select text in box to copy', 'err'); }
}

async function updateGhEvent(eventId, patch) {
  const ta = document.getElementById('ghta-' + eventId);
  const generatedPostText = ta ? ta.value.trim() : undefined;
  try {
    const res = await api('/api/dashboard/github/update-event', {
      method: 'POST',
      body: JSON.stringify({ eventId, generatedPostText, ...patch }),
    });
    toast(
      patch.sendToPostiz
        ? (res.via === 'vm_browser' ? 'Published via VM Browser' : ('Sent to Postiz (' + patch.sendToPostiz + ')'))
        : ('Updated status: ' + res.event.status),
    );
    await loadState();
  } catch (err) { toast(err.message, 'err'); }
}

/* ==================== TAB 6: CRM ==================== */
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
        oninput="FILTERS.crmSearch=this.value; renderCurrentTab();" style="min-width:200px;flex:1;" />
      <input type="text" id="newCrmHandle" placeholder="@handle to add" style="width:155px;" />
      <select id="newCrmTier">
        <option value="warm">warm</option>
        <option value="vip">vip</option>
        <option value="mutual">mutual</option>
        <option value="advocate">advocate</option>
      </select>
      <button class="sm primary" onclick="addCrmPerson()">+ Add Contact</button>
    </div>\`;

  const syncPanel = \`
    <div class="card" style="margin-bottom:14px;padding:13px 16px;">
      <div class="row between">
        <div>
          <strong>Auto-Track People You Engage With</strong>
          <div class="muted">Anyone you reply to or like 2+ times is automatically added to your priority list.</div>
        </div>
        <div class="row">
          <select id="wlSyncAcct">
            \${STATE.accounts.map((a) => '<option value="' + esc(a.rawHandle) + '">' + esc(a.handle) + '</option>').join('')}
          </select>
          <input type="number" id="wlSyncMin" value="2" min="1" max="10" style="width:62px;" title="Minimum count" />
          <button class="sm jade" id="btnSyncEng" onclick="runWatchlistSync('apify_engagements')">Sync Replies &amp; Quotes ($0)</button>
          <button class="sm" id="btnSyncLikes" onclick="runWatchlistSync('x_api_likes')">Sync Liked Posts (X API)</button>
        </div>
      </div>
    </div>\`;

  if (!list.length) {
    return syncPanel + bar + '<div class="empty">No CRM contacts yet. Contacts are added automatically on scans, or add VIP handles above.</div>';
  }

  const rows = list.map((p) => {
    const inWl = wlSet.has(p.handle.toLowerCase());
    return \`
      <tr>
        <td>
          <div><a href="https://x.com/\${esc(p.handle)}" target="_blank" rel="noreferrer"><strong>@\${esc(p.handle)}</strong></a>\${p.displayName ? ' <span class="muted">· ' + esc(p.displayName) + '</span>' : ''}</div>
          <div class="muted">\${Number(p.followers || 0).toLocaleString()} followers\${p.location ? ' · ' + esc(p.location) : ''}</div>
          \${p.bio ? '<div style="font-size:11.5px;color:var(--ink2);margin-top:3px;max-width:340px;">' + esc(p.bio.slice(0, 140)) + (p.bio.length > 140 ? '…' : '') + '</div>' : ''}
          \${p.linkIntel ? '<div style="font-size:11.5px;margin-top:3px;"><span class="pill blue" style="padding:1px 6px;font-size:10px;">' + esc(p.linkIntel.relationshipLabel) + '</span> <a href="' + esc(p.linkIntel.finalUrl) + '" target="_blank" rel="noreferrer">' + esc(p.linkIntel.title.slice(0, 48)) + ' ↗</a></div>' : (p.websiteUrl ? '<div style="font-size:11.5px;margin-top:3px;"><a href="' + esc(p.websiteUrl) + '" target="_blank" rel="noreferrer">' + esc(p.websiteUrl) + ' ↗</a></div>' : '')}
          \${p.pinnedPostText ? '<div class="muted" style="font-size:11px;margin-top:2px;max-width:340px;">📌 "' + esc(p.pinnedPostText.slice(0, 110)) + (p.pinnedPostText.length > 110 ? '…' : '') + '"</div>' : ''}
        </td>
        <td>
          <select onchange="updateCrmTier('\${esc(p.handle)}', this.value)" style="padding:4px 8px;font-size:12px;">
            \${['stranger', 'engaged', 'warm', 'mutual', 'advocate', 'vip'].map((t) => '<option value="' + t + '" ' + (p.warmthTier === t ? 'selected' : '') + '>' + t + '</option>').join('')}
          </select>
        </td>
        <td class="mono">\${p.ourRepliesCount} / \${p.theirRepliesCount} <span class="muted">(\${Math.round(p.replyBackRate * 100)}%)</span></td>
        <td>
          \${p.inCooldown
            ? '<span class="pill warn">Cooldown ' + esc(fmtRel(p.cooldownUntil)) + '</span> <button class="xs ghost" onclick="clearCooldown(\\'' + esc(p.handle) + '\\')">Clear</button>'
            : '<span class="pill ok">Ready</span>'}
        </td>
        <td>
          <button class="sm \${inWl ? 'jade' : 'ghost'}" onclick="toggleWatchlist('\${esc(personalAcct ? personalAcct.rawHandle : 'samywalters')}', '\${esc(p.handle)}', '\${inWl ? 'remove' : 'add'}')">\${inWl ? 'Watchlist ✓' : '+ Watchlist'}</button>
        </td>
        <td>
          <div class="row">
            <input type="text" id="note-\${esc(p.handle)}" value="\${esc(p.notes)}" placeholder="Private note..." style="width:170px;padding:4px 8px;font-size:12px;" />
            <button class="xs ghost" onclick="saveCrmNote('\${esc(p.handle)}')">Save Note</button>
            <button class="xs ghost" onclick="enrichCrmProfile('\${esc(p.handle)}', true)" title="Load bio, website link, and pinned post">\${p.profileFetchedAt ? '↻ Refresh Bio' : 'Load Bio'}</button>
            <button class="xs ghost" onclick="openThread('', '\${esc(p.handle)}')">History</button>
          </div>
        </td>
      </tr>\`;
  }).join('');

  return syncPanel + bar + \`
    <div class="table-wrap">
      <table>
        <thead><tr><th>Person</th><th>Relationship</th><th>Replies (Reply-back)</th><th>Status</th><th>Priority List</th><th>Notes &amp; Profile</th></tr></thead>
        <tbody>\${rows}</tbody>
      </table>
    </div>\`;
}

async function enrichCrmProfile(handle, forceRefresh) {
  toast('Enriching @' + handle + ' profile + bio link via VM browser...');
  try {
    const r = await api('/api/dashboard/crm/enrich-profile', {
      method: 'POST',
      body: JSON.stringify({ handle, forceRefresh: !!forceRefresh }),
    });
    const rel = r.person && r.person.linkIntel ? (' · ' + r.person.linkIntel.relationshipLabel) : '';
    toast('Enriched @' + handle + (r.cached ? ' (cached)' : '') + rel);
    await loadState();
  } catch (err) { toast(err.message, 'err'); }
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

async function runWatchlistSync(mode) {
  const handle = document.getElementById('wlSyncAcct').value;
  const minLikes = Number(document.getElementById('wlSyncMin').value) || 2;
  const btnId = mode === 'x_api_likes' ? 'btnSyncLikes' : 'btnSyncEng';
  const btn = document.getElementById(btnId);
  const orig = btn ? btn.textContent : '';
  if (btn) { btn.disabled = true; btn.textContent = 'Syncing...'; }
  try {
    const r = await api('/api/dashboard/watchlist/sync-likes', {
      method: 'POST',
      body: JSON.stringify({ handle, minLikes, mode }),
    });
    toast(r.account + ': scanned ' + r.scannedItems + ', added ' + r.addedHandles.length + ' account(s) to watchlist' + (r.addedHandles.length ? ' (' + r.addedHandles.slice(0, 4).join(', ') + ')' : ''));
    await loadState();
  } catch (err) {
    toast(err.message, 'err');
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = orig; }
  }
}

/* ==================== TAB: VOICE & LEARNING (CORPUS + RLHF) ==================== */
function renderLearningTab() {
  const L = STATE.learning || {
    totalDecisions: 0, approvedOrPublishedCount: 0, editedCount: 0, skippedCount: 0,
    approvalRatePct: 0, zeroEditRatePct: 0, avgEditDistancePct: 0, mutedAuthorsCount: 0,
    autonomyLevel: 1, autonomyLabel: 'Level 1 · Copilot', nextMilestoneHint: '',
    skipBreakdown: [], recentSkips: [], recentEdits: [], mutedAuthors: [],
  };
  const C = STATE.corpus || { countsByHandle: [], voiceDnaByHandle: {}, recentPosts: [] };

  const skipBarsHtml = L.skipBreakdown && L.skipBreakdown.length
    ? L.skipBreakdown.map((b) => \`
        <div style="margin-bottom:8px;">
          <div class="row between"><span>\${esc(b.label)}</span><span class="mono">\${b.count}</span></div>
          <div class="meter danger"><div style="width:\${Math.min(100, Math.round((b.count / Math.max(L.skippedCount, 1)) * 100))}%"></div></div>
        </div>\`).join('')
    : '<div class="muted">No skip reasons logged yet. Click <strong>Skip ▾</strong> on any Inbound/Outbound card to teach the system what to avoid.</div>';

  const recentSkipsHtml = L.recentSkips && L.recentSkips.length
    ? L.recentSkips.slice(0, 8).map((s) => \`
        <div class="subcard" style="margin-bottom:7px;">
          <div class="row between">
            <span class="pill danger">\${esc(s.skipReasonCode || 'other')}</span>
            <span class="muted">@\${esc(s.targetAuthorHandle || 'unknown')} · \${esc(fmtRel(s.createdAt))}</span>
          </div>
          \${s.skipNote ? '<div style="margin-top:4px;color:var(--lime);">Note: "' + esc(s.skipNote) + '"</div>' : ''}
          \${s.targetPostText ? '<div class="muted" style="margin-top:3px;">Post: "' + esc(s.targetPostText.slice(0, 120)) + '"</div>' : ''}
        </div>\`).join('')
    : '<div class="muted">No explicit skip notes yet.</div>';

  const recentEditsHtml = L.recentEdits && L.recentEdits.length
    ? L.recentEdits.slice(0, 6).map((e) => \`
        <div class="subcard" style="margin-bottom:7px;">
          <div class="row between"><span class="pill blue">AI → Human Rewrite</span><span class="muted">\${e.editDistancePct}% changed · \${esc(fmtRel(e.createdAt))}</span></div>
          <div class="muted" style="margin-top:4px;"><s>\${esc((e.originalAiText || '').slice(0, 140))}</s></div>
          <div style="margin-top:3px;color:var(--jade);">→ \${esc((e.finalHumanText || '').slice(0, 140))}</div>
        </div>\`).join('')
    : '<div class="muted">No manual draft edits recorded yet. Whenever you tweak a suggested reply before copying/publishing, the diff is saved automatically as voice training data.</div>';

  const mutedHtml = L.mutedAuthors && L.mutedAuthors.length
    ? L.mutedAuthors.map((m) => \`
        <div class="row between subcard" style="margin-bottom:6px;">
          <div>
            <strong>@\${esc(m.handle)}</strong>
            <span class="muted"> · \${m.skipStrikes} skip strike(s) (\${esc(m.lastSkipReason || 'low_value')})</span>
            \${m.lastSkipNote ? '<div class="muted">"' + esc(m.lastSkipNote) + '"</div>' : ''}
          </div>
          <button class="xs jade" onclick="unmuteAuthor('\${esc(m.handle)}')">Unmute</button>
        </div>\`).join('')
    : '<div class="muted">Zero muted authors. Skipping an author twice as low-value auto-mutes them from future discovery.</div>';

  const dnaCards = C.countsByHandle && C.countsByHandle.length
    ? C.countsByHandle.map((cnt) => {
        const dna = C.voiceDnaByHandle ? C.voiceDnaByHandle[cnt.handle] : null;
        return \`
          <div class="card">
            <div class="row between">
              <div class="row">
                <strong>\${esc(cnt.handle)}</strong>
                <span class="pill \${cnt.corpusRole === 'reference' ? 'purple' : 'lime'}">\${esc(cnt.corpusRole.toUpperCase())}</span>
              </div>
              <div class="row">
                <span class="mono">\${cnt.total} stored (\${cnt.originals} orig · \${cnt.replies} replies)</span>
                <button class="xs jade" onclick="ingestCorpus('\${esc(cnt.handle.replace(/^@/, ''))}', '\${esc(cnt.corpusRole)}')">↻ Refresh</button>
              </div>
            </div>
            \${dna ? \`
              <div class="grid4" style="grid-template-columns:repeat(auto-fit,minmax(120px,1fr));margin-top:10px;">
                <div class="subcard"><div class="kpi-label">Reply Median</div><div style="font-weight:700;">\${dna.medianReplyWords}w · \${dna.medianReplyChars}c</div></div>
                <div class="subcard"><div class="kpi-label">Lowercase / No .</div><div style="font-weight:700;">\${dna.replyLowercasePct}% / \${dna.replyNoPeriodPct}%</div></div>
                <div class="subcard"><div class="kpi-label">Question Rate</div><div style="font-weight:700;">\${dna.replyQuestionPct}%</div></div>
                <div class="subcard"><div class="kpi-label">Orig Median</div><div style="font-weight:700;">\${dna.medianOriginalChars} chars</div></div>
              </div>
              \${dna.topVocabularyTerms && dna.topVocabularyTerms.length ? '<div class="chips">' + dna.topVocabularyTerms.slice(0, 10).map((t) => '<span class="chip">' + esc(t) + '</span>').join('') + '</div>' : ''}
            \` : ''}
          </div>\`;
      }).join('')
    : '<div class="empty">No historical account posts ingested yet. Click <strong>Ingest @samywalters</strong> or <strong>Ingest @setova_xyz</strong> below to clone your real X voice &amp; prevent repeating past takes!</div>';

  const corpusSearch = (FILTERS.corpusSearch || '').toLowerCase().trim();
  const filteredPosts = (C.recentPosts || []).filter((p) => {
    if (FILTERS.corpusHandle !== 'all' && p.accountHandle.toLowerCase() !== FILTERS.corpusHandle.toLowerCase()) return false;
    if (FILTERS.corpusType !== 'all' && p.postType !== FILTERS.corpusType) return false;
    if (corpusSearch && !p.cleanText.toLowerCase().includes(corpusSearch)) return false;
    return true;
  }).sort((a, b) => FILTERS.corpusSort === 'phoenix' ? (b.phoenixScore - a.phoenixScore) : (Date.parse(b.postedAt) - Date.parse(a.postedAt)));

  const postRows = filteredPosts.length
    ? \`<div class="table-wrap" style="margin-top:10px;"><table>
        <thead><tr><th>Account</th><th>Type</th><th>Post / Reply Text</th><th>Phoenix Score</th><th>Posted</th></tr></thead>
        <tbody>\${filteredPosts.slice(0, 50).map((p) => \`
          <tr>
            <td><strong>\${esc(p.accountHandle)}</strong></td>
            <td><span class="pill \${p.postType === 'reply' ? 'blue' : p.postType === 'quote' ? 'purple' : 'lime'}">\${esc(p.postType)}</span></td>
            <td>
              <div>\${esc(p.cleanText.slice(0, 220))}\${p.cleanText.length > 220 ? '…' : ''}</div>
              \${p.inReplyToHandle ? '<div class="muted">replied to @' + esc(p.inReplyToHandle) + '</div>' : ''}
            </td>
            <td class="mono">\${p.phoenixScore} <div class="muted">\${p.bookmarks}bm · \${p.replies}rep · \${p.likes}♥</div></td>
            <td class="muted"><a href="\${esc(p.url)}" target="_blank" rel="noreferrer">\${esc(p.postedAt.slice(0, 10))} ↗</a></td>
          </tr>\`).join('')}
        </tbody></table></div>\`
    : '<div class="empty" style="margin-top:10px;">No stored posts match this filter.</div>';

  const overlapHtml = OVERLAP_RESULT
    ? \`<div class="subcard" style="margin-top:10px;border-color:\${OVERLAP_RESULT.recentOverlapWarning ? 'rgba(251,191,36,.5)' : 'rgba(63,191,138,.45)'};">
        \${OVERLAP_RESULT.recentOverlapWarning
          ? '<strong style="color:var(--amber);">⚠ ' + OVERLAP_RESULT.recentOverlapWarning.similarityPct + '% Overlap with ' + esc(OVERLAP_RESULT.recentOverlapWarning.postedAt.slice(0, 10)) + ':</strong> "' + esc(OVERLAP_RESULT.recentOverlapWarning.text) + '"'
          : '<strong style="color:var(--jade);">✓ Fresh Angle — zero recent duplicates in stored corpus.</strong>'}
      </div>\`
    : '';

  return \`
    <div class="grid4">
      <div class="card"><div class="kpi-label">AI Readiness</div><div class="kpi-val">Level \${L.autonomyLevel}/3</div><div class="kpi-sub">\${esc(L.autonomyLabel)}</div></div>
      <div class="card"><div class="kpi-label">Approval Rate</div><div class="kpi-val">\${L.approvalRatePct}%</div><div class="kpi-sub">\${L.approvedOrPublishedCount} approved · \${L.skippedCount} skipped</div></div>
      <div class="card"><div class="kpi-label">Sent Without Edits</div><div class="kpi-val">\${L.zeroEditRatePct}%</div><div class="kpi-sub">\${L.editedCount} edited (avg \${L.avgEditDistancePct}% diff)</div></div>
      <div class="card"><div class="kpi-label">Muted Accounts</div><div class="kpi-val">\${L.mutedAuthorsCount}</div><div class="kpi-sub">Hidden after 2 low-value skips</div></div>
    </div>

    <div class="card" style="margin-top:12px;padding:11px 16px;">
      <div class="row between">
        <span class="muted"><strong>Next Milestone:</strong> \${esc(L.nextMilestoneHint)}</span>
        <span class="pill \${L.autonomyLevel === 3 ? 'ok' : L.autonomyLevel === 2 ? 'lime' : ''}">\${L.totalDecisions} decisions logged</span>
      </div>
    </div>

    <div class="card" style="margin-top:12px;padding:12px 16px;">
      <div class="row between">
        <div>
          <strong>Voice Memory Index</strong>
          <div class="muted">\${STATE.vectorDb && STATE.vectorDb.connected ? ((STATE.vectorDb.totalVectors || 0) + ' memories indexed (' + ((STATE.vectorDb.byKind && STATE.vectorDb.byKind.account_post) || 0) + ' posts · ' + ((STATE.vectorDb.byKind && STATE.vectorDb.byKind.preference_skip) || 0) + ' skips)') : 'Ready to index your writing history'}</div>
          <details style="margin-top:4px;"><summary class="muted" style="cursor:pointer;font-size:11.5px;">Advanced: Vertex AI &amp; pgvector status</summary><div class="muted" style="margin-top:3px;">Vertex AI: \${STATE.server && STATE.server.vertexEnabled ? ('ON (' + esc(STATE.server.vertexEmbeddingModel || 'text-embedding-005') + ')') : 'Not configured'} · PgVector: \${STATE.vectorDb && STATE.vectorDb.connected ? 'Connected (768d)' : (STATE.vectorDb && STATE.vectorDb.configured ? 'Configured' : 'Standby')}</div></details>
        </div>
        <button class="sm purple" onclick="syncVectorsNow()">Refresh Memory Index</button>
      </div>
    </div>

    <div class="card" style="margin-top:12px;padding:12px 16px;">
      <div class="row between" style="margin-bottom:8px;">
        <div>
          <div class="row" style="gap:8px;">
            <strong>Relationship Memory</strong>
            <span class="pill \${STATE.gbrain && STATE.gbrain.initialized ? 'ok' : (STATE.gbrain && STATE.gbrain.available ? 'blue' : 'warn')}">\${STATE.gbrain && STATE.gbrain.initialized ? 'ACTIVE' : (STATE.gbrain && STATE.gbrain.available ? 'READY' : 'STANDBY')}</span>
          </div>
          <div class="muted">
            Remembers people, linked projects, past replies &amp; style notes
            \${STATE.gbrain && STATE.gbrain.pageCount !== null ? (' · <strong>' + STATE.gbrain.pageCount + '</strong> profiles &amp; notes · <strong>' + (STATE.gbrain.linkCount || 0) + '</strong> links') : ''}
            \${STATE.gbrain && STATE.gbrain.lastSync ? (' · Updated ' + esc(fmtRel(STATE.gbrain.lastSync.syncedAt))) : ''}
          </div>
        </div>
        <button class="sm jade" id="btnSyncGbrain" onclick="syncGbrainNow()">Sync Memory</button>
      </div>
      <div class="row" style="gap:8px;">
        <input type="text" id="gbrainQueryIn" placeholder="Search what you remember (e.g. 'Setova AutoBuy' or 'BaseTree features')" style="flex:1;min-width:220px;" />
        <button class="sm primary" id="btnQueryGbrain" onclick="runGbrainQuery()">Search Memory</button>
      </div>
      <details style="margin-top:9px;">
        <summary class="muted" style="cursor:pointer;font-size:12px;">+ Add Product / Project Doc to GBrain (used automatically when drafting posts)</summary>
        <div class="subcard" style="margin-top:7px;display:grid;gap:7px;">
          <div class="row" style="gap:8px;">
            <input type="text" id="gbDocSlug" placeholder="Slug (e.g. docs/setova-features)" style="flex:1;min-width:160px;" />
            <input type="text" id="gbDocProject" placeholder="Project (e.g. setova or basetree)" style="width:170px;" />
          </div>
          <input type="text" id="gbDocTitle" placeholder="Doc title (e.g. Setova Core Features & Positioning)" style="width:100%;" />
          <textarea id="gbDocContent" style="min-height:90px;" placeholder="Paste markdown product doc, launch notes, or feature highlights..."></textarea>
          <div class="row">
            <button class="sm jade" id="btnAddGbrainDoc" onclick="saveGbrainDoc()">Save &amp; Embed in GBrain</button>
          </div>
        </div>
      </details>
      \${GBRAIN_QUERY_RESULT ? '<div style="margin-top:9px;display:grid;gap:6px;">'
        + (GBRAIN_QUERY_RESULT.hits && GBRAIN_QUERY_RESULT.hits.length
          ? GBRAIN_QUERY_RESULT.hits.map((h) => '<div class="subcard" style="padding:7px 10px;font-size:12px;"><strong class="mono">' + esc(h.slug || h.title) + '</strong>: ' + esc(h.snippet || '') + '</div>').join('')
          : '<div class="muted">No hits found' + (GBRAIN_QUERY_RESULT.error ? (' (' + esc(GBRAIN_QUERY_RESULT.error) + ')') : '.') + '</div>')
        + '</div>' : ''}
    </div>

    \${renderSchedulerAndDigestCards()}

    <div class="section-title">
      <span>X Post &amp; Reply History (Learns Your Voice)</span>
      <div class="row">
        <button class="sm jade" id="btnIngestSamy" onclick="ingestCorpus('samywalters', 'own')">Import @samywalters</button>
        <button class="sm jade" id="btnIngestSetova" onclick="ingestCorpus('setova_xyz', 'own')">Import @setova_xyz</button>
      </div>
    </div>

    <div class="card" style="margin-bottom:14px;">
      <div class="row between" style="margin-bottom:10px;">
        <strong>Import Any X Account</strong>
        <span class="muted">Pulls historical posts &amp; replies so the AI learns your voice and avoids repeating old takes.</span>
      </div>
      <div class="row">
        <input type="text" id="corpusHandleIn" placeholder="@handle (e.g. jessepollak or samywalters)" style="flex:1;min-width:190px;" />
        <select id="corpusRoleIn">
          <option value="own">Own Account</option>
          <option value="reference">Reference Inspiration</option>
        </select>
        <select id="corpusModeIn" title="Backfill strategy">
          <option value="deep">Deep Multi-Window (Recommended)</option>
          <option value="older">Load Older Before Stored Date</option>
          <option value="latest">Latest Slice Only</option>
        </select>
        <input type="number" id="corpusMaxIn" value="150" min="15" max="500" style="width:90px;" title="Target new posts (up to 500)" />
        <button class="sm primary" id="btnIngestCustom" onclick="ingestCustomCorpus()">Ingest Posts &amp; Replies</button>
      </div>
    </div>

    <div class="card" style="margin-bottom:14px;">
      <div class="row between" style="margin-bottom:8px;">
        <div>
          <strong>Full X History Import</strong>
          <div class="muted">When fast import misses older replies, scroll your profile timeline directly to capture all posts.</div>
        </div>
        <div class="row">
          \${(STATE.browserSessions || []).map((bs) => '<span class="pill ' + (bs.configured ? 'ok' : 'warn') + '">' + esc(bs.handle) + ': ' + (bs.configured ? (bs.verifiedUsername ? 'Verified' : 'Cookies Saved') : 'No Session') + '</span>').join('')}
        </div>
      </div>
      <div class="grid2">
        <div class="subcard" id="browser-session-card">
          <div class="kpi-label" style="margin-bottom:6px;">Connect X Browser Session (Fast 10s Cookie Bridge)</div>
          <div class="muted" style="margin-bottom:8px;">On <code>x.com</code> open Chrome DevTools → Application → Cookies → copy <code>auth_token</code> and <code>ct0</code> (or paste Cookie-Editor JSON).</div>
          <div class="row" style="margin-bottom:6px;">
            <select id="brSessAcct">\${STATE.accounts.map((a) => '<option value="' + esc(a.rawHandle) + '">' + esc(a.handle) + '</option>').join('')}</select>
            <input type="text" id="brAuthToken" placeholder="auth_token cookie value" style="flex:1;min-width:140px;" />
            <input type="text" id="brCt0" placeholder="ct0 cookie value" style="flex:1;min-width:140px;" />
          </div>
          <div class="row">
            <input type="text" id="brCookieJson" placeholder="Or paste raw cookies JSON array [...]" style="flex:1;min-width:200px;" />
            <button class="sm primary" onclick="saveBrowserSessionCookies()">Save Session</button>
            <button class="sm jade" onclick="verifyBrowserSession()">Verify Login</button>
          </div>
        </div>
        <div class="subcard">
          <div class="kpi-label" style="margin-bottom:6px;">Import Full History</div>
          <div class="muted" style="margin-bottom:8px;">Captures posts + replies from X and indexes them into Voice Memory.</div>
          <div class="row" style="margin-bottom:8px;">
            <input type="text" id="brHarvestHandle" value="samywalters" placeholder="@handle to import" style="flex:1;min-width:140px;" />
            <select id="brHarvestRole"><option value="own">Own Account</option><option value="reference">Reference Voice</option></select>
            <input type="number" id="brHarvestMax" value="500" min="50" max="1000" style="width:85px;" />
            <button class="sm primary" id="btnBrHarvest" onclick="runBrowserCorpusHarvest()" \${BR_HARVEST_JOB && BR_HARVEST_JOB.status === 'running' ? 'disabled' : ''}>\${BR_HARVEST_JOB && BR_HARVEST_JOB.status === 'running' ? 'Importing...' : 'Import Full History'}</button>
          </div>
          <div id="brProgressBox">\${renderBrowserProgressInner()}</div>
          <details>
            <summary class="muted" style="cursor:pointer;font-size:12px;">Or attempt 1-time X username/password login inside VM</summary>
            <div class="row" style="margin-top:8px;">
              <input type="text" id="brLoginUser" placeholder="X username" style="flex:1;min-width:110px;" />
              <input type="password" id="brLoginPass" placeholder="Password" style="flex:1;min-width:110px;" />
              <input type="text" id="brLoginVerify" placeholder="Email/Phone if asked" style="flex:1;min-width:120px;" />
              <button class="xs" onclick="attemptBrowserLogin()">Run Login</button>
            </div>
            <div id="brChallengeBox" style="margin-top:8px;"></div>
          </details>
        </div>
      </div>
    </div>

    <div class="grid2">\${dnaCards}</div>

    <div class="card" style="margin-top:14px;">
      <strong style="display:block;margin-bottom:8px;">Check for Duplicate Ideas</strong>
      <div class="row">
        <select id="overlapHandle">\${STATE.accounts.map((a) => '<option value="' + esc(a.rawHandle) + '">' + esc(a.handle) + '</option>').join('')}</select>
        <input type="text" id="overlapText" placeholder="Type a post idea to verify you haven't already posted something similar..." style="flex:1;min-width:240px;" />
        <button class="sm primary" onclick="checkCorpusOverlap()">Check Overlap</button>
      </div>
      \${overlapHtml}
    </div>

    <div class="section-title"><span>Saved Posts &amp; Replies (\${filteredPosts.length})</span></div>
    <div class="filters">
      <select onchange="FILTERS.corpusHandle=this.value; renderCurrentTab();">
        <option value="all" \${FILTERS.corpusHandle === 'all' ? 'selected' : ''}>All Accounts</option>
        \${(C.countsByHandle || []).map((c) => '<option value="' + esc(c.handle) + '" ' + (FILTERS.corpusHandle === c.handle ? 'selected' : '') + '>' + esc(c.handle) + '</option>').join('')}
      </select>
      <select onchange="FILTERS.corpusType=this.value; renderCurrentTab();">
        <option value="all" \${FILTERS.corpusType === 'all' ? 'selected' : ''}>All Types</option>
        <option value="original" \${FILTERS.corpusType === 'original' ? 'selected' : ''}>Originals</option>
        <option value="reply" \${FILTERS.corpusType === 'reply' ? 'selected' : ''}>Replies</option>
        <option value="quote" \${FILTERS.corpusType === 'quote' ? 'selected' : ''}>Quotes</option>
      </select>
      <select onchange="FILTERS.corpusSort=this.value; renderCurrentTab();">
        <option value="recent" \${FILTERS.corpusSort === 'recent' ? 'selected' : ''}>Most Recent</option>
        <option value="phoenix" \${FILTERS.corpusSort === 'phoenix' ? 'selected' : ''}>Top Phoenix Score</option>
      </select>
      <input type="text" placeholder="Search stored posts..." value="\${esc(FILTERS.corpusSearch)}"
        oninput="FILTERS.corpusSearch=this.value; renderCurrentTab();" style="flex:1;min-width:180px;" />
    </div>
    \${postRows}

    <div class="grid2" style="margin-top:16px;">
      <div class="card"><div class="kpi-label" style="margin-bottom:10px;">Skip Reason Breakdown</div>\${skipBarsHtml}</div>
      <div class="card"><div class="kpi-label" style="margin-bottom:10px;">Auto-Muted Authors</div>\${mutedHtml}</div>
    </div>

    <div class="grid2" style="margin-top:14px;">
      <div class="card"><div class="kpi-label" style="margin-bottom:10px;">Recent Skip Feedback &amp; Notes</div>\${recentSkipsHtml}</div>
      <div class="card"><div class="kpi-label" style="margin-bottom:10px;">Recent AI → Human Rewrites</div>\${recentEditsHtml}</div>
    </div>

    <div class="card" style="margin-top:14px;">
      <div class="row between" style="margin-bottom:10px;">
        <div>
          <div class="kpi-label">Style Notes You've Taught the AI (\${L.regenerationSteerCount || 0} logged)</div>
          <div class="muted">Every preset or custom note you use when rewriting a draft is saved here and applied automatically to future drafts.</div>
        </div>
        <div class="row">
          \${(L.steerPresetBreakdown || []).slice(0, 5).map((p) => '<span class="pill blue">' + esc(p.label) + ' ×' + p.count + '</span>').join('')}
        </div>
      </div>
      \${(L.recentSteers && L.recentSteers.length)
        ? L.recentSteers.map((st) => \`
            <div class="subcard" style="margin-bottom:8px;">
              <div class="row between" style="margin-bottom:4px;">
                <div class="row">
                  <span class="pill \${st.surface === 'reply' ? 'lime' : st.surface === 'github' ? 'purple' : 'blue'}">\${esc(st.surface)}</span>
                  \${(st.presets || []).map((k) => {
                    const def = (L.regeneratePresets || []).find((p) => p.key === k);
                    return '<span class="pill">' + esc(def ? def.label : k) + '</span>';
                  }).join('')}
                </div>
                <span class="muted">\${esc(fmtRel(st.createdAt))}</span>
              </div>
              \${st.customNote ? '<div style="font-size:13px;margin-top:3px;"><strong>Priority Note:</strong> "' + esc(st.customNote) + '"</div>' : ''}
              \${st.targetSnippet ? '<div class="muted" style="margin-top:3px;font-size:12px;">On: ' + esc(st.targetSnippet.slice(0, 140)) + '</div>' : ''}
            </div>\`).join('')
        : '<div class="empty">No rewrite notes saved yet. Click <strong>↻ Rewrite ▾</strong> on any reply, project update, or playbook draft to steer the AI.</div>'}
    </div>
  \`;
}

async function syncGbrainNow() {
  const btn = document.getElementById('btnSyncGbrain');
  if (btn) { btn.disabled = true; btn.textContent = 'Syncing GBrain...'; }
  try {
    const r = await api('/api/dashboard/gbrain/sync', { method: 'POST', body: '{}' });
    if (!r.ok) {
      toast('GBrain sync failed: ' + (r.error || 'unknown'), 'err');
    } else {
      const s = r.result || {};
      toast('GBrain synced: ' + (s.peopleSynced || 0) + ' people, ' + (s.projectsSynced || 0) + ' projects, ' + (s.postsSynced || 0) + ' posts, ' + (s.linksCreated || 0) + ' links');
    }
    await loadState();
  } catch (err) {
    toast(err.message, 'err');
    if (btn) { btn.disabled = false; btn.textContent = 'Sync GBrain Now'; }
  }
}

async function runGbrainQuery() {
  const input = document.getElementById('gbrainQueryIn');
  const question = input ? input.value.trim() : '';
  if (!question) return toast('Enter a memory search query first', 'err');
  const btn = document.getElementById('btnQueryGbrain');
  if (btn) { btn.disabled = true; btn.textContent = 'Searching...'; }
  try {
    const r = await api('/api/dashboard/gbrain/query', {
      method: 'POST',
      body: JSON.stringify({ question, limit: 5 }),
    });
    GBRAIN_QUERY_RESULT = r;
    renderCurrentTab();
  } catch (err) {
    toast(err.message, 'err');
    if (btn) { btn.disabled = false; btn.textContent = 'Search Memory'; }
  }
}

async function saveGbrainDoc() {
  const slug = (document.getElementById('gbDocSlug') || {}).value || '';
  const project = (document.getElementById('gbDocProject') || {}).value || '';
  const title = (document.getElementById('gbDocTitle') || {}).value || '';
  const content = (document.getElementById('gbDocContent') || {}).value || '';
  if (!slug.trim() || !content.trim()) return toast('Slug and content are required', 'err');
  const btn = document.getElementById('btnAddGbrainDoc');
  if (btn) { btn.disabled = true; btn.textContent = 'Saving & Embedding...'; }
  try {
    const r = await api('/api/dashboard/gbrain/upsert-doc', {
      method: 'POST',
      body: JSON.stringify({ slug: slug.trim(), project: project.trim(), title: title.trim() || slug.trim(), content: content.trim() }),
    });
    if (!r.ok) throw new Error(r.error || 'Failed to save doc');
    toast('Saved ' + r.result.slug + ' to GBrain');
    await loadState();
  } catch (err) {
    toast(err.message, 'err');
    if (btn) { btn.disabled = false; btn.textContent = 'Save & Embed in GBrain'; }
  }
}

async function ingestCorpus(handle, corpusRole, backfillMode, maxPosts) {
  const mode = backfillMode || 'deep';
  const count = maxPosts || 150;
  toast('Backfilling (' + mode + ', target ' + count + ') posts & replies for @' + handle + '...');
  try {
    const r = await api('/api/dashboard/corpus/ingest', {
      method: 'POST',
      body: JSON.stringify({ handle, corpusRole: corpusRole || 'own', backfillMode: mode, maxPosts: count, includeReplies: true }),
    });
    toast(r.handle + ': +' + r.insertedCount + ' new (' + r.updatedCount + ' refreshed, ' + r.slicesRun + ' window(s)) · ' + r.originalsCount + ' orig / ' + r.repliesCount + ' replies');
    await loadState();
  } catch (err) { toast(err.message, 'err'); }
}

async function ingestCustomCorpus() {
  const handle = document.getElementById('corpusHandleIn').value.trim();
  const corpusRole = document.getElementById('corpusRoleIn').value;
  const backfillMode = (document.getElementById('corpusModeIn') && document.getElementById('corpusModeIn').value) || 'deep';
  const maxPosts = Number(document.getElementById('corpusMaxIn').value) || 150;
  if (!handle) return toast('Enter an X handle first', 'err');
  try {
    toast('Ingesting corpus (' + backfillMode + ', target ' + maxPosts + ') for ' + handle + '...');
    const r = await api('/api/dashboard/corpus/ingest', {
      method: 'POST',
      body: JSON.stringify({ handle, corpusRole, backfillMode, maxPosts, includeReplies: true }),
    });
    toast(r.handle + ': +' + r.insertedCount + ' new (' + r.updatedCount + ' refreshed across ' + r.slicesRun + ' window(s))');
    await loadState();
  } catch (err) { toast(err.message, 'err'); }
}

async function unmuteAuthor(handle) {
  try {
    await api('/api/dashboard/learning/unmute-author', { method: 'POST', body: JSON.stringify({ handle }) });
    toast('Unmuted @' + handle);
    await loadState();
  } catch (err) { toast(err.message, 'err'); }
}

async function checkCorpusOverlap() {
  const handle = document.getElementById('overlapHandle').value;
  const text = document.getElementById('overlapText').value.trim();
  if (!text) return toast('Enter post text or topic first', 'err');
  try {
    OVERLAP_RESULT = await api('/api/dashboard/corpus/check-overlap', {
      method: 'POST',
      body: JSON.stringify({ handle, text }),
    });
    renderCurrentTab();
  } catch (err) { toast(err.message, 'err'); }
}

async function syncVectorsNow() {
  toast('Embedding corpus & skips with Vertex AI into pgvector...');
  try {
    const r = await api('/api/dashboard/vectors/sync', { method: 'POST', body: '{}' });
    toast('PgVector synced: ' + r.syncedPosts + ' posts, ' + r.syncedSkips + ' skips (' + r.totalVectors + ' total vectors)');
    await loadState();
  } catch (err) { toast(err.message, 'err'); }
}

function renderSchedulerAndDigestCards() {
  const sch = STATE.scheduler || {};
  const counts = sch.counts || {};
  const reps = sch.repeatableJobs || [];
  const runs = sch.recentRuns || [];
  const dlqJobs = sch.dlqJobs || [];
  const wd = STATE.weeklyDigest || {};
  const wdAct = wd.activity || {};
  const wdAuto = wd.autonomy || {};

  const engineBadge = sch.mode === 'bullmq'
    ? (sch.redisConnected ? '<span class="pill ok">BullMQ · Redis Connected</span>' : '<span class="pill warn">BullMQ · Reconnecting</span>')
    : '<span class="pill">In-Process Fallback</span>';

  const schedRows = reps.length
    ? reps.map((r) => \`<tr>
        <td><code>\${esc(r.name)}</code></td>
        <td class="muted">\${r.pattern ? ('cron ' + esc(r.pattern)) : ('every ' + Math.round((r.everyMs || 0) / 60000) + 'm')}</td>
        <td class="muted">\${r.nextRunAt ? esc(fmtRel(r.nextRunAt)) : 'managed'}</td>
      </tr>\`).join('')
    : '<tr><td colspan="3" class="muted">No repeatable schedules registered.</td></tr>';

  const runRows = runs.length
    ? runs.slice(0, 6).map((r) => \`<tr>
        <td><code>\${esc(r.jobName)}</code></td>
        <td><span class="pill \${r.status === 'completed' ? 'ok' : 'danger'}">\${esc(r.status)}</span></td>
        <td class="muted">\${esc(r.summary || '')}</td>
        <td class="mono muted">\${r.durationMs || 0}ms · \${esc(fmtRel(r.finishedAt))}</td>
      </tr>\`).join('')
    : '<tr><td colspan="4" class="muted">No background job runs logged yet.</td></tr>';

  const dlqHtml = dlqJobs.length
    ? dlqJobs.map((d) => \`
        <div class="subcard row between" style="margin-top:6px;">
          <div>
            <span class="pill danger">\${esc(d.jobName)}</span>
            <span class="muted"> · \${d.attemptsMade} retries failed · \${esc(fmtRel(d.failedAt))}</span>
            <div class="muted" style="margin-top:3px;">\${esc((d.failedReason || '').slice(0, 140))}</div>
          </div>
          <button class="xs primary" onclick="retryDlqJob('\${esc(d.id)}')">Retry</button>
        </div>\`).join('')
    : '<div class="muted" style="margin-top:6px;">Dead-letter queue is empty (0 permanent failures).</div>';

  return \`
    <div class="card" style="margin-top:12px;">
      <details>
        <summary style="cursor:pointer;font-weight:700;font-size:14px;">Advanced: Background Jobs, Queue Health &amp; Weekly Digest</summary>
        <div class="grid2" style="margin-top:12px;">
          <div class="card">
            <div class="row between" style="margin-bottom:8px;">
              <div>
                <strong>Background Job Queue</strong>
                <div class="muted">Retries: 3 attempts · Auto-Send: <strong>\${sch.autoDispatchEnabled ? 'ON' : 'OFF (Manual Approval)'}</strong></div>
              </div>
              \${engineBadge}
            </div>
        <div class="row" style="gap:6px;margin-bottom:10px;flex-wrap:wrap;">
          <span class="pill">Waiting: \${counts.waiting || 0}</span>
          <span class="pill blue">Active: \${counts.active || 0}</span>
          <span class="pill">Delayed: \${counts.delayed || 0}</span>
          <span class="pill ok">Done: \${counts.completed || 0}</span>
          <span class="pill \${(counts.dlq || 0) > 0 ? 'danger' : ''}">DLQ: \${counts.dlq || 0}</span>
        </div>
        <div class="row" style="gap:6px;margin-bottom:10px;flex-wrap:wrap;">
          <button class="xs primary" onclick="triggerSchedulerJob('inbound_scan')">Run Inbound</button>
          <button class="xs primary" onclick="triggerSchedulerJob('outbound_discover')">Run Outbound</button>
          <button class="xs" onclick="triggerSchedulerJob('github_poll')">Poll GitHub</button>
          <button class="xs" onclick="triggerSchedulerJob('metrics_and_vectors')">Collect 48h + Sync Vectors</button>
        </div>
        <div class="table-wrap" style="margin-bottom:10px;">
          <table><thead><tr><th>Schedule</th><th>Cadence</th><th>Next Run</th></tr></thead><tbody>\${schedRows}</tbody></table>
        </div>
        <div class="table-wrap">
          <table><thead><tr><th>Recent Job</th><th>Status</th><th>Summary</th><th>Timing</th></tr></thead><tbody>\${runRows}</tbody></table>
        </div>
        <div class="row between" style="margin-top:10px;">
          <strong style="font-size:12px;">Dead-Letter Queue (\${dlqJobs.length})</strong>
          \${dlqJobs.length > 0 ? '<button class="xs danger" onclick="clearDlq()">Clear DLQ</button>' : ''}
        </div>
        \${dlqHtml}
      </div>

      <div class="card">
        <div class="row between" style="margin-bottom:8px;">
          <div>
            <strong>Weekly Self-Tuning Digest (\${wd.windowDays || 7}d Loop)</strong>
            <div class="muted">Cron: <code>\${esc(sch.weeklyDigestCron || '0 9 * * 0')}</code> · Last sent: \${sch.lastWeeklyDigestAt ? esc(fmtRel(sch.lastWeeklyDigestAt)) : 'never'}</div>
          </div>
          <div class="row" style="gap:6px;">
            <button class="xs" onclick="sendWeeklyDigest(false)">Refresh</button>
            <button class="xs jade" onclick="sendWeeklyDigest(true)">Send to Telegram</button>
          </div>
        </div>
        <div class="row" style="gap:6px;margin-bottom:10px;flex-wrap:wrap;">
          <span class="pill ok">\${wdAct.approvedOrPublishedInWindow || 0} approved (\${wd.windowDays || 7}d)</span>
          <span class="pill warn">\${wdAct.skippedInWindow || 0} skipped</span>
          <span class="pill blue">\${wdAct.editedInWindow || 0} edited</span>
          <span class="pill">Zero-edit: \${wdAuto.zeroEditRatePct || 0}%</span>
        </div>
        <div class="subcard" style="margin-bottom:8px;">
          <div class="kpi-label" style="margin-bottom:4px;">Top Skip Drivers Feeding Ranker</div>
          \${(wd.topSkipReasons && wd.topSkipReasons.length)
            ? wd.topSkipReasons.slice(0, 4).map((r) => '<div class="row between"><span>' + esc(r.label) + '</span><span class="mono">' + r.count + '</span></div>').join('')
            : '<div class="muted">No skips logged in this 7d window.</div>'}
        </div>
        <div class="subcard" style="margin-bottom:8px;">
          <div class="kpi-label" style="margin-bottom:4px;">48h Phoenix Hook Winners</div>
          \${(wd.phoenix && wd.phoenix.topHooks && wd.phoenix.topHooks.length)
            ? wd.phoenix.topHooks.slice(0, 3).map((h) => '<div class="row between"><code>' + esc(h.key) + '</code><span class="mono">avg ' + h.avgPhoenixScore + ' (' + h.totalBookmarks + 'bm)</span></div>').join('')
            : '<div class="muted">Publish posts/replies and run 48h collector to populate hook rankings.</div>'}
        </div>
        <div class="subcard">
          <div class="kpi-label" style="margin-bottom:4px;">Next-Week Recommendations</div>
          \${(wd.phoenix && wd.phoenix.recommendations && wd.phoenix.recommendations.length)
            ? wd.phoenix.recommendations.slice(0, 4).map((r) => '<div class="muted" style="margin-bottom:3px;">• ' + esc(r) + '</div>').join('')
            : '<div class="muted">Digest ready.</div>'}
        </div>
      </div>
    </div>
      </details>
    </div>
  \`;
}

async function triggerSchedulerJob(jobName) {
  toast('Queueing ' + jobName + '...');
  try {
    const r = await api('/api/dashboard/scheduler/run', { method: 'POST', body: JSON.stringify({ jobName }) });
    toast(jobName + ' ' + (r.queued ? 'queued (' + r.mode + ')' : 'ran (' + r.mode + ')'));
    await loadState();
  } catch (err) { toast(err.message, 'err'); }
}

async function retryDlqJob(dlqJobId) {
  try {
    const r = await api('/api/dashboard/scheduler/dlq/retry', { method: 'POST', body: JSON.stringify({ dlqJobId }) });
    toast('Requeued failed job (' + r.requeuedJobId + ')');
    await loadState();
  } catch (err) { toast(err.message, 'err'); }
}

async function clearDlq() {
  try {
    const r = await api('/api/dashboard/scheduler/dlq/clear', { method: 'POST', body: '{}' });
    toast('Cleared ' + r.cleared + ' DLQ item(s)');
    await loadState();
  } catch (err) { toast(err.message, 'err'); }
}

async function sendWeeklyDigest(sendTelegram) {
  toast(sendTelegram ? 'Sending Weekly Digest to Telegram...' : 'Refreshing Weekly Digest...');
  try {
    const r = await api('/api/dashboard/scheduler/digest', { method: 'POST', body: JSON.stringify({ sendTelegram: !!sendTelegram }) });
    if (r.digest) STATE.weeklyDigest = r.digest;
    if (sendTelegram) {
      toast(r.telegramSent ? 'Weekly Digest sent to Telegram' : ('Digest built (Telegram: ' + (r.skippedReason || 'skipped') + ')'));
    } else {
      toast('Weekly Digest refreshed');
    }
    renderCurrentTab();
  } catch (err) { toast(err.message, 'err'); }
}

async function saveBrowserSessionCookies() {
  const handle = document.getElementById('brSessAcct').value;
  const authToken = document.getElementById('brAuthToken').value.trim();
  const ct0 = document.getElementById('brCt0').value.trim();
  const cookiesJson = document.getElementById('brCookieJson').value.trim();
  try {
    const r = await api('/api/dashboard/browser/save-session', {
      method: 'POST',
      body: JSON.stringify({ handle, authToken, ct0, cookiesJson }),
    });
    toast('Saved VM browser cookies for ' + r.status.handle + ' (' + r.status.cookieCount + ' cookie(s))');
    await loadState();
  } catch (err) { toast(err.message, 'err'); }
}

async function verifyBrowserSession() {
  const handle = document.getElementById('brSessAcct').value;
  toast('Verifying X browser login in VM Chromium...');
  try {
    const r = await api('/api/dashboard/browser/verify-session', {
      method: 'POST',
      body: JSON.stringify({ handle }),
    });
    toast(r.message || 'Verified');
    await loadState();
  } catch (err) { toast(err.message, 'err'); }
}

async function attemptBrowserLogin() {
  const handle = document.getElementById('brSessAcct').value;
  const username = document.getElementById('brLoginUser').value.trim();
  const password = document.getElementById('brLoginPass').value;
  const emailOrPhone = document.getElementById('brLoginVerify').value.trim();
  if (!username || !password) return toast('Enter username and password first', 'err');
  toast('Running VM Chromium login flow...');
  try {
    const r = await api('/api/dashboard/browser/login', {
      method: 'POST',
      body: JSON.stringify({ handle, username, password, emailOrPhone }),
    });
    if (r.authenticated) {
      toast(r.message);
      await loadState();
    } else {
      toast(r.message, 'err');
      const box = document.getElementById('brChallengeBox');
      if (box && r.screenshotBase64) {
        box.innerHTML = '<div class="muted" style="margin-bottom:4px;">' + esc(r.message) + '</div><img src="data:image/jpeg;base64,' + r.screenshotBase64 + '" style="max-width:100%;border-radius:8px;border:1px solid var(--line);" />';
      }
    }
  } catch (err) { toast(err.message, 'err'); }
}

function renderBrowserProgressInner() {
  const j = BR_HARVEST_JOB || (STATE && STATE.browserHarvestJob);
  if (!j) return '';
  const pct = j.status === 'done'
    ? 100
    : Math.min(95, Math.max(5, Math.round((j.capturedCount / Math.max(1, j.maxPosts || 500)) * 100)));
  const pillCls = j.status === 'done' ? 'ok' : j.status === 'error' ? 'danger' : 'lime';
  return '<div class="subcard" style="margin-bottom:10px;border-color:rgba(216,255,64,.25);">'
    + '<div class="row between" style="margin-bottom:6px;">'
    + '<span><strong>' + esc(j.handle) + '</strong> · <span class="pill ' + pillCls + '">' + esc(j.stage) + '</span></span>'
    + '<span class="mono">' + j.capturedCount + ' captured · ' + j.graphqlResponsesCaptured + ' GraphQL feeds · ' + j.skippedRetweetsCount + ' reposts skipped</span>'
    + '</div>'
    + '<div class="meter ' + (j.status === 'error' ? 'danger' : j.status === 'done' ? 'jade' : '') + '"><div style="width:' + pct + '%"></div></div>'
    + (j.status === 'done'
      ? '<div style="margin-top:6px;color:var(--jade);font-size:12px;">✓ Done: +' + j.insertedCount + ' new (' + j.updatedCount + ' refreshed) · ' + j.originalsCount + ' orig / ' + j.repliesCount + ' replies · ' + j.vectorsIndexedCount + ' vectors indexed</div>'
      : j.error
        ? '<div style="margin-top:6px;color:var(--red);font-size:12px;">' + esc(j.error) + '</div>'
        : '<div class="muted" style="margin-top:5px;">Step ' + j.scrollStep + '/' + j.maxSteps + ' · ' + esc(j.currentUrl || '') + '</div>')
    + (j.logs && j.logs.length
      ? '<pre class="prompt-view" style="margin-top:8px;max-height:110px;font-size:11px;padding:8px;">' + esc(j.logs.slice(-6).join('\\n')) + '</pre>'
      : '')
    + '</div>';
}

function startBrowserHarvestPolling() {
  if (typeof clearInterval === 'function' && BR_POLL_TIMER) clearInterval(BR_POLL_TIMER);
  BR_POLL_TIMER = setInterval(async () => {
    try {
      const r = await api('/api/dashboard/browser/ingest-status');
      if (r && r.job) {
        BR_HARVEST_JOB = r.job;
        const box = document.getElementById('brProgressBox');
        if (box) box.innerHTML = renderBrowserProgressInner();
        if (r.job.status !== 'running') {
          if (typeof clearInterval === 'function' && BR_POLL_TIMER) { clearInterval(BR_POLL_TIMER); BR_POLL_TIMER = null; }
          toast(r.job.status === 'done'
            ? (r.job.handle + ': +' + r.job.insertedCount + ' new (' + r.job.graphqlResponsesCaptured + ' GraphQL batches)')
            : (r.job.error || 'Harvest failed'), r.job.status === 'done' ? 'ok' : 'err');
          await loadState();
        }
      }
    } catch {}
  }, 1500);
}

async function runBrowserCorpusHarvest() {
  const handle = document.getElementById('brHarvestHandle').value.trim();
  const corpusRole = document.getElementById('brHarvestRole').value;
  const maxPosts = Number(document.getElementById('brHarvestMax').value) || 500;
  if (!handle) return toast('Enter an X handle first', 'err');
  try {
    const r = await api('/api/dashboard/browser/ingest-corpus', {
      method: 'POST',
      body: JSON.stringify({ handle, corpusRole, maxPosts, includeReplies: true }),
    });
    if (r && r.job) {
      BR_HARVEST_JOB = r.job;
      renderCurrentTab();
      startBrowserHarvestPolling();
      toast('Started VM Chromium harvest for ' + r.job.handle + ' — live progress below');
    }
  } catch (err) {
    toast(err.message, 'err');
  }
}

async function purgeNonEnglishOutbound() {
  try {
    const r = await api('/api/dashboard/outbound/purge-non-english', { method: 'POST', body: '{}' });
    toast('Filtered ' + r.purgedCount + ' non-English open post(s) from queue');
    await loadState();
  } catch (err) { toast(err.message, 'err'); }
}

/* ==================== TAB 6: DISPATCH & OPTIMIZER ==================== */
function renderXOAuthConnectCard() {
  const xo = (STATE.dispatch && STATE.dispatch.xOAuth) || { appConfigured: false, callbackUrl: '', accounts: [] };
  const rows = (xo.accounts || []).map((a) => {
    const raw = a.handle.replace(/^@/, '');
    const statusPill = a.connected
      ? ('<span class="pill ok">' + (a.source === 'oauth' ? (a.hasRefreshToken ? 'Connected · Auto-Refresh' : 'Connected (OAuth)') : 'Connected (Env)') + '</span>')
      : '<span class="pill warn">Not Connected</span>';
    return '<div class="subcard row between" style="margin-top:8px;">'
      + '<div><strong>' + esc(a.handle) + '</strong> ' + statusPill
      + (a.expiresAt ? '<div class="muted" style="font-size:11.5px;margin-top:2px;">Token refreshes automatically · next refresh ' + esc(fmtRel(a.expiresAt)) + '</div>' : '')
      + '</div>'
      + '<div class="row">'
      + (xo.appConfigured
        ? '<a class="btn xs primary" href="/api/dashboard/oauth/x/start?handle=' + encodeURIComponent(raw) + '">' + (a.connected ? 'Reconnect' : 'Connect 1-Click') + '</a>'
        : '<span class="muted" style="font-size:11.5px;">Set X_CLIENT_ID &amp; X_CLIENT_SECRET</span>')
      + (a.connected && a.source === 'oauth' ? '<button class="xs danger" onclick="disconnectXOAuth(\\'' + esc(raw) + '\\')">Disconnect</button>' : '')
      + '</div></div>';
  }).join('');

  return '<div class="subcard" style="margin-top:12px;border-color:rgba(96,165,250,.32);">'
    + '<div class="row between" style="margin-bottom:4px;">'
    + '<strong style="font-size:13.5px;">X Direct Reply Connection (Click Once · Auto-Refreshes)</strong>'
    + '<span class="pill ' + (xo.appConfigured ? 'blue' : 'warn') + '">' + (xo.appConfigured ? 'App Keys Ready' : 'App Keys Missing') + '</span>'
    + '</div>'
    + '<div class="muted" style="margin-bottom:6px;">Needed only for automatic direct replies. Callback URI in X Developer Portal: <code>' + esc(xo.callbackUrl) + '</code> <button class="xs ghost" onclick="navigator.clipboard.writeText(\\'' + esc(xo.callbackUrl) + '\\'); toast(\\'Copied callback URL\\');">Copy</button></div>'
    + rows
    + '</div>';
}

async function disconnectXOAuth(handle) {
  try {
    await api('/api/dashboard/oauth/x/disconnect', { method: 'POST', body: JSON.stringify({ handle }) });
    toast('Disconnected @' + handle);
    await loadState();
  } catch (err) { toast(err.message, 'err'); }
}

function openBrowserCookieSettings(handle) {
  const clean = String(handle || '').replace(/^@/, '').toLowerCase();
  switchTab('learning');
  setTimeout(() => {
    const sel = document.getElementById('brSessAcct');
    if (sel && clean) sel.value = clean;
    const card = document.getElementById('browser-session-card');
    if (card) {
      if (card.scrollIntoView) card.scrollIntoView({ behavior: 'smooth', block: 'center' });
      const prevBorder = card.style.borderColor;
      card.style.borderColor = 'rgba(96,165,250,.85)';
      setTimeout(() => { card.style.borderColor = prevBorder; }, 2200);
    }
    const tok = document.getElementById('brAuthToken');
    if (tok && tok.focus) tok.focus();
  }, 60);
}

function renderBrowserReplyCard() {
  const br = STATE.browserReplySafety || {
    envEnabled: false,
    dbEnabled: false,
    fullyEnabled: false,
    lockedReason: 'Disabled by default (Safety Lock).',
    maxRepliesPerHour: 3,
    maxRepliesPerDay: 12,
    cooldownSec: 120,
    repliesLastHour: 0,
    repliesLast24h: 0,
  };
  const pillCls = br.fullyEnabled ? 'ok' : br.envEnabled ? 'blue' : 'warn';
  const pillLabel = br.fullyEnabled ? 'ON (OUTBOUND FALLBACK)' : br.envEnabled ? 'OFF (READY)' : 'LOCKED (ENV=0)';
  const toggleBtn = br.envEnabled
    ? '<button class="xs ' + (br.dbEnabled ? 'danger' : 'jade') + '" onclick="toggleBrowserReply(' + (!br.dbEnabled) + ')">' + (br.dbEnabled ? 'Disable Browser Reply' : 'Enable Browser Reply') + '</button>'
    : '<span class="muted">Set X_BROWSER_REPLY_ENABLED=1</span>';

  const sessions = STATE.browserSessions || [];
  const accounts = (STATE.accounts && STATE.accounts.length)
    ? STATE.accounts.map((a) => ({ raw: a.rawHandle || a.handle.replace(/^@/, ''), label: a.handle }))
    : sessions.map((s) => ({ raw: String(s.handle || '').replace(/^@/, ''), label: '@' + String(s.handle || '').replace(/^@/, '') }));

  const sessionRows = accounts.map((acct) => {
    const clean = acct.raw.toLowerCase();
    const bs = sessions.find((s) => String(s.handle || '').replace(/^@/, '').toLowerCase() === clean);
    const hasCookies = Boolean(bs && bs.configured);
    const verified = Boolean(bs && bs.verifiedUsername);
    const statusText = verified
      ? 'Cookies Verified (@' + esc(String(bs.verifiedUsername).replace(/^@/, '')) + ')'
      : hasCookies
        ? 'Cookies Saved (Unverified)'
        : 'No Cookies Saved';
    const statusCls = verified ? 'ok' : hasCookies ? 'blue' : 'warn';
    return '<div class="subcard row between" style="margin-top:8px;">'
      + '<div><strong>' + esc(acct.label) + '</strong> <span class="pill ' + statusCls + '">' + statusText + '</span></div>'
      + '<div class="row">'
      + '<button class="xs ghost" onclick="openBrowserCookieSettings(\\'' + esc(clean) + '\\')">Cookie Settings →</button>'
      + '</div></div>';
  }).join('');

  return '<div class="subcard" style="margin-top:10px;border-color:rgba(16,185,129,.28);">'
    + '<div class="row between" style="margin-bottom:4px;">'
    + '<strong style="font-size:13.5px;">VM Browser Fallback (For Outbound Replies &amp; Quote Tweets)</strong>'
    + '<div class="row">'
    + '<span class="pill ' + pillCls + '">' + pillLabel + '</span>'
    + toggleBtn
    + '</div></div>'
    + '<div class="muted" style="margin-bottom:4px;">Used automatically when X API v2 returns 403 on outbound posts (strictly uses each account\\'s own X cookies). Caps: '
    + (br.repliesLastHour || 0) + '/' + (br.maxRepliesPerHour || 3) + ' hr · '
    + (br.repliesLast24h || 0) + '/' + (br.maxRepliesPerDay || 12) + ' day · '
    + (br.cooldownSec || 120) + 's cooldown'
    + (br.lockedReason ? ' · ' + esc(br.lockedReason) : '')
    + '</div>'
    + sessionRows
    + '</div>';
}

async function toggleBrowserReply(enabled) {
  try {
    await api('/api/dashboard/actions/browser-reply-toggle', { method: 'POST', body: JSON.stringify({ enabled }) });
    toast(enabled ? 'VM Browser Reply fallback enabled' : 'VM Browser Reply fallback disabled');
    await loadState();
  } catch (err) { toast(err.message, 'err'); }
}

async function toggleBrowserLike(enabled) {
  try {
    await api('/api/dashboard/actions/browser-like-toggle', { method: 'POST', body: JSON.stringify({ enabled }) });
    toast(enabled ? 'Pre-Reply Auto-Like enabled (~1 min before reply)' : 'Pre-Reply Auto-Like disabled');
    await loadState();
  } catch (err) { toast(err.message, 'err'); }
}

async function retryDispatch(id, sendNow = true) {
  try {
    const res = await api('/api/dashboard/actions/retry-dispatch', {
      method: 'POST',
      body: JSON.stringify({ id, sendNow }),
    });
    if (!sendNow) {
      toast('Item re-queued for sending');
    } else if (res.sent && res.sent.length) {
      toast('Sent ' + res.sent.length + ' reply');
    } else if (res.failed && res.failed.length) {
      toast('Retry failed: ' + (res.failed[0].error || 'unknown'), 'err');
    } else if (res.deferred && res.deferred.length) {
      toast('Deferred: ' + (res.deferred[0].reason || 'rate limit'), 'warn');
    } else if (res.manualFallback && res.manualFallback.length) {
      toast('Needs manual post: ' + (res.manualFallback[0].reason || ''), 'warn');
    } else {
      toast('Re-queued and processed');
    }
    await loadState();
  } catch (err) { toast(err.message, 'err'); }
}

async function saveQueueReplyText(dispatchId) {
  const ta = document.getElementById('qtext-' + dispatchId);
  const replyText = ta ? ta.value.trim() : '';
  if (!replyText) return toast('Reply text cannot be empty', 'err');
  try {
    await api('/api/dashboard/dispatch/update-text', {
      method: 'POST',
      body: JSON.stringify({ id: dispatchId, replyText }),
    });
    toast('Reply text updated');
    await loadState();
  } catch (err) { toast(err.message, 'err'); }
}

async function deleteDispatchItem(id) {
  try {
    await api('/api/dashboard/dispatch/delete', {
      method: 'POST',
      body: JSON.stringify({ id }),
    });
    toast('Removed from queue');
    await loadState();
  } catch (err) { toast(err.message, 'err'); }
}

function dispatchBucket(item) {
  if (item.status === 'queued' || item.status === 'sending') return 'queued';
  if (item.status === 'failed' || item.status === 'needs_manual_post') return 'failed';
  if (item.status === 'sent') return 'sent';
  if (item.status === 'cancelled') return 'cancelled';
  return 'all';
}

function renderDispatchOptimizerTab() {
  const d = STATE.dispatch;
  const s = d.safety;
  const opt = STATE.optimizer;

  const capCards = Object.entries(d.usageByAccount).map(([handle, u]) => {
    const hrPct = Math.min(100, Math.round((u.lastHour / s.maxRepliesPerHour) * 100));
    const dayPct = Math.min(100, Math.round((u.lastDay / s.maxRepliesPerDay) * 100));
    return \`
      <div class="subcard">
        <strong>\${esc(handle)}</strong>
        <div style="margin-top:8px;" class="row between"><span class="muted">Last 1h</span><span class="mono">\${u.lastHour} / \${s.maxRepliesPerHour}</span></div>
        <div class="meter \${hrPct >= 100 ? 'danger' : 'jade'}"><div style="width:\${hrPct}%"></div></div>
        <div style="margin-top:8px;" class="row between"><span class="muted">Last 24h</span><span class="mono">\${u.lastDay} / \${s.maxRepliesPerDay}</span></div>
        <div class="meter \${dayPct >= 100 ? 'danger' : ''}"><div style="width:\${dayPct}%"></div></div>
      </div>\`;
  }).join('');

  const dispFilter = FILTERS.dispatchStatus || 'queued';
  const cntQueued = d.items.filter((it) => dispatchBucket(it) === 'queued').length;
  const cntFailed = d.items.filter((it) => dispatchBucket(it) === 'failed').length;
  const cntSent = d.items.filter((it) => dispatchBucket(it) === 'sent').length;
  const cntCancelled = d.items.filter((it) => dispatchBucket(it) === 'cancelled').length;
  const dispatchTabsBar = \`
    <div class="row" style="gap:6px;margin-top:12px;flex-wrap:wrap;">
      \${[
        ['queued', 'Queued (' + cntQueued + ')'],
        ['failed', 'Failed (' + cntFailed + ')'],
        ['sent', 'Sent (' + cntSent + ')'],
        ['cancelled', 'Cancelled (' + cntCancelled + ')'],
        ['all', 'All (' + d.items.length + ')'],
      ].map(([val, label]) => '<button class="var-btn ' + (dispFilter === val ? 'active' : '') + '" onclick="FILTERS.dispatchStatus=\\'' + val + '\\'; renderCurrentTab();">' + label + '</button>').join('')}
    </div>\`;
  const visibleItems = dispFilter === 'all' ? d.items : d.items.filter((it) => dispatchBucket(it) === dispFilter);

  const dispRows = visibleItems.length
    ? \`<div class="table-wrap" style="margin-top:10px;"><table>
        <thead><tr><th>Account</th><th>Action</th><th>Reply Text</th><th>Scheduled</th><th>Status</th><th></th></tr></thead>
        <tbody>\${visibleItems.map((item) => {
          const editable = item.status === 'queued' || item.status === 'failed' || item.status === 'needs_manual_post';
          const textBlock = editable
            ? '<textarea id="qtext-' + esc(item.id) + '" rows="2" style="width:100%;min-width:240px;font-size:12.5px;line-height:1.35;" oninput="var c=document.getElementById(\\'qlen-' + esc(item.id) + '\\');if(c)c.textContent=this.value.length+\\'/280\\';">' + esc(item.replyText) + '</textarea>'
              + '<div class="row between" style="margin-top:4px;margin-bottom:4px;"><span class="muted" id="qlen-' + esc(item.id) + '">' + item.replyText.length + '/280</span><button class="xs primary" onclick="saveQueueReplyText(\\'' + esc(item.id) + '\\')">Save Text</button></div>'
            : '<div style="margin-bottom:4px;">' + esc(item.replyText) + '</div>';
          return \`
          <tr>
            <td><strong>\${esc(item.accountHandle)}</strong></td>
            <td><span class="pill \${item.actionType === 'quote_tweet' ? 'purple' : 'blue'}">\${esc(item.actionType)}</span></td>
            <td>
              \${textBlock}
              <div class="muted"><a href="\${esc(item.targetPostUrl)}" target="_blank" rel="noreferrer">Target post ↗</a>\${item.lastError ? ' · <span style="color:var(--red);">' + esc(item.lastError) + '</span>' : ''}</div>
            </td>
            <td>
              <div class="muted">\${esc(fmtDate(item.scheduledSendAt))} <span style="opacity:.75;">(\${esc(fmtRel(item.scheduledSendAt))})</span></div>
              \${item.status === 'queued' ? \`
                <div class="row" style="gap:4px;margin-top:5px;flex-wrap:wrap;">
                  <input type="datetime-local" id="qtime-\${esc(item.id)}" value="\${esc(toLocalDatetimeInput(item.scheduledSendAt))}" style="font-size:11.5px;padding:3px 6px;" />
                  <button class="xs primary" onclick="saveQueuePublishTime('\${esc(item.id)}')">Save</button>
                  <button class="xs ghost" onclick="shiftQueuePublishTime('\${esc(item.id)}', 5)">+5m</button>
                  <button class="xs ghost" onclick="shiftQueuePublishTime('\${esc(item.id)}', 30)">+30m</button>
                  <button class="xs ghost" onclick="shiftQueuePublishTime('\${esc(item.id)}', 120)">+2h</button>
                </div>\` : ''}
            </td>
            <td><span class="pill \${item.status === 'sent' ? 'ok' : item.status === 'failed' ? 'danger' : item.status === 'queued' ? 'lime' : 'warn'}">\${esc(item.status)}</span></td>
            <td>\${item.status === 'sent'
              ? ''
              : '<div class="row" style="gap:4px;flex-wrap:nowrap;">'
                + (item.status === 'queued'
                  ? '<button class="xs danger" onclick="cancelDispatch(\\'' + esc(item.id) + '\\')">Cancel</button>'
                  : (item.status === 'failed' || item.status === 'needs_manual_post')
                    ? '<button class="xs jade" onclick="retryDispatch(\\'' + esc(item.id) + '\\', true)">Retry Now</button><button class="xs ghost" onclick="retryDispatch(\\'' + esc(item.id) + '\\', false)">Re-queue</button>'
                    : '')
                + '<button class="xs danger" title="Delete from queue" aria-label="Delete" onclick="deleteDispatchItem(\\'' + esc(item.id) + '\\')">🗑</button>'
                + '</div>'}</td>
          </tr>\`;
        }).join('')}
        </tbody></table></div>\`
    : '<div class="empty" style="margin-top:10px;">' + (dispFilter === 'queued' ? 'No queued replies right now. Check <strong>Failed</strong>, <strong>Sent</strong>, or <strong>Cancelled</strong> above, or approve a reply in <strong>Replies to Me</strong> / <strong>Posts to Reply To</strong>.' : 'No ' + esc(dispFilter) + ' items in the queue.') + '</div>';

  const hooksHtml = opt.topHooks.length
    ? opt.topHooks.map((h) => \`
        <div style="margin-bottom:9px;">
          <div class="row between"><strong class="mono">\${esc(h.key)}</strong><span class="mono">avg \${h.avgPhoenixScore} (\${h.totalBookmarks} bm · \${h.totalReplies} rep)</span></div>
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
          <div class="row" style="gap:8px;margin-bottom:3px;">
            <strong style="font-size:15.5px;">Scheduled Replies &amp; Safety Limits</strong>
            <span class="pill \${d.enabled ? 'ok' : 'warn'}">\${d.enabled ? 'AUTO-SEND ON' : 'MANUAL APPROVAL (DEFAULT)'}</span>
          </div>
          <div class="muted">Sending hours: \${s.activeHoursStart}:00–\${s.activeHoursEnd}:00 · Min gap: \${s.minSpacingMinutes ?? 8}m · Active windows (\${s.activeSessionsPerDay ?? 5}/day): \${(d.activeSessionHours || []).length ? d.activeSessionHours.map((h) => String(h).padStart(2, '0') + ':00').join(', ') : 'continuous'} · Limit: \${s.maxRepliesPerHour}/hr, \${s.maxRepliesPerDay}/day</div>
        </div>
        <div class="row">
          <button class="sm \${d.enabled ? 'danger' : 'primary'}" onclick="toggleAutoPilot(\${d.enabled ? 'false' : 'true'})">\${d.enabled ? 'Turn Auto-Send OFF' : 'Enable Auto-Send'}</button>
          <button class="sm jade" onclick="processDispatchNow()">Send Due Now</button>
          <button class="sm danger" onclick="cancelDispatch()">Clear Queue</button>
        </div>
      </div>
      <div class="grid2" style="margin-top:12px;">\${capCards}</div>
      \${renderXOAuthConnectCard()}
      \${renderBrowserReplyCard()}
      \${dispatchTabsBar}
      \${dispRows}
    </div>

    <div class="card" style="margin-top:16px;">
      <div class="row between">
        <div>
          <strong style="font-size:15px;">Pre-Reply Auto-Like (~1 Min Before Reply)</strong>
          <div class="muted">\${STATE.browserLikeSafety && STATE.browserLikeSafety.fullyEnabled
            ? 'Automatically likes the target post ~1 minute before a scheduled reply sends (exact-account cookies, non-blocking).'
            : esc((STATE.browserLikeSafety && STATE.browserLikeSafety.lockedReason) || 'Likes target post ~1 min before scheduled replies within hourly/daily safety caps.')}</div>
        </div>
        <div class="row">
          <span class="pill \${STATE.browserLikeSafety && STATE.browserLikeSafety.fullyEnabled ? 'ok' : STATE.browserLikeSafety && STATE.browserLikeSafety.envEnabled ? 'blue' : 'warn'}">\${STATE.browserLikeSafety && STATE.browserLikeSafety.fullyEnabled ? 'ON (PRE-REPLY)' : STATE.browserLikeSafety && STATE.browserLikeSafety.envEnabled ? 'OFF (READY)' : 'LOCKED (ENV=0)'}</span>
          \${STATE.browserLikeSafety && STATE.browserLikeSafety.envEnabled
            ? '<button class="xs ' + (STATE.browserLikeSafety.dbEnabled ? 'danger' : 'jade') + '" onclick="toggleBrowserLike(' + (!STATE.browserLikeSafety.dbEnabled) + ')">' + (STATE.browserLikeSafety.dbEnabled ? 'Disable Auto-Like' : 'Enable Auto-Like') + '</button>'
            : ''}
        </div>
      </div>
      <div class="row" style="gap:8px;margin-top:8px;">
        <span class="pill">1h: \${(STATE.browserLikeSafety && STATE.browserLikeSafety.likesLastHour) || 0}/\${(STATE.browserLikeSafety && STATE.browserLikeSafety.maxLikesPerHour) || 3}</span>
        <span class="pill">24h: \${(STATE.browserLikeSafety && STATE.browserLikeSafety.likesLast24h) || 0}/\${(STATE.browserLikeSafety && STATE.browserLikeSafety.maxLikesPerDay) || 15}</span>
      </div>
    </div>

    <div class="card" style="margin-top:16px;">
      <div class="row between">
        <div>
          <strong style="font-size:15.5px;">What's Working (48-Hour Results)</strong>
          <div class="muted">Samples: <strong>\${opt.totalSamples}</strong> · Reply-back rate: <strong>\${opt.overallReplyBackRatePct}%</strong></div>
        </div>
        <div class="row">
          <button class="sm primary" onclick="collectMetricsNow()">Refresh 48h Results</button>
          \${STATE.accounts.map((a) => '<button class="sm jade" onclick="applyWatchlistOpt(\\'' + esc(a.rawHandle) + '\\')">Auto-Tune ' + esc(a.handle) + '</button>').join('')}
        </div>
      </div>

      <div class="grid2" style="margin-top:14px;">
        <div class="subcard"><div class="kpi-label" style="margin-bottom:10px;">Top Hooks</div>\${hooksHtml}</div>
        <div class="subcard"><div class="kpi-label" style="margin-bottom:10px;">Top Pillars</div>\${pillarsHtml}</div>
      </div>

      <div class="grid2" style="margin-top:12px;">
        <div class="subcard">
          <div class="kpi-label">Watchlist Tuning Candidates</div>
          <div style="margin-top:8px;"><strong>Promote:</strong> \${opt.watchlist.promoteCandidates.length ? opt.watchlist.promoteCandidates.map((p) => esc(p.handle) + ' (' + p.replyBackRate + '%)').join(', ') : '<span class="muted">none yet</span>'}</div>
          <div style="margin-top:6px;"><strong>Retire:</strong> \${opt.watchlist.retireCandidates.length ? opt.watchlist.retireCandidates.map((r) => esc(r.handle)).join(', ') : '<span class="muted">none</span>'}</div>
          <div style="margin-top:10px;" class="muted">\${opt.recommendations.map((r) => '→ ' + esc(r)).join('<br/>')}</div>
        </div>

        <div class="subcard">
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
            <input type="number" id="fbBm" placeholder="Bookmarks" style="width:92px;" />
            <input type="number" id="fbRep" placeholder="Replies" style="width:82px;" />
            <input type="number" id="fbQt" placeholder="Quotes" style="width:82px;" />
            <input type="number" id="fbImp" placeholder="Impressions" style="width:105px;" />
            <label class="row muted" style="font-size:12px;"><input type="checkbox" id="fbRepliedBack" /> Replied back</label>
          </div>
          <button class="sm primary" onclick="submitOutcome()">Record Outcome</button>
        </div>
      </div>
    </div>
  \`;
}

async function toggleAutoPilot(nextEnabled) {
  if (nextEnabled) {
    const ok = confirm('Turn X Auto-Pilot ON?\\n\\nHuman-approved items in the Dispatch Queue will send automatically within awake hours (2-10m jitter, max 4/hr, 20/day). You can turn this OFF or use Telegram /pause anytime.');
    if (!ok) return;
  }
  try {
    const res = await api('/api/dashboard/dispatch/toggle-autopilot', {
      method: 'POST',
      body: JSON.stringify({ enabled: !!nextEnabled }),
    });
    toast(res.enabled ? 'X Auto-Pilot turned ON (BullMQ dispatch_tick active)' : 'X Auto-Pilot turned OFF (Copilot mode)');
    await loadState();
  } catch (err) { toast(err.message, 'err'); }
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

async function collectMetricsNow() {
  toast('Collecting live X bookmarks/replies/quotes (48h collector)...');
  try {
    const r = await api('/api/dashboard/optimizer/collect-metrics', { method: 'POST', body: '{}' });
    toast('Refreshed ' + r.postsRefreshed + ' post(s) · recorded ' + r.feedbackRecorded + ' Phoenix outcome(s)');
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

/* ==================== TAB 7: CONFIG & PROMPTS ==================== */
function renderConfigTab() {
  const cfg = STATE.config;
  const pc = cfg.promptConfig;
  const rw = cfg.rankingWeights;
  const rp = cfg.replyPatterns;
  const a = rp.analysis;
  const s = STATE.server;

  const previewKind = FILTERS.promptPreviewKind || 'reply';
  const previewHandle = FILTERS.promptPreviewHandle;
  const previewText =
    previewKind === 'github'
      ? (cfg.liveGitHubPromptPreview || '')
      : previewKind === 'playbook'
        ? (cfg.livePlaybookPromptPreview || '')
        : ((cfg.livePromptPreviews && cfg.livePromptPreviews[previewHandle]) || Object.values(cfg.livePromptPreviews || {})[0] || '');

  const editAcct = STATE.accounts.find((x) => x.rawHandle.toLowerCase() === FILTERS.voiceEditHandle.toLowerCase()) || STATE.accounts[0];
  const vp = editAcct ? editAcct.voiceProfile : null;
  const xTokens = cfg.xUserTokensConfigured || {};

  const exRows = rp.examples.map((e) => \`
    <tr>
      <td><span class="pill \${e.source === 'manual' ? 'lime' : e.source === 'harvested' ? 'blue' : ''}">\${esc(e.source)}</span></td>
      <td><span class="pill">\${esc(e.patternTag)}</span></td>
      <td>
        <div>"\${esc(e.replyText)}"</div>
        <div class="muted">@\${esc(e.authorHandle)}\${e.targetContext ? ' · ' + esc(e.targetContext) : ''}</div>
      </td>
      <td class="mono">\${e.likes} ♥</td>
      <td><button class="xs danger" onclick="deleteReplyExample('\${esc(e.id)}')">Remove</button></td>
    </tr>\`).join('');

  return \`
    <div class="card">
      <details>
        <summary style="cursor:pointer;font-weight:700;font-size:14.5px;">Advanced: Preview Full AI Prompt (Exact Text Sent to Model)</summary>
        <div class="row between" style="margin:10px 0;">
          <div class="muted">Active drafter: <code>\${esc(s.draftModel)}</code> · Classifier: <code>\${esc(s.classifyModel)}</code></div>
          <div class="row">
            <button class="xs \${previewKind === 'reply' ? 'primary' : 'ghost'}" onclick="FILTERS.promptPreviewKind='reply'; renderCurrentTab();">Reply Prompt</button>
            <button class="xs \${previewKind === 'github' ? 'primary' : 'ghost'}" onclick="FILTERS.promptPreviewKind='github'; renderCurrentTab();">Project Update Prompt</button>
            <button class="xs \${previewKind === 'playbook' ? 'primary' : 'ghost'}" onclick="FILTERS.promptPreviewKind='playbook'; renderCurrentTab();">Playbook Post Prompt</button>
            \${previewKind === 'reply' ? STATE.accounts.map((acct) => '<button class="xs ' + (previewHandle === acct.handle ? 'jade' : 'ghost') + '" onclick="FILTERS.promptPreviewHandle=\\'' + esc(acct.handle) + '\\'; renderCurrentTab();">' + esc(acct.handle) + '</button>').join('') : ''}
            <button class="xs" onclick="copyLivePrompt()">Copy</button>
          </div>
        </div>
        <pre class="prompt-view" id="livePromptPre">\${esc(previewText)}</pre>
      </details>
    </div>

    <div class="grid2" style="margin-top:14px;">
      <div class="card">
        <strong style="display:block;font-size:15px;margin-bottom:10px;">Reply &amp; Post Guidelines + Discovery Topics</strong>
        <label class="field">
          <span>Reply Extra Rules (injected into every reply prompt)</span>
          <textarea id="cfgReplyRules">\${esc(pc.replyExtraRules)}</textarea>
        </label>
        <label class="field">
          <span>Post Extra Rules</span>
          <textarea id="cfgPostRules" style="min-height:54px;">\${esc(pc.postExtraRules)}</textarea>
        </label>
        <div class="row" style="margin-bottom:10px;">
          <label class="field" style="margin:0;width:140px;"><span>Max Reply Chars</span>
            <input type="number" id="cfgMaxChars" value="\${pc.maxReplyChars}" min="80" max="240" style="width:100%;" />
          </label>
          <label class="field" style="margin:0;flex:1;min-width:170px;"><span>Allowed Languages (<code>en</code> or comma list, <code>all</code> disables filter)</span>
            <input type="text" id="cfgAllowedLangs" value="\${esc((pc.allowedLanguages || ['en']).join(', '))}" style="width:100%;" />
          </label>
        </div>
        <label class="row muted" style="margin-bottom:10px;font-size:12.5px;">
          <input type="checkbox" id="cfgProdPersonal" \${pc.includeProductFactsOnPersonal ? 'checked' : ''} />
          Include Setova product facts on @samywalters replies (keep OFF for pure Web3/AI builder voice)
        </label>
        <div class="subcard" style="margin-bottom:12px;border-left:3px solid var(--jade);">
          <div class="row between" style="margin-bottom:6px;">
            <strong>Personal Reply Mix (Target Distribution)</strong>
            <span class="pill lime" id="cfgMixTakePill">Builder Take / Question: \${Math.max(0, 100 - ((pc.replyMix && pc.replyMix.shortAdmirationPct) ?? 50) - ((pc.replyMix && pc.replyMix.selfBuildPct) ?? 10))}%</span>
          </div>
          <div class="grid2" style="gap:10px;margin-bottom:8px;">
            <label class="field" style="margin:0;"><span>Short Admiration (2-6 words, %)</span>
              <input type="number" id="cfgMixAdmiration" min="0" max="100" value="\${(pc.replyMix && pc.replyMix.shortAdmirationPct) ?? 50}" oninput="updateReplyMixReadout()" style="width:100%;" />
            </label>
            <label class="field" style="margin:0;"><span>What I'm Building (Peer Share, %)</span>
              <input type="number" id="cfgMixSelfBuild" min="0" max="100" value="\${(pc.replyMix && pc.replyMix.selfBuildPct) ?? 10}" oninput="updateReplyMixReadout()" style="width:100%;" />
            </label>
          </div>
          <label class="field" style="margin:0;">
            <span>What I'm Building (used naturally in Self-Build % bucket)</span>
            <textarea id="cfgMixWhatBuilding" style="min-height:48px;">\${esc((pc.replyMix && pc.replyMix.whatImBuilding) || '')}</textarea>
          </label>
        </div>
        <label class="field">
          <span>Outbound Discovery Topics (comma-separated)</span>
          <input type="text" id="cfgTopics" value="\${esc(cfg.outboundTopics.join(', '))}" style="width:100%;" />
        </label>
        <details style="margin-bottom:12px;">
          <summary class="kpi-label" style="cursor:pointer;margin:10px 0 6px;">Advanced: Post Scoring Weights</summary>
          <div class="grid3" style="grid-template-columns:repeat(auto-fit,minmax(100px,1fr));margin-top:6px;">
            <label class="field" style="margin:0;"><span>Topic</span><input type="number" step="0.05" id="rwTopic" value="\${rw.topicRelevance}" style="width:100%;" /></label>
            <label class="field" style="margin:0;"><span>Conv</span><input type="number" step="0.05" id="rwConv" value="\${rw.conversationPotential}" style="width:100%;" /></label>
            <label class="field" style="margin:0;"><span>Fresh</span><input type="number" step="0.05" id="rwFresh" value="\${rw.freshness}" style="width:100%;" /></label>
            <label class="field" style="margin:0;"><span>Audience</span><input type="number" step="0.05" id="rwAud" value="\${rw.audienceRelevance}" style="width:100%;" /></label>
            <label class="field" style="margin:0;"><span>Engage</span><input type="number" step="0.05" id="rwEng" value="\${rw.engagementPotential}" style="width:100%;" /></label>
          </div>
        </details>
        <button class="sm primary" onclick="savePromptConfig()">Save Guidelines &amp; Topics</button>

        <hr style="border:0;border-top:1px solid var(--line);margin:16px 0;" />
        <strong style="display:block;font-size:15px;margin-bottom:6px;">Sending Hours &amp; Daily Limits</strong>
        <div class="muted" style="margin-bottom:10px;">Supports overnight windows (e.g. <code>10</code> to <code>2</code> = 10:00 AM to 2:00 AM next day).</div>
        <div class="grid3" style="grid-template-columns:repeat(auto-fit,minmax(120px,1fr));margin-bottom:10px;">
          <label class="field" style="margin:0;"><span>Awake Start (0–23)</span><input type="number" min="0" max="23" id="cfgAwakeStart" value="\${(STATE.dispatch && STATE.dispatch.safety && STATE.dispatch.safety.activeHoursStart) ?? 10}" style="width:100%;" /></label>
          <label class="field" style="margin:0;"><span>Awake End (0–23)</span><input type="number" min="0" max="23" id="cfgAwakeEnd" value="\${(STATE.dispatch && STATE.dispatch.safety && STATE.dispatch.safety.activeHoursEnd) ?? 2}" style="width:100%;" /></label>
          <label class="field" style="margin:0;"><span>TZ Offset (min)</span><input type="number" step="30" id="cfgTzOffset" value="\${(STATE.dispatch && STATE.dispatch.safety && STATE.dispatch.safety.timezoneOffsetMinutes) ?? 210}" style="width:100%;" /></label>
          <label class="field" style="margin:0;"><span>Min Jitter (m)</span><input type="number" min="1" id="cfgMinJitter" value="\${(STATE.dispatch && STATE.dispatch.safety && STATE.dispatch.safety.minJitterMinutes) ?? 2}" style="width:100%;" /></label>
          <label class="field" style="margin:0;"><span>Max Jitter (m)</span><input type="number" min="1" id="cfgMaxJitter" value="\${(STATE.dispatch && STATE.dispatch.safety && STATE.dispatch.safety.maxJitterMinutes) ?? 10}" style="width:100%;" /></label>
          <label class="field" style="margin:0;"><span>Max / Hour</span><input type="number" min="1" id="cfgMaxHr" value="\${(STATE.dispatch && STATE.dispatch.safety && STATE.dispatch.safety.maxRepliesPerHour) ?? 4}" style="width:100%;" /></label>
          <label class="field" style="margin:0;"><span>Max / Day</span><input type="number" min="1" id="cfgMaxDay" value="\${(STATE.dispatch && STATE.dispatch.safety && STATE.dispatch.safety.maxRepliesPerDay) ?? 20}" style="width:100%;" /></label>
          <label class="field" style="margin:0;"><span>Min Gap (min)</span><input type="number" min="0" max="120" id="cfgMinSpacing" value="\${(STATE.dispatch && STATE.dispatch.safety && STATE.dispatch.safety.minSpacingMinutes) ?? 8}" style="width:100%;" /></label>
          <label class="field" style="margin:0;"><span>Active Hours / Day</span><input type="number" min="0" max="12" id="cfgActiveSessions" value="\${(STATE.dispatch && STATE.dispatch.safety && STATE.dispatch.safety.activeSessionsPerDay) ?? 5}" style="width:100%;" /></label>
        </div>
        <button class="sm jade" onclick="saveDispatchSafetyConfig()">Save Sending Hours &amp; Limits</button>
      </div>

      <div class="card">
        <div class="row between" style="margin-bottom:10px;">
          <strong style="font-size:15px;">Account Voice Studios</strong>
          <button class="sm primary" onclick="switchTab('voices')">Open Voice Studio &amp; Blend Mixer →</button>
        </div>
        <div class="muted" style="margin-bottom:12px;">Each voice has its own dedicated page with weighted reference blending (e.g. 50% self + 30% @jessepollak + 20% @elonmusk), word targets, lowercase/period style controls, and corpus RAG preview.</div>
        \${STATE.accounts.map((acct) => {
          const mix = (acct.voiceProfile && acct.voiceProfile.inspirationMix) || [{ handle: acct.rawHandle, role: 'owner', weightPct: 100 }];
          return \`
            <div class="subcard" style="margin-bottom:8px;">
              <div class="row between">
                <div>
                  <strong>\${esc(acct.handle)}</strong>
                  <span class="pill \${acct.accountType === 'personal' ? 'lime' : 'blue'}" style="margin-left:6px;">\${esc(acct.accountType.toUpperCase())}</span>
                </div>
                <button class="xs jade" onclick="FILTERS.voiceEditHandle='\${esc(acct.rawHandle)}'; switchTab('voices');">Configure \${esc(acct.handle)} →</button>
              </div>
              <div class="chips" style="margin-top:6px;">
                \${mix.map((m) => '<span class="chip">' + m.weightPct + '% @' + esc(m.handle) + '</span>').join('')}
              </div>
            </div>\`;
        }).join('')}
      </div>
    </div>

    <details class="accordion">
      <summary>Full Dynamic Prompt Template Overrides (Optional — Leave Blank for Smart Defaults)</summary>
      <div class="muted" style="margin-bottom:10px;">Want total control over the entire prompt structure? Paste a custom template below using <code>{{placeholders}}</code>. Leave any box empty to use the built-in smart prompt automatically.</div>
      <label class="field">
        <span>Custom Reply Prompt Override (placeholders: <code>{{account_handle}}</code>, <code>{{voice_role}}</code>, <code>{{pattern_block}}</code>, <code>{{playbook_block}}</code>, <code>{{target_post}}</code>, <code>{{core_claim}}</code>, <code>{{max_chars}}</code>)</span>
        <textarea id="cfgReplyOverride" style="min-height:90px;" placeholder="Leave empty to use default dynamic reply prompt...">\${esc(pc.customReplyPromptOverride || '')}</textarea>
      </label>
      <label class="field">
        <span>Custom GitHub Build-in-Public Prompt Override (placeholders: <code>{{account_handle}}</code>, <code>{{project_name}}</code>, <code>{{commit_messages}}</code>, <code>{{playbook_block}}</code>, <code>{{files_changed}}</code>)</span>
        <textarea id="cfgGhOverride" style="min-height:80px;" placeholder="Leave empty to use default dynamic GitHub push prompt...">\${esc(pc.customGitHubPromptOverride || '')}</textarea>
      </label>
      <label class="field">
        <span>Custom Playbook Post Prompt Override (placeholders: <code>{{account_handle}}</code>, <code>{{playbook_name}}</code>, <code>{{mention_handles}}</code>, <code>{{playbook_rules}}</code>, <code>{{topic}}</code>)</span>
        <textarea id="cfgPbOverride" style="min-height:80px;" placeholder="Leave empty to use default dynamic Playbook prompt...">\${esc(pc.customPlaybookPromptOverride || '')}</textarea>
      </label>
      <div class="row">
        <button class="sm primary" onclick="savePromptConfig()">Save Dynamic Overrides</button>
        <button class="sm ghost" onclick="resetPromptOverrides()">Reset All Overrides to Default</button>
      </div>
    </details>

    <details class="accordion">
      <summary>X API v2 User OAuth Tokens (Optional — Required for Liked-Posts Watchlist Sync &amp; Direct API Replies)</summary>
      <div class="muted" style="margin-bottom:10px;">X made Likes private to scrapers. Paste an OAuth 2.0 User Context token (with <code>like.read</code> + <code>tweet.read</code> + <code>users.read</code>) per account to enable <strong>Sync Liked Posts</strong> in the CRM tab (~$0.005/like via Pay-Per-Use). Stored safely in SQLite; never displayed back.</div>
      <div class="grid2">
        \${STATE.accounts.map((acct) => \`
          <div class="subcard">
            <div class="row between" style="margin-bottom:6px;">
              <strong>\${esc(acct.handle)}</strong>
              <span class="pill \${xTokens[acct.rawHandle] ? 'ok' : ''}">\${xTokens[acct.rawHandle] ? 'Token Set' : 'Not Set'}</span>
            </div>
            <div class="row">
              <input type="text" id="xtok-\${esc(acct.rawHandle)}" placeholder="Paste OAuth 2.0 Bearer token..." style="flex:1;" />
              <button class="xs primary" onclick="saveXUserToken('\${esc(acct.rawHandle)}')">Save</button>
            </div>
          </div>\`).join('')}
      </div>
    </details>

    <details class="accordion" open>
      <summary>X-Native Human Reply Pattern Lab (De-AI Engine · \${a.sampleCount} examples)</summary>

      <div class="grid4" style="margin-bottom:14px;">
        <div class="subcard"><div class="kpi-label">Median Length</div><div style="font-size:18px;font-weight:700;margin-top:3px;">\${a.medianWords} words · \${a.medianChars} chars</div><div class="muted">Measured across \${a.sampleCount} replies</div></div>
        <div class="subcard"><div class="kpi-label">Single-Sentence</div><div style="font-size:18px;font-weight:700;margin-top:3px;">\${a.oneSentencePct}%</div><div class="muted">Short punchy 1-liners beat essays</div></div>
        <div class="subcard"><div class="kpi-label">Lowercase / No Period</div><div style="font-size:18px;font-weight:700;margin-top:3px;">\${a.lowercaseStartPct}% / \${a.noTrailingPeriodPct}%</div><div class="muted">Natural X phone-typed cadence</div></div>
        <div class="subcard"><div class="kpi-label">Questions / Contractions</div><div style="font-size:18px;font-weight:700;margin-top:3px;">\${a.questionPct}% / \${a.contractionPct}%</div><div class="muted">Peer-to-peer engineer rhythm</div></div>
      </div>

      <div class="subcard" style="margin-bottom:12px;">
        <div class="kpi-label" style="margin-bottom:6px;">Harvest Live High-Engagement Replies From X (via Apify)</div>
        <div class="row">
          <input type="text" id="harvestQuery" value="\${esc(cfg.defaultHarvestQuery)}" style="flex:1;min-width:260px;" />
          <input type="number" id="harvestMinLikes" value="15" min="5" style="width:90px;" title="Minimum likes" />
          <button class="sm jade" id="btnHarvest" onclick="runHarvestReplies()">Harvest Live Replies</button>
        </div>
      </div>

      <div class="subcard" style="margin-bottom:12px;">
        <div class="kpi-label" style="margin-bottom:6px;">Add Any Great Human Reply You Spotted on X</div>
        <div class="row">
          <input type="text" id="addExHandle" placeholder="@author" style="width:130px;" />
          <input type="text" id="addExReply" placeholder="Paste the crisp human reply text..." style="flex:1;min-width:240px;" />
          <select id="addExTag">
            <option value="sharp_mechanism">sharp_mechanism</option>
            <option value="casual_contrarian">casual_contrarian</option>
            <option value="curious_engineer_q">curious_engineer_q</option>
            <option value="dry_reality_check">dry_reality_check</option>
            <option value="builder_war_story">builder_war_story</option>
          </select>
          <button class="sm primary" onclick="addReplyExample()">+ Save Example</button>
        </div>
      </div>

      <div class="table-wrap">
        <table>
          <thead><tr><th>Source</th><th>Pattern</th><th>Reply Example</th><th>Likes</th><th></th></tr></thead>
          <tbody>\${exRows}</tbody>
        </table>
      </div>
    </details>
  \`;
}

async function copyLivePrompt() {
  const el = document.getElementById('livePromptPre');
  try {
    await navigator.clipboard.writeText(el.textContent || '');
    toast('Copied live prompt');
  } catch { toast('Could not copy', 'err'); }
}

async function saveDispatchSafetyConfig() {
  try {
    const r = await api('/api/dashboard/dispatch/save-safety', {
      method: 'POST',
      body: JSON.stringify({
        activeHoursStart: Number(document.getElementById('cfgAwakeStart').value),
        activeHoursEnd: Number(document.getElementById('cfgAwakeEnd').value),
        timezoneOffsetMinutes: Number(document.getElementById('cfgTzOffset').value),
        minJitterMinutes: Number(document.getElementById('cfgMinJitter').value),
        maxJitterMinutes: Number(document.getElementById('cfgMaxJitter').value),
        maxRepliesPerHour: Number(document.getElementById('cfgMaxHr').value),
        maxRepliesPerDay: Number(document.getElementById('cfgMaxDay').value),
        minSpacingMinutes: Number(document.getElementById('cfgMinSpacing').value),
        activeSessionsPerDay: Number(document.getElementById('cfgActiveSessions').value),
      }),
    });
    toast('Saved waking hours (' + r.safety.activeHoursStart + ':00 → ' + r.safety.activeHoursEnd + ':00)');
    await loadState();
  } catch (err) { toast(err.message, 'err'); }
}

function updateReplyMixReadout() {
  const admEl = document.getElementById('cfgMixAdmiration');
  const selfEl = document.getElementById('cfgMixSelfBuild');
  const pill = document.getElementById('cfgMixTakePill');
  if (!admEl || !selfEl || !pill) return;
  const adm = Math.max(0, Math.min(100, Number(admEl.value) || 0));
  const self = Math.max(0, Math.min(100 - adm, Number(selfEl.value) || 0));
  pill.textContent = 'Builder Take / Question: ' + Math.max(0, 100 - adm - self) + '%';
}

async function savePromptConfig() {
  try {
    const rOv = document.getElementById('cfgReplyOverride');
    const gOv = document.getElementById('cfgGhOverride');
    const pOv = document.getElementById('cfgPbOverride');
    const mixAdmEl = document.getElementById('cfgMixAdmiration');
    const mixSelfEl = document.getElementById('cfgMixSelfBuild');
    const mixBuildEl = document.getElementById('cfgMixWhatBuilding');
    await api('/api/dashboard/config/update-prompts', {
      method: 'POST',
      body: JSON.stringify({
        replyExtraRules: document.getElementById('cfgReplyRules').value,
        postExtraRules: document.getElementById('cfgPostRules').value,
        maxReplyChars: Number(document.getElementById('cfgMaxChars').value) || 165,
        allowedLanguages: document.getElementById('cfgAllowedLangs') ? document.getElementById('cfgAllowedLangs').value : 'en',
        includeProductFactsOnPersonal: document.getElementById('cfgProdPersonal').checked,
        ...(mixAdmEl && mixSelfEl ? {
          replyMix: {
            shortAdmirationPct: Number(mixAdmEl.value) || 0,
            selfBuildPct: Number(mixSelfEl.value) || 0,
            ...(mixBuildEl ? { whatImBuilding: mixBuildEl.value } : {}),
          },
        } : {}),
        outboundTopics: document.getElementById('cfgTopics').value,
        ...(rOv ? { customReplyPromptOverride: rOv.value } : {}),
        ...(gOv ? { customGitHubPromptOverride: gOv.value } : {}),
        ...(pOv ? { customPlaybookPromptOverride: pOv.value } : {}),
        rankingWeights: {
          topicRelevance: Number(document.getElementById('rwTopic').value) || 0.3,
          conversationPotential: Number(document.getElementById('rwConv').value) || 0.25,
          freshness: Number(document.getElementById('rwFresh').value) || 0.2,
          audienceRelevance: Number(document.getElementById('rwAud').value) || 0.15,
          engagementPotential: Number(document.getElementById('rwEng').value) || 0.1,
        },
      }),
    });
    toast('Saved dynamic prompts, topics, and ranking weights');
    await loadState();
  } catch (err) { toast(err.message, 'err'); }
}

async function resetPromptOverrides() {
  try {
    await api('/api/dashboard/config/update-prompts', {
      method: 'POST',
      body: JSON.stringify({
        customReplyPromptOverride: '',
        customGitHubPromptOverride: '',
        customPlaybookPromptOverride: '',
      }),
    });
    toast('Reset all prompt template overrides to smart defaults');
    await loadState();
  } catch (err) { toast(err.message, 'err'); }
}

async function saveXUserToken(handle) {
  const input = document.getElementById('xtok-' + handle);
  const token = input ? input.value.trim() : '';
  try {
    await api('/api/dashboard/config/save-x-token', {
      method: 'POST',
      body: JSON.stringify({ handle, token }),
    });
    toast(token ? ('Saved X OAuth token for @' + handle) : ('Cleared X OAuth token for @' + handle));
    await loadState();
  } catch (err) { toast(err.message, 'err'); }
}

async function saveVoiceProfile(handle) {
  try {
    const acct = STATE.accounts.find((a) => a.rawHandle.toLowerCase() === handle.toLowerCase());
    const mix = acct ? getVoiceMixDraft(acct) : undefined;
    const payload = {
      handle,
      role: document.getElementById('vpRole').value,
      tone: document.getElementById('vpTone').value,
      preferredTopics: document.getElementById('vpTopics').value,
      vocabularyRules: document.getElementById('vpVocab').value,
      productKnowledge: document.getElementById('vpProd').value,
    };
    if (document.getElementById('vpAudience')) payload.audienceProfile = document.getElementById('vpAudience').value;
    if (document.getElementById('vpAvoid')) payload.topicsToAvoid = document.getElementById('vpAvoid').value;
    if (document.getElementById('vsPosture')) {
      payload.styleSettings = {
        replyPosture: document.getElementById('vsPosture').value,
        targetReplyWords: {
          min: Number(document.getElementById('vsWordMin').value) || 6,
          max: Number(document.getElementById('vsWordMax').value) || 20,
        },
        lowercaseRepliesMode: document.getElementById('vsLower').value,
        trailingPeriodMode: document.getElementById('vsPeriod').value,
        allowEmojis: document.getElementById('vsEmoji').value,
        allowHashtags: Boolean(document.getElementById('vsHashtags').checked),
        customVoiceNotes: document.getElementById('vsNotes').value,
      };
    }
    if (document.getElementById('vsCharMin')) {
      payload.typicalLengthChars = {
        min: Number(document.getElementById('vsCharMin').value) || 60,
        max: Number(document.getElementById('vsCharMax').value) || 260,
      };
    }
    if (mix) payload.inspirationMix = mix;
    await api('/api/dashboard/config/update-voice', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    delete VOICE_MIX_DRAFTS[handle.toLowerCase()];
    VOICE_RAG_PREVIEW = null;
    toast('Saved Voice Studio & weighted blend for @' + handle);
    await loadState();
  } catch (err) { toast(err.message, 'err'); }
}

async function runHarvestReplies() {
  const btn = document.getElementById('btnHarvest');
  btn.disabled = true;
  btn.textContent = 'Harvesting...';
  try {
    const r = await api('/api/dashboard/config/harvest-replies', {
      method: 'POST',
      body: JSON.stringify({
        query: document.getElementById('harvestQuery').value,
        minLikes: Number(document.getElementById('harvestMinLikes').value) || 15,
      }),
    });
    toast('Harvested ' + r.savedCount + ' real X replies (scanned ' + r.scanned + ')');
    await loadState();
  } catch (err) {
    toast(err.message, 'err');
    btn.disabled = false;
    btn.textContent = 'Harvest Live Replies';
  }
}

async function addReplyExample() {
  const replyText = document.getElementById('addExReply').value.trim();
  if (!replyText) return toast('Paste a reply first', 'err');
  try {
    await api('/api/dashboard/config/add-reply-example', {
      method: 'POST',
      body: JSON.stringify({
        authorHandle: document.getElementById('addExHandle').value.trim() || 'curated_builder',
        replyText,
        patternTag: document.getElementById('addExTag').value,
      }),
    });
    toast('Added to X-native pattern bank');
    await loadState();
  } catch (err) { toast(err.message, 'err'); }
}

async function deleteReplyExample(id) {
  try {
    await api('/api/dashboard/config/delete-reply-example', { method: 'POST', body: JSON.stringify({ id }) });
    toast('Removed pattern example');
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
      toast('Inbound scan: ' + r.actionable + ' actionable, ' + r.filteredOut + ' filtered, ' + r.alertsSent + ' alerts');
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
    toast(next ? 'PAUSED Telegram alerts & dispatch' : 'RESUMED Telegram alerts & dispatch');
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
