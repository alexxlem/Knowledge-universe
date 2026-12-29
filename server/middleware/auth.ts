import type { NextFunction, Request, Response } from 'express';

export function createRateLimiter(options: { windowMs: number; max: number }) {
  const buckets = new Map<string, { count: number; resetAt: number }>();
  const maxBuckets = 5000;

  return (req: Request, res: Response, next: NextFunction): void => {
    const now = Date.now();
    if (buckets.size >= maxBuckets) {
      for (const [k, v] of buckets.entries()) {
        if (now > v.resetAt) buckets.delete(k);
      }
    }

    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    const existing = buckets.get(ip);
    if (!existing || now > existing.resetAt) {
      if (buckets.size >= maxBuckets) {
        res.status(503).json({
          error: 'Le limiteur de requêtes est momentanément saturé.',
          code: 'rate_limiter_capacity',
        });
        return;
      }
      buckets.set(ip, { count: 1, resetAt: now + options.windowMs });
      next();
      return;
    }

    if (existing.count >= options.max) {
      const retrySec = Math.max(1, Math.ceil((existing.resetAt - now) / 1000));
      res.setHeader('Retry-After', String(retrySec));
      res.status(429).json({
        error: 'Trop de requêtes envoyées en peu de temps.',
        code: 'rate_limited',
        hint: `Réessayez dans ${retrySec} seconde(s).`,
      });
      return;
    }

    existing.count++;
    next();
  };
}
