import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { readSource } from './sources.mjs';

const CHUNK = 500; // lots courts : chaque requête reste rapide côté serveur
const hashOf = (it) => createHash('sha1').update(JSON.stringify([it.quantity, it.price ?? '', it.batchNumber ?? '', it.expirationDate ?? ''])).digest('hex');

export function validateConfig(cfg) {
  const errs = [];
  let url;
  try { url = new URL(cfg.serverUrl); } catch { errs.push('serverUrl invalide'); }
  if (url && url.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(url.hostname)) errs.push('serverUrl doit être en https:// (http n’est toléré que pour localhost)');
  if (!/^pla_[0-9a-f]{24}_[A-Za-z0-9_-]{43}$/.test(cfg.agentKey ?? '')) errs.push('agentKey invalide (clé affichée à la création de la connexion dans PharmaLoc)');
  if (!cfg.source || !['csv', 'sql'].includes(cfg.source.type)) errs.push('source.type doit valoir "csv" ou "sql"');
  if (cfg.source?.type === 'csv' && !cfg.source.path) errs.push('source.path requis (chemin du fichier exporté)');
  if (cfg.source?.type === 'sql' && (!cfg.source.driver || !cfg.source.query)) errs.push('source.driver et source.query requis');
  return errs;
}

async function loadState(path) { try { return JSON.parse(await readFile(path, 'utf8')); } catch { return { hashes: {}, lastFullSyncAt: 0 }; } }

/** Envoi d'un lot avec reprises (réseau coupé, 429, 5xx). Une erreur 4xx (clé refusée, pause...) n'est pas rejouée. */
async function post(cfg, body, fetchImpl, delays) {
  let last;
  for (let attempt = 0; attempt <= delays.length; attempt++) {
    try {
      const res = await fetchImpl(new URL('/api/agent/v1/stock', cfg.serverUrl), {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${cfg.agentKey}` },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(60000),
      });
      if (res.ok) return (await res.json()).data;
      const detail = await res.json().catch(() => ({}));
      const msg = detail?.error?.message ?? `HTTP ${res.status}`;
      if (res.status !== 429 && res.status < 500) throw Object.assign(new Error(`PharmaLoc a refusé l'envoi : ${msg}`), { fatal: true });
      last = new Error(msg);
    } catch (e) { if (e.fatal) throw e; last = e; }
    if (attempt < delays.length) await new Promise((r) => setTimeout(r, delays[attempt]));
  }
  throw new Error(`PharmaLoc injoignable : ${last?.message ?? last}`);
}

/**
 * Un cycle : lire la source, ne garder que les lignes modifiées depuis le dernier envoi réussi, envoyer par lots.
 * Un envoi COMPLET (tout le stock) est refait périodiquement pour corriger toute dérive.
 * L'état local n'est mis à jour que pour les lots confirmés par PharmaLoc.
 */
export async function runOnce(cfg, { statePath, fetchImpl = fetch, retryDelaysMs = [1000, 4000, 9000], now = Date.now() } = {}) {
  const errs = validateConfig(cfg);
  if (errs.length) throw new Error(`Configuration invalide : ${errs.join(' ; ')}`);
  const raw = await readSource(cfg.source);
  const state = statePath ? await loadState(statePath) : { hashes: {}, lastFullSyncAt: 0 };
  const items = raw.map((r) => ({ code: r.code, name: r.name || undefined, quantity: r.quantity, price: r.price || undefined, batchNumber: r.batchNumber || undefined, expirationDate: r.expirationDate || undefined })).filter((i) => i.code !== '' && i.code != null);
  const fullDue = !state.lastFullSyncAt || now - state.lastFullSyncAt > (cfg.fullSyncEveryHours ?? 12) * 3600 * 1000;
  const toSend = fullDue ? items : items.filter((i) => state.hashes[i.code] !== hashOf(i));
  const summary = { read: items.length, sent: 0, applied: 0, unchanged: 0, unmatched: 0, stale: 0, errors: [], full: fullDue };
  if (!toSend.length) return summary;
  const occurredAt = new Date(now).toISOString();
  // « snapshot » seulement si tout tient en UN lot (sinon chaque lot passerait pour la liste complète)
  const mode = fullDue && toSend.length <= CHUNK ? 'snapshot' : 'delta';
  for (let i = 0; i < toSend.length; i += CHUNK) {
    const chunk = toSend.slice(i, i + CHUNK);
    const r = await post(cfg, { mode, occurredAt, items: chunk }, fetchImpl, retryDelaysMs);
    for (const c of chunk) state.hashes[c.code] = hashOf(c);
    summary.sent += chunk.length;
    for (const k of ['applied', 'unchanged', 'unmatched', 'stale']) summary[k] += r[k] ?? 0;
    summary.errors.push(...(r.errors ?? []));
  }
  if (fullDue) state.lastFullSyncAt = now;
  if (statePath) await writeFile(statePath, JSON.stringify(state), { mode: 0o600 });
  return summary;
}

export async function checkServer(cfg, fetchImpl = fetch) {
  const res = await fetchImpl(new URL('/api/agent/v1/status', cfg.serverUrl), { headers: { authorization: `Bearer ${cfg.agentKey}` }, signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error(res.status === 401 ? 'Clé refusée par PharmaLoc (clé erronée ou renouvelée)' : res.status === 403 ? 'Connexion en pause côté PharmaLoc' : `HTTP ${res.status}`);
  return (await res.json()).data;
}
