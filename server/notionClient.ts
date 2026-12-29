/**
 * Official Notion REST API client (server-side only).
 * Keeps NOTION_TOKEN strictly on the backend and handles pagination,
 * rate-limit retries (HTTP 429), strict UUID validation, and safe error mapping.
 */

const NOTION_API_BASE = 'https://api.notion.com/v1';
const DEFAULT_API_VERSION = '2022-06-28';
const UUID_REGEX = /^[0-9a-f]{8}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{12}$/i;

export class NotionApiError extends Error {
  status: number;
  code: string;
  hint: string;

  constructor(status: number, code: string, message: string, hint: string) {
    super(message);
    this.name = 'NotionApiError';
    this.status = status;
    this.code = code;
    this.hint = hint;
  }
}

export function getNotionToken(): string {
  return (process.env.NOTION_TOKEN || '').trim();
}

export function getNotionApiVersion(): string {
  return (process.env.NOTION_API_VERSION || DEFAULT_API_VERSION).trim() || DEFAULT_API_VERSION;
}

export function getDomainPropertyHint(): string | null {
  const hint = (process.env.NOTION_DOMAIN_PROPERTY || '').trim();
  return hint || null;
}

export function isValidNotionId(id: string): boolean {
  return typeof id === 'string' && UUID_REGEX.test(id.trim());
}

export function normalizeNotionId(id: string): string {
  const clean = id.replace(/-/g, '').toLowerCase();
  if (clean.length !== 32) return id;
  return `${clean.slice(0, 8)}-${clean.slice(8, 12)}-${clean.slice(12, 16)}-${clean.slice(16, 20)}-${clean.slice(20)}`;
}

export function mapNotionError(status: number, code: string, message: string): NotionApiError {
  if (code === 'unauthorized' || status === 401) {
    return new NotionApiError(
      401,
      'unauthorized',
      'Jeton Notion invalide ou révoqué.',
      'Vérifiez la variable secrète NOTION_TOKEN dans les paramètres de l’environnement (Secrets) puis relancez le serveur.'
    );
  }
  if (code === 'restricted_resource' || code === 'object_not_found' || status === 403 || status === 404) {
    return new NotionApiError(
      status,
      code || 'not_found',
      status === 404
        ? 'Élément introuvable ou non partagé avec votre intégration Notion.'
        : 'Accès refusé par les permissions de votre intégration Notion.',
      'Ouvrez la page ou la base dans Notion → menu ••• → Connexions → ajoutez votre intégration Knowledge Universe.'
    );
  }
  if (code === 'rate_limited' || status === 429) {
    return new NotionApiError(
      429,
      'rate_limited',
      'Limite de requêtes de l’API Notion atteinte temporairement.',
      'Patientez quelques secondes avant de relancer une synchronisation.'
    );
  }
  if (code === 'validation_error' || status === 400) {
    return new NotionApiError(
      400,
      'validation_error',
      message || 'Paramètres invalides rejetés par l’API Notion.',
      'Vérifiez le format des propriétés, des relations ou du contenu envoyé.'
    );
  }
  return new NotionApiError(
    status || 500,
    code || 'notion_api_error',
    message || 'Erreur lors de la communication avec l’API officielle Notion.',
    'Réessayez dans un instant ou vérifiez l’état de votre connexion Notion.'
  );
}

interface CacheEntry<T> {
  expiresAt: number;
  value: T;
}

const memoryCache = new Map<string, CacheEntry<unknown>>();

export function getCached<T>(key: string): T | null {
  const entry = memoryCache.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    memoryCache.delete(key);
    return null;
  }
  return entry.value as T;
}

export function setCached<T>(key: string, value: T, ttlMs: number): void {
  memoryCache.set(key, { value, expiresAt: Date.now() + ttlMs });
}

export function clearNotionCache(): void {
  memoryCache.clear();
}

export async function notionFetch<T = Record<string, unknown>>(
  endpointPath: string,
  options: {
    method?: 'GET' | 'POST' | 'PATCH' | 'DELETE';
    body?: unknown;
    retries?: number;
  } = {}
): Promise<T> {
  const token = getNotionToken();
  if (!token) {
    throw new NotionApiError(
      503,
      'not_configured',
      'Aucune clé API Notion (NOTION_TOKEN) n’est configurée sur le serveur.',
      'Ajoutez NOTION_TOKEN dans le panneau Secrets de votre environnement, puis rechargez la connexion.'
    );
  }

  const safePath = endpointPath.startsWith('/') ? endpointPath : `/${endpointPath}`;
  const url = `${NOTION_API_BASE}${safePath}`;
  const method = options.method || 'GET';
  const maxRetries = options.retries ?? 3;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const response = await fetch(url, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        'Notion-Version': getNotionApiVersion(),
        'Content-Type': 'application/json',
      },
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    });

    if (response.status === 429 && attempt < maxRetries) {
      const retryHeader = Number(response.headers.get('retry-after'));
      const waitMs = Number.isFinite(retryHeader) && retryHeader > 0
        ? Math.min(retryHeader * 1000, 6000)
        : 700 * (attempt + 1);
      await new Promise((resolve) => setTimeout(resolve, waitMs));
      continue;
    }

    const rawText = await response.text();
    let payload: Record<string, unknown> = {};
    try {
      payload = rawText ? (JSON.parse(rawText) as Record<string, unknown>) : {};
    } catch {
      payload = {};
    }

    if (!response.ok) {
      const code = typeof payload.code === 'string' ? payload.code : 'notion_api_error';
      const msg = typeof payload.message === 'string' ? payload.message : `HTTP ${response.status}`;
      throw mapNotionError(response.status, code, msg);
    }

    return payload as T;
  }

  throw mapNotionError(429, 'rate_limited', 'Limite de requêtes Notion dépassée.');
}

export function isSafeHttpUrl(url: string | null | undefined): boolean {
  if (!url || typeof url !== 'string') return false;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}
