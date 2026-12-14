# Postiz Upstream Contribution Handoff

> **Created:** 2026-12-08  
> **Repo:** `/Users/sam/Code/postiz-app` (`origin`: `sam-shariat/postiz-app`, `upstream`: `gitroomhq/postiz-app`)  
> **Purpose:** Guide for the next agent / human contributor on what is modified locally, what can and cannot be submitted upstream to `gitroomhq/postiz-app`, and exact git/PR steps.

---

## 1. Critical Facts Before Opening Any PR

### A. Attribution & Authorship of the X OAuth 2.0 Patch
- The 6-file X OAuth 2.0 PKCE patch currently applied in our working tree was **authored by `@chasebolt`** on branch `chasebolt:postiz-app:feat/x-oauth2` (tracked in [gitroomhq/postiz-app#2525](https://github.com/gitroomhq/postiz-app/issues/2525)).
- As of **2026-12-08**, issue `#2525` is still **OPEN** — `@chasebolt` stated their PR is ready and waiting on Postiz contributor approval / CLA.
- **Do NOT open a PR submitting `@chasebolt`'s commits as your own work.** Postiz's CLA (`ICLA.md`) requires original authorship of submitted code.
- **What you CAN do on `#2525` right now:**
  - Leave a verified field-test comment on `#2525` confirming we audited & tested `feat/x-oauth2` in production on a post-Dec-1-2026 X Pay-Per-Use app (App created Dec 6, 2026, Web App / Confidential client) with **two X accounts connected to one Postiz instance**, `/public/v1/integrations`, `/public/v1/upload`, and `/public/v1/posts`.
  - If `@chasebolt` still hasn't been able to open the PR and maintainers ask someone else to carry it with explicit attribution (`Co-authored-by:`), coordinate directly in `#2525` first.

### B. Postiz `CONTRIBUTING.md` Requirements (Read Before Submitting Anything)
From `/Users/sam/Code/postiz-app/CONTRIBUTING.md`:
1. **Contribution Application Form:** Apply first at `https://contribute.postiz.com/p/postiz` (required before PRs are accepted).
2. **Sign the CLA:** Accept the ICLA/CCLA at `https://contribute.postiz.com/p/postiz/cla`.
3. **AI-Generated PR Policy (lines 45–46):**
   > *"To ensure the quality and maintainability of the codebase, we do not accept Pull Requests generated primarily by AI tools (e.g., ChatGPT, GitHub Copilot, Claude Code, etc.). All contributions must be the original work of the author. We reserve the right to close any PR that appears to be AI-generated without further review."*
   - Any upstream PR must be small, surgical, human-authored/reviewed, and cleanly scoped to one issue.

---

## 2. Exact Local Working Tree Inventory (`/Users/sam/Code/postiz-app`)

Currently **uncommitted** on local `main`:

### Group 1 — `@chasebolt`'s Audited X OAuth 2.0 Patch (DO NOT submit as own PR)
- `.env.example` (`X_CLIENT_ID`, `X_CLIENT_SECRET`)
- `docker-compose.yaml` (`X_CLIENT_ID`, `X_CLIENT_SECRET`)
- `apps/backend/src/public-api/routes/v1/public.integrations.controller.ts` (one-refresh-per-request loop guard)
- `apps/frontend/src/components/launches/continue.integration.tsx` (OAuth 2.0 `state` / `code` params)
- `libraries/nestjs-libraries/src/integrations/refresh.integration.service.ts` (single-use refresh token race protection)
- `libraries/nestjs-libraries/src/integrations/social/x.provider.ts` (OAuth 2.0 PKCE + Bearer + `credits-depleted` 402 handling)

### Group 2 — Small Original Fixes We Found Ourselves (Good Upstream PR Candidates!)
1. **`.dockerignore` secrets safety fix (already modified locally):**
   - Upstream `.dockerignore` does **not** ignore `.env`, `.env.local`, or `.env.*.local` — meaning anyone self-building `Dockerfile.dev` with a local `.env` bakes secrets directly into their Docker image layer.
   - Tiny, high-value, unambiguous 3-line PR (exclude `.env`, `.env.local`, `.env.*.local` — do NOT include our private `x-growth-mcp` line in an upstream PR).
2. **Optional original upstream PR — `/public/v1/upload-from-url` extensionless/signed URL support (not yet patched in Postiz backend):**
   - Currently `apps/backend/src/public-api/routes/v1/public.integrations.controller.ts` validates `UploadDto` with `@Validate(ValidUrlExtension)`, which rejects valid signed CDN / ChatGPT / Unsplash image URLs that lack `.png`/`.jpg`/`.mp4` in the URL path (`HTTP 400`).
   - `MediaService.uploadFromUrl` in `libraries/nestjs-libraries/src/database/prisma/media/media.service.ts` already streams & sniffs the file type — relaxing `UploadDto` (or sniffing Content-Type / magic bytes before assigning the extension) fixes a real public-API / MCP pain point for all self-hosters.

### Group 3 — Private / Companion Stack Files (Keep on Fork Branch or Separate Repo — NOT for Upstream Postiz)
- `x-growth-mcp/` — Sam's standalone 23-tool Social Growth OS MCP server, SQLite store, argument-grounded reply engine, 5-class inbound relevance filter, background scheduler, and interactive Telegram approval bot.
- `docker-compose.local.yaml`, `.env.local.example`, `Dockerfile.x-oauth2`, `.gitignore` additions, `HANDOFF.md`, `docs/`.
- **Never commit `.env.local`** (gitignored — contains live X, Postiz, Apify, Gemini, Cloudflare, and Telegram secrets).

---

## 3. Recommended Git Branching Strategy for Next Agent

Keep `main` clean and synced with `upstream/main`, separate your own live deployment branch from any upstream PR branch:

```bash
cd /Users/sam/Code/postiz-app

# 1. Verify .env.local is gitignored and NOT staged
git check-ignore -v .env.local

# 2. Save our entire running Setova Social Growth stack onto a dedicated fork branch
git checkout -b setova-social-hub
git add -A
git status   # verify NO .env.local or secrets are staged!
git commit -m "feat: add Setova Social Growth OS (x-growth-mcp + local X OAuth 2.0 overlay)"
git push -u origin setova-social-hub

# 3. Sync clean main with upstream/main before cutting any upstream PR branch
git checkout main
git fetch upstream
git reset --hard upstream/main

# 4. Cut a tiny, clean, single-purpose PR branch (example: .dockerignore fix)
git checkout -b fix/dockerignore-env-files
# Edit ONLY .dockerignore to add .env / .env.local / .env.*.local
git add .dockerignore
git commit -m "fix(docker): exclude local .env files from Docker build context"
git push -u origin fix/dockerignore-env-files
```

> **Note when switching back to keep local Docker running:** Switch back to `setova-social-hub` (`git checkout setova-social-hub`) before running any future `docker compose -f docker-compose.local.yaml ...` commands!

---

## 4. Cleanest High-Leverage Ways to Contribute to the Postiz Ecosystem

1. **Help unblock `#2525` (X OAuth 2.0):** Post your real-world test confirmation on [issue #2525](https://github.com/gitroomhq/postiz-app/issues/2525) (2 X channels connected on a Dec 6, 2026 Pay-Per-Use app + media upload + public API scheduling verified).
2. **Submit 1–2 small, original upstream PRs (after completing the contribution form + CLA):**
   - `fix(docker): exclude .env files from .dockerignore` (3 lines, immediate security win for self-hosters)
   - `fix(media): allow extensionless/signed image URLs in /public/v1/upload-from-url` (fixes ChatGPT/CDN URL uploads natively in Postiz)
3. **Showcase / Open-Source `x-growth-mcp` separately:** Extract `x-growth-mcp/` into a clean standalone repo (e.g., `sam-shariat/postiz-x-growth-mcp`) that talks to **unmodified** Postiz via `/public/v1` — zero merge conflicts with Postiz releases, and you can share it in Postiz Discord/Discussions as an open-source companion MCP!
4. **Switching back to official Postiz image later:** As soon as `#2525` merges and ships in `ghcr.io/gitroomhq/postiz-app:latest`, remove `Dockerfile.x-oauth2` and point `postiz:` in `docker-compose.local.yaml` back to `image: ghcr.io/gitroomhq/postiz-app:latest`.

---

## 5. Planned First Two Upstream PRs (Start Here Once Contribution Form + CLA Are Approved)

> **Important:** Remember Postiz's `CONTRIBUTING.md` policy — all upstream PRs must be personally authored/owned by Sam (not AI-generated dumps), cleanly branched from `upstream/main`, and limited to one focused fix per PR.

### PR #1 — Fix `#2553`: Connect return page hides backend 400 message (`"Could not add provider"` shown twice)
- **Upstream issue:** `https://github.com/gitroomhq/postiz-app/issues/2553`
- **Branch name:** `fix/connect-return-400-message` (cut from clean `upstream/main`)
- **File:** `apps/frontend/src/components/launches/continue.integration.tsx`
- **Root cause:** When `POST /integrations/social-connect/:provider` returns `400`, the effect calls `await data.json()` to check for `"Invalid connection type"`. When the message is anything else (e.g., expired/used OAuth state), the fallback error branch reads `data.json()` a **second** time on the already-consumed `Response` stream, which rejects → caught to `{}` → UI displays `"Could not add provider"` twice instead of the real backend error.
- **Fix:** Parse the `400` response body once (or read from `data.clone()`) and reuse the parsed error object in the generic error branch.
- **Repro / Verify:** Open `/integrations/social/x/?code=x&state=invalid-state` (or `/integrations/social/tiktok-business/?code=x&state=invalid`) and verify the exact backend message renders under the heading instead of duplicate `"Could not add provider"`.

### PR #2 — Fix `/public/v1/upload-from-url` rejecting extensionless/signed & uppercase image URLs
- **Upstream status (verified 2026-12-08):** No open issue or PR exists yet.
- **Branch name:** `fix/upload-from-url-extensionless` (cut from clean `upstream/main`)
- **Files:**
  - `libraries/nestjs-libraries/src/dtos/media/upload.dto.ts` — remove redundant `@Validate(ValidUrlExtension)` from `UploadDto.url` (keep `@IsSafeWebhookUrl`!).
  - `libraries/helpers/src/utils/valid.url.path.ts` — keep `ValidUrlExtension` for `MediaDto` (already-stored upload paths), and make extension matching case-insensitive (`text.split('?')[0].toLowerCase().endsWith(...)`) so uppercase `.PNG`/`.JPG` don't falsely fail either.
- **Why it is safe:** `MediaService.uploadFromUrl` → `uploadStreamToStorage` (`libraries/nestjs-libraries/src/upload/custom.upload.validation.ts`) **already** enforces SSRF protection (`IsSafeWebhookUrl` + `getSsrfSafeDispatcher`), sniffs real magic bytes via `fileTypeStream`, checks `UPLOAD_ALLOWED_MIME`, enforces file size caps, and stores the uploaded file using `detected.ext`.
- **Repro / Verify:**
  - `POST /public/v1/upload-from-url` with an extensionless public image URL (e.g. `https://avatars.githubusercontent.com/u/1?v=4` or an Unsplash URL) succeeds and returns `{ id, path }` ending in `.png`/`.jpg`.
  - Non-media URL (e.g. an HTML page) still returns `400 Unsupported file type.` via `fileTypeStream`.
  - Internal/private IP URL still returns `400` via `IsSafeWebhookUrl` / SSRF dispatcher.

---

## 6. Prioritized Follow-Up Backlog (After First 2 Merges)

| Priority | Issue / Idea | Type | Why It's High-Value |
|---|---|---|---|
| 1 | `.dockerignore` excludes `.env`, `.env.local`, `.env.*.local` | Quick Security Fix | 3-line fix preventing local `.env` secrets from being baked into Docker builds |
| 2 | [`#2532`](https://github.com/gitroomhq/postiz-app/issues/2532) Duplicated post drops scheduled time | Quick Bug Fix | Clean, well-scoped UX fix with zero architecture debate |
| 3 | [`#2527`](https://github.com/gitroomhq/postiz-app/issues/2527) Allow MCP agents to upload media directly | Feature | Unblocks every ChatGPT/Claude/Cursor user posting media via Postiz MCP |
| 4 | [`#2512`](https://github.com/gitroomhq/postiz-app/issues/2512) Public API: read full thread, edit in place & reschedule | Feature | Major DX win for all Public API / MCP automations |
| 5 | [`#2387`](https://github.com/gitroomhq/postiz-app/issues/2387) Image alt text saved in DB but never sent by X/LinkedIn/Threads/etc. | Bug Fix | High-visibility accessibility & SEO fix across providers (incl. `x.provider.ts`) |
| 6 | [`#1191`](https://github.com/gitroomhq/postiz-app/issues/1191) Post lifecycle webhooks (`create`/`update`/`publish`/`fail`) | Feature | Most-requested automation hook for bots, n8n, and analytics pipelines |
| 7 | [`#2504`](https://github.com/gitroomhq/postiz-app/issues/2504) Channel profile pictures re-saved on every refresh without cleanup | Bug Fix | Fixes gradual disk leak on self-hosted instances |

