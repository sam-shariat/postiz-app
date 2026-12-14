# Local Docker + Free Cloudflare Tunnel Setup (Postiz + `x-growth-mcp`)

This guide boots **Postiz** (calendar, scheduler, OAuth 2.0 X publishing, media storage) AND **`x-growth-mcp` v2.0.0** (23-tool Setova Social Growth OS, SQLite persistence, argument-grounded replies, 5-class inbound filter, background scheduler, interactive Telegram approval bot, and `/dashboard`) side by side on your Mac with **zero port collisions with Setova** and **permanent public HTTPS URLs for ChatGPT / Claude / Cursor**.

---

## 1. Create `.env.local`

```bash
cp .env.local.example .env.local
```

Generate random secrets and fill in `.env.local`:

```bash
echo "POSTIZ_JWT_SECRET=$(openssl rand -hex 32)"
echo "X_GROWTH_MCP_API_KEY=$(openssl rand -hex 32)"
```

Key settings in `.env.local`:
- `APIFY_TOKEN` and `GEMINI_API_KEY` (for live X discovery/monitoring and Gemini argument-grounded reply drafting)
- `X_CLIENT_ID` and `X_CLIENT_SECRET` (OAuth 2.0 keys from `console.x.com` — **required** for X apps created on/after Dec 1, 2026)
- `AUTOPOST_TELEGRAM_BOT_TOKEN`, `PIMLICO_ALERT_TELEGRAM_CHAT_ID`, `TELEGRAM_BOT_POLLING=1`
- `X_GROWTH_AUTO_SCHEDULER=1`, `INBOUND_SCAN_INTERVAL_MINUTES=30`, `OUTBOUND_DISCOVER_INTERVAL_HOURS=6`
- `CLOUDFLARE_TUNNEL_TOKEN` and `POSTIZ_PUBLIC_URL=https://postiz.<yourdomain>`
- `POSTIZ_API_URL=http://postiz:5000/api/public/v1` and `POSTIZ_API_KEY` (copied from Postiz **Settings → Public API** after first login)

---

## 2. Boot Postiz + `x-growth-mcp` + Cloudflare Tunnel

```bash
docker compose -f docker-compose.local.yaml --env-file .env.local --profile tunnel up -d --build
```

*(Postiz builds via thin overlay [Dockerfile.x-oauth2](../Dockerfile.x-oauth2) on top of official `ghcr.io/gitroomhq/postiz-app:latest` to enable X OAuth 2.0 PKCE until upstream `gitroomhq/postiz-app#2525` merges.)*

Verify both services:
- **Postiz UI:** `https://postiz.<yourdomain>` (or `http://localhost:4007`) — create your admin account, then set `POSTIZ_DISABLE_REGISTRATION=true` in `.env.local` and restart `postiz`.
- **`x-growth-mcp` health:** `curl https://xgrowth.<yourdomain>/health` → `{"ok":true,"server":"x-growth-mcp","version":"2.0.0","tools":23}`
- **Dashboard:** `https://xgrowth.<yourdomain>/dashboard?key=<X_GROWTH_MCP_API_KEY>`

Stop everything anytime:
```bash
docker compose -f docker-compose.local.yaml --profile tunnel down
```

---

## 3. Free Named Cloudflare Tunnel Routes

In [Cloudflare Zero Trust](https://one.dash.cloudflare.com) → **Networks → Tunnels**, add two Public Hostnames:
- `postiz.<yourdomain>` → `http://postiz:5000`
- `xgrowth.<yourdomain>` → `http://x-growth-mcp:3099`

*(Important: run only ONE `cloudflared` instance for that tunnel token — inside Docker via `--profile tunnel`, not also as a macOS host service, otherwise host `cloudflared` cannot resolve Docker-internal hostnames `postiz:5000` / `x-growth-mcp:3099`.)*

---

## 4. Connect Both X Accounts in Postiz (OAuth 2.0 PKCE)

X disabled OAuth 1.0a for apps created on/after **December 1, 2026** and moved new apps to **Pay Per Use** on `console.x.com`:

1. On `console.x.com` → **Apps → Create app** (attach to **Pay Per Use / Production**).
2. In **User authentication settings**:
   - **App permissions:** `Read and write`
   - **Type of App:** `Web app, automated app or bot` (`Confidential client`)
   - **Callback URI:** `https://postiz.<yourdomain>/integrations/social/x`
   - **Website URL:** `https://postiz.<yourdomain>`
3. Copy **OAuth 2.0 `Client ID`** → `X_CLIENT_ID` and **`Client Secret`** → `X_CLIENT_SECRET` into `.env.local`, then restart `postiz`.
4. **One Postiz instance connects BOTH accounts:**
   - Open `https://postiz.<yourdomain>` → **Add Channel → X** while signed into `@SamyWalters`.
   - Switch X account (or use Incognito) → **Add Channel → X** again for `@setova_xyz`.
5. Copy **Settings → Public API** key into `POSTIZ_API_KEY` in `.env.local`, restart `x-growth-mcp`, and run `x_postiz_sync_integrations`.

---

## 5. Connect ONE MCP to ChatGPT / Claude / Cursor

You only need **one MCP connector** (`x-growth-mcp`) — it exposes all **23 tools** and talks to Postiz internally over Docker for channel sync, media upload, and scheduling:

- **ChatGPT (Settings → Apps & Connectors → Create Connector / Developer Mode):**
  - **MCP Server URL:** `https://xgrowth.<yourdomain>/mcp/<X_GROWTH_MCP_API_KEY>`
  - **Authentication:** `No authentication` *(path token authenticates statelessly)*
- **Claude / Cursor / Codex (Streamable HTTP):**
  - **URL:** `https://xgrowth.<yourdomain>/mcp`
  - **Header:** `Authorization: Bearer <X_GROWTH_MCP_API_KEY>`
- **Local `stdio` (Cursor / Claude Desktop, no tunnel needed):**
  ```json
  {
    "mcpServers": {
      "x-growth": {
        "command": "npm",
        "args": ["--prefix", "/Users/sam/Code/postiz-app/x-growth-mcp", "run", "--silent", "mcp:stdio"],
        "env": {
          "APIFY_TOKEN": "YOUR_APIFY_TOKEN"
        }
      }
    }
  }
  ```

---

## 6. Daily Workflow (ChatGPT + Telegram + Postiz)

1. **Campaigns (ChatGPT / Claude):**
   - `x_profile_list` → `x_campaign_create` (30-day calendar) → `x_campaign_add_post` or `x_campaign_update_post` (auto-audited) → `x_postiz_upload_media` (images/videos via URL or base64) → `x_campaign_schedule_postiz`.
2. **Outbound & Inbound Engagement (Automatic in Docker + On-Demand via MCP):**
   - Background Docker scheduler scans inbound replies/mentions every `30m` and refreshes the outbound queue every `6h`.
   - Strictly manual approval in Telegram (`/today`, `/queue`, `/mentions`, `/stats`, `/pause`, `/resume`) — every card shows **Author**, **Original post**, **Clickable Link**, and **Suggested response** (`Copy Suggested` / `Copy #2` / `Copy #3` / `Mark Published ✓` / `Skip`). Never auto-replies.
