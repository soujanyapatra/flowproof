// Username + password accounts. Passwords are bcrypt hashes. Sessions are signed JWTs in an HttpOnly cookie;
// the Chrome extension uses the same kind of token as a Bearer header.
import bcrypt from 'bcryptjs';
import crypto from 'node:crypto';
import { SignJWT, jwtVerify } from 'jose';
import { HttpError, parseCookies } from './http.js';

const COOKIE = 'fp_session';

function secretKey() {
  const s = process.env.AUTH_SECRET;
  if (!s || s.length < 16) throw new HttpError(500, 'The server is missing AUTH_SECRET (at least 16 characters).');
  return new TextEncoder().encode(s);
}

export const hashPassword = (p) => bcrypt.hash(p, 10);
export const verifyPassword = (p, hash) => bcrypt.compare(p, hash);

export function safeEqual(a, b) {
  const x = crypto.createHash('sha256').update(String(a)).digest();
  const y = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(x, y);
}

export async function signToken(user, type = 'web') {
  const days = type === 'ext' ? 90 : 30;
  return new SignJWT({ u: user.username, t: type })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(user.id)
    .setIssuedAt()
    .setExpirationTime(`${days}d`)
    .sign(secretKey());
}

export function sessionCookie(token, req) {
  const secure = req.headers['x-forwarded-proto'] === 'https' || !!process.env.VERCEL;
  return `${COOKIE}=${encodeURIComponent(token)}; HttpOnly; Path=/; Max-Age=${30 * 86400}; SameSite=Lax${secure ? '; Secure' : ''}`;
}
export const clearCookie = () => `${COOKIE}=; HttpOnly; Path=/; Max-Age=0; SameSite=Lax`;

// Returns { id, username, isAdmin, via } or null.
export async function userFromRequest(req, db) {
  let token = null;
  let via = null;
  const auth = req.headers.authorization || '';
  if (/^bearer /i.test(auth)) {
    token = auth.slice(7).trim();
    via = 'bearer';
  } else {
    token = parseCookies(req.headers.cookie)[COOKIE];
    via = 'cookie';
  }
  if (!token) return null;
  let payload;
  try {
    ({ payload } = await jwtVerify(token, secretKey()));
  } catch (e) {
    if (e instanceof HttpError) throw e;
    return null;
  }
  const rows = await db.query('SELECT id, username, is_admin FROM users WHERE id = $1', [payload.sub]);
  if (!rows.length) return null;
  return { id: rows[0].id, username: rows[0].username, isAdmin: !!rows[0].is_admin, via };
}

export const USERNAME_RE = /^[a-z0-9][a-z0-9._-]{2,31}$/;
