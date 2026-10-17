import { Router, type NextFunction, type Request, type Response } from 'express';
import { Types } from 'mongoose';
import { asyncHandler } from '../../utils/asyncHandler';
import { AppError } from '../../utils/AppError';
import { Integration, IntegrationEvent } from '../../models/Integration';
import { Pharmacy } from '../../models/Pharmacy';
import { deriveWebhookSecret, parseAgentKey, safeEqual, sha256, signWebhook } from './crypto';
import { extractRawItems, normalizeItems, parseDate, type FieldMap } from './mapping';
import { syncService, type SyncSource } from './sync.service';

type IntegrationDoc = InstanceType<typeof Integration>;
const MAX_SKEW_S = 300;
const unauthorized = () => new AppError(401, 'INVALID_SIGNATURE', 'Authentification de l’intégration refusée');

/** Corps -> synchronisation. Une liste vide en « snapshot » est refusée : elle mettrait tout le stock à zéro par erreur. */
async function ingest(i: { _id: unknown; fieldMap?: unknown }, body: unknown, source: SyncSource) {
  const fm = (i.fieldMap ?? undefined) as FieldMap | undefined;
  const { items, errors } = normalizeItems(extractRawItems(body, fm), fm);
  const b = (body ?? {}) as Record<string, unknown>;
  const mode = b.mode === 'snapshot' ? 'snapshot' : 'delta';
  if (!items.length) throw AppError.validation([{ path: 'items', message: errors.length ? `Aucun produit valide (${errors[0]!.message})` : 'Aucun produit dans l’envoi' }]);
  const at = parseDate(b.occurredAt);
  const occurredAt = at && at.getTime() <= Date.now() + 5 * 60_000 ? at : undefined; // date future : ignorée
  return syncService.apply(String(i._id), { mode, items, occurredAt, source, parseErrors: errors.map((e) => `${e.code ?? `ligne ${e.index + 1}`} : ${e.message}`) });
}

// ---------------------------------------------------------------- Cas A : webhooks signés
export const webhookRoutes = Router();

/**
 * Le logiciel POSTe `{ eventId, mode, occurredAt?, items:[...] }` avec :
 *   X-PharmaLoc-Timestamp : secondes Unix (rejet au-delà de 5 min : anti-rejeu)
 *   X-PharmaLoc-Signature : sha256=HMAC-SHA256(secret, `${timestamp}.${corpsBrut}`)
 * Un même eventId n'est appliqué qu'une fois (les renvois automatiques du logiciel sont sans danger).
 */
webhookRoutes.post('/:id', asyncHandler(async (req: Request, res: Response) => {
  const id = String(req.params.id);
  const ts = String(req.header('x-pharmaloc-timestamp') ?? '');
  const sig = String(req.header('x-pharmaloc-signature') ?? '').replace(/^sha256=/, '');
  const raw = (req as Request & { rawBody?: Buffer }).rawBody;
  const integration = Types.ObjectId.isValid(id) ? await Integration.findById(id) : null;
  // même réponse pour « inconnue », « mauvais type » et « mauvaise signature » : aucune énumération
  if (!integration || integration.type !== 'webhook' || !raw || !/^\d{9,12}$/.test(ts) || Math.abs(Date.now() / 1000 - Number(ts)) > MAX_SKEW_S) throw unauthorized();
  const expected = signWebhook(deriveWebhookSecret(id, integration.secretVersion ?? 1), ts, raw);
  if (!sig || !safeEqual(sig, expected)) throw unauthorized();
  if (integration.status === 'paused') throw new AppError(409, 'INTEGRATION_PAUSED', 'Cette connexion est en pause');

  const eventId = String((req.body as { eventId?: unknown })?.eventId ?? req.header('x-pharmaloc-event-id') ?? '').trim();
  if (!eventId || eventId.length > 100) throw AppError.validation([{ path: 'eventId', message: 'eventId requis (100 caractères maximum)' }]);
  try {
    await IntegrationEvent.create({ integrationId: integration._id, eventId });
  } catch (err) {
    if ((err as { code?: number }).code === 11000) return void res.json({ data: { duplicate: true } });
    throw err;
  }
  try {
    res.json({ data: await ingest(integration, req.body, 'webhook') });
  } catch (err) {
    await IntegrationEvent.deleteOne({ integrationId: integration._id, eventId }); // échec : le logiciel pourra renvoyer
    throw err;
  }
}));

// ---------------------------------------------------------------- Cas B / C : agent local
declare module 'express-serve-static-core' {
  interface Request { integration?: IntegrationDoc }
}
export const agentRoutes = Router();

async function authenticateAgent(req: Request, _res: Response, next: NextFunction) {
  try {
    const m = /^Bearer (.+)$/.exec(req.header('authorization') ?? '');
    const parsed = m ? parseAgentKey(m[1]!.trim()) : null;
    const i = parsed ? await Integration.findById(parsed.id).select('+agentKeyHash') : null;
    if (!parsed || !i || i.type !== 'agent' || !i.agentKeyHash || !safeEqual(sha256(parsed.secret), i.agentKeyHash)) throw unauthorized();
    if (i.status === 'paused') throw new AppError(403, 'INTEGRATION_PAUSED', 'Cette connexion est en pause');
    await Integration.updateOne({ _id: i._id }, { $set: { lastSeenAt: new Date() }, $unset: { staleNotifiedAt: 1 } });
    req.integration = i;
    next();
  } catch (err) { next(err); }
}
agentRoutes.use(authenticateAgent);

agentRoutes.get('/status', asyncHandler(async (req: Request, res: Response) => {
  const i = req.integration!;
  const ph = await Pharmacy.findById(i.pharmacyId).select('name').lean();
  res.json({ data: { name: i.name, status: i.status, pharmacy: ph?.name, zeroMissing: i.zeroMissing, serverTime: new Date().toISOString() } });
}));

agentRoutes.post('/stock', asyncHandler(async (req: Request, res: Response) => {
  res.json({ data: await ingest(req.integration!, req.body, 'agent') });
}));
