export interface PostizIntegration {
  id: string;
  name: string;
  identifier: string;
  picture?: string | null;
  disabled?: boolean;
  profile?: string | null;
}

export interface PostizMediaAsset {
  id: string;
  name: string;
  path: string;
  organizationId?: string;
  raw?: unknown;
}

export interface PostizCreatePostInput {
  integrationId: string;
  content: string;
  type: 'draft' | 'schedule' | 'now';
  dateIso: string;
  media?: Array<{ id: string; path: string; alt?: string }>;
  threadFollowUps?: string[];
  whoCanReply?: 'everyone' | 'following' | 'mentionedUsers' | 'subscribers' | 'verified';
}

export interface PostizPostResult {
  postId: string;
  raw: unknown;
}

export interface PostizClientConfig {
  baseUrl: string;
  apiKey: string;
  fetchImpl?: typeof fetch;
}

/**
 * Clean REST client for Postiz's built-in `/public/v1` API.
 * Keeps Postiz 100% unmodified so upstream updates apply with zero merge conflicts.
 */
export class PostizClient {
  private readonly apiBase: string;
  private readonly apiKey: string;
  private readonly fetchImpl: typeof fetch;

  constructor(config: PostizClientConfig) {
    const trimmed = config.baseUrl.replace(/\/+$/, '');
    this.apiBase = trimmed.endsWith('/public/v1')
      ? trimmed
      : trimmed.endsWith('/api')
        ? `${trimmed}/public/v1`
        : `${trimmed}/api/public/v1`;
    this.apiKey = config.apiKey.trim();
    this.fetchImpl = config.fetchImpl ?? fetch;
  }

  static fromEnv(fetchImpl?: typeof fetch): PostizClient | null {
    const apiKey = process.env.POSTIZ_API_KEY?.trim() ?? '';
    const baseUrl =
      process.env.POSTIZ_API_URL?.trim() ||
      process.env.POSTIZ_PUBLIC_URL?.trim() ||
      'http://localhost:4007';
    if (!apiKey) return null;
    return new PostizClient({ baseUrl, apiKey, fetchImpl });
  }

  private async request<T>(method: string, route: string, body?: unknown): Promise<T> {
    if (!this.apiKey) {
      throw new Error('POSTIZ_API_KEY is not configured.');
    }
    const url = `${this.apiBase}${route}`;
    const res = await this.fetchImpl(url, {
      method,
      headers: {
        Authorization: this.apiKey,
        'Content-Type': 'application/json',
      },
      signal: AbortSignal.timeout(20_000),
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });

    const text = await res.text().catch(() => '');
    if (!res.ok) {
      throw new Error(`Postiz API ${method} ${route} failed (${res.status}): ${text.slice(0, 300)}`);
    }
    if (!text.trim()) return {} as T;
    return JSON.parse(text) as T;
  }

  async isConnected(): Promise<boolean> {
    const res = await this.request<{ connected?: boolean }>('GET', '/is-connected');
    return Boolean(res.connected);
  }

  async listIntegrations(): Promise<PostizIntegration[]> {
    const res = await this.request<PostizIntegration[]>('GET', '/integrations');
    return Array.isArray(res) ? res : [];
  }

  async findNextSlot(integrationId: string): Promise<string | null> {
    const res = await this.request<{ date?: string }>('GET', `/find-slot/${encodeURIComponent(integrationId)}`);
    return res.date ?? null;
  }

  /**
   * Uploads an image or video to Postiz from a public URL.
   * Tries `POST /public/v1/upload-from-url` when the URL ends in a Postiz-accepted extension,
   * and transparently falls back to downloading + multipart `POST /public/v1/upload` for
   * signed/extensionless URLs (e.g. ChatGPT file URLs, CDNs, Unsplash).
   */
  async uploadMediaFromUrl(
    url: string,
    options?: { adjust?: boolean; filename?: string },
  ): Promise<PostizMediaAsset> {
    const cleanUrl = url.trim();
    if (!/^https?:\/\//i.test(cleanUrl)) {
      throw new Error('Media URL must start with http:// or https://');
    }
    assertSafePublicMediaUrl(cleanUrl);

    const hasAcceptedExtension = /\.(?:png|jpe?g|gif|webp|mp4)(?:[?#].*)?$/i.test(cleanUrl);
    if (hasAcceptedExtension) {
      try {
        const raw = await this.request<Record<string, unknown>>('POST', '/upload-from-url', {
          url: cleanUrl,
          ...(options?.adjust !== undefined ? { adjust: options.adjust } : {}),
        });
        const id = String(raw.id ?? '').trim();
        const mediaPath = String(raw.path ?? '').trim();
        if (id && mediaPath) {
          return {
            id,
            name: String(raw.name ?? cleanUrl.split('/').pop()?.split('?')[0] ?? 'media'),
            path: mediaPath,
            organizationId: raw.organizationId ? String(raw.organizationId) : undefined,
            raw,
          };
        }
      } catch {
        // Fall through to fetch + multipart /upload fallback (handles strict CDN/redirect/extension quirks)
      }
    }

    // Download bytes and upload via multipart /upload with inferred valid extension
    const dlRes = await this.fetchImpl(cleanUrl, {
      method: 'GET',
      redirect: 'follow',
      signal: AbortSignal.timeout(45_000),
    });
    if (!dlRes.ok) {
      throw new Error(`Failed to fetch media URL (${dlRes.status}): ${cleanUrl.slice(0, 120)}`);
    }
    const arrayBuf = await dlRes.arrayBuffer();
    const buffer = Buffer.from(arrayBuf);
    if (buffer.length === 0) {
      throw new Error('Downloaded media URL returned 0 bytes.');
    }
    if (buffer.length > 25 * 1024 * 1024) {
      throw new Error(`Media file is too large (${Math.round(buffer.length / 1048576)}MB; max 25MB).`);
    }

    const headerMime = (dlRes.headers.get('content-type') ?? '').split(';')[0]?.trim().toLowerCase() ?? '';
    const sniffed = sniffMediaType(buffer, headerMime);
    if (!sniffed) {
      throw new Error(
        `Unsupported media format (${headerMime || 'unknown'}). Postiz accepts PNG, JPG, JPEG, GIF, WebP, or MP4.`,
      );
    }

    const baseName = (options?.filename?.trim() || 'upload').replace(/\.[^.]+$/, '');
    const filename = `${baseName}.${sniffed.ext}`;
    return this.uploadMediaFromBuffer({
      buffer,
      filename,
      mimeType: sniffed.mime,
      adjust: options?.adjust,
    });
  }

  /**
   * Uploads a raw image or video buffer to Postiz via multipart `POST /public/v1/upload`.
   */
  async uploadMediaFromBuffer(input: {
    buffer: Buffer;
    filename: string;
    mimeType?: string;
    adjust?: boolean;
  }): Promise<PostizMediaAsset> {
    if (!this.apiKey) {
      throw new Error('POSTIZ_API_KEY is not configured.');
    }
    const filename = input.filename.trim() || 'upload.png';
    const mimeType = input.mimeType?.trim() || inferMimeType(filename);
    const form = new FormData();
    form.append('file', new Blob([new Uint8Array(input.buffer)], { type: mimeType }), filename);
    if (input.adjust) {
      form.append('adjust', 'true');
    }

    const res = await this.fetchImpl(`${this.apiBase}/upload`, {
      method: 'POST',
      headers: {
        Authorization: this.apiKey,
      },
      signal: AbortSignal.timeout(60_000),
      body: form,
    });

    const text = await res.text().catch(() => '');
    if (!res.ok) {
      throw new Error(`Postiz API POST /upload failed (${res.status}): ${text.slice(0, 300)}`);
    }
    const raw = (text.trim() ? JSON.parse(text) : {}) as Record<string, unknown>;
    const id = String(raw.id ?? '').trim();
    const mediaPath = String(raw.path ?? '').trim();
    if (!id || !mediaPath) {
      throw new Error(`Postiz upload returned incomplete media payload: ${text.slice(0, 200)}`);
    }
    return {
      id,
      name: String(raw.name ?? filename),
      path: mediaPath,
      organizationId: raw.organizationId ? String(raw.organizationId) : undefined,
      raw,
    };
  }

  async createXPost(input: PostizCreatePostInput): Promise<PostizPostResult> {
    const mediaItems = (input.media ?? []).map((m) => ({
      id: m.id,
      path: m.path,
      ...(m.alt ? { alt: m.alt } : {}),
    }));
    const values: Array<{ content: string; image: Array<{ id: string; path: string; alt?: string }> }> = [
      { content: input.content, image: mediaItems },
      ...(input.threadFollowUps ?? []).map((reply) => ({ content: reply, image: [] })),
    ];

    const payload = {
      type: input.type,
      date: input.dateIso,
      shortLink: false,
      tags: [],
      posts: [
        {
          integration: { id: input.integrationId },
          value: values,
          settings: {
            __type: 'x',
            who_can_reply_post: input.whoCanReply ?? 'everyone',
          },
        },
      ],
    };

    const raw = await this.request<Array<{ postId?: string; id?: string }> | { postId?: string; id?: string }>(
      'POST',
      '/posts',
      payload,
    );
    const first = Array.isArray(raw) ? raw[0] : raw;
    const postId = String(first?.postId ?? first?.id ?? '');
    return { postId, raw };
  }

  async listPosts(params?: { startDate?: string; endDate?: string }): Promise<unknown> {
    const qs = new URLSearchParams();
    if (params?.startDate) qs.set('startDate', params.startDate);
    if (params?.endDate) qs.set('endDate', params.endDate);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return this.request<unknown>('GET', `/posts${suffix}`);
  }

  async deletePost(postId: string): Promise<unknown> {
    return this.request<unknown>('DELETE', `/posts/${encodeURIComponent(postId)}`);
  }

  async getIntegrationAnalytics(integrationId: string, days = 30): Promise<unknown> {
    return this.request<unknown>(
      'GET',
      `/analytics/${encodeURIComponent(integrationId)}?date=${Math.max(1, Math.round(days))}`,
    );
  }

  async getPostAnalytics(postId: string, days = 30): Promise<unknown> {
    return this.request<unknown>(
      'GET',
      `/analytics/post/${encodeURIComponent(postId)}?date=${Math.max(1, Math.round(days))}`,
    );
  }
}

export function inferMimeType(filename: string): string {
  const lower = filename.toLowerCase();
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.gif')) return 'image/gif';
  if (lower.endsWith('.mp4')) return 'video/mp4';
  if (lower.endsWith('.mov')) return 'video/quicktime';
  return 'application/octet-stream';
}

export function sniffMediaType(
  buffer: Buffer,
  headerMime = '',
): { mime: string; ext: string } | null {
  // Magic-byte sniffing (most reliable for extensionless CDN/ChatGPT URLs)
  if (buffer.length >= 8 && buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) {
    return { mime: 'image/png', ext: 'png' };
  }
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return { mime: 'image/jpeg', ext: 'jpg' };
  }
  if (buffer.length >= 6 && buffer.subarray(0, 4).toString('ascii') === 'GIF8') {
    return { mime: 'image/gif', ext: 'gif' };
  }
  if (
    buffer.length >= 12 &&
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return { mime: 'image/webp', ext: 'webp' };
  }
  if (buffer.length >= 12 && buffer.subarray(4, 8).toString('ascii') === 'ftyp') {
    return { mime: 'video/mp4', ext: 'mp4' };
  }

  // Fallback to Content-Type header if valid Postiz format
  if (headerMime === 'image/png') return { mime: 'image/png', ext: 'png' };
  if (headerMime === 'image/jpeg' || headerMime === 'image/jpg') return { mime: 'image/jpeg', ext: 'jpg' };
  if (headerMime === 'image/webp') return { mime: 'image/webp', ext: 'webp' };
  if (headerMime === 'image/gif') return { mime: 'image/gif', ext: 'gif' };
  if (headerMime === 'video/mp4') return { mime: 'video/mp4', ext: 'mp4' };
  return null;
}

function assertSafePublicMediaUrl(rawUrl: string): void {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error('Invalid media URL.');
  }
  const host = parsed.hostname.toLowerCase();
  if (
    host === 'localhost' ||
    host === '0.0.0.0' ||
    host === '::1' ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    /^127\./.test(host) ||
    /^10\./.test(host) ||
    /^192\.168\./.test(host) ||
    /^169\.254\./.test(host) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(host)
  ) {
    throw new Error('Blocked private or loopback media URL.');
  }
}
