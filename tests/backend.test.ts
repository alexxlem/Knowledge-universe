import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import {
  clearNotionCache,
  isSafeHttpUrl,
  isValidNotionId,
  normalizeNotionId,
  notionFetch,
} from '../server/notionClient.ts';
import {
  buildNotionBlockPayload,
  buildPropertyUpdatePayload,
  isAllowedAppendBlockType,
  isEditableBlockType,
  searchNotionLivePaginated,
} from '../server/workspaceService.ts';
import { createApp } from '../server.ts';

const ORIGINAL_FETCH = globalThis.fetch;
const ORIGINAL_ENV = { ...process.env };

const DB_ID = '11111111-1111-1111-1111-111111111111';
const PAGE_1_ID = '22222222-2222-2222-2222-222222222222';
const PAGE_2_ID = '33333333-3333-3333-3333-333333333333';
const BLOCK_ID = '44444444-4444-4444-4444-444444444444';

function makeJsonResponse(status: number, body: unknown, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  });
}

function makeFakePage(id: string, title: string, extraProps: Record<string, unknown> = {}) {
  return {
    object: 'page',
    id,
    url: `https://www.notion.so/${id.replace(/-/g, '')}`,
    created_time: '2026-01-01T10:00:00.000Z',
    last_edited_time: '2026-01-02T12:00:00.000Z',
    archived: false,
    in_trash: false,
    parent: { type: 'database_id', database_id: DB_ID },
    properties: {
      Name: { type: 'title', title: [{ plain_text: title }] },
      ...extraProps,
    },
  };
}

function makeFakeDb(id: string, title: string) {
  return {
    object: 'database',
    id,
    title: [{ plain_text: title }],
    description: [{ plain_text: 'Base de test isolée' }],
    url: `https://www.notion.so/${id.replace(/-/g, '')}`,
    last_edited_time: '2026-01-02T12:00:00.000Z',
    archived: false,
    in_trash: false,
    parent: { type: 'workspace', workspace: true },
    properties: {
      Name: { id: 'title', type: 'title', title: {} },
      Période: { id: 'dt', type: 'date', date: {} },
    },
  };
}

async function startTestServer() {
  const app = createApp();
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

beforeEach(() => {
  clearNotionCache();
  process.env = { ...ORIGINAL_ENV };
  process.env.NOTION_TOKEN = 'test-notion-token-isolated';
});

afterEach(() => {
  globalThis.fetch = ORIGINAL_FETCH;
  process.env = { ...ORIGINAL_ENV };
  clearNotionCache();
});

describe('notionClient helpers', () => {
  it('validates and normalizes Notion UUIDs', () => {
    assert.equal(isValidNotionId(PAGE_1_ID), true);
    assert.equal(isValidNotionId(PAGE_1_ID.replace(/-/g, '')), true);
    assert.equal(isValidNotionId('not-a-uuid'), false);
    assert.equal(normalizeNotionId(PAGE_1_ID.replace(/-/g, '').toUpperCase()), PAGE_1_ID);
  });

  it('allows only http/https URLs', () => {
    assert.equal(isSafeHttpUrl('https://notion.so/page'), true);
    assert.equal(isSafeHttpUrl('http://localhost:3000'), true);
    assert.equal(isSafeHttpUrl('javascript:alert(1)'), false);
    assert.equal(isSafeHttpUrl('data:text/html,hi'), false);
  });

  it('retries HTTP 429 cleanly in notionFetch', async () => {
    let attempts = 0;
    globalThis.fetch = async (url) => {
      if (String(url).startsWith('https://api.notion.com/')) {
        attempts++;
        if (attempts === 1) {
          return makeJsonResponse(429, { code: 'rate_limited', message: 'slow down' }, { 'retry-after': '0' });
        }
        return makeJsonResponse(200, { ok: true });
      }
      return ORIGINAL_FETCH(url);
    };
    const res = await notionFetch<{ ok: boolean }>('/users/me', { retries: 2 });
    assert.equal(res.ok, true);
    assert.equal(attempts, 2);
  });
});

describe('workspaceService helpers', () => {
  it('preserves date ranges and rejects invalid URLs/numbers', () => {
    assert.deepEqual(
      buildPropertyUpdatePayload('date', { start: '2026-01-10', end: '2026-01-20' }),
      { date: { start: '2026-01-10', end: '2026-01-20' } }
    );
    assert.deepEqual(
      buildPropertyUpdatePayload('date', '2026-01-10 → 2026-01-20'),
      { date: { start: '2026-01-10', end: '2026-01-20' } }
    );
    assert.deepEqual(buildPropertyUpdatePayload('date', ''), { date: null });
    assert.equal(buildPropertyUpdatePayload('url', 'javascript:alert(1)'), null);
    assert.equal(buildPropertyUpdatePayload('number', 'abc'), null);
  });

  it('strictly validates editable and appendable block types', () => {
    assert.equal(isEditableBlockType('paragraph'), true);
    assert.equal(isEditableBlockType('to_do'), true);
    assert.equal(isEditableBlockType('divider'), false);
    assert.equal(isEditableBlockType('unsupported'), false);
    assert.equal(isAllowedAppendBlockType('divider'), true);
    assert.equal(isAllowedAppendBlockType('script_injection'), false);
    const payload = buildNotionBlockPayload({ type: 'to_do', text: 'Tester', checked: true });
    assert.equal(payload.type, 'to_do');
    assert.equal(payload.to_do.checked, true);
  });

  it('paginates searchNotionLivePaginated and enriches databaseTitle', async () => {
    const cursorsSeen: Array<string | undefined> = [];
    globalThis.fetch = async (url, init) => {
      if (String(url).includes('/v1/search')) {
        const body = JSON.parse(String(init?.body || '{}'));
        cursorsSeen.push(body.start_cursor);
        if (!body.start_cursor) {
          return makeJsonResponse(200, {
            results: [makeFakeDb(DB_ID, 'Projets')],
            has_more: true,
            next_cursor: 'cursor-2',
          });
        }
        return makeJsonResponse(200, {
          results: [
            makeFakePage(PAGE_1_ID, 'Alpha'),
            makeFakePage(PAGE_1_ID, 'Alpha duplicate'),
            makeFakePage(PAGE_2_ID, 'Beta'),
          ],
          has_more: false,
          next_cursor: null,
        });
      }
      return ORIGINAL_FETCH(url, init);
    };

    const res = await searchNotionLivePaginated('a', { maxResults: 10, maxPages: 3 });
    assert.deepEqual(cursorsSeen, [undefined, 'cursor-2']);
    assert.equal(res.results.length, 3);
    const page = res.results.find((r) => r.id === PAGE_1_ID);
    assert.equal(page?.databaseTitle, 'Projets');
    assert.equal(res.hasMore, false);
    assert.equal(res.truncated, false);
  });
});

describe('HTTP routes (NOTION_TOKEN only)', () => {
  it('blocks cross-origin mutations cleanly', async () => {
    const srv = await startTestServer();
    try {
      const blocked = await fetch(`${srv.baseUrl}/api/notion/blocks/${BLOCK_ID}?confirm=true`, {
        method: 'DELETE',
        headers: { Origin: 'https://evil.example.com' },
      });
      assert.equal(blocked.status, 403);
    } finally {
      await srv.close();
    }
  });

  it('rejects invalid block types, unconfirmed block deletion, and verifies writes with re-read', async () => {
    const captured: { properties: Record<string, any> | null; rereadCalled: boolean } = {
      properties: null,
      rereadCalled: false,
    };

    globalThis.fetch = async (url, init) => {
      const u = String(url);
      if (!u.startsWith('https://api.notion.com/')) {
        return ORIGINAL_FETCH(url, init);
      }
      if (u.endsWith(`/databases/${DB_ID}`)) {
        return makeJsonResponse(200, makeFakeDb(DB_ID, 'Projets'));
      }
      if (u.endsWith('/pages') && init?.method === 'POST') {
        return makeJsonResponse(200, makeFakePage(PAGE_1_ID, 'Nouvelle page'));
      }
      if (u.endsWith(`/pages/${PAGE_1_ID}`) && (!init?.method || init.method === 'GET')) {
        captured.rereadCalled = true;
        return makeJsonResponse(
          200,
          makeFakePage(PAGE_1_ID, 'Nouvelle page', {
            Période: { type: 'date', date: { start: '2026-02-01', end: '2026-02-15' } },
          })
        );
      }
      if (u.endsWith(`/pages/${PAGE_1_ID}`) && init?.method === 'PATCH') {
        captured.properties = JSON.parse(String(init.body || '{}')).properties;
        return makeJsonResponse(200, makeFakePage(PAGE_1_ID, 'Nouvelle page'));
      }
      if (u.includes(`/blocks/${PAGE_1_ID}/children`)) {
        return makeJsonResponse(200, { results: [], has_more: false });
      }
      if (u.endsWith(`/blocks/${BLOCK_ID}`) && init?.method === 'DELETE') {
        return makeJsonResponse(200, { id: BLOCK_ID, archived: true });
      }
      return makeJsonResponse(404, { code: 'object_not_found', message: 'not found' });
    };

    const srv = await startTestServer();
    try {
      const badType = await fetch(`${srv.baseUrl}/api/notion/blocks/${BLOCK_ID}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'KnowledgeUniverse' },
        body: JSON.stringify({ type: 'divider', text: 'oops' }),
      });
      assert.equal(badType.status, 400);

      const unconfirmedDelete = await fetch(`${srv.baseUrl}/api/notion/blocks/${BLOCK_ID}`, {
        method: 'DELETE',
        headers: { 'X-Requested-With': 'KnowledgeUniverse' },
      });
      assert.equal(unconfirmedDelete.status, 400);

      const confirmedDelete = await fetch(`${srv.baseUrl}/api/notion/blocks/${BLOCK_ID}?confirm=true`, {
        method: 'DELETE',
        headers: { 'X-Requested-With': 'KnowledgeUniverse' },
      });
      assert.equal(confirmedDelete.status, 200);
      const delData = (await confirmedDelete.json()) as { deleted: boolean; verified: boolean };
      assert.equal(delData.deleted, true);
      assert.equal(delData.verified, true);

      const created = await fetch(`${srv.baseUrl}/api/notion/pages`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'KnowledgeUniverse' },
        body: JSON.stringify({ parentType: 'database_id', parentId: DB_ID, title: 'Nouvelle page' }),
      });
      assert.equal(created.status, 201);
      const createdJson = (await created.json()) as { id: string; verified: boolean; detail: { node: { title: string } } };
      assert.equal(createdJson.id, PAGE_1_ID);
      assert.equal(createdJson.verified, true);
      assert.equal(createdJson.detail.node.title, 'Nouvelle page');
      assert.equal(captured.rereadCalled, true);

      const patched = await fetch(`${srv.baseUrl}/api/notion/pages/${PAGE_1_ID}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'KnowledgeUniverse' },
        body: JSON.stringify({
          propertyUpdates: [{ name: 'Période', type: 'date', value: '2026-02-05' }],
        }),
      });
      assert.equal(patched.status, 200);
      assert.deepEqual(captured.properties?.Période, {
        date: { start: '2026-02-05', end: '2026-02-15' },
      });
    } finally {
      await srv.close();
    }
  });
});
