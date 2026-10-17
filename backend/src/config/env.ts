import 'dotenv/config';
import { z } from 'zod';

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(4000),
  MONGODB_URI: z.string().min(1).default('mongodb://127.0.0.1:27017/pharmaloc'),
  JWT_ACCESS_SECRET: z.string().min(32, 'JWT_ACCESS_SECRET doit faire 32 caractères minimum'),
  JWT_REFRESH_SECRET: z.string().min(32, 'JWT_REFRESH_SECRET doit faire 32 caractères minimum'),
  // Secret dédié aux codes de livraison/retrait. Absent : repli sur JWT_ACCESS_SECRET (changer celui-ci invalide alors les codes en cours).
  ORDER_CODE_SECRET: z.string().min(32, 'ORDER_CODE_SECRET doit faire 32 caractères minimum').optional(),
  // Intégrations (logiciels de pharmacie) : secret de dérivation des secrets de webhook (repli sur JWT_ACCESS_SECRET)
  // et clé de chiffrement (32 octets, base64 ou 64 hex) des identifiants d'API de tiers. Sans clé : « API distante » indisponible.
  INTEGRATION_SECRET: z.string().min(32, 'INTEGRATION_SECRET doit faire 32 caractères minimum').optional(),
  INTEGRATION_ENCRYPTION_KEY: z.string().optional(),
  INBOUND_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(120),
  JWT_ACCESS_TTL: z.string().default('15m'),
  JWT_REFRESH_TTL: z.string().default('7d'),
  CORS_ORIGINS: z.string().default('http://localhost:3000'),
  BCRYPT_ROUNDS: z.coerce.number().int().min(4).max(15).default(12),
  RATE_LIMIT_MAX: z.coerce.number().int().positive().default(300),
  // Par IP (partagée : beaucoup d'abonnés mobiles derrière une même IP) ; la connexion a en plus sa limite par IP + email.
  AUTH_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(60),
  LOGIN_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(10),
});

const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  const issues = parsed.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`).join('\n');
  throw new Error(`Configuration d'environnement invalide :\n${issues}`);
}

export const env = parsed.data;
export const isProd = env.NODE_ENV === 'production';
export const corsOrigins = env.CORS_ORIGINS.split(',').map((o) => o.trim()).filter(Boolean);
