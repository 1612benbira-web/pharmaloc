import { Types } from 'mongoose';
import { Integration, IntegrationEvent, ExternalProductMap, IntegrationRun, IntegrationUnmatched, type IntegrationType } from '../../models/Integration';
import { AppError } from '../../utils/AppError';
import { logger } from '../../utils/logger';
import { audit } from '../../services/audit.service';
import { notify } from '../../services/notification.service';
import type { AuthUser } from '../../middleware/auth';
import { decryptJson, deriveWebhookSecret, encryptJson, encryptionAvailable, newAgentKey } from './crypto';
import { csvToRaw, extractRawItems, normalizeItems, type FieldMap } from './mapping';
import { fetchJson, validateRemoteUrl, type JsonFetcher } from './safeFetch';
import { syncService, type SyncResult } from './sync.service';

export const MAX_INTEGRATIONS_PER_PHARMACY = 5;
const MAX_FAILURES = 5;
const AGENT_SILENCE_MS = 24 * 60 * 60 * 1000;
const FORBIDDEN_HEADERS = new Set(['host', 'content-length', 'transfer-encoding', 'connection', 'cookie']);

// l'appel HTTP sortant est remplaçable (tests, évolutions) sans toucher au reste
let jsonFetcher: JsonFetcher = fetchJson;
export const setJsonFetcher = (f: JsonFetcher) => { jsonFetcher = f; };

type IntegrationLean = NonNullable<Awaited<ReturnType<typeof loadRaw>>>;
const loadRaw = (id: string) => (Types.ObjectId.isValid(id) ? Integration.findById(id).lean() : Promise.resolve(null));

export interface ApiPullConfig { baseUrl: string; path?: string; authType: 'none' | 'bearer' | 'header' | 'basic'; authHeaderName?: string; pollMinutes: number; mode: 'snapshot' | 'delta' }

/** Vue publique : jamais d'identifiants, de hachage ni de secret. */
export function present(i: IntegrationLean) {
  return {
    id: String(i._id),
    pharmacyId: String(i.pharmacyId),
    type: i.type as IntegrationType,
    name: i.name,
    status: i.status,
    zeroMissing: i.zeroMissing,
    fieldMap: i.fieldMap ?? null,
    config: i.config ?? null,
    webhookPath: i.type === 'webhook' ? `/api/webhooks/integrations/${i._id}` : undefined,
    agentKeyPrefix: i.agentKeyPrefix,
    lastSyncAt: i.lastSyncAt,
    lastSeenAt: i.lastSeenAt,
    lastStatus: i.lastStatus,
    lastError: i.lastError,
    consecutiveFailures: i.consecutiveFailures,
    stats: i.stats,
    createdAt: i.createdAt,
  };
}

/** Un pharmacien n'atteint que les intégrations de SA pharmacie (404 sinon : on ne révèle pas l'existence). */
export async function loadOwned(id: string, auth: AuthUser) {
  const i = await loadRaw(id);
  if (!i || (auth.role === 'PHARMACIST' && String(i.pharmacyId) !== auth.pharmacyId)) throw AppError.notFound('Intégration introuvable');
  return i;
}

function buildHeaders(i: { config?: unknown; credentialsEnc?: string | null }): Record<string, string> {
  const cfg = (i.config ?? {}) as ApiPullConfig;
  if (cfg.authType === 'none' || !cfg.authType) return {};
  if (!i.credentialsEnc) throw new Error('Identifiants manquants');
  const c = decryptJson<{ token?: string; username?: string; password?: string }>(i.credentialsEnc);
  if (cfg.authType === 'bearer') return { authorization: `Bearer ${c.token ?? ''}` };
  if (cfg.authType === 'basic') return { authorization: `Basic ${Buffer.from(`${c.username ?? ''}:${c.password ?? ''}`).toString('base64')}` };
  const name = (cfg.authHeaderName ?? '').toLowerCase();
  if (!/^[a-z0-9-]{1,60}$/.test(name) || FORBIDDEN_HEADERS.has(name)) throw new Error('Nom d’en-tête d’authentification invalide');
  return { [name]: c.token ?? '' };
}

export const integrationService = {
  async list(pharmacyId: string) {
    const rows = await Integration.find({ pharmacyId }).sort({ createdAt: -1 }).lean();
    const open = await IntegrationUnmatched.aggregate([{ $match: { integrationId: { $in: rows.map((r) => r._id) }, status: 'open' } }, { $group: { _id: '$integrationId', n: { $sum: 1 } } }]);
    return rows.map((r) => ({ ...present(r), unmatchedCount: open.find((o) => String(o._id) === String(r._id))?.n ?? 0 }));
  },

  /** Crée une intégration ; les secrets ne sont montrés QU'ICI (et à la rotation). */
  async create(auth: AuthUser, pharmacyId: string, body: { type: IntegrationType; name: string; zeroMissing?: boolean; fieldMap?: FieldMap; config?: Partial<ApiPullConfig>; credentials?: { token?: string; username?: string; password?: string } }) {
    if ((await Integration.countDocuments({ pharmacyId })) >= MAX_INTEGRATIONS_PER_PHARMACY) throw AppError.conflict(`Maximum ${MAX_INTEGRATIONS_PER_PHARMACY} connexions par pharmacie`);
    const doc: Record<string, unknown> = { pharmacyId, type: body.type, name: body.name, zeroMissing: !!body.zeroMissing, fieldMap: body.fieldMap, createdBy: auth.id };
    if (body.type === 'api_pull') {
      if (!encryptionAvailable() && body.config?.authType && body.config.authType !== 'none') throw new AppError(501, 'NOT_CONFIGURED', 'Le chiffrement des identifiants n’est pas configuré sur ce serveur : connexion à une API protégée indisponible');
      const url = validateRemoteUrl(body.config?.baseUrl ?? '');
      doc.config = { baseUrl: url.origin + (url.pathname === '/' ? '' : url.pathname.replace(/\/$/, '')), path: body.config?.path ?? '', authType: body.config?.authType ?? 'none', authHeaderName: body.config?.authHeaderName, pollMinutes: body.config?.pollMinutes ?? 15, mode: body.config?.mode ?? 'snapshot' } satisfies ApiPullConfig;
      if (body.config?.authType && body.config.authType !== 'none') doc.credentialsEnc = encryptJson(body.credentials ?? {});
    }
    const created = await Integration.create(doc);
    const id = String(created._id);
    const secrets: { webhookSecret?: string; agentKey?: string } = {};
    if (body.type === 'webhook') secrets.webhookSecret = deriveWebhookSecret(id, 1);
    if (body.type === 'agent') {
      const k = newAgentKey(id);
      await Integration.updateOne({ _id: created._id }, { $set: { agentKeyHash: k.hash, agentKeyPrefix: k.prefix } });
      secrets.agentKey = k.key;
    }
    await audit({ action: 'integration.create', userId: auth.id, entity: 'Integration', entityId: id, metadata: { type: body.type, name: body.name } });
    return { integration: present((await loadRaw(id))!), secrets };
  },

  async update(auth: AuthUser, id: string, patch: { name?: string; status?: 'active' | 'paused'; zeroMissing?: boolean; fieldMap?: FieldMap | null; config?: Partial<ApiPullConfig>; credentials?: { token?: string; username?: string; password?: string } }) {
    const cur = await loadOwned(id, auth);
    const $set: Record<string, unknown> = {};
    if (patch.name !== undefined) $set.name = patch.name;
    if (patch.status !== undefined) { $set.status = patch.status; if (patch.status === 'active') { $set.consecutiveFailures = 0; } }
    if (patch.zeroMissing !== undefined) $set.zeroMissing = patch.zeroMissing;
    if (patch.fieldMap !== undefined) $set.fieldMap = patch.fieldMap;
    if (patch.config && cur.type === 'api_pull') {
      const merged = { ...(cur.config as ApiPullConfig), ...patch.config };
      validateRemoteUrl(merged.baseUrl);
      $set.config = merged;
    }
    if (patch.credentials && cur.type === 'api_pull') $set.credentialsEnc = encryptJson(patch.credentials);
    await Integration.updateOne({ _id: cur._id }, { $set });
    await audit({ action: 'integration.update', userId: auth.id, entity: 'Integration', entityId: id, metadata: { fields: Object.keys($set).filter((k) => k !== 'credentialsEnc') , credentialsChanged: 'credentialsEnc' in $set } });
    return present((await loadRaw(id))!);
  },

  /** Nouveau secret / nouvelle clé : l'ancien cesse de fonctionner immédiatement. */
  async rotate(auth: AuthUser, id: string) {
    const cur = await loadOwned(id, auth);
    const secrets: { webhookSecret?: string; agentKey?: string } = {};
    if (cur.type === 'webhook') {
      const v = (cur.secretVersion ?? 1) + 1;
      await Integration.updateOne({ _id: cur._id }, { $set: { secretVersion: v } });
      secrets.webhookSecret = deriveWebhookSecret(id, v);
    } else if (cur.type === 'agent') {
      const k = newAgentKey(id);
      await Integration.updateOne({ _id: cur._id }, { $set: { agentKeyHash: k.hash, agentKeyPrefix: k.prefix } });
      secrets.agentKey = k.key;
    } else throw AppError.conflict('Ce type de connexion n’a pas de secret à renouveler');
    await audit({ action: 'integration.rotate', userId: auth.id, entity: 'Integration', entityId: id });
    return secrets;
  },

  async remove(auth: AuthUser, id: string) {
    const cur = await loadOwned(id, auth);
    await Promise.all([
      Integration.deleteOne({ _id: cur._id }),
      ExternalProductMap.deleteMany({ integrationId: cur._id }),
      IntegrationUnmatched.deleteMany({ integrationId: cur._id }),
      IntegrationRun.deleteMany({ integrationId: cur._id }),
      IntegrationEvent.deleteMany({ integrationId: cur._id }),
    ]);
    await audit({ action: 'integration.delete', userId: auth.id, entity: 'Integration', entityId: id, metadata: { type: cur.type, name: cur.name } });
  },

  /** Interroge l'API du logiciel (type api_pull). Les échecs répétés mettent la connexion en erreur et préviennent la pharmacie. */
  async pull(id: string): Promise<SyncResult> {
    const i = await Integration.findById(id).select('+credentialsEnc').lean();
    if (!i || i.type !== 'api_pull') throw AppError.notFound('Intégration introuvable');
    const cfg = i.config as ApiPullConfig;
    try {
      const base = validateRemoteUrl(cfg.baseUrl);
      const url = new URL((cfg.path ?? '').replace(/^\/+/, ''), base.href.endsWith('/') ? base.href : `${base.href}/`);
      if (url.origin !== base.origin) throw new Error('Chemin hors de l’adresse du logiciel');
      const payload = await jsonFetcher(url, { headers: buildHeaders(i) });
      const { items, errors } = normalizeItems(extractRawItems(payload, i.fieldMap as FieldMap | undefined), i.fieldMap as FieldMap | undefined);
      return await syncService.apply(id, { mode: cfg.mode ?? 'snapshot', items, source: 'api_pull', parseErrors: errors.map((e) => `${e.code ?? `ligne ${e.index + 1}`} : ${e.message}`) });
    } catch (err) {
      const msg = (err instanceof Error ? err.message : String(err)).slice(0, 250);
      const failures = (i.consecutiveFailures ?? 0) + 1;
      await Integration.updateOne({ _id: id }, { $set: { lastStatus: 'error', lastError: msg, consecutiveFailures: failures, ...(failures >= MAX_FAILURES ? { status: 'error' } : {}) } });
      if (failures === MAX_FAILURES) {
        await notify.pharmacy(i.pharmacyId, { type: 'integration.error', title: 'Synchronisation interrompue', message: `La connexion « ${i.name} » a échoué ${MAX_FAILURES} fois de suite (${msg}). Vérifiez-la dans Connexions logiciel.`, data: { integrationId: id } });
      }
      throw err instanceof AppError ? err : AppError.badRequest(`Synchronisation impossible : ${msg}`);
    }
  },

  /** Import manuel d'un export CSV du logiciel (cas C sans installation). */
  async importCsv(id: string, csv: string, columns?: Parameters<typeof csvToRaw>[1], mode: 'snapshot' | 'delta' = 'delta') {
    const { raw, missing } = csvToRaw(csv, columns);
    if (missing.length) throw AppError.validation([{ path: 'csv', message: `Colonne(s) introuvable(s) : ${missing.map((m) => (m === 'code' ? 'code produit / code-barres' : 'quantité')).join(', ')}` }]);
    const { items, errors } = normalizeItems(raw);
    return syncService.apply(id, { mode, items, source: 'csv_import', parseErrors: errors.map((e) => `${e.code ?? `ligne ${e.index + 2}`} : ${e.message}`) });
  },

  async runs(id: string) {
    return IntegrationRun.find({ integrationId: id }).sort({ createdAt: -1 }).limit(30).lean();
  },
};

/** Tâche d'entretien : relève les API distantes échues. */
export async function pullDueIntegrations() {
  const rows = await Integration.find({ type: 'api_pull', status: 'active' }).select('_id config lastSyncAt').lean();
  let ok = 0, failed = 0;
  for (const r of rows) {
    const every = ((r.config as ApiPullConfig | undefined)?.pollMinutes ?? 15) * 60 * 1000;
    if (r.lastSyncAt && Date.now() - r.lastSyncAt.getTime() < every) continue;
    try { await integrationService.pull(String(r._id)); ok++; } catch (err) { failed++; logger.warn('Relève d’API distante en échec', { integrationId: String(r._id), error: String(err) }); }
  }
  return { ok, failed };
}

/** Purge les événements et journaux de plus de 30 jours (remplace un index TTL, non pris en charge partout). */
export async function purgeIntegrationLogs(days = 30) {
  const cutoff = new Date(Date.now() - days * 86400 * 1000);
  const [events, runs] = await Promise.all([IntegrationEvent.deleteMany({ createdAt: { $lt: cutoff } }), IntegrationRun.deleteMany({ createdAt: { $lt: cutoff } })]);
  return { events: events.deletedCount, runs: runs.deletedCount };
}

/** Prévient (une fois par panne) la pharmacie dont l'agent n'a plus donné signe de vie depuis 24 h. */
export async function notifySilentAgents() {
  const cutoff = new Date(Date.now() - AGENT_SILENCE_MS);
  const silent = await Integration.find({ type: 'agent', status: 'active', lastSeenAt: { $lt: cutoff }, staleNotifiedAt: { $exists: false } }).select('_id name pharmacyId').lean();
  for (const s of silent) {
    await notify.pharmacy(s.pharmacyId, { type: 'integration.silent', title: 'Agent de synchronisation silencieux', message: `L'agent « ${s.name} » n'a pas contacté PharmaLoc depuis plus de 24 h : le stock affiché peut être périmé. Vérifiez que l'ordinateur et l'agent sont allumés.`, data: { integrationId: String(s._id) } });
    await Integration.updateOne({ _id: s._id }, { $set: { staleNotifiedAt: new Date() } });
  }
  return silent.length;
}
