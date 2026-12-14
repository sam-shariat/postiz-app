# 24/7 Google Cloud VM Deployment Guide (`postiz-app` + `x-growth-mcp`)

> **Target Spec:** GCP Compute Engine `e2-standard-2` (2 vCPU, **8 GB RAM**, 40 GB `pd-standard` disk, Ubuntu 24.04 LTS) in `us-central1-a`  
> **Estimated Cost:** ~\$52/mo (100% covered for 90 days by GCP's \$300 free trial credits)  
> **Public Ports Needed:** **ZERO** inbound HTTP/HTTPS ports — Cloudflare Tunnel (`cloudflared`) handles `postiz.ai-cdn.xyz` and `xgrowth.ai-cdn.xyz` outbound-only!

---

## 1. Install & Authenticate `gcloud` on Your Mac (One-Time, 2 Minutes)

Run these commands in your Mac terminal:

```bash
# Install Google Cloud CLI
brew install --cask google-cloud-sdk

# Reload shell PATH (zsh)
source "$(brew --prefix)/share/google-cloud-sdk/path.zsh.inc"

# Log in via browser (opens your Google account with the $300 credits)
gcloud auth login

# List your GCP projects and pick the one linked to your $300 billing account
gcloud projects list
gcloud config set project YOUR_PROJECT_ID
```

*(If you don't have a project yet, create one in the GCP Console → Billing → ensure your \$300 trial billing account is linked, and enable **Compute Engine API**.)*

---

## 2. Provision the VM (Can Be Run by Your Coding Agent Once Logged In)

```bash
gcloud services enable compute.googleapis.com

gcloud compute instances create setova-social-hub \
  --zone=us-central1-a \
  --machine-type=e2-standard-2 \
  --image-family=ubuntu-2404-lts-amd64 \
  --image-project=ubuntu-os-cloud \
  --boot-disk-size=40GB \
  --boot-disk-type=pd-standard \
  --tags=setova-social-hub
```

*(No `http-server` or `https-server` firewall tags needed — Cloudflare Tunnel connects outbound over QUIC/HTTPS!)*

---

## 3. Install Docker & Boot the Full Stack on the VM

SSH into the VM (`gcloud compute ssh setova-social-hub --zone=us-central1-a`):

```bash
# Install Docker Engine + Docker Compose plugin
curl -fsSL https://get.docker.com | sh
sudo usermod -aG docker "$USER"
newgrp docker

# Clone your fork (use your branch with the Social Growth OS + X OAuth 2.0 overlay)
git clone -b setova-social-hub https://github.com/sam-shariat/postiz-app.git ~/postiz-app
```

From your Mac, securely copy `.env.local` (never commit `.env.local` to git!):

```bash
gcloud compute scp /Users/sam/Code/postiz-app/.env.local \
  setova-social-hub:~/postiz-app/.env.local \
  --zone=us-central1-a
```

*(Optional — migrate your existing Mac SQLite `/data/growth.db` & Postiz Postgres data so you keep all existing accounts, CRM contacts, campaigns, and Postiz OAuth tokens!)*

```bash
# On Mac (while local Docker is briefly running):
docker cp postiz-local-xgrowth-mcp:/data/growth.db /tmp/growth.db
docker exec postiz-local-postgres pg_dump -U postiz-user postiz-db-local > /tmp/postiz-db.sql

gcloud compute scp /tmp/growth.db /tmp/postiz-db.sql \
  setova-social-hub:/tmp/ --zone=us-central1-a
rm -f /tmp/growth.db /tmp/postiz-db.sql
```

---

## 4. Cut Over Cloudflare Tunnel Cleanly (Zero Downtime / Zero Duplicate Replicas)

1. **Stop local Docker on your Mac FIRST** so only ONE `cloudflared` connects to your Cloudflare Tunnel token:
   ```bash
   cd /Users/sam/Code/postiz-app && docker compose -f docker-compose.local.yaml --profile tunnel down
   ```
2. **Start the full stack on the GCP VM:**
   ```bash
   cd ~/postiz-app
   docker compose -f docker-compose.local.yaml --env-file .env.local --profile tunnel up -d --build
   ```
3. **If you migrated backups**, restore them once Postgres + `x-growth-mcp` are up:
   ```bash
   docker cp /tmp/growth.db postiz-local-xgrowth-mcp:/data/growth.db
   docker restart postiz-local-xgrowth-mcp
   cat /tmp/postiz-db.sql | docker exec -i postiz-local-postgres psql -U postiz-user -d postiz-db-local
   docker restart postiz-local-app
   rm -f /tmp/growth.db /tmp/postiz-db.sql
   ```
4. **Verify live HTTPS cutover:**
   ```bash
   curl -sI https://postiz.ai-cdn.xyz | head -n 5
   curl -s https://xgrowth.ai-cdn.xyz/health
   ```
   - `https://postiz.ai-cdn.xyz` → `HTTP/2 307` → `/auth`
   - `https://xgrowth.ai-cdn.xyz/health` → `{"ok":true,"server":"x-growth-mcp","version":"2.0.0","tools":28}`

---

## 5. Before Your 90-Day \$300 GCP Trial Ends
- Set a billing budget alert at **\$250** in GCP Billing → Budgets & Alerts so you are never surprised.
- Before Day 90, either downsize to `e2-medium` (4 GB RAM, ~\$25/mo) or migrate the exact same `~/postiz-app` folder + `.env.local` + DB dump to a **Hetzner CAX21** (8 GB ARM, ~€6.50/mo) in 5 minutes.
