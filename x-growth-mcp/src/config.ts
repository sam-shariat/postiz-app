import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const DEFAULT_REPLY_LIST_HANDLES = [
  'davidtsocy',
  '0xDesigner',
  'PreStocks',
  'xStocksFi',
  'patfscott',
  'kamino',
  'TheDeFinvestor',
  'solflare',
  'BullTheoryio',
  'jessepollak',
] as const;

export const DEFAULT_OWN_HANDLES = ['setova_xyz', 'SamyWalters'] as const;

export const DEFAULT_DAILY_SLOTS = [
  '16:30 Big Post (Pre-US Open)',
  '19:30 Light (US Midday)',
  '22:30 Builder/Proof (US Afternoon)',
  '13:00 Light (Next EU/Asia Open)',
] as const;

export const APIFY_X_ACTOR_ID =
  (process.env.APIFY_X_ACTOR_ID ?? '').trim() || 'xquik~x-tweet-scraper';

export const GEMINI_MODEL = process.env.X_GROWTH_GEMINI_MODEL || 'gemini-3.5-flash-lite';

export const MIN_ORIGINAL_TWEET_CHARS = 25;
export const DEFAULT_RADAR_LOOKBACK_MINUTES = 25;

export interface RuntimeEnv {
  apifyToken: string;
  geminiApiKey: string;
  telegramBotToken: string;
  fallbackTelegramBotToken: string | null;
  telegramBotName: string | null;
  telegramChatId: string;
  replyHandles: string[];
  ownHandles: string[];
  dailySlots: string[];
  minRelevanceScore: number;
}

function parseDotEnvFile(filePath: string): Record<string, string> {
  if (!fs.existsSync(filePath)) return {};
  const out: Record<string, string> = {};
  const raw = fs.readFileSync(filePath, 'utf8');
  for (const line of raw.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const match = trimmed.match(/^([A-Z0-9_]+)\s*=\s*(.*)$/);
    if (!match) continue;
    const key = match[1]!;
    let value = match[2]!.trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    out[key] = value;
  }
  return out;
}

export function loadLocalDotEnvIfNeeded(): void {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.resolve(here, '../.env'),
    path.resolve(here, '../../../.env'),
  ];
  for (const filePath of candidates) {
    const parsed = parseDotEnvFile(filePath);
    for (const [key, value] of Object.entries(parsed)) {
      if (process.env[key] === undefined || process.env[key] === '') {
        process.env[key] = value;
      }
    }
  }
}

function parseCsvHandles(raw: string | undefined, fallback: readonly string[]): string[] {
  if (!raw?.trim()) return [...fallback];
  const parsed = raw
    .split(',')
    .map((h) => h.trim().replace(/^@/, ''))
    .filter(Boolean);
  return parsed.length > 0 ? parsed : [...fallback];
}

function parseCsvList(raw: string | undefined, fallback: readonly string[]): string[] {
  if (!raw?.trim()) return [...fallback];
  const parsed = raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  return parsed.length > 0 ? parsed : [...fallback];
}

export function getReplyHandles(): string[] {
  return parseCsvHandles(process.env.X_MONITOR_HANDLES, DEFAULT_REPLY_LIST_HANDLES);
}

export function getOwnHandles(): string[] {
  return parseCsvHandles(process.env.X_OWN_HANDLES, DEFAULT_OWN_HANDLES);
}

export function getDailySlots(): string[] {
  return parseCsvList(process.env.X_DAILY_SLOTS, DEFAULT_DAILY_SLOTS);
}

export function getMinRelevanceScore(): number {
  const n = Number(process.env.X_MONITOR_MIN_RELEVANCE);
  return Number.isFinite(n) && n >= 1 && n <= 10 ? Math.round(n) : 7;
}

export function requireRuntimeEnv(options?: { requireTelegram?: boolean }): RuntimeEnv {
  loadLocalDotEnvIfNeeded();
  const apifyToken = process.env.APIFY_TOKEN?.trim() ?? '';
  const geminiApiKey = process.env.GEMINI_API_KEY?.trim() ?? '';

  const autopostToken = process.env.AUTOPOST_TELEGRAM_BOT_TOKEN?.trim() || '';
  const customToken = process.env.X_GROWTH_TELEGRAM_BOT_TOKEN?.trim() || '';
  const defaultBotToken = process.env.TELEGRAM_BOT_TOKEN?.trim() || '';

  const telegramBotToken = autopostToken || customToken || defaultBotToken;
  const fallbackTelegramBotToken =
    defaultBotToken && defaultBotToken !== telegramBotToken ? defaultBotToken : null;

  const telegramBotName = process.env.AUTOPOST_TELEGRAM_BOT_NAME?.trim() || null;

  const telegramChatId =
    process.env.AUTOPOST_TELEGRAM_CHAT_ID?.trim() ||
    process.env.X_GROWTH_TELEGRAM_CHAT_ID?.trim() ||
    process.env.PIMLICO_ALERT_TELEGRAM_CHAT_ID?.trim() ||
    '';

  const missing: string[] = [];
  if (!apifyToken) missing.push('APIFY_TOKEN');
  if (!geminiApiKey) missing.push('GEMINI_API_KEY');
  if (options?.requireTelegram !== false) {
    if (!telegramBotToken) missing.push('AUTOPOST_TELEGRAM_BOT_TOKEN or TELEGRAM_BOT_TOKEN');
    if (!telegramChatId) missing.push('PIMLICO_ALERT_TELEGRAM_CHAT_ID');
  }
  if (missing.length > 0) {
    throw new Error(`Missing required env var(s): ${missing.join(', ')}`);
  }

  return {
    apifyToken,
    geminiApiKey,
    telegramBotToken,
    fallbackTelegramBotToken,
    telegramBotName,
    telegramChatId,
    replyHandles: getReplyHandles(),
    ownHandles: getOwnHandles(),
    dailySlots: getDailySlots(),
    minRelevanceScore: getMinRelevanceScore(),
  };
}
