// A tiny in-memory rate limiter: at most `limit` calls per key in any `windowMs`.
// Used to stop one account from using up the free AI quota. It resets when the
// server restarts and isn't shared between servers, which is fine for one instance.
function createLimiter({ limit, windowMs, now = Date.now }) {
  const hits = new Map(); // key -> timestamps of recent calls

  return {
    allow(key) {
      const time = now();
      const recent = (hits.get(key) || []).filter((t) => time - t < windowMs);
      const allowed = recent.length < limit;
      if (allowed) recent.push(time);
      hits.set(key, recent);
      return allowed;
    },
  };
}

module.exports = { createLimiter };
