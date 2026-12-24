import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import admin from './api/admin.js';
import auth from './api/auth.js';
import checkin from './api/checkin.js';
import google from './api/google.js';
import judge from './api/judge.js';
import register from './api/register.js';
import review from './api/review.js';
import screen from './api/screen.js';
import subscribe from './api/subscribe.js';

const ROOT = import.meta.dirname;
const PORT = process.env.PORT || 8000;
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif',
  '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf',
  '.mp4': 'video/mp4', '.pdf': 'application/pdf', '.csv': 'text/csv; charset=utf-8'
};
// the same routes vercel.json and the api/ folder give the deployed site
const API = {
  '/api/subscribe': subscribe, '/api/auth': auth, '/api/google': google, '/api/register': register, '/api/admin': admin,
  '/api/review': review, '/api/checkin': checkin, '/api/judge': judge, '/api/screen': screen,
};
const PAGES = {
  '/': '/P-Breadboard.dc.html', '/register': '/register.html', '/melonlusk': '/admin/console.html',
  '/privacy': '/privacy.html', '/terms': '/terms.html',
  '/review': '/review.html', '/checkin': '/checkin.html', '/judge': '/judge.html', '/screen': '/screen.html',
};
// never serve the server-side code or secrets as static files
const PRIVATE = /^\/(\.[^/]*|node_modules|api|db|scripts|server\.js|neon\.ts|package(-lock)?\.json)(\/|$)/i;
const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'X-Frame-Options': 'DENY',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  'Content-Security-Policy': "default-src 'self'; script-src 'self' 'unsafe-inline' 'unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'; form-action 'self' mailto:",
};

// an unknown address gets the branded 404 page (a real 404 status, as the deployed site gives)
async function notFound(req, res) {
  res.statusCode = 404;
  res.setHeader('Cache-Control', 'no-store');
  try {
    const page = await readFile(join(ROOT, '404.html'));
    res.setHeader('Content-Type', TYPES['.html']);
    res.end(req.method === 'HEAD' ? undefined : page);
  } catch {
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.end('Not found');
  }
}

createServer(async (req, res) => {
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) res.setHeader(name, value);
  if (process.env.NODE_ENV === 'production') {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
  let path;
  try {
    path = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
  } catch {
    res.statusCode = 400;
    return res.end('Bad request');
  }
  // only the check-in page may use the camera (vercel.json does the same)
  if (path === '/checkin') res.setHeader('Permissions-Policy', 'camera=(self), microphone=(), geolocation=()');
  // the browser's PDF viewer does not work under object-src 'none'
  if (path === '/api/review') res.removeHeader('Content-Security-Policy');
  if (Object.hasOwn(API, path)) return API[path](req, res);
  if (!['GET', 'HEAD'].includes(req.method)) {
    res.setHeader('Allow', 'GET, HEAD');
    res.statusCode = 405;
    return res.end('Method not allowed');
  }

  const file = normalize(Object.hasOwn(PAGES, path) ? PAGES[path] : path);
  // normalize() gives backslashes on Windows, and the check is written for forward slashes
  if (file.includes('..') || PRIVATE.test(file.replace(/\\/g, '/'))) return notFound(req, res);
  try {
    const data = await readFile(join(ROOT, file));
    res.setHeader('Content-Type', TYPES[extname(file).toLowerCase()] || 'application/octet-stream');
    res.setHeader('Cache-Control', 'public, max-age=300');
    res.end(req.method === 'HEAD' ? undefined : data);
  } catch {
    return notFound(req, res);
  }
}).listen(PORT, () => console.log(`http://localhost:${PORT}`));
