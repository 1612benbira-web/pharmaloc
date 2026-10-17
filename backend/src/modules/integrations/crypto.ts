import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { env } from '../../config/env';
import { AppError } from '../../utils/AppError';

export const sha256 = (v: string) => createHash('sha256').update(v).digest('hex');

export function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

// --- Webhooks : secret dérivé de (secret serveur, id, version) ; rien à stocker, la rotation incrémente la version
export function deriveWebhookSecret(integrationId: string, version: number): string {
  const master = env.INTEGRATION_SECRET ?? env.JWT_ACCESS_SECRET;
  return `whsec_${createHmac('sha256', master).update(`webhook:${integrationId}:${version}`).digest('base64url')}`;
}

/** Signature attendue : HMAC-SHA256(secret, `${timestamp}.${corpsBrut}`) en hexadécimal. */
export function signWebhook(secret: string, timestamp: string, rawBody: string | Buffer): string {
  return createHmac('sha256', secret).update(`${timestamp}.`).update(rawBody).digest('hex');
}

// --- Agent local : clé `pla_<idIntégration>_<aléa>` ; seul le hachage de l'aléa est conservé
export function newAgentKey(integrationId: string) {
  const secret = randomBytes(32).toString('base64url');
  return { key: `pla_${integrationId}_${secret}`, hash: sha256(secret), prefix: secret.slice(0, 6) };
}
export function parseAgentKey(key: string): { id: string; secret: string } | null {
  const m = /^pla_([0-9a-f]{24})_([A-Za-z0-9_-]{43})$/.exec(key);
  return m ? { id: m[1]!, secret: m[2]! } : null;
}

// --- Chiffrement des identifiants d'API tierces (AES-256-GCM)
function encKey(): Buffer | null {
  const raw = env.INTEGRATION_ENCRYPTION_KEY?.trim();
  if (!raw) return null;
  const buf = /^[0-9a-fA-F]{64}$/.test(raw) ? Buffer.from(raw, 'hex') : Buffer.from(raw, 'base64');
  return buf.length === 32 ? buf : null;
}
export const encryptionAvailable = () => encKey() !== null;

export function encryptJson(value: unknown): string {
  const key = encKey();
  if (!key) throw new AppError(501, 'NOT_CONFIGURED', 'Le chiffrement des identifiants n’est pas configuré sur ce serveur (INTEGRATION_ENCRYPTION_KEY)');
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key, iv);
  const ct = Buffer.concat([c.update(JSON.stringify(value), 'utf8'), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), ct]).toString('base64');
}
export function decryptJson<T>(blob: string): T {
  const key = encKey();
  if (!key) throw new AppError(501, 'NOT_CONFIGURED', 'Le chiffrement des identifiants n’est pas configuré sur ce serveur (INTEGRATION_ENCRYPTION_KEY)');
  const buf = Buffer.from(blob, 'base64');
  const d = createDecipheriv('aes-256-gcm', key, buf.subarray(0, 12));
  d.setAuthTag(buf.subarray(12, 28));
  return JSON.parse(Buffer.concat([d.update(buf.subarray(28)), d.final()]).toString('utf8')) as T;
}
