import {
  createHash,
  createHmac,
  createPublicKey,
  randomBytes,
  timingSafeEqual,
  verify,
} from 'node:crypto';
import { Router, type Request, type RequestHandler, type Response } from 'express';
import { createRateLimiter } from './auth.ts';

const ALLOWED_GOOGLE_EMAIL = 'alexandremenot9@gmail.com';
const GOOGLE_AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const GOOGLE_CERTS_URL = 'https://www.googleapis.com/oauth2/v3/certs';
const SESSION_COOKIE = 'ku_session';
const OAUTH_COOKIE = 'ku_oauth_state';
const OAUTH_FLOW_TTL_MS = 10 * 60_000;
const DEFAULT_SESSION_TTL_MS = 7 * 24 * 60 * 60_000;

interface GoogleConfig {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  sessionSecret: string;
}

interface AuthSession {
  email: string;
  csrfToken: string;
  expiresAt: number;
}

interface OAuthFlow {
  nonce: string;
  verifier: string;
  expiresAt: number;
}

interface GoogleJwk {
  kid?: string;
  kty?: string;
  alg?: string;
  use?: string;
  n?: string;
  e?: string;
}

export interface GoogleAuthOptions {
  sessionTtlMs?: number;
  now?: () => number;
}

function getGoogleConfig(): GoogleConfig | null {
  const clientId = process.env.GOOGLE_CLIENT_ID?.trim();
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET?.trim();
  const redirectUri = process.env.GOOGLE_REDIRECT_URI?.trim();
  const sessionSecret = process.env.SESSION_SECRET?.trim();
  const authorizedEmail = process.env.AUTHORIZED_GOOGLE_EMAIL?.trim().toLowerCase();
  if (
    !clientId ||
    !clientSecret ||
    !redirectUri ||
    !sessionSecret ||
    sessionSecret.length < 32 ||
    authorizedEmail !== ALLOWED_GOOGLE_EMAIL
  ) {
    return null;
  }

  try {
    const callback = new URL(redirectUri);
    if (
      !['https:', 'http:'].includes(callback.protocol) ||
      callback.search ||
      callback.hash ||
      (process.env.NODE_ENV === 'production' &&
        (callback.protocol !== 'https:' || !callback.hostname))
    ) {
      return null;
    }
  } catch {
    return null;
  }

  return { clientId, clientSecret, redirectUri, sessionSecret };
}

function cookieValue(req: Request, name: string): string | null {
  const cookieHeader = req.headers.cookie;
  if (!cookieHeader) return null;
  for (const part of cookieHeader.split(';')) {
    const separator = part.indexOf('=');
    if (separator < 0 || part.slice(0, separator).trim() !== name) continue;
    try {
      return decodeURIComponent(part.slice(separator + 1).trim());
    } catch {
      return null;
    }
  }
  return null;
}

function cookieOptions(maxAge: number, path: string) {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax' as const,
    path,
    maxAge,
  };
}

function sessionKey(token: string, secret: string): string {
  return createHmac('sha256', secret).update(token).digest('hex');
}

function safeEqual(left: string, right: string): boolean {
  const leftBytes = Buffer.from(left);
  const rightBytes = Buffer.from(right);
  return leftBytes.length === rightBytes.length && timingSafeEqual(leftBytes, rightBytes);
}

function parseJwtPart(value: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(Buffer.from(value, 'base64url').toString('utf8'));
    return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

let cachedGoogleKeys: { keys: GoogleJwk[]; expiresAt: number } | null = null;

async function getGoogleKey(kid: string, now: number): Promise<GoogleJwk | null> {
  if (!cachedGoogleKeys || now >= cachedGoogleKeys.expiresAt) {
    cachedGoogleKeys = null;
  }
  const loadKeys = async (): Promise<boolean> => {
    const response = await fetch(GOOGLE_CERTS_URL, {
      redirect: 'error',
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) return false;
    const body: unknown = await response.json();
    if (
      body === null ||
      typeof body !== 'object' ||
      !Array.isArray((body as { keys?: unknown }).keys)
    ) {
      return false;
    }
    const maxAgeMatch = response.headers.get('cache-control')?.match(/max-age=(\d+)/i);
    const maxAgeMs = maxAgeMatch ? Number(maxAgeMatch[1]) * 1000 : 60 * 60_000;
    cachedGoogleKeys = {
      keys: (body as { keys: GoogleJwk[] }).keys,
      expiresAt: now + Math.max(60_000, Math.min(maxAgeMs, 24 * 60 * 60_000)),
    };
    return true;
  };

  if (!cachedGoogleKeys && !(await loadKeys())) return null;
  let key = cachedGoogleKeys?.keys.find((item) => item.kid === kid && item.kty === 'RSA');
  if (!key && (await loadKeys())) {
    key = cachedGoogleKeys?.keys.find((item) => item.kid === kid && item.kty === 'RSA');
  }
  return key || null;
}

async function verifyGoogleIdToken(
  token: string,
  config: GoogleConfig,
  expectedNonce: string,
  now: number
): Promise<string | null> {
  if (token.length > 16_384) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const header = parseJwtPart(parts[0]);
  const claims = parseJwtPart(parts[1]);
  if (!header || !claims || header.alg !== 'RS256' || typeof header.kid !== 'string') return null;

  const key = await getGoogleKey(header.kid, now);
  if (!key || key.alg && key.alg !== 'RS256' || key.use && key.use !== 'sig') return null;

  if (typeof key.n !== 'string' || typeof key.e !== 'string') return null;
  let signatureValid = false;
  try {
    signatureValid = verify(
      'RSA-SHA256',
      Buffer.from(`${parts[0]}.${parts[1]}`),
      createPublicKey({
        key: { kty: 'RSA', n: key.n, e: key.e },
        format: 'jwk',
      }),
      Buffer.from(parts[2], 'base64url')
    );
  } catch {
    return null;
  }
  if (!signatureValid) return null;

  const audiences = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  const issuedAt = claims.iat;
  if (
    !['accounts.google.com', 'https://accounts.google.com'].includes(String(claims.iss)) ||
    !audiences.includes(config.clientId) ||
    (audiences.length > 1 && claims.azp !== config.clientId) ||
    (claims.azp !== undefined && claims.azp !== config.clientId) ||
    typeof claims.exp !== 'number' ||
    claims.exp <= Math.floor(now / 1000) ||
    typeof issuedAt !== 'number' ||
    issuedAt > Math.floor(now / 1000) + 60 ||
    issuedAt < Math.floor(now / 1000) - 3600 ||
    claims.nonce !== expectedNonce ||
    claims.email_verified !== true ||
    typeof claims.email !== 'string' ||
    claims.email.trim().toLowerCase() !== ALLOWED_GOOGLE_EMAIL ||
    typeof claims.sub !== 'string' ||
    !claims.sub
  ) {
    return null;
  }

  return ALLOWED_GOOGLE_EMAIL;
}

function sendAuthError(res: Response, status: number, code: string, message: string): void {
  res.status(status).setHeader('Cache-Control', 'no-store').json({ error: message, code });
}

export function createGoogleAuth(options: GoogleAuthOptions = {}) {
  const router = Router();
  const now = options.now || Date.now;
  const sessionTtlMs = options.sessionTtlMs || DEFAULT_SESSION_TTL_MS;
  const sessions = new Map<string, AuthSession>();
  const oauthFlows = new Map<string, OAuthFlow>();
  const loginRateLimit = createRateLimiter({ windowMs: 15 * 60_000, max: 10 });

  function pruneExpired(): void {
    const currentTime = now();
    for (const [key, session] of sessions) {
      if (currentTime >= session.expiresAt) sessions.delete(key);
    }
    for (const [state, flow] of oauthFlows) {
      if (currentTime >= flow.expiresAt) oauthFlows.delete(state);
    }
  }

  function findSession(req: Request): AuthSession | null {
    const config = getGoogleConfig();
    const token = cookieValue(req, SESSION_COOKIE);
    if (!config || !token) return null;
    pruneExpired();
    const session = sessions.get(sessionKey(token, config.sessionSecret));
    return session && now() < session.expiresAt ? session : null;
  }

  const requireAuthenticated: RequestHandler = (req, res, next) => {
    const config = getGoogleConfig();
    if (!config) {
      sendAuthError(res, 503, 'authentication_not_configured', 'La connexion Google n’est pas configurée.');
      return;
    }
    const session = findSession(req);
    if (!session) {
      sendAuthError(res, 401, 'authentication_required', 'Authentification requise.');
      return;
    }
    res.locals.authSession = session;
    next();
  };

  const requireCsrf: RequestHandler = (req, res, next) => {
    if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method.toUpperCase())) {
      next();
      return;
    }
    const session = res.locals.authSession as AuthSession | undefined;
    if (!session) {
      sendAuthError(res, 401, 'authentication_required', 'Authentification requise.');
      return;
    }
    const origin = req.headers.origin;
    const referer = req.headers.referer;
    if ((origin || referer) && !isSameOriginRequest(req)) {
      sendAuthError(res, 403, 'csrf_blocked', 'Requête inter-origine refusée.');
      return;
    }
    if (req.headers['sec-fetch-site'] === 'cross-site') {
      sendAuthError(res, 403, 'csrf_blocked', 'Requête inter-origine refusée.');
      return;
    }
    const csrfToken = req.headers['x-csrf-token'];
    if (
      typeof csrfToken !== 'string' ||
      !safeEqual(csrfToken, session.csrfToken)
    ) {
      sendAuthError(res, 403, 'csrf_blocked', 'Jeton CSRF manquant ou invalide.');
      return;
    }
    next();
  };

  router.get('/session', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const config = getGoogleConfig();
    const session = findSession(req);
    res.json({
      configured: Boolean(config),
      authenticated: Boolean(session),
      ...(session ? { email: session.email, csrfToken: session.csrfToken } : {}),
    });
  });

  router.get('/google', loginRateLimit, (req, res) => {
    const config = getGoogleConfig();
    if (!config) {
      sendAuthError(res, 503, 'authentication_not_configured', 'La connexion Google n’est pas configurée.');
      return;
    }
    pruneExpired();
    const state = randomBytes(32).toString('base64url');
    const nonce = randomBytes(32).toString('base64url');
    const verifier = randomBytes(48).toString('base64url');
    oauthFlows.set(state, { nonce, verifier, expiresAt: now() + OAUTH_FLOW_TTL_MS });
    res.cookie(OAUTH_COOKIE, state, cookieOptions(OAUTH_FLOW_TTL_MS, '/api/auth'));

    const authorize = new URL(GOOGLE_AUTH_URL);
    authorize.search = new URLSearchParams({
      client_id: config.clientId,
      redirect_uri: config.redirectUri,
      response_type: 'code',
      scope: 'openid email',
      state,
      nonce,
      code_challenge: createHash('sha256').update(verifier).digest('base64url'),
      code_challenge_method: 'S256',
      prompt: 'select_account',
    }).toString();
    res.redirect(authorize.toString());
  });

  router.get('/google/callback', loginRateLimit, async (req, res) => {
    const config = getGoogleConfig();
    const state = typeof req.query.state === 'string' ? req.query.state : '';
    const flow = oauthFlows.get(state);
    oauthFlows.delete(state);
    res.clearCookie(OAUTH_COOKIE, cookieOptions(0, '/api/auth'));
    if (
      !config ||
      !flow ||
      now() >= flow.expiresAt ||
      !safeEqual(cookieValue(req, OAUTH_COOKIE) || '', state) ||
      typeof req.query.code !== 'string' ||
      typeof req.query.error === 'string'
    ) {
      res.redirect('/?auth=denied');
      return;
    }

    try {
      const tokenResponse = await fetch(GOOGLE_TOKEN_URL, {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.timeout(10_000),
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          code: req.query.code,
          client_id: config.clientId,
          client_secret: config.clientSecret,
          redirect_uri: config.redirectUri,
          grant_type: 'authorization_code',
          code_verifier: flow.verifier,
        }),
      });
      if (!tokenResponse.ok) {
        res.redirect('/?auth=error');
        return;
      }
      const tokenBody: unknown = await tokenResponse.json();
      const idToken =
        tokenBody !== null &&
        typeof tokenBody === 'object' &&
        typeof (tokenBody as { id_token?: unknown }).id_token === 'string'
          ? (tokenBody as { id_token: string }).id_token
          : '';
      const email = idToken
        ? await verifyGoogleIdToken(idToken, config, flow.nonce, now())
        : null;
      if (!email) {
        res.redirect('/?auth=denied');
        return;
      }

      pruneExpired();
      const sessionToken = randomBytes(32).toString('base64url');
      const session: AuthSession = {
        email,
        csrfToken: randomBytes(32).toString('base64url'),
        expiresAt: now() + sessionTtlMs,
      };
      sessions.set(sessionKey(sessionToken, config.sessionSecret), session);
      res.cookie(SESSION_COOKIE, sessionToken, cookieOptions(sessionTtlMs, '/api'));
      res.redirect('/');
    } catch {
      res.redirect('/?auth=error');
    }
  });

  router.post('/logout', requireAuthenticated, requireCsrf, (req, res) => {
    const config = getGoogleConfig();
    const token = cookieValue(req, SESSION_COOKIE);
    if (config && token) sessions.delete(sessionKey(token, config.sessionSecret));
    res.clearCookie(SESSION_COOKIE, cookieOptions(0, '/api'));
    res.status(204).end();
  });

  return { router, requireAuthenticated, requireCsrf };
}

function isSameOriginRequest(req: Request): boolean {
  const host = String(req.get('host') || '').toLowerCase();
  if (!host) return false;
  for (const value of [req.headers.origin, req.headers.referer]) {
    if (typeof value !== 'string' || !value) continue;
    try {
      if (new URL(value).host.toLowerCase() === host) return true;
    } catch {
      return false;
    }
  }
  return false;
}
