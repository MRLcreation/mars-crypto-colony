// Tiny in-memory fixed-window rate limiter (single instance; fine for one Railway replica).
const buckets = new Map();
export function hit(key, limit, windowMs) {
  const now = Date.now(); let b = buckets.get(key);
  if (!b || now - b.start >= windowMs) { b = { start: now, n: 0 }; buckets.set(key, b); }
  b.n++; return b.n <= limit;
}
export const rateLimit = (name, limit, windowMs, keyFn = req => req.ip) => (req, res, next) =>
  hit(name + ':' + keyFn(req), limit, windowMs) ? next() : res.status(429).json({ ok: false, error: 'too many requests' });
setInterval(() => { const now = Date.now(); for (const [k, b] of buckets) if (now - b.start > 3_600_000) buckets.delete(k); }, 600_000).unref();
