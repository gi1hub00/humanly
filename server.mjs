import http from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { rewriteLocal } from './lib/local-rewriter.mjs';
import { getProviderConfig, rewriteWithProvider, ProviderError } from './lib/provider.mjs';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(ROOT, 'public');
export const MAX_CHARACTERS = 20_000;
const MAX_BODY_BYTES = 100_000;
const TONES = new Set(['natural', 'conversational', 'professional']);
const STRENGTHS = new Set(['light', 'balanced', 'deep']);
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp',
  '.ico': 'image/x-icon', '.woff2': 'font/woff2',
};

class RequestError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

function json(res, status, data) {
  if (res.destroyed) return;
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(data));
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    if (!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] || '')) {
      req.resume();
      reject(new RequestError(415, 'Send the request as application/json.'));
      return;
    }
    const chunks = [];
    let total = 0;
    let rejected = false;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > MAX_BODY_BYTES) {
        if (!rejected) reject(new RequestError(413, 'This request is too large. Use 20,000 characters or fewer.'));
        rejected = true;
        chunks.length = 0;
      } else if (!rejected) chunks.push(chunk);
    });
    req.on('end', () => {
      if (rejected) return;
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); }
      catch { reject(new RequestError(400, 'The request contains invalid JSON.')); }
    });
    req.on('error', reject);
    req.on('aborted', () => reject(new RequestError(400, 'The request was interrupted.')));
  });
}

function validateInput(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new RequestError(400, 'Send a text field and rewrite settings.');
  if (typeof body.text !== 'string' || !body.text.trim()) throw new RequestError(400, 'Add some text before rewriting.');
  if (body.text.length > MAX_CHARACTERS) throw new RequestError(413, 'Use 20,000 characters or fewer per rewrite.');
  const tone = body.tone ?? 'natural';
  const strength = body.strength ?? 'balanced';
  if (!TONES.has(tone)) throw new RequestError(400, 'Choose Natural, Conversational, or Professional tone.');
  if (!STRENGTHS.has(strength)) throw new RequestError(400, 'Choose Light, Balanced, or Deep rewrite strength.');
  return { text: body.text, tone, strength };
}

function isAllowedRequest(req, port, production = false) {
  try {
    const hostHeader = req.headers.host;
    if (!hostHeader || /[\s\\/]/.test(hostHeader)) return false;
    const host = new URL(`http://${hostHeader}`);
    if (host.username || host.password || host.pathname !== '/' || host.search || host.hash) return false;
    if (production) {
      // Render terminates TLS before forwarding to this HTTP server. A browser
      // request carrying an Origin must still match its public HTTPS host.
      if (req.headers.origin) {
        const origin = new URL(req.headers.origin);
        return origin.protocol === 'https:' && origin.host.toLowerCase() === host.host.toLowerCase();
      }
      return true;
    }
    if (!['127.0.0.1', 'localhost'].includes(host.hostname) || Number(host.port || 80) !== port) return false;
    if (!req.headers.origin) return true;
    const origin = new URL(req.headers.origin);
    return origin.protocol === 'http:' && origin.host.toLowerCase() === host.host.toLowerCase();
  } catch { return false; }
}

/** Create an unbound server; importing this module never starts a listener. */
export function createServer({ env = process.env, fetchImpl = globalThis.fetch, localRewrite = rewriteLocal } = {}) {
  const config = getProviderConfig(env);
  const production = env.NODE_ENV === 'production' || env.RENDER === 'true';
  let active = 0;
  const server = http.createServer({ maxHeaderSize: 16_384 }, async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
    try {
      const port = server.address()?.port;
      if (!isAllowedRequest(req, port, production)) throw new RequestError(403, 'This request origin is not allowed.');
      const url = new URL(req.url, `http://${req.headers.host}`);
      if (url.pathname === '/api/status') {
        if (req.method !== 'GET') throw new RequestError(405, 'Use GET for this endpoint.');
        json(res, 200, { engine: config.engine, label: config.label, ...(config.model ? { model: config.model } : {}), maxCharacters: MAX_CHARACTERS });
        return;
      }
      if (url.pathname === '/api/rewrite') {
        if (req.method !== 'POST') throw new RequestError(405, 'Use POST to rewrite text.');
        if (active >= 3) throw new RequestError(429, 'Three rewrites are already running. Please try again in a moment.');
        const { text, tone, strength } = validateInput(await readJson(req));
        // A request may have been reading its body while other rewrites started.
        if (active >= 3) throw new RequestError(429, 'Three rewrites are already running. Please try again in a moment.');
        active += 1;
        const controller = new AbortController();
        const abortOnClose = () => { if (!res.writableEnded) controller.abort(); };
        res.on('close', abortOnClose);
        try {
          const result = config.engine === 'local'
            ? await localRewrite(text, { tone, strength })
            : await rewriteWithProvider(text, { tone, strength, config, fetchImpl, signal: controller.signal });
          if (typeof result?.text !== 'string' || !result.text.trim()) throw new ProviderError('The rewriting engine returned no text. Please try again.');
          json(res, 200, { text: result.text, changes: result.changes || [], warnings: result.warnings || [], engine: config.engine, label: config.label });
        } finally {
          active -= 1;
          res.removeListener('close', abortOnClose);
        }
        return;
      }
      if (url.pathname.startsWith('/api/')) throw new RequestError(404, 'This endpoint does not exist.');
      if (!['GET', 'HEAD'].includes(req.method)) throw new RequestError(405, 'Use GET to open the app.');
      let pathname;
      try { pathname = decodeURIComponent(url.pathname); } catch { throw new RequestError(400, 'Invalid file path.'); }
      if (pathname.includes('\0') || pathname.includes('\\')) throw new RequestError(400, 'Invalid file path.');
      const filename = path.resolve(PUBLIC, `.${pathname === '/' ? '/index.html' : pathname}`);
      if (!filename.startsWith(`${PUBLIC}${path.sep}`)) throw new RequestError(403, 'This file is not available.');
      const type = MIME[path.extname(filename)];
      if (!type) throw new RequestError(404, 'This file does not exist.');
      try {
        const info = await stat(filename);
        if (!info.isFile()) throw new RequestError(404, 'This file does not exist.');
        const content = req.method === 'HEAD' ? null : await readFile(filename);
        res.writeHead(200, { 'Content-Type': type, 'Content-Length': info.size, 'Cache-Control': 'no-cache' });
        res.end(content);
      } catch (error) {
        if (error.code === 'ENOENT' || error.code === 'ENOTDIR') throw new RequestError(404, 'This file does not exist.');
        throw error;
      }
    } catch (error) {
      if (error instanceof RequestError) json(res, error.status, { error: error.message });
      else if (error instanceof ProviderError) json(res, error.status, { error: error.message });
      else {
        console.error('Rewrite request failed:', error?.name || 'Error');
        json(res, 500, { error: 'Something went wrong. Please try again.' });
      }
    }
  });
  server.headersTimeout = 15_000;
  server.requestTimeout = 30_000;
  server.keepAliveTimeout = 5_000;
  return server;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const envPath = path.join(ROOT, '.env');
  if (existsSync(envPath)) process.loadEnvFile(envPath);
  const port = Number(process.env.PORT || 3000);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    console.error('PORT must be a whole number from 1 to 65535.');
    process.exitCode = 1;
  } else {
    const production = process.env.NODE_ENV === 'production' || process.env.RENDER === 'true';
    const server = createServer();
    server.on('error', (error) => {
      console.error(error.code === 'EADDRINUSE' ? `Port ${port} is in use. Set a different PORT in .env.` : `Could not start the app: ${error.message}`);
      process.exitCode = 1;
    });
    server.listen(port, production ? '0.0.0.0' : '127.0.0.1', () => {
      console.log(production
        ? `Humanly is listening on port ${port}.`
        : `Humanly is ready at http://127.0.0.1:${port}`);
      console.log(`Engine: ${getProviderConfig(process.env).label}. Press Ctrl+C to stop.`);
    });
    for (const event of ['SIGINT', 'SIGTERM']) process.on(event, () => {
      server.close(() => process.exit(0));
      server.closeAllConnections();
    });
  }
}
