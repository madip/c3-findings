import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FindingStore } from './store.js';
import { ParamError, searchOptions } from './params.js';
import { handleMcpPost } from './mcp.js';
import { detail, summary } from './views.js';
import { createRateLimiter } from './ratelimit.js';

const PUBLIC_DIR = fileURLToPath(new URL('../public/', import.meta.url));
const MAX_BODY = 1_000_000;
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
};
const SECURITY_HEADERS = {
  'content-security-policy':
    "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'x-frame-options': 'DENY',
};

function send(res, status, body, headers = {}) {
  res.writeHead(status, { ...SECURITY_HEADERS, ...headers });
  res.end(body);
}

function sendJson(res, status, body) {
  send(res, status, JSON.stringify(body), { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY) {
        reject(new ParamError('body too large'));
        req.destroy();
      } else chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

/**
 * Origin check for /mcp (DNS-rebinding protection, required by the MCP spec).
 * Requests without Origin (non-browser clients) pass; a browser Origin must be
 * listed in ALLOWED_ORIGINS or be the same host the request was sent to.
 */
export function originAllowed(origin, host, allowed) {
  if (!origin) return true;
  if (allowed.includes(origin)) return true;
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

async function serveStatic(res, pathname) {
  const file = pathname === '/' ? 'index.html' : pathname.slice(1);
  const full = normalize(join(PUBLIC_DIR, file));
  if (!full.startsWith(PUBLIC_DIR) || full.includes(`${sep}..`) || !MIME[extname(full)]) {
    return sendJson(res, 404, { error: 'not found' });
  }
  try {
    const body = await readFile(full);
    send(res, 200, body, { 'content-type': MIME[extname(full)], 'cache-control': 'no-cache' });
  } catch {
    sendJson(res, 404, { error: 'not found' });
  }
}

export function createApp(store, config = {}) {
  const allowedOrigins = config.allowedOrigins ?? [];
  const mcpToken = config.mcpToken ?? null;
  const allowMcp = createRateLimiter({ limit: config.mcpRateLimit ?? 120 });

  return async function app(req, res) {
    const url = new URL(req.url, 'http://localhost');
    const path = url.pathname;
    try {
      if (path === '/mcp') {
        if (!originAllowed(req.headers.origin, req.headers.host, allowedOrigins)) {
          return sendJson(res, 403, { jsonrpc: '2.0', error: { code: -32600, message: 'Forbidden: Origin not allowed' } });
        }
        if (mcpToken && req.headers.authorization !== `Bearer ${mcpToken}`) {
          return send(res, 401, JSON.stringify({ error: 'unauthorized' }), {
            'content-type': 'application/json',
            'www-authenticate': 'Bearer',
          });
        }
        if (req.method !== 'POST') return send(res, 405, '', { allow: 'POST' });
        const rate = allowMcp(req.socket.remoteAddress);
        if (!rate.allowed) {
          return send(res, 429, JSON.stringify({ error: 'too many requests' }), {
            'content-type': 'application/json',
            'retry-after': String(rate.retryAfterSec),
          });
        }
        const out = handleMcpPost(store, req.headers, await readBody(req));
        return send(res, out.status, out.body, out.headers);
      }

      if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, '', { allow: 'GET, HEAD' });

      if (path === '/healthz') return sendJson(res, 200, { ok: true, findings: store.findings.length });
      if (path === '/api/findings') {
        const input = Object.fromEntries(url.searchParams);
        input.type = url.searchParams.getAll('type');
        const r = store.search(searchOptions(input));
        return sendJson(res, 200, {
          total: r.total,
          limit: r.limit,
          offset: r.offset,
          sort: r.sort,
          terms: r.terms,
          results: r.results.map((x) => ({ ...summary(x.finding), score: x.score, highlight: x.highlight })),
        });
      }
      const one = /^\/api\/findings\/([^/]+)$/.exec(path);
      if (one) {
        const key = decodeURIComponent(one[1]);
        const f = store.get(key);
        if (!f) return sendJson(res, 404, { error: `no finding ${key}` });
        return sendJson(res, 200, detail(store, f));
      }
      if (path === '/api/cases') return sendJson(res, 200, { cases: store.listCases() });
      if (path === '/api/facets') return sendJson(res, 200, store.facets());
      if (path.startsWith('/api/')) return sendJson(res, 404, { error: 'not found' });
      return await serveStatic(res, path);
    } catch (e) {
      if (e instanceof ParamError || e instanceof URIError) return sendJson(res, 400, { error: e.message });
      console.error(e);
      return sendJson(res, 500, { error: 'internal error' });
    }
  };
}

export function configFromEnv(env = process.env) {
  return {
    port: Number(env.PORT ?? 8080),
    host: env.HOST ?? '127.0.0.1',
    dataPath: env.DATA_PATH ?? fileURLToPath(new URL('../data/findings.json', import.meta.url)),
    allowedOrigins: (env.ALLOWED_ORIGINS ?? '').split(',').map((s) => s.trim()).filter(Boolean),
    mcpToken: env.MCP_TOKEN || null,
    mcpRateLimit: Number(env.MCP_RATE_LIMIT ?? 120),
  };
}

export function start(config = configFromEnv()) {
  const store = FindingStore.fromFile(config.dataPath);
  const server = createServer(createApp(store, config));
  return new Promise((resolve) => {
    server.listen(config.port, config.host, () => {
      const { port } = server.address();
      console.log(`c3-findings: ${store.findings.length} findings on http://${config.host}:${port} (MCP at /mcp)`);
      resolve(server);
    });
  });
}

/* c8 ignore start */
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const server = await start();
  // In a container node is PID 1: stop cleanly on podman stop / Ctrl-C.
  for (const signal of ['SIGTERM', 'SIGINT']) {
    process.on(signal, () => server.close(() => process.exit(0)));
  }
}
/* c8 ignore stop */
