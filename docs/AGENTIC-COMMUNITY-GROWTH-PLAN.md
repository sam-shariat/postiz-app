# Agentic X Community Growth System — Implementation Plan

> **Created:** 2026-12-14  
> **Target Repo:** `/Users/sam/Code/postiz-app/x-growth-mcp` (layered cleanly on top of Postiz `/public/v1` + SQLite + Telegram)  
> **Goal:** Automate **95% of the research, context reading, relationship memory, multi-turn conversation tracking, quality grading, and scheduling** for `@samywalters` (personal founder voice) and `@setova_xyz` (brand voice), while keeping execution **100% compliant with X's 2026 Phoenix/Grox algorithm and anti-bot rules**.

---

## 1. Strategic Foundation (X 2026 Algorithm + Anti-Ban Rules)

### What `xai-org/x-algorithm` (Phoenix + Grox) Rewards
- **Grox Reply Quality Grader (`0–3`):** Replies graded `0` on accounts with ≤ 250k followers are auto-flagged as spam regardless of replier size. Every reply must add concrete, argument-specific substance (`2/3` or `3/3`).
- **Mutual-Follow Back-and-Forth Loops:** Passive likes carry tiny weight (~0.5–0.7). Copy-link shares, DM shares, quotes, and **2–3 turn mutual conversations** carry the highest multipliers.
- **48-Hour Freshness Window:** Posts older than 48h are dropped from recommendations.
- **Author Diversity & Negative Signal Dampers:** Rapid posting cannibalizes your own reach; mutes/blocks/reports trigger `DO_NOT_AMPLIFY`.

### X 2026 Automation Safety Boundaries (Non-Negotiable)
- **Official API only for writes:** All posts and approved replies go strictly through Postiz / official X OAuth 2.0 API (never Playwright/Selenium/cookie posting).
- **Human-approved replies on founder & brand accounts:** No unattended keyword-hunting auto-reply spam. Replies use **1-tap Approve & Queue** in Telegram (~5 min/day total) with human-like jitter (2–10 min delay), awake-hours-only dispatch, and strict daily caps.
- **No bot-to-bot loops:** Hard cap of 3–4 turns per thread + automated bot-account detection.
- **Optional unattended FAQ helper:** Only if ever desired later, run on a separate support account with X's official **Automated account** label.

---

## 2. Required Services & Realistic Monthly Cost

### A. Core Services (Already Set Up in Your Stack!)

| Service | Role in System | Current Status | Monthly Cost |
|---|---|---|---|
| **Postiz (Self-Hosted Docker)** | Official X OAuth 2.0 channel auth, visual calendar, media hosting, scheduled original posts & threads | **Live** (`postiz.ai-cdn.xyz`) | `$0` (self-hosted) |
| **X Developer Console (Pay-Per-Use)** | Official OAuth 2.0 posting & approved reply writes for `@samywalters` + `@setova_xyz` | **Live** (`$10` credit loaded) | `~$1–$4/mo` (`$0.015`/plain post/reply; avoid URLs in tweet 1 which cost `$0.20`) |
| **`x-growth-mcp` (Node 22 + SQLite)** | 23+ MCP tools, CRM, thread memory, Grox quality judge, scheduler, dispatch queue, `/dashboard` | **Live** (`xgrowth.ai-cdn.xyz`) | `$0` (Docker container) |
| **Apify (X Tweet Scraper Actor)** | Cheap read layer for watchlist monitoring, niche discovery, inbound mentions, and 48h metric refreshes | **Live** (`APIFY_TOKEN`) | `$0/mo` (Free `$5/mo` credit ≈ ~35k tweets/mo at `$0.14`/1k) |
| **LLM API (Gemini / OpenAI / Anthropic)** | Argument-grounded drafting, Grox `0–3` self-grading, thread summarization, link context extraction | **Live** (`GEMINI_API_KEY`; optional Claude/GPT via OpenRouter or direct) | `$0–$10/mo` (Gemini Flash free/cheap tier; upgrade drafter to Claude Sonnet / GPT-4o for top-tier voice if desired) |
| **Telegram Bot API** | Primary 5-min/day mobile cockpit: 1-tap Approve & Queue, `/today`, `/queue`, `/mentions`, `/crm`, `/pause` | **Live** (`TELEGRAM_BOT_POLLING=1`) | `$0` |
| **Cloudflare Tunnel + Domain (`ai-cdn.xyz`)** | Permanent HTTPS for Postiz OAuth callbacks, ChatGPT/Claude MCP connector, and `/dashboard` | **Live** | `$0` tunnel (+ domain renewal `~$2–$12/yr`) |

### B. Services Needed When Upgrading to 24/7 Always-On + Full RAG

| Service | Why You'd Add It | Recommended Option | Monthly Cost |
|---|---|---|---|
| **24/7 Cloud VM (Docker Host)** | Local Mac pauses containers when lid closes; 24/7 server keeps background scans, jittered reply dispatch, and scheduled posts running nonstop | **Oracle Cloud Always Free** (Ampere ARM 4 OCPU / 24 GB RAM) **OR** **Hetzner CAX11 / CAX21** (4–8 GB RAM ARM) | `$0` (Oracle Free) or `€3.80–€6.50/mo` (Hetzner) |
| **Live Web / Link Reader (Mini-RAG)** | Reads linked blog posts, docs, GitHub PRs, or announcements inside tweets before drafting replies | Direct HTTP fetch + readability parser (`$0`) **or** **Tavily / Firecrawl / Jina Reader** free tier | `$0/mo` (free tier / direct fetch) |
| **Better Primary Drafting LLM *(optional)*** | Sharper founder voice & nuance than Flash-Lite for high-stakes replies and threads | **OpenRouter** (route Flash-Lite for cheap filtering/grading + Claude Sonnet / GPT-4o for final 3/3 reply drafting) | `~$5–$15/mo` usage-based |

> **Bottom line on cost:** You can run the **entire 95% system right now for `$1–$5/mo`** using services you already have — and take it **24/7 cloud-hosted for `$0` (Oracle Free) or `~€4–€6.50/mo` (Hetzner)**.

---

## 3. System Architecture & New Modules

```text
  Watchlists / Niche Search / Inbound Replies / Linked URLs (Mini-RAG)
                                  │
                                  ▼
         [Module 1] Relationship CRM (`people` table)
             • Mutual status, warmth tier, past topics, 48h cooldown
                                  │
                                  ▼
         [Module 2] Multi-Turn Thread Engine (`conversation_turns`)
             • Tracks back-and-forth turns, max 3–4 turns, bot-loop guard
                                  │
                                  ▼
         [Module 3] Decision & Grox Self-Judge (`0–3` rubric)
             • Reply vs Quote-Tweet vs Skip; drops anything < 2/3
                                  │
                                  ▼
         [Module 4] Link/Context Reader + Dual-Model Drafter
             • Fetches referenced URL/quote text before writing
             • Keeps @samywalters (personal) & @setova_xyz (brand) isolated
                                  │
                                  ▼
         [Module 5] Telegram 1-Tap Approve & Jittered Dispatch Queue
             • Human taps "Approve & Send #1/#2/#3"
             • Dispatches via official X OAuth 2.0 (2–10m jitter, awake hours, daily cap)
                                  │
                                  ▼
         [Module 6] 48h Phoenix Closed-Loop Optimizer
             • Measures author reply-backs, mutuals gained, bookmarks
             • Auto-reweights watchlist accounts, hooks, and content pillars
```

---

## 4. Database Additions (`x-growth-mcp/src/system/db.ts`)

All additive SQLite tables (safe `CREATE TABLE IF NOT EXISTS` migrations on `/data/growth.db`):

1. **`people` (Relationship CRM)**
   - `handle` (PK, lowercase), `display_name`, `followers`, `is_mutual` (0/1), `warmth_tier` (`stranger | engaged | warm | mutual | advocate | vip`), `our_replies_count`, `their_replies_count`, `reply_back_rate`, `topics_json`, `notes`, `last_interacted_at`, `cooldown_until`, `updated_at`.
2. **`conversation_turns` (Multi-Turn Back-and-Forth State)**
   - `id`, `root_conversation_id`, `thread_root_post_id`, `turn_number`, `speaker` (`them | us`), `post_id`, `author_handle`, `text`, `created_at`.
   - Tracks `active_turn_count`, `max_turns` (default `3`), and `is_suspected_bot` flag so the agent never gets trapped arguing with another bot.
3. **`dispatch_queue` (Jittered Official-API Human-Approved Send Queue)**
   - `id`, `conversation_id`, `social_account_id`, `action_type` (`reply | quote_tweet`), `target_post_id`, `reply_text`, `approved_by` (`telegram | mcp`), `approved_at`, `scheduled_send_at` (now + 2–10m jitter inside awake hours), `sent_at`, `sent_post_id`, `status` (`queued | sending | sent | failed | cancelled`), `last_error`.
4. **`performance_feedback` (48h Phoenix Closed-Loop Metrics)**
   - `id`, `social_account_id`, `source_type` (`campaign_post | outbound_reply | inbound_reply`), `source_id`, `post_id`, `author_replied_back` (0/1), `bookmarks`, `replies`, `quotes`, `impressions`, `profile_clicks`, `phoenix_score`, `measured_at`.

---

## 5. Phased Implementation Roadmap

### Phase A — Relationship CRM + Multi-Turn Thread Memory + Grox `0–3` Judge *(Highest ROI, Zero Ban Risk)*
- **Files:** `src/system/db.ts`, `src/system/crm.ts` *(new)*, `src/system/engagement.ts`, `src/mcp/system-tools.ts`
- **Deliverables:**
  1. `people` table auto-updated on every inbound/outbound interaction; enforce 48h cooldown per person unless they replied to us.
  2. Boost outbound candidate score for `warm` / `mutual` / high-`reply_back_rate` people (exploiting Phoenix's mutual-reply multiplier).
  3. `conversation_turns` tracking: when someone replies to one of our posts/replies, load prior turns into the prompt so turn 2 & turn 3 feel like a real continuing conversation; auto-cap at 3 turns and drop suspected bots.
  4. `gradeReplyGroxStyle(reply, post, turns)` (`0–3` deterministic + LLM rubric): auto-discard `< 2/3`, surface only `2/3`–`3/3` replies in Telegram with score badge.
  5. New MCP tools: `x_crm_list`, `x_crm_upsert`, `x_thread_history`.
- **Verification:** Unit tests for CRM warmth transitions, 48h cooldown, 3-turn thread continuity, bot-loop halt, and `0–3` rejection gate.

### Phase B — Live Context / Link Reader (Mini-RAG) + Dual-Model Routing
- **Files:** `src/system/context-reader.ts` *(new)*, `src/draft.ts`, `src/system/engagement.ts`
- **Deliverables:**
  1. When a target tweet links an article, GitHub repo, or quotes another tweet, fetch & extract clean title + key facts (with SSRF protection, 5s timeout, 3 KB excerpt cap) before drafting.
  2. Optional dual-model env config (`X_GROWTH_FILTER_MODEL` for cheap fast grading vs `X_GROWTH_DRAFT_MODEL` for top-tier voice via Gemini or OpenRouter).
  3. Add explicit **Reply vs Quote-Tweet vs Skip** recommendation on every outbound card.
- **Verification:** Unit tests with mocked HTML/JSON article pages + SSRF block tests.

### Phase C — 1-Tap "Approve & Queue" Official X OAuth 2.0 Dispatch *(Optional Opt-In)*
- **Files:** `src/system/dispatcher.ts` *(new)*, `src/system/telegram-bot.ts`, `src/system/postiz.ts`, `src/system/scheduler.ts`
- **Deliverables:**
  1. Feature-flagged via `X_AUTO_DISPATCH_APPROVED=1` (off by default until explicitly enabled).
  2. Telegram cards gain **`Approve & Send #1` / `#2` / `#3`** buttons alongside manual copy/skip.
  3. Approved items enter `dispatch_queue` with:
     - Random human jitter (`2–10 min`, never sub-30s)
     - Awake-hours enforcement (`ACTIVE_HOURS_START=10`, `ACTIVE_HOURS_END=23` in `Asia/Tehran`)
     - Hard rate limits (`MAX_REPLIES_PER_HOUR=4`, `MAX_REPLIES_PER_DAY=20` per account)
     - Instant kill switch via Telegram `/pause` (cancels/holds queued sends)
  4. Dispatches strictly through official Postiz / X OAuth 2.0 API (never browser automation).
- **Verification:** Unit tests verifying jitter bounds, awake-hours deferral, daily/hourly cap enforcement, and `/pause` halt.

### Phase D — 48h Phoenix Closed-Loop Optimizer + 24/7 Cloud Deployment
- **Files:** `src/system/optimizer.ts` *(new)*, `src/system/analytics.ts`, `src/mcp/system-tools.ts`, `docs/VPS_DEPLOY.md` *(new)*
- **Deliverables:**
  1. 48h scheduled metric collector checking `author_replied_back`, `bookmarks`, `replies`, `quotes`, and `impressions` on our sent posts & replies.
  2. Weekly self-tuning report in Telegram + `/dashboard` showing:
     - Top watchlist handles by **actual reply-back rate** (auto-suggest retiring handles with 0 reply-backs after 5 tries)
     - Top hooks (`[H##]`) and content pillars by **bookmark + reply rate**
     - Auto-reweighted hook selection for next week's campaign posts
  3. One-command deployment guide for **Oracle Cloud Always Free (ARM 24 GB)** or **Hetzner CAX11/CAX21** reusing the exact `docker-compose.local.yaml` + Cloudflare Tunnel token.

---

## 6. Success Metrics (How We Measure "95% Human Replacement")

- **Daily human time:** ≤ 5–10 minutes/day (1-tap Telegram approvals + weekly campaign review)
- **Author reply-back rate on outbound replies:** ≥ 20–30% (proves replies pass Grox `2–3/3` quality and spark real dialogue)
- **New mutuals / warm builders added to CRM per week:** ≥ 10–15
- **Zero account warnings / zero shadowbans:** 100% official OAuth 2.0 writes, awake-hours jitter, zero template spam
- **Zero fabricated product claims:** strict verified Setova fact sheet + no-hallucination support guardrail
