// Typed passwords recorded in tests (steps flagged "secret") are encrypted before they are stored.
import crypto from 'node:crypto';

const PREFIX = 'enc:v1:';

function key() {
  const s = process.env.SECRETS_KEY || process.env.AUTH_SECRET;
  if (!s || s.length < 16) throw new Error('Server is missing SECRETS_KEY (or AUTH_SECRET) of at least 16 characters.');
  return crypto.createHash('sha256').update(s).digest();
}

export function encryptValue(plain) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key(), iv);
  const ct = Buffer.concat([c.update(String(plain), 'utf8'), c.final()]);
  return PREFIX + [iv, c.getAuthTag(), ct].map((b) => b.toString('base64')).join(':');
}

export function decryptValue(value) {
  if (typeof value !== 'string' || !value.startsWith(PREFIX)) return value;
  try {
    const [iv, tag, ct] = value.slice(PREFIX.length).split(':').map((p) => Buffer.from(p, 'base64'));
    const d = crypto.createDecipheriv('aes-256-gcm', key(), iv);
    d.setAuthTag(tag);
    return Buffer.concat([d.update(ct), d.final()]).toString('utf8');
  } catch (e) {
    return '';
  }
}

const isSecret = (s) => s && s.secret === true && typeof s.value === 'string';

export const encryptSteps = (steps) => steps.map((s) => (isSecret(s) && !s.value.startsWith(PREFIX) ? { ...s, value: encryptValue(s.value) } : s));
export const decryptSteps = (steps) => steps.map((s) => (isSecret(s) ? { ...s, value: decryptValue(s.value) } : s));
export const maskSteps = (steps) => steps.map((s) => (isSecret(s) ? { ...s, value: '' } : s));
