import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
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
import type { GoogleAuthOptions } from '../server/middleware/googleAuth.ts';

const ORIGINAL_FETCH = globalThis.fetch;
const ORIGINAL_ENV = { ...process.env };

const DB_ID = '11111111-1111-1111-1111-111111111111';
const PAGE_1_ID = '22222222-2222-2222-2222-222222222222';
const PAGE_2_ID = '33333333-3333-3333-3333-333333333333';
const BLOCK_ID = '44444444-4444-4444-4444-444444444444';
const GOOGLE_CLIENT_ID = 'knowledge-universe-test.apps.googleusercontent.com';
const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const GOOGLE_CERTS_URL = 'https://www.googleapis.com/oauth2/v3/certs';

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

async function startTestServer(authOptions?: GoogleAuthOptions) {
  const app = createApp(authOptions);
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

function cookiePair(setCookie: string, name: string): string {
  const match = setCookie.match(new RegExp(`(?:^|,\\s*)${name}=([^;,]*)`));
  assert.ok(match, `${name} cookie should be present`);
  return `${name}=${match[1]}`;
}

async function signInWithGoogle(
  srv: Awaited<ReturnType<typeof startTestServer>>,
  email = 'alexandremenot9@gmail.com'
): Promise<{ cookie: string | null; csrfToken: string | null; callback: Response }> {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const kid = `test-key-${Math.random().toString(36).slice(2)}`;
  let idToken = '';
  let expectedChallenge = '';
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    if (url === GOOGLE_TOKEN_URL) {
      const body = new URLSearchParams(String(init?.body || ''));
      const challenge = createHash('sha256').update(body.get('code_verifier') || '').digest('base64url');
      assert.equal(challenge, expectedChallenge);
      return makeJsonResponse(200, { id_token: idToken });
    }
    if (url === GOOGLE_CERTS_URL) {
      return makeJsonResponse(
        200,
        { keys: [{ ...publicKey.export({ format: 'jwk' }), kid, alg: 'RS256', use: 'sig' }] },
        { 'Cache-Control': 'public, max-age=60' }
      );
    }
    if (url.startsWith('https://api.notion.com/v1/users/me')) {
      return makeJsonResponse(200, { id: 'notion-test-bot', name: 'Test Notion bot' });
    }
    return ORIGINAL_FETCH(input, init);
  };

  const start = await fetch(`${srv.baseUrl}/api/auth/google`, { redirect: 'manual' });
  assert.equal(start.status, 302);
  const authorizeUrl = new URL(start.headers.get('location') || '');
  expectedChallenge = authorizeUrl.searchParams.get('code_challenge') || '';
  const stateCookie = cookiePair(start.headers.get('set-cookie') || '', 'ku_oauth_state');
  const nonce = authorizeUrl.searchParams.get('nonce');
  assert.ok(nonce);
  assert.equal(authorizeUrl.searchParams.get('code_challenge_method'), 'S256');

  const header = Buffer.from(JSON.stringify({ alg: 'RS256', kid, typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(JSON.stringify({
    iss: 'https://accounts.google.com',
    aud: GOOGLE_CLIENT_ID,
    sub: 'google-subject-test',
    email,
    email_verified: true,
    nonce,
    iat: Math.floor(Date.now() / 1000),
    exp: Math.floor(Date.now() / 1000) + 3600,
  })).toString('base64url');
  const signature = sign('RSA-SHA256', Buffer.from(`${header}.${payload}`), privateKey).toString('base64url');
  idToken = `${header}.${payload}.${signature}`;

  const callback = await fetch(
    `${srv.baseUrl}/api/auth/google/callback?state=${encodeURIComponent(authorizeUrl.searchParams.get('state') || '')}&code=test-code`,
    {
      headers: { Cookie: stateCookie },
      redirect: 'manual',
    }
  );
  const sessionCookieMatch = (callback.headers.get('set-cookie') || '').match(/(?:^|,\s*)ku_session=([^;,]*)/);
  const sessionCookie = sessionCookieMatch ? `ku_session=${sessionCookieMatch[1]}` : null;
  if (!sessionCookie) return { cookie: null, csrfToken: null, callback };
  const sessionResponse = await fetch(`${srv.baseUrl}/api/auth/session`, {
    headers: { Cookie: sessionCookie },
  });
  const session = (await sessionResponse.json()) as { csrfToken?: string };
  assert.equal(typeof session.csrfToken, 'string');
  return { cookie: sessionCookie, csrfToken: session.csrfToken || null, callback };
}

beforeEach(() => {
  clearNotionCache();
  process.env = { ...ORIGINAL_ENV };
  process.env.NOTION_TOKEN = 'test-notion-token-isolated';
  process.env.GOOGLE_CLIENT_ID = GOOGLE_CLIENT_ID;
  process.env.GOOGLE_CLIENT_SECRET = 'test-client-secret';
  process.env.GOOGLE_REDIRECT_URI = 'http://localhost:3000/api/auth/google/callback';
  process.env.SESSION_SECRET = 'test-session-secret-with-at-least-32-characters';
  process.env.AUTHORIZED_GOOGLE_EMAIL = 'alexandremenot9@gmail.com';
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

describe('Google authentication and protected routes', () => {
  it('requires a server session before exposing Notion data', async () => {
    const srv = await startTestServer();
    try {
      const response = await fetch(`${srv.baseUrl}/api/notion/status`, {
        headers: {
          'X-Requested-With': 'KnowledgeUniverse',
          'X-User-Email': 'alexandremenot9@gmail.com',
        },
      });
      assert.equal(response.status, 401);
      assert.equal((await response.json()).code, 'authentication_required');
    } finally {
      await srv.close();
    }
  });

  it('authenticates the allowed Google identity and permits Notion synchronization', async () => {
    const srv = await startTestServer();
    try {
      const auth = await signInWithGoogle(srv);
      assert.equal(auth.callback.status, 302);
      assert.equal(auth.callback.headers.get('location'), '/');
      assert.ok(auth.cookie);
      assert.ok(auth.csrfToken);
      assert.match(auth.callback.headers.get('set-cookie') || '', /HttpOnly/i);
      assert.match(auth.callback.headers.get('set-cookie') || '', /SameSite=Lax/i);
      assert.match(auth.callback.headers.get('set-cookie') || '', /Max-Age=604800/i);
      assert.match(auth.callback.headers.get('set-cookie') || '', /Path=\/api/i);

      const response = await fetch(`${srv.baseUrl}/api/notion/status`, {
        headers: { Cookie: auth.cookie },
      });
      assert.equal(response.status, 200);
      const status = (await response.json()) as { connected: boolean; botName: string };
      assert.equal(status.connected, true);
      assert.equal(status.botName, 'Test Notion bot');
    } finally {
      await srv.close();
    }
  });

  it('rejects a different Google account even with a valid signed ID token', async () => {
    const srv = await startTestServer();
    try {
      const auth = await signInWithGoogle(srv, 'other@example.com');
      assert.equal(auth.callback.headers.get('location'), '/?auth=denied');
      assert.equal(auth.cookie, null);
      const response = await fetch(`${srv.baseUrl}/api/notion/status`);
      assert.equal(response.status, 401);
    } finally {
      await srv.close();
    }
  });

  it('requires CSRF protection for mutations and invalidates a logged-out session', async () => {
    const srv = await startTestServer();
    try {
      const auth = await signInWithGoogle(srv);
      assert.ok(auth.cookie);
      assert.ok(auth.csrfToken);
      const endpoint = `${srv.baseUrl}/api/notion/blocks/${BLOCK_ID}?confirm=true`;

      const missingCsrf = await fetch(endpoint, {
        method: 'DELETE',
        headers: { Cookie: auth.cookie, 'X-Requested-With': 'KnowledgeUniverse' },
      });
      assert.equal(missingCsrf.status, 403);

      const crossOrigin = await fetch(endpoint, {
        method: 'DELETE',
        headers: {
          Cookie: auth.cookie,
          Origin: 'https://evil.example.com',
          'X-CSRF-Token': auth.csrfToken,
        },
      });
      assert.equal(crossOrigin.status, 403);

      const logout = await fetch(`${srv.baseUrl}/api/auth/logout`, {
        method: 'POST',
        headers: {
          Cookie: auth.cookie,
          Origin: srv.baseUrl,
          'X-CSRF-Token': auth.csrfToken,
        },
      });
      assert.equal(logout.status, 204);
      const afterLogout = await fetch(`${srv.baseUrl}/api/notion/status`, {
        headers: { Cookie: auth.cookie },
      });
      assert.equal(afterLogout.status, 401);
    } finally {
      await srv.close();
    }
  });

  it('expires server-side sessions even while the browser cookie remains present', async () => {
    let now = Date.now();
    const srv = await startTestServer({ sessionTtlMs: 1000, now: () => now });
    try {
      const auth = await signInWithGoogle(srv);
      assert.ok(auth.cookie);
      now += 1001;
      const response = await fetch(`${srv.baseUrl}/api/notion/status`, {
        headers: { Cookie: auth.cookie },
      });
      assert.equal(response.status, 401);
    } finally {
      await srv.close();
    }
  });

  it('marks authentication cookies Secure in production', async () => {
    process.env.NODE_ENV = 'production';
    process.env.GOOGLE_REDIRECT_URI = 'https://knowledge.example.com/api/auth/google/callback';
    const srv = await startTestServer();
    try {
      const auth = await signInWithGoogle(srv);
      assert.ok(auth.cookie);
      assert.match(auth.callback.headers.get('set-cookie') || '', /Secure/i);
    } finally {
      await srv.close();
    }
  });

  it('fails closed when Google OAuth configuration is incomplete', async () => {
    delete process.env.GOOGLE_CLIENT_SECRET;
    const srv = await startTestServer();
    try {
      const login = await fetch(`${srv.baseUrl}/api/auth/google`, { redirect: 'manual' });
      assert.equal(login.status, 503);
      const status = await fetch(`${srv.baseUrl}/api/auth/session`);
      assert.equal((await status.json()).configured, false);
      const notion = await fetch(`${srv.baseUrl}/api/notion/status`);
      assert.equal(notion.status, 503);
    } finally {
      await srv.close();
    }
  });

  it('rejects invalid search limits and malformed API JSON without leaking parser details', async () => {
    const srv = await startTestServer();
    try {
      const auth = await signInWithGoogle(srv);
      assert.ok(auth.cookie);
      const search = await fetch(`${srv.baseUrl}/api/notion/search?q=test&limit=201`, {
        headers: { Cookie: auth.cookie },
      });
      assert.equal(search.status, 400);
      assert.equal((await search.json()).code, 'invalid_request');

      const malformed = await fetch(`${srv.baseUrl}/api/notion/pages`, {
        method: 'POST',
        headers: {
          Cookie: auth.cookie,
          'Content-Type': 'application/json',
        },
        body: '{"title":',
      });
      assert.equal(malformed.status, 400);
      assert.deepEqual(await malformed.json(), {
        error: 'La requête JSON est invalide.',
        code: 'invalid_json',
      });
      assert.equal(malformed.headers.get('cache-control'), 'no-store');
    } finally {
      await srv.close();
    }
  });
});

describe('HTTP routes (authenticated Notion API)', () => {
  it('blocks cross-origin mutations cleanly', async () => {
    const srv = await startTestServer();
    try {
      const auth = await signInWithGoogle(srv);
      assert.ok(auth.cookie);
      assert.ok(auth.csrfToken);
      const blocked = await fetch(`${srv.baseUrl}/api/notion/blocks/${BLOCK_ID}?confirm=true`, {
        method: 'DELETE',
        headers: {
          Cookie: auth.cookie,
          Origin: 'https://evil.example.com',
          'X-CSRF-Token': auth.csrfToken,
        },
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

    const srv = await startTestServer();
    try {
      const auth = await signInWithGoogle(srv);
      assert.ok(auth.cookie);
      assert.ok(auth.csrfToken);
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
      const requestHeaders = {
        Cookie: auth.cookie,
        Origin: srv.baseUrl,
        'X-CSRF-Token': auth.csrfToken,
        'Content-Type': 'application/json',
      };
      const badType = await fetch(`${srv.baseUrl}/api/notion/blocks/${BLOCK_ID}`, {
        method: 'PATCH',
        headers: requestHeaders,
        body: JSON.stringify({ type: 'divider', text: 'oops' }),
      });
      assert.equal(badType.status, 400);

      const unconfirmedDelete = await fetch(`${srv.baseUrl}/api/notion/blocks/${BLOCK_ID}`, {
        method: 'DELETE',
        headers: requestHeaders,
      });
      assert.equal(unconfirmedDelete.status, 400);

      const confirmedDelete = await fetch(`${srv.baseUrl}/api/notion/blocks/${BLOCK_ID}?confirm=true`, {
        method: 'DELETE',
        headers: requestHeaders,
      });
      assert.equal(confirmedDelete.status, 200);
      const delData = (await confirmedDelete.json()) as { deleted: boolean; verified: boolean };
      assert.equal(delData.deleted, true);
      assert.equal(delData.verified, true);

      const created = await fetch(`${srv.baseUrl}/api/notion/pages`, {
        method: 'POST',
        headers: requestHeaders,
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
        headers: requestHeaders,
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
