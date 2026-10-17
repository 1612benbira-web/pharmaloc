import rateLimit, { ipKeyGenerator } from 'express-rate-limit';
import { env } from '../config/env';

const handler = (_req: unknown, res: { status: (n: number) => { json: (b: unknown) => void } }) => {
  res.status(429).json({ error: { code: 'TOO_MANY_REQUESTS', message: 'Trop de requêtes, réessayez plus tard' } });
};

export const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: env.RATE_LIMIT_MAX,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  handler,
});

/** Limiteur strict pour login / register / refresh (anti brute-force). */
export const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: env.AUTH_RATE_LIMIT_MAX,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  handler,
});

/**
 * Limite de connexion par couple (IP, email) : on freine le brute-force d'UN compte sans bloquer les autres
 * personnes qui partagent la même IP (réseaux mobiles).
 */
export const makeLoginLimiter = (limit: number) => rateLimit({
  windowMs: 15 * 60 * 1000,
  limit,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  keyGenerator: (req) => `${ipKeyGenerator(req.ip ?? '')}|${String(req.body?.email ?? '').toLowerCase().slice(0, 254)}`,
  handler,
});
/** Points d'entrée des logiciels (webhooks, agents) : limite par IP + chemin / clé, hors limite générale de /api. */
export const inboundLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: env.INBOUND_RATE_LIMIT_MAX,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  keyGenerator: (req) => `${ipKeyGenerator(req.ip ?? '')}|${req.baseUrl}${req.path}|${String(req.header('authorization') ?? '').slice(-16)}`,
  handler,
});
export const loginLimiter = makeLoginLimiter(env.LOGIN_RATE_LIMIT_MAX);
