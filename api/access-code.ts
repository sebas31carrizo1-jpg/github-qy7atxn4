import type { VercelRequest, VercelResponse } from '@vercel/node';
import { createHmac, timingSafeEqual } from 'node:crypto';

const COOKIE = 'olm_access';
const SESSION_SECONDS = 8 * 60 * 60;

function signature(payload: string, secret: string) {
  return createHmac('sha256', secret).update(payload).digest('hex');
}

function validSession(req: VercelRequest, secret: string) {
  const raw = req.headers.cookie || '';
  const entry = raw.split(';').map((v) => v.trim()).find((v) => v.startsWith(COOKIE + '='));
  if (!entry) return false;
  const token = decodeURIComponent(entry.slice(COOKIE.length + 1));
  const [expires, supplied] = token.split('.');
  if (!expires || !supplied || !/^\d+$/.test(expires) || Number(expires) < Math.floor(Date.now() / 1000)) return false;
  const expected = signature(expires, secret);
  const a = Buffer.from(supplied, 'hex');
  const b = Buffer.from(expected, 'hex');
  return a.length === b.length && timingSafeEqual(a, b);
}

export default function handler(req: VercelRequest, res: VercelResponse) {
  const code = process.env.OBSERVATORIO_ACCESS_CODE;
  const secret = process.env.OBSERVATORIO_SESSION_SECRET;
  if (!code || !secret) return res.status(503).json({ authorized: false, error: 'El acceso no está configurado.' });

  if (req.method === 'GET') {
    return res.status(200).json({ authorized: validSession(req, secret) });
  }

  if (req.method !== 'POST') {
    res.setHeader('Allow', 'GET, POST');
    return res.status(405).json({ authorized: false });
  }

  const submitted = typeof req.body?.code === 'string' ? req.body.code : '';
  const left = Buffer.from(submitted);
  const right = Buffer.from(code);
  const matches = left.length === right.length && timingSafeEqual(left, right);
  if (!matches) return res.status(401).json({ authorized: false, error: 'El código ingresado es incorrecto.' });

  const expires = String(Math.floor(Date.now() / 1000) + SESSION_SECONDS);
  const token = expires + '.' + signature(expires, secret);
  res.setHeader('Set-Cookie', `${COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${SESSION_SECONDS}`);
  return res.status(200).json({ authorized: true });
}
