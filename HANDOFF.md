# Handoff — Setova Social Growth OS (Postiz + `x-growth-mcp`)

**Workspace:** `/Users/sam/Code/postiz-app`  
**GitHub Fork:** `https://github.com/sam-shariat/postiz-app` (upstream: `gitroomhq/postiz-app`)  
**Last Updated:** `2026-12-08`  
**Live Stack URLs (Cloudflare Named Tunnel on `ai-cdn.xyz`):**
- **Postiz Calendar UI:** `https://postiz.ai-cdn.xyz`
- **X Growth MCP (23 tools):** `https://xgrowth.ai-cdn.xyz/mcp/<X_GROWTH_MCP_API_KEY>` (or `POST /mcp` with `Authorization: Bearer`)
- **Analytics Dashboard:** `https://xgrowth.ai-cdn.xyz/dashboard?key=<X_GROWTH_MCP_API_KEY>`
- **Healthcheck:** `https://xgrowth.ai-cdn.xyz/health`

Related docs:
- [docs/LOCAL_CLOUDFLARE_SETUP.md](docs/LOCAL_CLOUDFLARE_SETUP.md) — Docker + Cloudflare Tunnel + X OAuth 2.0 + ChatGPT/Claude setup
- [docs/UPSTREAM-CONTRIBUTION-HANDOFF.md](docs/UPSTREAM-CONTRIBUTION-HANDOFF.md) — Attribution, Postiz CLA/AI policy, and git branching for upstream PRs
- [docs/AGENTIC-COMMUNITY-GROWTH-PLAN.md](docs/AGENTIC-COMMUNITY-GROWTH-PLAN.md) — Next-phase 95%-autonomous Community Growth OS roadmap (CRM, multi-turn threads, Grox judge, 1-tap jittered dispatch, 48h Phoenix loop)
- [x-growth-mcp/README.md](x-growth-mcp/README.md) — Full 23-tool MCP reference, SQLite schema, scheduler, and Telegram commands

---

## Current Status — Everything Live & Verified

- [x] **Permanent Domain + Cloudflare Named Tunnel (`ai-cdn.xyz`):**
  - `postiz.ai-cdn.xyz` → `http://postiz:5000`
  - `xgrowth.ai-cdn.xyz` → `http://x-growth-mcp:3099`
  - `POSTIZ_DISABLE_REGISTRATION=true` locked after admin creation.
- [x] **X OAuth 2.0 PKCE Enabled on Local Postiz (`Dockerfile.x-oauth2`):**
  - X disabled OAuth 1.0a for apps created on or after **December 1, 2026** (retires OAuth 1.0a Jan 31, 2027).
  - Applied `@chasebolt`'s audited 6-file OAuth 2.0 PKCE patch (`gitroomhq/postiz-app#2525`) via thin overlay [Dockerfile.x-oauth2](Dockerfile.x-oauth2) on top of official `ghcr.io/gitroomhq/postiz-app:latest`.
  - Connected **both** `@SamyWalters` (`0xsamy`) and `@setova_xyz` (`Setova`) to the single Postiz instance using X Pay-Per-Use OAuth 2.0 credentials (`X_CLIENT_ID` / `X_CLIENT_SECRET`), synced cleanly via `x_postiz_sync_integrations`.
- [x] **Setova Social Growth OS v2.0.0 (`x-growth-mcp/`, `23` MCP tools, `26/26` unit tests passing):**
  - **SQLite Persistence (`src/system/db.ts`):** Built-in Node 22 `node:sqlite` on Docker volume `/data/growth.db` (`social_accounts`, `campaigns`, `campaign_posts`, `conversations` with `inbound_relevance`, `reply_suggestions`, `notifications`, `engagement_metrics`, `sync_cursors`, `system_settings`, `media_assets`). Auto-seeds separate voice profiles for `@samywalters` (personal) and `@setova_xyz` (brand).
  - **30-Day Campaign Engine + Direct Post Addition (`src/system/campaign.ts`):**
    - `x_campaign_create` generates the 30-day schedule (9 DeFi education, 8 product demos, 6 opinions/contrarian, 5 flexible market commentary, 1 founder update, 1 Dec 25 Christmas post; 60% personal / 40% brand).
    - `x_campaign_add_post` adds a brand-new post directly to an existing campaign (defaults to latest campaign + next day number), runs `x_audit_draft`, and supports `media_urls`.
    - `x_campaign_schedule_postiz` pushes audited approved posts to Postiz `/public/v1/posts`, automatically resolving cached Postiz `{ id, path }` media (or auto-uploading external URLs).
  - **Media Upload Pipeline (`src/system/postiz.ts`, `x_postiz_upload_media`):**
    - Supports `url` (including signed/extensionless ChatGPT/CDN URLs via SSRF-checked fetch + magic-byte sniffing + multipart `/public/v1/upload` fallback), `base64_data` (up to **25 MB** JSON payload in `http.ts`), and `local_file_path`, with optional `attach_to_post_id`.
    - Live-verified end-to-end against `https://xgrowth.ai-cdn.xyz` on both a 91 KB PNG base64 payload and an extensionless image URL.
  - **Argument-Grounded Reply Engine + Anti-Generic Gate (`src/system/engagement.ts`):**
    - `extractPostArgument` extracts the target post's actual claim, entities, numbers, comparisons (`A vs B`), and questions.
    - `validateReplySpecificity` rejects paste-anywhere generic replies (`great point`, `100% agree`, dead closers, boilerplate clichés) and enforces concrete grounding in the post's argument.
    - `generateThreeReplyOptions` embeds the extracted argument + paste-elsewhere test in the Gemini prompt, retries once with rejection feedback if generic, and uses argument-grounded fallbacks if needed.
  - **Strict 5-Class Inbound Relevance Filter (`src/system/engagement.ts`):**
    - Explicitly separates `direct_reply`, `meaningful_mention`, `tag_only` (drive-by tags & `>= 4`-handle mass tags), `spam`, and `unrelated_mention` (giveaways/follow-trains/incidental mentions) alongside 8 intent categories.
    - Auto-skips `tag_only`, `spam`, and `unrelated_mention` with zero reply suggestions and zero Telegram alerts.
  - **Strictly Manual Human-in-the-Loop Telegram Approval Bot (`src/system/telegram-bot.ts`):**
    - Authorized-chat-only long-polling (`TELEGRAM_BOT_POLLING=1`) with `/today`, `/queue`, `/mentions`, `/stats`, `/pause`, `/resume`.
    - Every approval card explicitly shows **Relevance badge**, **Author**, **Clickable Link**, **Original post**, **Why relevant**, and **Suggested response** (+ `Copy #2` / `Copy #3` buttons). **Never auto-publishes replies.**
  - **100% Docker Background Scheduler (`src/system/scheduler.ts`):**
    - Replaces Trigger.dev crons (`X_GROWTH_AUTO_SCHEDULER=1`, `INBOUND_SCAN_INTERVAL_MINUTES=30`, `OUTBOUND_DISCOVER_INTERVAL_HOURS=6`), respecting Telegram `/pause` and `/resume`.
    - Old Trigger.dev X-growth crons in `/Users/sam/Code/setova/tools/x-growth-monitor` (`proj_jbgmudfvaaylaxwmdxcn`) were removed via deployment **`20261206.1`**.

---

## Remaining / Optional Next Steps

- [ ] **Commit fork branch:** Save all local work onto `setova-social-hub` branch (verify `.env.local` stays untracked!) — see exact commands in [docs/UPSTREAM-CONTRIBUTION-HANDOFF.md](docs/UPSTREAM-CONTRIBUTION-HANDOFF.md).
- [ ] **Optional upstream contributions:** Post verified field-test confirmation on `gitroomhq/postiz-app#2525`, and optionally open small original PRs (`.dockerignore` `.env` safety fix, `/public/v1/upload-from-url` extensionless URL fix) after completing Postiz's contributor form + CLA.
- [ ] **Optional 24/7 Cloud Hosting:** Local Docker runs while the Mac is awake. When ready for 24/7 closed-lid scheduling, move `docker-compose.local.yaml` + `.env.local` to **Oracle Cloud Always Free (ARM 4 OCPU / 24 GB RAM)** or **Hetzner CAX11/CAX21 (€3.80–€6.50/mo)** — the Cloudflare Tunnel token cuts over `postiz.ai-cdn.xyz` and `xgrowth.ai-cdn.xyz` with zero DNS changes.
- [ ] **Return to official Postiz image once `#2525` merges:** Replace `build: Dockerfile.x-oauth2` in `docker-compose.local.yaml` back with `image: ghcr.io/gitroomhq/postiz-app:latest`.

---

## Quick Maintenance Commands

```bash
# Start full stack (Postiz + x-growth-mcp + Cloudflare Tunnel)
cd /Users/sam/Code/postiz-app
docker compose -f docker-compose.local.yaml --env-file .env.local --profile tunnel up -d

# Rebuild x-growth-mcp after edits
cd /Users/sam/Code/postiz-app/x-growth-mcp && npx tsc --noEmit && npm test
cd /Users/sam/Code/postiz-app && docker compose -f docker-compose.local.yaml --env-file .env.local up -d --build x-growth-mcp

# Check logs & health
docker logs --tail 30 postiz-local-xgrowth-mcp
curl -s https://xgrowth.ai-cdn.xyz/health
```
