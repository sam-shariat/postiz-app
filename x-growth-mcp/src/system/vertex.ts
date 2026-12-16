import crypto from 'node:crypto';
import fs from 'node:fs';

export interface VertexServiceAccountCreds {
  client_email: string;
  private_key: string;
  project_id?: string;
  token_uri?: string;
}

export interface VertexConfig {
  enabled: boolean;
  projectId: string;
  location: string;
  embeddingModel: string;
  draftModel: string;
  fastModel: string;
  credentialsPath: string | null;
  credentials: VertexServiceAccountCreds | null;
}

interface CachedToken {
  accessToken: string;
  expiresAtMs: number;
  clientEmail: string;
}

let cachedToken: CachedToken | null = null;
let pendingTokenPromise: Promise<string> | null = null;

function base64UrlEncode(input: Buffer | string): string {
  const buf = typeof input === 'string' ? Buffer.from(input, 'utf8') : input;
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function loadServiceAccountFromEnv(): {
  path: string | null;
  creds: VertexServiceAccountCreds | null;
} {
  const inlineJson = process.env.GCP_SERVICE_ACCOUNT_JSON?.trim();
  if (inlineJson) {
    try {
      const parsed = JSON.parse(inlineJson) as Partial<VertexServiceAccountCreds>;
      if (parsed.client_email && parsed.private_key) {
        return { path: null, creds: parsed as VertexServiceAccountCreds };
      }
    } catch {
      // ignore invalid inline json
    }
  }

  const candidatePaths = [
    process.env.GOOGLE_APPLICATION_CREDENTIALS?.trim(),
    '/secrets/gcp-vertex-sa.json',
  ].filter((p): p is string => Boolean(p));

  for (const p of candidatePaths) {
    try {
      if (!fs.existsSync(p)) continue;
      const raw = fs.readFileSync(p, 'utf8');
      const parsed = JSON.parse(raw) as Partial<VertexServiceAccountCreds>;
      if (parsed.client_email && parsed.private_key) {
        return { path: p, creds: parsed as VertexServiceAccountCreds };
      }
    } catch {
      // skip unreadable candidate
    }
  }

  return { path: null, creds: null };
}

export function resolveVertexConfig(): VertexConfig {
  const { path, creds } = loadServiceAccountFromEnv();
  const projectId = (
    process.env.VERTEX_PROJECT_ID ||
    process.env.GOOGLE_CLOUD_PROJECT ||
    creds?.project_id ||
    ''
  ).trim();
  const location = (process.env.VERTEX_LOCATION || 'us-central1').trim();
  const embeddingModel = (process.env.VERTEX_EMBEDDING_MODEL || 'text-embedding-005').trim();
  const draftModel = (process.env.VERTEX_DRAFT_MODEL || 'gemini-3.1-pro-preview').trim();
  const fastModel = (process.env.VERTEX_FAST_MODEL || 'gemini-3-flash-preview').trim();

  return {
    enabled: Boolean(projectId && creds),
    projectId,
    location,
    embeddingModel,
    draftModel,
    fastModel,
    credentialsPath: path,
    credentials: creds,
  };
}

export async function getVertexAccessToken(
  creds: VertexServiceAccountCreds,
  fetchImpl: typeof fetch = fetch,
): Promise<string> {
  const nowSec = Math.floor(Date.now() / 1_000);
  if (
    cachedToken &&
    cachedToken.clientEmail === creds.client_email &&
    cachedToken.expiresAtMs - Date.now() > 120_000
  ) {
    return cachedToken.accessToken;
  }

  if (pendingTokenPromise) {
    return pendingTokenPromise;
  }

  pendingTokenPromise = (async () => {
    const tokenUri = creds.token_uri || 'https://oauth2.googleapis.com/token';
    const header = base64UrlEncode(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
    const claims = base64UrlEncode(
      JSON.stringify({
        iss: creds.client_email,
        scope: 'https://www.googleapis.com/auth/cloud-platform',
        aud: tokenUri,
        iat: nowSec,
        exp: nowSec + 3600,
      }),
    );
    const signingInput = `${header}.${claims}`;
    const signer = crypto.createSign('RSA-SHA256');
    signer.update(signingInput);
    signer.end();
    const signature = base64UrlEncode(signer.sign(creds.private_key));
    const assertion = `${signingInput}.${signature}`;

    const res = await fetchImpl(tokenUri, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      signal: AbortSignal.timeout(15_000),
      body: new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        assertion,
      }).toString(),
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`Vertex OAuth token exchange failed (${res.status}): ${errText.slice(0, 260)}`);
    }
    const json = (await res.json()) as { access_token?: string; expires_in?: number };
    if (!json.access_token) {
      throw new Error('Vertex OAuth response missing access_token.');
    }
    cachedToken = {
      accessToken: json.access_token,
      expiresAtMs: Date.now() + (Number(json.expires_in) || 3500) * 1_000,
      clientEmail: creds.client_email,
    };
    return json.access_token;
  })().finally(() => {
    pendingTokenPromise = null;
  });

  return pendingTokenPromise;
}

export function resetVertexTokenCache(): void {
  cachedToken = null;
  pendingTokenPromise = null;
}

/**
 * Generates normalized 768-dimensional vectors using GCP Vertex AI Embeddings (`text-embedding-005`).
 */
export async function embedTextsWithVertex(
  texts: string[],
  options?: {
    config?: VertexConfig;
    taskType?: 'RETRIEVAL_DOCUMENT' | 'RETRIEVAL_QUERY' | 'SEMANTIC_SIMILARITY';
    dimensionality?: number;
    fetchImpl?: typeof fetch;
  },
): Promise<number[][]> {
  const cfg = options?.config ?? resolveVertexConfig();
  if (!cfg.enabled || !cfg.credentials) {
    throw new Error('Vertex AI is not configured (missing projectId or service account credentials).');
  }
  if (texts.length === 0) return [];

  const fetchFn = options?.fetchImpl ?? fetch;
  const token = await getVertexAccessToken(cfg.credentials, fetchFn);
  const dimensionality = options?.dimensionality ?? 768;
  const taskType = options?.taskType ?? 'RETRIEVAL_DOCUMENT';
  const endpoint = `https://${cfg.location}-aiplatform.googleapis.com/v1/projects/${encodeURIComponent(cfg.projectId)}/locations/${encodeURIComponent(cfg.location)}/publishers/google/models/${encodeURIComponent(cfg.embeddingModel)}:predict`;

  const allVectors: number[][] = [];
  const batchSize = 40;
  for (let i = 0; i < texts.length; i += batchSize) {
    const slice = texts.slice(i, i + batchSize);
    const res = await fetchFn(endpoint, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      signal: AbortSignal.timeout(30_000),
      body: JSON.stringify({
        instances: slice.map((content) => ({
          content: content.slice(0, 2000),
          task_type: taskType,
        })),
        parameters: {
          outputDimensionality: dimensionality,
          autoTruncate: true,
        },
      }),
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`Vertex embed failed (${res.status}): ${errText.slice(0, 300)}`);
    }
    const payload = (await res.json()) as {
      predictions?: Array<{ embeddings?: { values?: number[] } }>;
    };
    const preds = payload.predictions ?? [];
    if (preds.length !== slice.length) {
      throw new Error(`Vertex embed count mismatch: expected ${slice.length}, got ${preds.length}`);
    }
    for (const p of preds) {
      const vals = p.embeddings?.values;
      if (!Array.isArray(vals) || vals.length === 0) {
        throw new Error('Vertex embed returned empty embedding vector.');
      }
      allVectors.push(vals);
    }
  }
  return allVectors;
}

/**
 * Calls Vertex AI Gemini (`gemini-2.5-pro` / `gemini-2.5-flash`) with JSON output mode,
 * billing against your GCP project credits with automatic model fallback.
 */
export async function callVertexGeminiJson<T>(params: {
  prompt: string;
  config?: VertexConfig;
  model?: string;
  temperature?: number;
  fetchImpl?: typeof fetch;
}): Promise<T> {
  const cfg = params.config ?? resolveVertexConfig();
  if (!cfg.enabled || !cfg.credentials) {
    throw new Error('Vertex AI is not configured.');
  }
  const fetchFn = params.fetchImpl ?? fetch;
  const token = await getVertexAccessToken(cfg.credentials, fetchFn);
  const modelsToTry = Array.from(
    new Set([params.model || cfg.draftModel, cfg.fastModel, 'gemini-3-flash-preview'].filter(Boolean)),
  );

  let lastError = 'Unknown Vertex Gemini error';
  for (const model of modelsToTry) {
    // Gemini 3.x models on Vertex AI serve on the `global` endpoint (`aiplatform.googleapis.com`),
    // while embeddings (`text-embedding-005`) stay on regional `cfg.location` (`us-central1`).
    const modelLocation = /^gemini-3/i.test(model)
      ? (process.env.VERTEX_LLM_LOCATION || 'global').trim()
      : cfg.location;
    const apiHost =
      modelLocation === 'global'
        ? 'aiplatform.googleapis.com'
        : `${modelLocation}-aiplatform.googleapis.com`;
    const endpoint = `https://${apiHost}/v1/projects/${encodeURIComponent(cfg.projectId)}/locations/${encodeURIComponent(modelLocation)}/publishers/google/models/${encodeURIComponent(model)}:generateContent`;
    let res: Response;
    try {
      res = await fetchFn(endpoint, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        signal: AbortSignal.timeout(60_000),
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ text: params.prompt }] }],
          generationConfig: {
            temperature: params.temperature ?? 0.7,
            responseMimeType: 'application/json',
          },
        }),
      });
    } catch (err) {
      lastError = `Vertex ${model} network error: ${err instanceof Error ? err.message : String(err)}`;
      continue;
    }

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      lastError = `Vertex ${model} failed (${res.status}): ${errText.slice(0, 300)}`;
      if (res.status === 404 || res.status === 429 || res.status >= 500) {
        continue;
      }
      throw new Error(lastError);
    }

    const data = (await res.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string; thought?: boolean }> } }>;
    };
    const parts = data.candidates?.[0]?.content?.parts ?? [];
    const nonThoughtText = [...parts].reverse().find((p) => !p.thought && typeof p.text === 'string' && p.text.trim())?.text?.trim();
    const rawText = nonThoughtText ?? parts.find((p) => typeof p.text === 'string' && p.text.trim())?.text?.trim();
    if (!rawText) {
      lastError = `Vertex ${model} returned empty content.`;
      continue;
    }
    const cleaned = rawText.replace(/^```json\s*/i, '').replace(/```$/i, '').trim();
    return JSON.parse(cleaned) as T;
  }

  throw new Error(lastError);
}
