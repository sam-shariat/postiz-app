# Setova Social Growth OS (`x-growth-mcp` v2.0.0)

Standalone **23-tool MCP server**, SQLite growth database, Postiz `/public/v1` REST bridge, in-container background scheduler, analytics dashboard, and human-in-the-loop Telegram approval bot for managing **`@samywalters`** (personal founder account) and **`@setova_xyz`** (brand account) with strictly separated voices.

- **Data reads:** Apify Free Plan (`kaitoeasyapi/twitter-x-data-tweet-scraper-pay-per-result-cheapest`, swappable via `XDataProvider`)
- **AI drafting:** Gemini (`GEMINI_API_KEY`, default `gemini-3.5-flash-lite` with failover) OR your connected MCP client (ChatGPT / Claude / Cursor)
- **Scheduling & publishing:** Postiz `/public/v1` REST API (`GET /integrations`, `POST /upload`, `POST /upload-from-url`, `POST /posts`, `GET /find-slot/:id`, `GET /analytics/*`)
- **Storage:** Built-in Node 22 `node:sqlite` persisted at `X_GROWTH_DB_PATH` (`/data/growth.db` in Docker)
- **Approval inbox:** Authorized-chat-only Telegram long-polling bot (strictly manual approval — **zero automatic replies**)

---

## All 23 Registered MCP Tools

### Core Research, Hooks & Draft Audit (8 Tools)
1. **`x_analyze_account`** — Fetches recent original posts for any `@handle`, infers voice fingerprint, niche topics, and Phoenix top winners (15-min cache).
2. **`x_big_post_from_idea`** — Turns any idea into 3 Big Post variations using rotated `[H##]` hooks + account voice.
3. **`x_live_x_post`** — Scans live X debates & verbatim buyer complaints and pairs them with rotated hooks for 3 timely posts.
4. **`x_reply_to_post`** — Fetches a shared X post URL (or pasted text), classifies REPLY vs QUOTE-POST, and returns 3 high-signal frameworks.
5. **`x_reply_radar`** — Scans up to 15 watchlist accounts in one call and ranks fresh reply/quote opportunities.
6. **`x_audit_draft`** — `<1ms` pre-publish audit (`x-humanizer` V3 + Phoenix rules: exact 280c emoji-aware count, `<12w` hook, link-in-body blocker, em-dash & AI-tell checks).
7. **`x_repackage_winners`** — Ranks recent posts by `bookmarks*15 + replies*10 + quotes*10` and spins #1 into 3 fresh angles.
8. **`x_discover_watchlist`** — Finds active niche accounts (`1.5k–250k` followers) to build or refresh your watchlist.

### Social Growth OS Tools (15 Tools)
9. **`x_profile_list`** — Lists persistent `@samywalters` (personal) & `@setova_xyz` (brand) voice profiles, watchlists, and linked Postiz integration IDs.
10. **`x_profile_upsert`** — Creates/updates an account's voice profile, watchlist, or refreshes its fingerprint from live X posts.
11. **`x_campaign_create`** — Builds a 30-day campaign (9 DeFi education, 8 product demos, 6 opinions/contrarian, 5 flexible market commentary, 1 founder update, 1 Dec 25 Christmas post; 60% personal / 40% brand).
12. **`x_campaign_list`** — Lists campaigns and filters campaign posts by status, account, or content pillar.
13. **`x_campaign_add_post`** — Adds an entirely new post directly into an existing campaign (defaults to latest campaign + next day number), runs `x_audit_draft`, and supports `media_urls`.
14. **`x_campaign_update_post`** — Edits post text, schedule, `media_urls`, or status (`idea` → `draft` → `needs_review` → `approved` → `scheduled` → `published`), re-auditing automatically.
15. **`x_postiz_sync_integrations`** — Syncs connected Postiz X channel IDs onto `@samywalters` and `@setova_xyz`.
16. **`x_postiz_upload_media`** — Uploads PNG/JPG/GIF/WebP/MP4 to Postiz via `url` (including signed/extensionless URLs via magic-byte sniffing + multipart fallback), `base64_data` (up to 25 MB JSON payload), or `local_file_path`, caches `{id, path}` in SQLite, and optionally attaches directly via `attach_to_post_id`.
17. **`x_campaign_schedule_postiz`** — Pushes audited approved posts to Postiz `/public/v1/posts` in `draft` or `schedule` mode (auto-resolves cached Postiz media `{id, path}`).
18. **`x_outbound_discover`** — Discovers & ranks outbound reply opportunities with configurable 5-signal weights (`30/25/20/15/10`), deduplicates into the 100-post queue, and generates 3 argument-grounded reply options (with anti-generic rejection gate + 1-shot retry).
19. **`x_outbound_queue`** — Views or updates queued outbound opportunities (`saved`, `copied`, `published`, `skipped`, `remind_later`, edited suggestion).
20. **`x_inbound_scan`** — Checkpointed scan for replies & mentions of `@samywalters` and `@setova_xyz` with strict 5-class relevance filtering (`direct_reply`, `meaningful_mention`, `tag_only`, `spam`, `unrelated_mention`) + 8 intent categories; auto-skips `tag_only`, `spam`, and `unrelated_mention`.
21. **`x_inbound_inbox`** — Views or updates pending actionable inbound replies & mentions.
22. **`x_analytics_dashboard`** — Per-account campaign, outbound, inbound, and engagement metrics (+ snapshot recording).
23. **`x_telegram_control`** — Checks/pauses/resumes Telegram alerts or sends test/conversation approval cards on demand.

---

## Background Docker Scheduler & Telegram Approval Bot

When run via `npm run mcp:http` (or Docker `docker-compose.local.yaml`):
- **Telegram Bot (`TELEGRAM_BOT_POLLING=1`):**
  - Commands: `/today`, `/queue`, `/mentions`, `/stats`, `/pause`, `/resume`
  - Every card displays **Relevance badge**, **Author**, **Clickable Link**, **Original post**, and **Suggested response** (+ `Copy Suggested`, `Copy #2`, `Copy #3`, `Mark Published ✓`, `Save Later`, `Remind +4h`, `Skip`). Never auto-publishes replies.
- **Background Scheduler (`X_GROWTH_AUTO_SCHEDULER=1`):**
  - `INBOUND_SCAN_INTERVAL_MINUTES=30` (`0` disables) — scans inbound mentions/replies, filters noise, alerts Telegram only on actionable high-priority items.
  - `OUTBOUND_DISCOVER_INTERVAL_HOURS=6` (`0` disables) — tops up the 100-post outbound queue when open items `< 80` and alerts up to 2 high-scoring items.
  - Respects Telegram `/pause` and `/resume` automatically.

---

## HTTP Endpoints & Local Development

```bash
cd /Users/sam/Code/postiz-app/x-growth-mcp
npm install
npx tsc --noEmit
npm test            # 26 tests across 11 suites
```

- `GET /health` — status + tool count (`23`)
- `GET /dashboard` — dark-mode analytics dashboard (`Authorization: Bearer <key>` or `?key=<key>`)
- `POST /mcp` — Stateless Streamable HTTP MCP (`Authorization: Bearer <X_GROWTH_MCP_API_KEY>`, 25 MB max payload for media uploads)
- `POST /mcp/<X_GROWTH_MCP_API_KEY>` — Path-token auth for ChatGPT / Claude.ai Connectors ("No authentication")
- `npm run mcp:stdio` — Local `stdio` MCP transport for Cursor / Claude Desktop / Antigravity
