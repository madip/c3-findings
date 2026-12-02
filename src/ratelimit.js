// Fixed-window request limiter per client address. The MCP spec requires
// servers to rate-limit tool invocations; this is the simplest thing that does
// it for a single-process deployment.
export function createRateLimiter({ limit = 120, windowMs = 60_000, now = Date.now } = {}) {
  const windows = new Map();
  return function allow(clientId) {
    const t = now();
    let w = windows.get(clientId);
    if (!w || t - w.start >= windowMs) {
      if (windows.size > 10_000) windows.clear();
      w = { start: t, count: 0 };
      windows.set(clientId, w);
    }
    w.count += 1;
    return { allowed: w.count <= limit, retryAfterSec: Math.ceil((w.start + windowMs - t) / 1000) };
  };
}
