import crypto from 'node:crypto';
import { Pool } from 'pg';
import { cleanXHandle } from '../apify.js';
import type { AccountPostType, GrowthStore } from './db.js';
import { embedTextsWithVertex, resolveVertexConfig, type VertexConfig } from './vertex.js';

export type VectorSourceKind = 'account_post' | 'preference_skip' | 'preference_edit';

export interface SemanticVectorUpsertInput {
  id: string;
  workspaceId?: string;
  sourceKind: VectorSourceKind;
  sourceId: string;
  accountHandle: string;
  postType?: string | null;
  postedAt?: string | null;
  phoenixScore?: number;
  textPreview: string;
  textHash: string;
  embedding: number[];
}

export interface SemanticVectorSearchHit {
  id: string;
  sourceKind: VectorSourceKind;
  sourceId: string;
  accountHandle: string;
  postType: string | null;
  postedAt: string | null;
  phoenixScore: number;
  textPreview: string;
  cosineSimilarity: number;
  combinedRank: number;
}

export interface VectorStoreStatus {
  configured: boolean;
  connected: boolean;
  totalVectors: number;
  byKind: Record<string, number>;
  lastError: string | null;
}

export interface VectorSyncResult {
  syncedPosts: number;
  syncedSkips: number;
  skippedAlreadyIndexed: number;
  totalVectors: number;
}

export function hashVectorText(text: string): string {
  return crypto.createHash('sha256').update(text.trim()).digest('hex').slice(0, 24);
}

export function formatPgVectorLiteral(values: number[]): string {
  return `[${values.map((v) => (Number.isFinite(v) ? Number(v.toFixed(6)) : 0)).join(',')}]`;
}

export function resolveVectorDatabaseUrl(): string {
  return (
    process.env.X_GROWTH_VECTOR_DATABASE_URL ||
    process.env.X_GROWTH_DATABASE_URL ||
    ''
  ).trim();
}

export class PgVectorStore {
  private readonly pool: Pool;
  private initialized = false;
  private initPromise: Promise<void> | null = null;

  constructor(private readonly connectionString: string) {
    this.pool = new Pool({
      connectionString,
      max: 6,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 5_000,
    });
  }

  async ensureSchema(): Promise<void> {
    if (this.initialized) return;
    if (this.initPromise) return this.initPromise;

    this.initPromise = (async () => {
      await this.pool.query(`CREATE EXTENSION IF NOT EXISTS vector;`);
      await this.pool.query(`
        CREATE TABLE IF NOT EXISTS semantic_vectors (
          id TEXT PRIMARY KEY,
          workspace_id TEXT NOT NULL DEFAULT 'default',
          source_kind TEXT NOT NULL,
          source_id TEXT NOT NULL,
          account_handle TEXT NOT NULL,
          post_type TEXT,
          posted_at TIMESTAMPTZ,
          phoenix_score DOUBLE PRECISION NOT NULL DEFAULT 0,
          text_preview TEXT NOT NULL,
          text_hash TEXT NOT NULL,
          embedding vector(768) NOT NULL,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          UNIQUE (workspace_id, source_kind, source_id)
        );
      `);
      await this.pool.query(`
        CREATE INDEX IF NOT EXISTS idx_semantic_vectors_hnsw
        ON semantic_vectors USING hnsw (embedding vector_cosine_ops);
      `);
      await this.pool.query(`
        CREATE INDEX IF NOT EXISTS idx_semantic_vectors_lookup
        ON semantic_vectors (workspace_id, source_kind, account_handle);
      `);
      this.initialized = true;
    })().finally(() => {
      this.initPromise = null;
    });

    return this.initPromise;
  }

  async getExistingHashes(
    sourceKind: VectorSourceKind,
    workspaceId = 'default',
  ): Promise<Map<string, string>> {
    await this.ensureSchema();
    const res = await this.pool.query<{ source_id: string; text_hash: string }>(
      `SELECT source_id, text_hash FROM semantic_vectors WHERE workspace_id = $1 AND source_kind = $2`,
      [workspaceId, sourceKind],
    );
    const map = new Map<string, string>();
    for (const r of res.rows) {
      map.set(r.source_id, r.text_hash);
    }
    return map;
  }

  async upsertVectors(items: SemanticVectorUpsertInput[]): Promise<number> {
    if (items.length === 0) return 0;
    await this.ensureSchema();
    let count = 0;
    for (const item of items) {
      const vecLit = formatPgVectorLiteral(item.embedding);
      await this.pool.query(
        `INSERT INTO semantic_vectors (
           id, workspace_id, source_kind, source_id, account_handle, post_type,
           posted_at, phoenix_score, text_preview, text_hash, embedding, updated_at
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::vector, NOW())
         ON CONFLICT (workspace_id, source_kind, source_id)
         DO UPDATE SET
           account_handle = EXCLUDED.account_handle,
           post_type = EXCLUDED.post_type,
           posted_at = EXCLUDED.posted_at,
           phoenix_score = EXCLUDED.phoenix_score,
           text_preview = EXCLUDED.text_preview,
           text_hash = EXCLUDED.text_hash,
           embedding = EXCLUDED.embedding,
           updated_at = NOW()`,
        [
          item.id,
          item.workspaceId ?? 'default',
          item.sourceKind,
          item.sourceId,
          cleanXHandle(item.accountHandle),
          item.postType ?? null,
          item.postedAt ?? null,
          item.phoenixScore ?? 0,
          item.textPreview,
          item.textHash,
          vecLit,
        ],
      );
      count += 1;
    }
    return count;
  }

  async searchSimilar(params: {
    queryEmbedding: number[];
    sourceKind: VectorSourceKind;
    accountHandle?: string;
    postType?: AccountPostType | 'any';
    minPostedAtIso?: string;
    limit?: number;
    workspaceId?: string;
  }): Promise<SemanticVectorSearchHit[]> {
    await this.ensureSchema();
    const vecLit = formatPgVectorLiteral(params.queryEmbedding);
    const where: string[] = ['workspace_id = $2', 'source_kind = $3'];
    const args: Array<string | number> = [vecLit, params.workspaceId ?? 'default', params.sourceKind];
    let idx = 4;

    if (params.accountHandle) {
      where.push(`LOWER(account_handle) = LOWER($${idx})`);
      args.push(cleanXHandle(params.accountHandle));
      idx += 1;
    }
    if (params.postType && params.postType !== 'any') {
      where.push(`post_type = $${idx}`);
      args.push(params.postType);
      idx += 1;
    }
    if (params.minPostedAtIso) {
      where.push(`posted_at >= $${idx}::timestamptz`);
      args.push(params.minPostedAtIso);
      idx += 1;
    }

    const limit = Math.min(50, Math.max(1, params.limit ?? 6));
    args.push(limit);

    const sql = `
      SELECT id, source_kind, source_id, account_handle, post_type, posted_at,
             phoenix_score, text_preview,
             GREATEST(0, 1 - (embedding <=> $1::vector)) AS cosine_similarity
      FROM semantic_vectors
      WHERE ${where.join(' AND ')}
      ORDER BY embedding <=> $1::vector ASC
      LIMIT $${idx}
    `;

    const res = await this.pool.query<{
      id: string;
      source_kind: string;
      source_id: string;
      account_handle: string;
      post_type: string | null;
      posted_at: Date | string | null;
      phoenix_score: number;
      text_preview: string;
      cosine_similarity: number;
    }>(sql, args);

    const maxPhoenix = Math.max(1, ...res.rows.map((r) => Number(r.phoenix_score) || 0));
    return res.rows
      .map((r) => {
        const sim = Math.round((Number(r.cosine_similarity) || 0) * 1000) / 1000;
        const phoenix = Number(r.phoenix_score) || 0;
        const combinedRank = Math.round((sim * 0.72 + (phoenix / maxPhoenix) * 0.28) * 1000) / 1000;
        const postedIso =
          r.posted_at instanceof Date
            ? r.posted_at.toISOString()
            : r.posted_at
              ? String(r.posted_at)
              : null;
        return {
          id: r.id,
          sourceKind: r.source_kind as VectorSourceKind,
          sourceId: r.source_id,
          accountHandle: r.account_handle,
          postType: r.post_type,
          postedAt: postedIso,
          phoenixScore: phoenix,
          textPreview: r.text_preview,
          cosineSimilarity: sim,
          combinedRank,
        };
      })
      .sort((a, b) => b.combinedRank - a.combinedRank);
  }

  async getStatus(workspaceId = 'default'): Promise<VectorStoreStatus> {
    try {
      await this.ensureSchema();
      const res = await this.pool.query<{ source_kind: string; cnt: string }>(
        `SELECT source_kind, COUNT(*)::text AS cnt
         FROM semantic_vectors
         WHERE workspace_id = $1
         GROUP BY source_kind`,
        [workspaceId],
      );
      const byKind: Record<string, number> = {};
      let totalVectors = 0;
      for (const r of res.rows) {
        const n = Number(r.cnt) || 0;
        byKind[r.source_kind] = n;
        totalVectors += n;
      }
      return {
        configured: Boolean(this.connectionString),
        connected: true,
        totalVectors,
        byKind,
        lastError: null,
      };
    } catch (err) {
      return {
        configured: Boolean(this.connectionString),
        connected: false,
        totalVectors: 0,
        byKind: {},
        lastError: err instanceof Error ? err.message : String(err),
      };
    }
  }

  async close(): Promise<void> {
    await this.pool.end();
  }
}

/**
 * Incrementally syncs all stored `account_posts` and `preference_events` (`skip` + `edit`)
 * from SQLite into Postgres `pgvector` using Vertex AI `768d` embeddings (`text-embedding-005`).
 * Skips rows whose `text_hash` already matches what's stored in `pgvector`.
 */
export async function syncWorkspaceVectorsFromSqlite(params: {
  store: GrowthStore;
  vectorStore: PgVectorStore;
  vertexConfig?: VertexConfig;
  workspaceId?: string;
  embedFn?: typeof embedTextsWithVertex;
}): Promise<VectorSyncResult> {
  const cfg = params.vertexConfig ?? resolveVertexConfig();
  if (!cfg.enabled) {
    throw new Error('Vertex AI credentials are not configured for vector embedding.');
  }
  const embedFn = params.embedFn ?? embedTextsWithVertex;
  const workspaceId = params.workspaceId ?? 'default';

  const existingPostHashes = await params.vectorStore.getExistingHashes('account_post', workspaceId);
  const allPosts = params.store.listAccountPosts({ workspaceId, limit: 500 });
  const postsToEmbed = allPosts.filter((p) => {
    const h = hashVectorText(p.cleanText);
    return existingPostHashes.get(p.id) !== h;
  });

  const existingSkipHashes = await params.vectorStore.getExistingHashes('preference_skip', workspaceId);
  const allSkips = params.store.listPreferenceEvents({ workspaceId, eventType: 'skip', limit: 200 });
  const skipsToEmbed = allSkips.filter((s) => {
    const text = `${s.skipReasonCode ?? ''} ${s.skipNote ?? ''} ${s.targetPostText ?? ''}`.trim();
    if (text.length < 10) return false;
    return existingSkipHashes.get(s.id) !== hashVectorText(text);
  });

  let syncedPosts = 0;
  if (postsToEmbed.length > 0) {
    const vecs = await embedFn(
      postsToEmbed.map((p) => p.cleanText),
      { config: cfg, taskType: 'RETRIEVAL_DOCUMENT', dimensionality: 768 },
    );
    await params.vectorStore.upsertVectors(
      postsToEmbed.map((p, idx) => ({
        id: `vec_post_${p.id}`,
        workspaceId,
        sourceKind: 'account_post' as const,
        sourceId: p.id,
        accountHandle: p.accountHandle,
        postType: p.postType,
        postedAt: p.postedAt,
        phoenixScore: p.phoenixScore,
        textPreview: p.cleanText,
        textHash: hashVectorText(p.cleanText),
        embedding: vecs[idx]!,
      })),
    );
    syncedPosts = postsToEmbed.length;
  }

  let syncedSkips = 0;
  if (skipsToEmbed.length > 0) {
    const skipTexts = skipsToEmbed.map((s) =>
      `${s.skipReasonCode ?? ''}: ${s.skipNote ?? ''} — ${s.targetPostText ?? ''}`.trim(),
    );
    const vecs = await embedFn(skipTexts, {
      config: cfg,
      taskType: 'RETRIEVAL_DOCUMENT',
      dimensionality: 768,
    });
    await params.vectorStore.upsertVectors(
      skipsToEmbed.map((s, idx) => ({
        id: `vec_skip_${s.id}`,
        workspaceId,
        sourceKind: 'preference_skip' as const,
        sourceId: s.id,
        accountHandle: s.accountHandle,
        postType: s.skipReasonCode ?? 'other',
        postedAt: s.createdAt,
        phoenixScore: 0,
        textPreview: skipTexts[idx]!.slice(0, 320),
        textHash: hashVectorText(
          `${s.skipReasonCode ?? ''} ${s.skipNote ?? ''} ${s.targetPostText ?? ''}`.trim(),
        ),
        embedding: vecs[idx]!,
      })),
    );
    syncedSkips = skipsToEmbed.length;
  }

  const st = await params.vectorStore.getStatus(workspaceId);
  return {
    syncedPosts,
    syncedSkips,
    skippedAlreadyIndexed: allPosts.length - syncedPosts + (allSkips.length - syncedSkips),
    totalVectors: st.totalVectors,
  };
}
