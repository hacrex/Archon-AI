export function createRateLimiter({ windowMs = 60_000, max = 60, keyFn }) {
  const buckets = new Map();

  function sweep(now) {
    if (buckets.size < 500) return;
    for (const [k, entry] of buckets.entries()) {
      if (entry.resetAt <= now) {
        buckets.delete(k);
      }
    }
  }

  return function rateLimitMiddleware(req, res, next) {
    const now = Date.now();
    sweep(now);

    const key = String(keyFn ? keyFn(req) : req.ip || 'unknown');
    let entry = buckets.get(key);
    if (!entry || entry.resetAt <= now) {
      entry = { count: 0, resetAt: now + windowMs };
      buckets.set(key, entry);
    }

    entry.count += 1;
    const remaining = Math.max(0, max - entry.count);
    const resetSec = Math.max(1, Math.ceil((entry.resetAt - now) / 1000));

    res.setHeader('RateLimit-Limit', String(max));
    res.setHeader('RateLimit-Remaining', String(remaining));
    res.setHeader('RateLimit-Reset', String(resetSec));

    if (entry.count > max) {
      res.setHeader('Retry-After', String(resetSec));
      return res.status(429).json({
        code: 'rate_limited',
        error: `too many requests; retry in ${resetSec}s`,
        retryAfterSeconds: resetSec,
        requestId: res.getHeader('X-Request-ID'),
      });
    }

    return next();
  };
}

export function clientIp(req) {
  const forwarded = String(req.get('X-Forwarded-For') || '').split(',')[0].trim();
  return forwarded || req.ip || req.socket?.remoteAddress || 'unknown';
}
