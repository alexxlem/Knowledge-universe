import type {
  ConnectionStatus,
  NotionBlockItem,
  PageDetailResponse,
  UniverseDatabase,
  UniverseNode,
  WorkspaceSnapshot,
} from '../types/universe.ts';

export class ClientApiError extends Error {
  status: number;
  code?: string;
  hint?: string;

  constructor(status: number, message: string, code?: string, hint?: string) {
    super(message);
    this.name = 'ClientApiError';
    this.status = status;
    this.code = code;
    this.hint = hint;
  }
}

let csrfToken: string | null = null;

export function setCsrfToken(token: string | null): void {
  csrfToken = token;
}

async function apiRequest<T>(url: string, init?: RequestInit): Promise<T> {
  const headers = new Headers(init?.headers);
  headers.set('Content-Type', 'application/json');
  if (csrfToken && ['POST', 'PUT', 'PATCH', 'DELETE'].includes((init?.method || 'GET').toUpperCase())) {
    headers.set('X-CSRF-Token', csrfToken);
  }
  const response = await fetch(url, {
    credentials: 'same-origin',
    ...init,
    headers,
  });

  const text = await response.text();
  let data: Record<string, unknown> = {};
  try {
    data = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    data = {};
  }

  if (!response.ok) {
    if (response.status === 401) {
      window.dispatchEvent(new Event('ku:unauthorized'));
    }
    const message = typeof data.error === 'string' ? data.error : `Erreur HTTP ${response.status}`;
    const code = typeof data.code === 'string' ? data.code : undefined;
    const hint = typeof data.hint === 'string' ? data.hint : undefined;
    throw new ClientApiError(response.status, message, code, hint);
  }

  return data as T;
}

export function fetchConnectionStatus(): Promise<ConnectionStatus> {
  return apiRequest<ConnectionStatus>('/api/notion/status');
}

export function fetchWorkspaceSnapshot(options: { refresh?: boolean; scanMentions?: boolean } = {}): Promise<WorkspaceSnapshot> {
  const params = new URLSearchParams();
  if (options.refresh) params.set('refresh', 'true');
  if (options.scanMentions) params.set('scanMentions', 'true');
  const query = params.toString();
  return apiRequest<WorkspaceSnapshot>(`/api/notion/workspace${query ? `?${query}` : ''}`);
}

export function fetchPageDetail(pageId: string): Promise<PageDetailResponse> {
  return apiRequest<PageDetailResponse>(`/api/notion/pages/${encodeURIComponent(pageId)}`);
}

export function fetchDatabaseDetail(databaseId: string): Promise<{
  database: UniverseDatabase;
  rows: UniverseNode[];
  hasMore: boolean;
  truncated?: boolean;
}> {
  return apiRequest(`/api/notion/databases/${encodeURIComponent(databaseId)}`);
}

export function searchNotion(
  query: string,
  limit?: number
): Promise<{ results: UniverseNode[]; hasMore?: boolean; truncated?: boolean }> {
  const params = new URLSearchParams({ q: query });
  if (limit !== undefined) params.set('limit', String(limit));
  return apiRequest(`/api/notion/search?${params.toString()}`);
}

export function createNotionPage(payload: {
  parentType: 'database_id' | 'page_id';
  parentId: string;
  title: string;
  content?: string;
  domainPropertyName?: string;
  domainValue?: string;
  tagsPropertyName?: string;
  tags?: string[];
}): Promise<{ id: string; url?: string; verified?: boolean; detail?: PageDetailResponse }> {
  return apiRequest('/api/notion/pages', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function updateNotionPage(
  pageId: string,
  payload: {
    title?: string;
    propertyUpdates?: Array<{ name: string; type: string; value: unknown }>;
  }
): Promise<PageDetailResponse> {
  return apiRequest<PageDetailResponse>(`/api/notion/pages/${encodeURIComponent(pageId)}`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
}

export function archiveNotionPage(pageId: string): Promise<{ archived: boolean; verified?: boolean; id: string }> {
  return apiRequest(`/api/notion/pages/${encodeURIComponent(pageId)}?confirm=true`, {
    method: 'DELETE',
    body: JSON.stringify({ confirm: true }),
  });
}

export function appendNotionBlock(
  pageId: string,
  payload: { type: string; text: string; checked?: boolean; language?: string }
): Promise<PageDetailResponse> {
  return apiRequest<PageDetailResponse>(`/api/notion/pages/${encodeURIComponent(pageId)}/blocks`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function updateNotionBlock(
  blockId: string,
  payload: { type: string; text: string; checked?: boolean; language?: string }
): Promise<{ updated: boolean; verified?: boolean; id: string; block?: NotionBlockItem }> {
  return apiRequest(`/api/notion/blocks/${encodeURIComponent(blockId)}`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
}

export function deleteNotionBlock(blockId: string): Promise<{ deleted: boolean; verified?: boolean; id: string }> {
  return apiRequest(`/api/notion/blocks/${encodeURIComponent(blockId)}?confirm=true`, {
    method: 'DELETE',
    body: JSON.stringify({ confirm: true }),
  });
}
