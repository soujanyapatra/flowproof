// Local development server: serves public/ and the API, with a local Postgres (PGlite) saved in ./.data
// unless DATABASE_URL is set.   npm run dev   ->  http://localhost:3000
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { handle } from '../lib/routes.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
process.env.AUTH_SECRET ||= 'dev-only-auth-secret-change-me-123456';
process.env.INVITE_CODE ||= 'dev-invite';

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml', '.json': 'application/json' };

export function createServer() {
  return http.createServer((req, res) => {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname.startsWith('/api/')) return handle(req, res);
    const rel = url.pathname === '/' ? '/index.html' : url.pathname;
    const file = path.join(root, 'public', path.normalize(rel).replace(/^(\.\.[/\\])+/, ''));
    if (!file.startsWith(path.join(root, 'public')) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
      res.statusCode = 404;
      return res.end('Not found');
    }
    // the same security headers vercel.json sets in production
    const vj = JSON.parse(fs.readFileSync(path.join(root, 'vercel.json'), 'utf8'));
    for (const h of vj.headers[0].headers) res.setHeader(h.key, h.value);
    res.setHeader('content-type', TYPES[path.extname(file)] || 'application/octet-stream');
    res.end(fs.readFileSync(file));
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (!process.env.DATABASE_URL) process.env.PGLITE_DIR ||= path.join(root, '.data');
  const port = Number(process.env.PORT) || 3000;
  createServer().listen(port, () => console.log(`FlowProof dev server: http://localhost:${port}   (invite code: ${process.env.INVITE_CODE})`));
}
