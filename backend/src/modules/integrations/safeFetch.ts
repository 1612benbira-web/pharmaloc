import dns from 'node:dns';
import https from 'node:https';
import net from 'node:net';
import { AppError } from '../../utils/AppError';

/** Adresses qu'un serveur public n'a aucune raison de contacter (réseau interne, métadonnées cloud...). */
export function isPrivateIp(ip: string): boolean {
  const v = net.isIP(ip);
  if (v === 4) {
    const [a, b, c] = ip.split('.').map(Number) as [number, number, number];
    return (
      a === 0 || a === 10 || a === 127 || a >= 224 ||
      (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 0 && c === 0) ||
      (a === 192 && b === 168) || (a === 198 && (b === 18 || b === 19))
    );
  }
  if (v === 6) {
    const x = ip.toLowerCase();
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(x);
    if (mapped) return isPrivateIp(mapped[1]!);
    return x === '::' || x === '::1' || x.startsWith('fc') || x.startsWith('fd') || /^fe[89ab]/.test(x) || x.startsWith('ff');
  }
  return true; // adresse illisible : refusée
}

/** URL d'API distante autorisée : https, sans identifiants dans l'URL, hôte non interne. */
export function validateRemoteUrl(raw: string): URL {
  let u: URL;
  try { u = new URL(raw); } catch { throw AppError.validation([{ path: 'baseUrl', message: 'URL invalide' }]); }
  if (u.protocol !== 'https:') throw AppError.validation([{ path: 'baseUrl', message: 'Seules les adresses https:// sont acceptées' }]);
  if (u.username || u.password) throw AppError.validation([{ path: 'baseUrl', message: 'Pas d’identifiants dans l’URL : utilisez les champs prévus' }]);
  const host = u.hostname.replace(/^\[|\]$/g, '');
  if (host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal') || (net.isIP(host) && isPrivateIp(host))) {
    throw AppError.validation([{ path: 'baseUrl', message: 'Adresse interne refusée' }]);
  }
  return u;
}

export interface FetchOptions { headers?: Record<string, string>; timeoutMs?: number; maxBytes?: number }
export type JsonFetcher = (url: URL, opts?: FetchOptions) => Promise<unknown>;

/**
 * GET JSON sécurisé. Chaque adresse résolue est vérifiée AU MOMENT de la connexion (protège aussi du « DNS rebinding »),
 * redirections refusées, délai et taille de réponse bornés.
 */
export const fetchJson: JsonFetcher = (url, opts = {}) =>
  new Promise((resolve, reject) => {
    const maxBytes = opts.maxBytes ?? 5 * 1024 * 1024;
    const req = https.request(
      url,
      {
        method: 'GET',
        headers: { accept: 'application/json', 'user-agent': 'PharmaLoc-Integration/1.0', ...(opts.headers ?? {}) },
        timeout: opts.timeoutMs ?? 15000,
        lookup: (host, o, cb) => {
          dns.lookup(host, { all: true }, (err, addrs) => {
            if (err) return cb(err, '', 4);
            if (!addrs.length || addrs.some((a) => isPrivateIp(a.address))) return cb(new Error('Adresse interne refusée'), '', 4);
            const a = addrs[0]!;
            if ((o as { all?: boolean }).all) return (cb as unknown as (e: null, r: dns.LookupAddress[]) => void)(null, addrs);
            cb(null, a.address, a.family);
          });
        },
      },
      (res) => {
        const status = res.statusCode ?? 0;
        if (status >= 300 && status < 400) { res.resume(); return reject(new Error('Redirection refusée')); }
        if (status < 200 || status >= 300) { res.resume(); return reject(new Error(`Le logiciel a répondu HTTP ${status}`)); }
        const chunks: Buffer[] = [];
        let size = 0;
        res.on('data', (c: Buffer) => {
          size += c.length;
          if (size > maxBytes) { req.destroy(new Error('Réponse trop volumineuse')); return; }
          chunks.push(c);
        });
        res.on('end', () => {
          try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); } catch { reject(new Error('Réponse non JSON')); }
        });
      },
    );
    req.on('timeout', () => req.destroy(new Error('Délai dépassé')));
    req.on('error', reject);
    req.end();
  });
