import crypto from 'node:crypto';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { loadLocalDotEnvIfNeeded } from '../config.js';
import {
  buildDashboardStatePayload,
  buildSessionCookieHeader,
  handleDashboardApiRequest,
  isDashboardRequestAuthorized,
} from '../system/dashboard-api.js';
import { renderDashboardAppHtml, renderDashboardLoginHtml } from '../system/dashboard-ui.js';
import {
  parseGitHubWebhookPayload,
  processGitHubPush,
  resolveGitHubWebhookSecret,
  verifyGitHubWebhookSignature,
} from '../system/github.js';
import {
  startGrowthSchedulerWithRedis,
  type GrowthSchedulerHandle,
} from '../system/scheduler.js';
import { resolveVertexConfig } from '../system/vertex.js';
import { handleXToolsApiRequest } from '../system/x-tools-api.js';
import {
  createDefaultDeps,
  createXGrowthMcpServer,
  MCP_SERVER_NAME,
  MCP_SERVER_VERSION,
  type XGrowthMcpDeps,
} from './server.js';

// 25MB cap allows base64-encoded images & short videos in x_postiz_upload_media
const MAX_BODY_BYTES = 25 * 1024 * 1024;

export interface HttpMcpOptions {
  apiKey?: string;
  allowUnauthenticated?: boolean;
  deps?: Partial<XGrowthMcpDeps>;
}

function constantTimeEquals(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function readRawBody(req: http.IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on('data', (chunk: Buffer) => {
      total += chunk.length;
      if (total > MAX_BODY_BYTES) {
        reject(new Error('PAYLOAD_TOO_LARGE'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

async function readJsonBody(req: http.IncomingMessage): Promise<unknown> {
  const buf = await readRawBody(req);
  const raw = buf.toString('utf8').trim();
  if (!raw) return undefined;
  try {
    return JSON.parse(raw);
  } catch {
    throw new Error('INVALID_JSON');
  }
}

function sendJson(res: http.ServerResponse, status: number, payload: unknown): void {
  if (res.headersSent) return;
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(payload));
}

function normalizeAcceptHeader(req: http.IncomingMessage): void {
  const value = 'application/json, text/event-stream';
  req.headers.accept = value;
  const idx = req.rawHeaders.findIndex((h) => h.toLowerCase() === 'accept');
  if (idx !== -1) {
    req.rawHeaders[idx + 1] = value;
  } else {
    req.rawHeaders.push('Accept', value);
  }
}

function parseMcpRoute(urlPath: string): { matched: boolean; pathToken: string } {
  if (urlPath === '/mcp' || urlPath === '/mcp/') {
    return { matched: true, pathToken: '' };
  }
  const match = urlPath.match(/^\/mcp\/([^/]+)\/?$/);
  if (match?.[1]) {
    try {
      return { matched: true, pathToken: decodeURIComponent(match[1]).trim() };
    } catch {
      return { matched: true, pathToken: match[1].trim() };
    }
  }
  return { matched: false, pathToken: '' };
}

/**
 * Stateless Streamable HTTP MCP server (`POST /mcp`, `POST /mcp/:apiKey`, `GET /health`).
 * Supports Bearer header auth (`POST /mcp`) AND URL-embedded secret token (`POST /mcp/:apiKey`)
 * so ChatGPT / Claude.ai Custom Connectors ("No authentication") work securely out of the box.
 */
export function createXGrowthHttpServer(options?: HttpMcpOptions): http.Server {
  const sharedDeps = { ...createDefaultDeps(), ...options?.deps };
  const configuredApiKey =
    options?.apiKey !== undefined
      ? options.apiKey.trim()
      : (process.env.X_GROWTH_MCP_API_KEY?.trim() ?? '');
  const allowUnauth =
    options?.allowUnauthenticated ?? process.env.X_GROWTH_MCP_ALLOW_UNAUTH === '1';

  return http.createServer(async (req, res) => {
    const rawUrl = req.url ?? '/';
    const parsedUrl = new URL(rawUrl, 'http://localhost');
    const urlPath = parsedUrl.pathname || '/';
    const method = (req.method ?? 'GET').toUpperCase();

    // CORS headers so browser-based MCP inspectors / clients work cleanly
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, Accept, Mcp-Session-Id');

    if (method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    if (urlPath === '/health' && method === 'GET') {
      const vCfg = resolveVertexConfig();
      sendJson(res, 200, {
        ok: true,
        server: MCP_SERVER_NAME,
        version: MCP_SERVER_VERSION,
        transport: 'streamable-http-stateless',
        authRequired: !allowUnauth,
        tools: 42,
        vertexEnabled: vCfg.enabled,
        vertexDraftModel: vCfg.enabled ? vCfg.draftModel : null,
        vectorDbConfigured: Boolean(sharedDeps.vectorStore),
      });
      return;
    }

    if ((urlPath === '/webhooks/github' || urlPath === '/webhooks/github/') && method === 'POST') {
      const store = sharedDeps.store;
      if (!store) {
        sendJson(res, 503, { ok: false, error: 'Store unavailable.' });
        return;
      }
      let rawBuf: Buffer;
      try {
        rawBuf = await readRawBody(req);
      } catch {
        sendJson(res, 413, { ok: false, error: 'Webhook payload too large.' });
        return;
      }
      const secret = resolveGitHubWebhookSecret(store);
      if (secret) {
        const sig = String(req.headers['x-hub-signature-256'] ?? '');
        if (!verifyGitHubWebhookSignature(rawBuf, sig, secret)) {
          sendJson(res, 401, { ok: false, error: 'Invalid X-Hub-Signature-256 signature.' });
          return;
        }
      }
      const eventType = String(req.headers['x-github-event'] ?? '').toLowerCase();
      if (eventType === 'ping') {
        sendJson(res, 200, { ok: true, pong: true });
        return;
      }
      let payload: Record<string, unknown>;
      try {
        payload = JSON.parse(rawBuf.toString('utf8')) as Record<string, unknown>;
      } catch {
        sendJson(res, 400, { ok: false, error: 'Invalid webhook JSON.' });
        return;
      }
      const summary = parseGitHubWebhookPayload(eventType, payload);
      if (!summary) {
        sendJson(res, 200, { ok: true, ignored: true, reason: `Unsupported or empty event (${eventType})` });
        return;
      }
      const connectedRepo = store.getGitHubRepoByFullName(summary.repoFullName);
      if (!connectedRepo || !connectedRepo.enabled) {
        sendJson(res, 200, { ok: true, ignored: true, reason: `Repo ${summary.repoFullName} is not connected or is disabled.` });
        return;
      }
      if (!summary.isRelease && connectedRepo.branch && summary.branch !== connectedRepo.branch) {
        sendJson(res, 200, { ok: true, ignored: true, reason: `Branch ${summary.branch} does not match tracked branch ${connectedRepo.branch}.` });
        return;
      }
      try {
        const result = await processGitHubPush({
          store,
          repo: connectedRepo,
          push: summary,
          getPostizClient: sharedDeps.getPostizClient,
          getTelegramBot: sharedDeps.getTelegramBot,
          getGeminiApiKey: sharedDeps.getGeminiApiKey,
          geminiJson: sharedDeps.geminiJson,
        });
        sendJson(res, 200, {
          ok: true,
          eventId: result.event.id,
          isMajor: result.event.isMajor,
          generated: result.generated,
          telegramSent: result.telegramSent,
          postizDraftId: result.postizDraftId,
        });
      } catch (err) {
        sendJson(res, 500, { ok: false, error: err instanceof Error ? err.message : String(err) });
      }
      return;
    }

    if (urlPath.startsWith('/api/v1/x/')) {
      if (!sharedDeps.store || !sharedDeps.provider) {
        sendJson(res, 503, { ok: false, error: 'X tools store or provider unavailable.' });
        return;
      }
      await handleXToolsApiRequest(req, res, urlPath, method, {
        store: sharedDeps.store,
        provider: sharedDeps.provider,
        apiKey: configuredApiKey,
        allowUnauthenticated: allowUnauth,
      });
      return;
    }

    if (urlPath.startsWith('/api/dashboard')) {
      await handleDashboardApiRequest({
        req,
        res,
        parsedUrl,
        method,
        deps: sharedDeps,
        configuredApiKey,
        allowUnauth,
        readBody: () => readJsonBody(req),
      });
      return;
    }

    if ((urlPath === '/dashboard' || urlPath === '/dashboard/' || urlPath === '/') && method === 'GET') {
      const auth = isDashboardRequestAuthorized(req, parsedUrl, configuredApiKey, allowUnauth);
      if (!auth.authorized) {
        const accept = String(req.headers.accept ?? '');
        if (accept.includes('text/html')) {
          res.writeHead(200, {
            'Content-Type': 'text/html; charset=utf-8',
            'Cache-Control': 'no-store',
          });
          res.end(renderDashboardLoginHtml());
          return;
        }
        sendJson(res, 401, { error: 'Unauthorized: pass Bearer token, session cookie, or ?key=<X_GROWTH_MCP_API_KEY>.' });
        return;
      }
      const headers: Record<string, string> = {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
      };
      if (auth.viaQueryKey && configuredApiKey) {
        headers['Set-Cookie'] = buildSessionCookieHeader(req, configuredApiKey);
      }
      const initialState = sharedDeps.store ? buildDashboardStatePayload(sharedDeps) : null;
      res.writeHead(200, headers);
      res.end(renderDashboardAppHtml(initialState));
      return;
    }

    const route = parseMcpRoute(urlPath);
    if (!route.matched) {
      sendJson(res, 404, { error: 'Not found. Use POST /mcp, POST /mcp/<apiKey>, or GET /health.' });
      return;
    }

    if (method !== 'POST' && method !== 'DELETE') {
      res.setHeader('Allow', 'POST, DELETE, OPTIONS');
      sendJson(res, 405, {
        jsonrpc: '2.0',
        error: { code: -32000, message: 'Method not allowed. Stateless MCP accepts POST /mcp.' },
        id: null,
      });
      return;
    }

    // Fail-closed authentication via Bearer header OR /mcp/<apiKey> path token
    if (!allowUnauth) {
      if (!configuredApiKey) {
        sendJson(res, 503, {
          error: 'Server misconfigured: set X_GROWTH_MCP_API_KEY (or X_GROWTH_MCP_ALLOW_UNAUTH=1 for local dev).',
        });
        return;
      }
      const authHeader = req.headers.authorization ?? '';
      const match = authHeader.match(/^Bearer\s+(.+)$/i);
      const bearerToken = match?.[1]?.trim() ?? '';
      const token = bearerToken || route.pathToken;
      if (!token || !constantTimeEquals(token, configuredApiKey)) {
        sendJson(res, 401, { error: 'Unauthorized: valid Bearer token or /mcp/<apiKey> path token required.' });
        return;
      }
    }

    if (method === 'DELETE') {
      res.writeHead(204);
      res.end();
      return;
    }

    normalizeAcceptHeader(req);

    let body: unknown;
    try {
      body = await readJsonBody(req);
    } catch (err) {
      const code = err instanceof Error ? err.message : '';
      if (code === 'PAYLOAD_TOO_LARGE') {
        sendJson(res, 413, { error: 'Request payload too large (max 25MB).' });
        return;
      }
      sendJson(res, 400, {
        jsonrpc: '2.0',
        error: { code: -32700, message: 'Parse error: invalid JSON body.' },
        id: null,
      });
      return;
    }

    const mcpServer = createXGrowthMcpServer(sharedDeps);
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });

    res.on('close', () => {
      void transport.close();
      void mcpServer.close();
    });

    try {
      await mcpServer.connect(transport);
      await transport.handleRequest(req, res, body);
    } catch (err) {
      console.error(`[${MCP_SERVER_NAME}] HTTP request error:`, err);
      sendJson(res, 500, {
        jsonrpc: '2.0',
        error: { code: -32603, message: 'Internal MCP server error.' },
        id: null,
      });
    }
  });
}

const isDirectRun =
  process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];

if (isDirectRun) {
  loadLocalDotEnvIfNeeded();
  const deps = createDefaultDeps();
  let activeScheduler: GrowthSchedulerHandle | null = null;
  deps.getScheduler = () => activeScheduler;
  const port = Number(process.env.PORT ?? process.env.X_GROWTH_MCP_PORT ?? 3099) || 3099;
  const host = process.env.X_GROWTH_MCP_HOST?.trim() || '0.0.0.0';
  const server = createXGrowthHttpServer({ deps });
  server.listen(port, host, () => {
    console.error(`[${MCP_SERVER_NAME}] v${MCP_SERVER_VERSION} listening on http://${host}:${port}/mcp`);
    console.error(`[${MCP_SERVER_NAME}] dashboard available at http://${host}:${port}/dashboard`);
    if (process.env.TELEGRAM_BOT_POLLING === '1') {
      const bot = deps.getTelegramBot?.();
      if (bot) {
        bot.startPolling();
      } else {
        console.error('[x-growth-telegram] TELEGRAM_BOT_POLLING=1 set, but bot token or chatId is missing.');
      }
    }
    if (process.env.X_GROWTH_AUTO_SCHEDULER === '1' && deps.store && deps.provider) {
      const inboundMin = Number(process.env.INBOUND_SCAN_INTERVAL_MINUTES ?? 15);
      const outboundHrs = Number(process.env.OUTBOUND_DISCOVER_INTERVAL_HOURS ?? 2);
      void startGrowthSchedulerWithRedis(
        {
          store: deps.store,
          provider: deps.provider,
          vectorStore: deps.vectorStore,
          getPostizClient: deps.getPostizClient,
          getTelegramBot: deps.getTelegramBot ?? (() => null),
          getGeminiApiKey: deps.getGeminiApiKey ?? (() => ''),
        },
        {
          inboundIntervalMinutes: Number.isFinite(inboundMin) ? inboundMin : 15,
          outboundIntervalHours: Number.isFinite(outboundHrs) ? outboundHrs : 2,
          redisUrl: process.env.REDIS_URL?.trim() || undefined,
          weeklyDigestCron: process.env.WEEKLY_TUNING_CRON?.trim() || '0 9 * * 0',
        },
      )
        .then((handle) => {
          activeScheduler = handle;
        })
        .catch((err) => {
          console.error('[x-growth-scheduler] startup error:', err instanceof Error ? err.message : String(err));
        });
    }
  });
}
