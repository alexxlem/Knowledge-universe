import 'dotenv/config';
import express, { type ErrorRequestHandler, type Request, type Response } from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { notionRouter } from './server/routes/notion.ts';
import { createRateLimiter } from './server/middleware/auth.ts';
import { createGoogleAuth, type GoogleAuthOptions } from './server/middleware/googleAuth.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT) || 3000;
const isProd = process.env.NODE_ENV === 'production';

export function createApp(authOptions?: GoogleAuthOptions) {
  const app = express();
  const auth = createGoogleAuth(authOptions);
  app.disable('x-powered-by');

  // Basic security headers compatible with iframe preview
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    if (isProd) {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }
    next();
  });

  app.use('/api', (_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  app.use(express.json({ limit: '1mb' }));

  app.use('/api/auth', createRateLimiter({ windowMs: 60_000, max: 120 }), auth.router);

  // Official Notion backend proxy routes (uses NOTION_TOKEN strictly server-side)
  app.use(
    '/api/notion',
    createRateLimiter({ windowMs: 60_000, max: 120 }),
    auth.requireAuthenticated,
    auth.requireCsrf,
    notionRouter
  );

  const apiErrorHandler: ErrorRequestHandler = (err: unknown, req, res, next) => {
    if (!req.path.startsWith('/api/')) {
      next(err);
      return;
    }
    const status =
      typeof err === 'object' &&
      err !== null &&
      'status' in err &&
      (err.status === 400 || err.status === 413)
        ? err.status
        : 500;
    const message = status === 413
      ? 'Le corps de la requête est trop volumineux.'
      : status === 400
        ? 'La requête JSON est invalide.'
        : 'Erreur interne du serveur.';
    res.status(status).json({
      error: message,
      code: status === 413 ? 'payload_too_large' : status === 400 ? 'invalid_json' : 'server_error',
    });
  };
  app.use(apiErrorHandler);

  return app;
}

async function startServer() {
  const app = createApp();

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        ws: false,
      },
      appType: 'spa',
    });

    // HMR and WebSocket are disabled in this preview runtime; keep Vite client
    // helpers (updateStyle, removeStyle, createHotContext) without opening a
    // failing WebSocket to port 24678.
    app.get('/@vite/client', async (_req: Request, res: Response, next) => {
      try {
        const result = await vite.transformRequest('/@vite/client');
        if (!result) {
          next();
          return;
        }
        const patched = result.code
          .replace(
            'transport.connect(createHMRHandler(handleMessage));',
            '/* HMR WebSocket disabled in preview middleware mode */'
          )
          .replace(
            'else throw new SendBeforeConnectError("send was called before connect");',
            'else return;'
          );
        res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
        res.setHeader('Cache-Control', 'no-cache');
        res.send(patched);
      } catch (err) {
        next(err);
      }
    });

    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexFile = path.resolve(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build introuvable. Lancez npm run build.');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Knowledge Universe server listening on http://localhost:${PORT}`);
  });
}

// Allow importing createApp() inside automated tests without binding port 3000
const isMainModule =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMainModule) {
  startServer().catch((err) => {
    console.error('Failed to start Knowledge Universe server:', err);
    process.exit(1);
  });
}
