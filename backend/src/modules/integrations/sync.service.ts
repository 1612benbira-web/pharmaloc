import { Types } from 'mongoose';
import { Medicine } from '../../models/Medicine';
import { Stock } from '../../models/Stock';
import { ExternalProductMap, Integration, IntegrationLock, IntegrationRun, IntegrationUnmatched } from '../../models/Integration';
import { AppError } from '../../utils/AppError';
import { logger } from '../../utils/logger';
import { stockService } from '../stock/stock.service';
import type { NormalizedItem } from './mapping';

export type SyncSource = 'webhook' | 'api_pull' | 'agent' | 'csv_import';
export interface SyncInput {
  mode: 'snapshot' | 'delta';
  items: NormalizedItem[];
  occurredAt?: Date;
  source: SyncSource;
  /** erreurs de lecture déjà constatées en amont (lignes illisibles) */
  parseErrors?: string[];
}
export interface SyncResult {
  received: number;
  applied: number;
  unchanged: number;
  unmatched: number;
  stale: number;
  errors: string[];
  warnings: string[];
}

/** Date de péremption posée quand le logiciel n'en fournit pas : fixe (donc un seul lot « sans date » par produit). */
export const UNKNOWN_EXPIRY = new Date('2099-12-31T00:00:00Z');
export const UNKNOWN_BATCH = 'SYNC-SANS-DATE';
const LOCK_MS = 2 * 60 * 1000;

async function acquireLock(pharmacyId: Types.ObjectId) {
  const now = new Date();
  try {
    await IntegrationLock.findOneAndUpdate({ _id: pharmacyId, expiresAt: { $lt: now } }, { $set: { expiresAt: new Date(now.getTime() + LOCK_MS) } }, { upsert: true });
  } catch (err) {
    if ((err as { code?: number }).code === 11000) throw AppError.tooMany('Une synchronisation est déjà en cours pour cette pharmacie, réessayez dans un instant');
    throw err;
  }
}
const releaseLock = (pharmacyId: Types.ObjectId) => IntegrationLock.deleteOne({ _id: pharmacyId }).catch(() => undefined);

type Ctx = { integrationId: string; pharmacyId: string; source: SyncSource };

/** Écritures groupées par tranches de 100 : sans effet sur MongoDB, mais évite le coût superlinéaire de certains serveurs compatibles. */
async function bulkInChunks<Op>(ops: Op[], run: (slice: Op[]) => Promise<unknown>, size = 100) {
  for (let i = 0; i < ops.length; i += size) await run(ops.slice(i, i + size));
}

/** Aligne la quantité d'UN produit sur celle du logiciel, sans jamais descendre sous les réservations en cours. */
type StockLean = { _id: unknown; quantity: number; reservedQuantity: number; unitPrice: number };
async function applyQuantity(ctx: Ctx, medicineId: Types.ObjectId, item: { code: string; quantity: number; price?: number; batchNumber?: string; expirationDate?: Date }, preloaded?: StockLean | null) {
  // `preloaded` : stock déjà lu en lot (une requête pour tout l'envoi) ; undefined = à lire ici
  const stock = preloaded !== undefined ? preloaded : ((await Stock.findOne({ pharmacyId: ctx.pharmacyId, medicineId }).lean()) as StockLean | null);
  const current = stock?.quantity ?? 0;
  const reserved = stock?.reservedQuantity ?? 0;
  let target = item.quantity;
  let warning: string | undefined;
  if (target < reserved) {
    warning = `${item.code} : quantité du logiciel (${target}) inférieure aux ${reserved} unité(s) réservées par des commandes en cours ; stock ramené à ${reserved}`;
    target = reserved;
  }
  const delta = target - current;
  const sref = { reference: `SYNC-${ctx.integrationId}`, note: `Synchronisation (${ctx.source})` };
  let changed = false;
  if (delta > 0) {
    await stockService.receive(
      { pharmacyId: ctx.pharmacyId, medicineId: String(medicineId), quantity: delta, batchNumber: item.batchNumber ?? UNKNOWN_BATCH, expirationDate: item.expirationDate ?? UNKNOWN_EXPIRY },
      sref,
      'adjustment',
    );
    changed = true;
  } else if (delta < 0 && stock) {
    await stockService.consume(String(stock._id), -delta, sref, { type: 'adjustment' });
    changed = true;
  }
  if (item.price !== undefined && item.price > 0 && (!stock || stock.unitPrice !== item.price)) {
    const r = await Stock.updateOne({ pharmacyId: ctx.pharmacyId, medicineId, unitPrice: { $ne: item.price } }, { $set: { unitPrice: item.price } });
    if (r.modifiedCount) changed = true;
  }
  return { changed, warning };
}

export const syncService = {
  /**
   * Cœur commun aux 4 portes d'entrée (webhook, API distante, agent, import CSV).
   * - un produit est relié à notre catalogue par correspondance enregistrée, sinon par code-barres ; à défaut il est mis de côté
   *   (« à associer ») sans rien casser ;
   * - un événement plus ancien que le dernier appliqué pour ce produit est ignoré (réception dans le désordre) ;
   * - le logiciel de la pharmacie n'est jamais modifié.
   */
  async apply(integrationId: string, input: SyncInput): Promise<SyncResult> {
    const started = Date.now();
    const integration = await Integration.findById(integrationId).lean();
    if (!integration) throw AppError.notFound('Intégration introuvable');
    const pharmacyId = integration.pharmacyId as Types.ObjectId;
    await acquireLock(pharmacyId);
    const result: SyncResult = { received: input.items.length, applied: 0, unchanged: 0, unmatched: 0, stale: 0, errors: [...(input.parseErrors ?? [])], warnings: [] };
    const ctx: Ctx = { integrationId, pharmacyId: String(pharmacyId), source: input.source };
    const at = input.occurredAt ?? new Date();
    let fatal: string | undefined;
    try {
      // dernier gagne si un code est répété dans le même envoi
      const byCode = new Map<string, NormalizedItem>();
      for (const it of input.items) byCode.set(it.code, it);
      if (byCode.size < input.items.length) result.warnings.push('Codes répétés dans l’envoi : la dernière ligne de chaque code est retenue');
      const codes = [...byCode.keys()];

      const maps = await ExternalProductMap.find({ integrationId, externalCode: { $in: codes } }).lean();
      const mapByCode = new Map(maps.map((m) => [m.externalCode, m]));
      const toMatch = [...byCode.values()].filter((i) => !mapByCode.has(i.code));
      const barcodes = [...new Set(toMatch.map((i) => i.barcode ?? i.code))];
      const meds = barcodes.length ? await Medicine.find({ barcode: { $in: barcodes } }).select('_id barcode').lean() : [];
      const medByBarcode = new Map(meds.map((m) => [m.barcode as string, m._id as Types.ObjectId]));

      // Chargements GROUPÉS (une requête pour tout l'envoi) : indispensable pour des milliers de produits
      const resolved = new Map<string, Types.ObjectId>();
      for (const item of byCode.values()) {
        const id = mapByCode.get(item.code)?.medicineId ?? medByBarcode.get(item.barcode ?? item.code);
        if (id) resolved.set(item.code, id as Types.ObjectId);
      }
      const stocks = resolved.size ? await Stock.find({ pharmacyId, medicineId: { $in: [...resolved.values()] } }).select('quantity reservedQuantity unitPrice medicineId').lean() : [];
      const stockByMed = new Map(stocks.map((s) => [String(s.medicineId), s as unknown as StockLean]));
      const unmatchedItems: NormalizedItem[] = [];
      const mapOps: Parameters<typeof ExternalProductMap.bulkWrite>[0] = [];

      for (const item of byCode.values()) {
        try {
          const medicineId = resolved.get(item.code);
          if (!medicineId) { unmatchedItems.push(item); continue; }
          const map = mapByCode.get(item.code);
          if (map?.lastEventAt && at < map.lastEventAt) { result.stale++; continue; }
          const r = await applyQuantity(ctx, medicineId, item, stockByMed.get(String(medicineId)) ?? null);
          if (r.warning) result.warnings.push(r.warning);
          r.changed ? result.applied++ : result.unchanged++;
          mapOps.push({ updateOne: { filter: { integrationId: new Types.ObjectId(integrationId), externalCode: item.code }, update: { $set: { medicineId, lastEventAt: at, lastQuantity: item.quantity }, $setOnInsert: { source: 'auto' } }, upsert: true } });
        } catch (err) {
          result.errors.push(`${item.code} : ${err instanceof AppError ? err.message : 'erreur inattendue'}`);
          if (!(err instanceof AppError)) logger.error('Synchronisation : erreur sur un produit', { integrationId, code: item.code, error: String(err) });
        }
      }
      await bulkInChunks(mapOps, (slice) => ExternalProductMap.bulkWrite(slice, { ordered: false }));

      if (unmatchedItems.length) {
        const prev = await IntegrationUnmatched.find({ integrationId, externalCode: { $in: unmatchedItems.map((i) => i.code) } }).select('externalCode status').lean();
        const ignored = new Set(prev.filter((p) => p.status === 'ignored').map((p) => p.externalCode));
        const unmatchedOps: Parameters<typeof IntegrationUnmatched.bulkWrite>[0] = unmatchedItems.map((item) => ({
            updateOne: {
              filter: { integrationId: new Types.ObjectId(integrationId), externalCode: item.code },
              update: { $set: { name: item.name, quantity: item.quantity, price: item.price, batchNumber: item.batchNumber, expirationDate: item.expirationDate, lastSeenAt: new Date() }, $inc: { seenCount: 1 }, $setOnInsert: { status: 'open' } },
              upsert: true,
            },
          }));
        await bulkInChunks(unmatchedOps, (slice) => IntegrationUnmatched.bulkWrite(slice, { ordered: false }));
        result.unmatched = unmatchedItems.filter((i) => !ignored.has(i.code)).length;
      }

      // liste COMPLÈTE garantie par le logiciel : les produits reliés qui n'y figurent plus passent à 0
      if (input.mode === 'snapshot' && integration.zeroMissing) {
        const seen = new Set(codes);
        const all = await ExternalProductMap.find({ integrationId, lastQuantity: { $gt: 0 } }).lean();
        for (const m of all) {
          if (seen.has(m.externalCode) || (m.lastEventAt && at < m.lastEventAt)) continue;
          try {
            const r = await applyQuantity(ctx, m.medicineId as Types.ObjectId, { code: m.externalCode, quantity: 0 });
            if (r.warning) result.warnings.push(r.warning);
            if (r.changed) result.applied++;
            await ExternalProductMap.updateOne({ _id: m._id }, { $set: { lastQuantity: 0, lastEventAt: at } });
          } catch (err) {
            result.errors.push(`${m.externalCode} : ${err instanceof AppError ? err.message : 'erreur inattendue'}`);
          }
        }
      }
    } catch (err) {
      fatal = err instanceof Error ? err.message : String(err);
      throw err;
    } finally {
      await releaseLock(pharmacyId);
      await IntegrationRun.create({
        integrationId, source: input.source, mode: input.mode, received: result.received, applied: result.applied, unchanged: result.unchanged,
        unmatched: result.unmatched, stale: result.stale, errorCount: result.errors.length, sampleErrors: result.errors.slice(0, 10).map((e) => e.slice(0, 200)),
        warnings: result.warnings.slice(0, 10).map((e) => e.slice(0, 200)), error: fatal?.slice(0, 300), durationMs: Date.now() - started,
      }).catch(() => undefined);
    }
    await Integration.updateOne(
      { _id: integrationId },
      { $set: { lastSyncAt: new Date(), lastStatus: 'ok', consecutiveFailures: 0 }, $unset: { lastError: 1 }, $inc: { 'stats.runs': 1, 'stats.received': result.received, 'stats.applied': result.applied } },
    );
    // une intégration repassée en « error » repart dès qu'un envoi réussit
    await Integration.updateOne({ _id: integrationId, status: 'error' }, { $set: { status: 'active' } });
    return result;
  },

  /** Le pharmacien associe un produit du logiciel à un médicament du catalogue : la dernière quantité connue est appliquée. */
  async mapUnmatched(integrationId: string, externalCode: string, medicineId: string) {
    const integration = await Integration.findById(integrationId).lean();
    if (!integration) throw AppError.notFound('Intégration introuvable');
    const med = await Medicine.findById(medicineId).select('_id').lean();
    if (!med) throw AppError.notFound('Médicament introuvable');
    const u = await IntegrationUnmatched.findOne({ integrationId, externalCode }).lean();
    if (!u) throw AppError.notFound('Produit introuvable dans la liste à associer');
    await ExternalProductMap.updateOne({ integrationId, externalCode }, { $set: { medicineId: med._id, source: 'manual' } }, { upsert: true });
    await IntegrationUnmatched.deleteOne({ _id: u._id });
    if (u.quantity === undefined || u.quantity === null) return { applied: false };
    const r = await syncService.apply(integrationId, {
      mode: 'delta', source: 'csv_import', occurredAt: new Date(),
      items: [{ code: externalCode, quantity: u.quantity, name: u.name ?? undefined, price: u.price ?? undefined, batchNumber: u.batchNumber ?? undefined, expirationDate: u.expirationDate ?? undefined }],
    });
    return { applied: r.applied > 0, result: r };
  },
};
