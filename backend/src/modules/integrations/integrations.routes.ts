import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../../utils/asyncHandler';
import { AppError } from '../../utils/AppError';
import { idParams, objectIdSchema } from '../../utils/ids';
import { validate } from '../../middleware/validate';
import { authenticate, authorize } from '../../middleware/auth';
import { requirePharmacyId } from '../../middleware/scope';
import { IntegrationUnmatched, ExternalProductMap } from '../../models/Integration';
import { audit } from '../../services/audit.service';
import { integrationService, loadOwned, present } from './integration.service';
import { syncService } from './sync.service';

const str = (n: number) => z.string().trim().min(1).max(n);
const fieldMapSchema = z.object({
  itemsPath: z.string().trim().max(100).optional(),
  code: str(100), barcode: str(100).optional(), name: str(100).optional(), quantity: str(100),
  price: str(100).optional(), batchNumber: str(100).optional(), expirationDate: str(100).optional(),
}).strict();
const configSchema = z.object({
  baseUrl: z.string().trim().max(300),
  path: z.string().trim().max(200),
  authType: z.enum(['none', 'bearer', 'header', 'basic']),
  authHeaderName: z.string().trim().max(60),
  pollMinutes: z.number().int().min(5).max(1440),
  mode: z.enum(['snapshot', 'delta']),
}).partial().strict();
const credentialsSchema = z.object({ token: z.string().min(1).max(500), username: z.string().min(1).max(200), password: z.string().min(1).max(500) }).partial().strict();

const createSchema = z.object({
  type: z.enum(['webhook', 'api_pull', 'agent', 'csv_import']),
  name: str(80),
  zeroMissing: z.boolean().optional(),
  fieldMap: fieldMapSchema.optional(),
  config: configSchema.optional(),
  credentials: credentialsSchema.optional(),
  pharmacyId: objectIdSchema.optional(),
}).strict().superRefine((v, ctx) => {
  if (v.type !== 'api_pull') return;
  if (!v.config?.baseUrl) return void ctx.addIssue({ code: 'custom', path: ['config', 'baseUrl'], message: 'Adresse de l’API requise' });
  const t = v.config.authType ?? 'none';
  if ((t === 'bearer' || t === 'header') && !v.credentials?.token) ctx.addIssue({ code: 'custom', path: ['credentials', 'token'], message: 'Jeton / clé d’API requis' });
  if (t === 'header' && !v.config.authHeaderName) ctx.addIssue({ code: 'custom', path: ['config', 'authHeaderName'], message: 'Nom de l’en-tête requis' });
  if (t === 'basic' && (!v.credentials?.username || !v.credentials?.password)) ctx.addIssue({ code: 'custom', path: ['credentials'], message: 'Identifiant et mot de passe requis' });
});
const patchSchema = z.object({
  name: str(80).optional(), status: z.enum(['active', 'paused']).optional(), zeroMissing: z.boolean().optional(),
  fieldMap: fieldMapSchema.nullable().optional(), config: configSchema.optional(), credentials: credentialsSchema.optional(),
}).strict();
const codeParams = z.object({ id: objectIdSchema, code: z.string().min(1).max(64) });

/** Gestion des connexions logiciel par la pharmacie (JWT). Les points d'entrée des logiciels sont dans inbound.routes.ts. */
export const integrationsRoutes = Router();
integrationsRoutes.use(authenticate, authorize('PHARMACIST', 'ADMIN'));

integrationsRoutes.get('/', asyncHandler(async (req: Request, res: Response) => {
  res.json({ data: await integrationService.list(requirePharmacyId(req, req.query.pharmacyId as string | undefined)) });
}));

integrationsRoutes.post('/', validate({ body: createSchema }), asyncHandler(async (req: Request, res: Response) => {
  const { pharmacyId, ...body } = req.body;
  res.status(201).json({ data: await integrationService.create(req.auth!, requirePharmacyId(req, pharmacyId), body) });
}));

integrationsRoutes.patch('/:id', validate({ params: idParams, body: patchSchema }), asyncHandler(async (req: Request, res: Response) => {
  res.json({ data: await integrationService.update(req.auth!, String(req.params.id), req.body) });
}));

integrationsRoutes.post('/:id/rotate', validate({ params: idParams }), asyncHandler(async (req: Request, res: Response) => {
  res.json({ data: { secrets: await integrationService.rotate(req.auth!, String(req.params.id)) } });
}));

integrationsRoutes.delete('/:id', validate({ params: idParams }), asyncHandler(async (req: Request, res: Response) => {
  await integrationService.remove(req.auth!, String(req.params.id));
  res.json({ data: { deleted: true } });
}));

integrationsRoutes.post('/:id/sync', validate({ params: idParams }), asyncHandler(async (req: Request, res: Response) => {
  const i = await loadOwned(String(req.params.id), req.auth!);
  if (i.type !== 'api_pull') throw AppError.conflict('La synchronisation manuelle ne concerne que les connexions « API du logiciel »');
  res.json({ data: await integrationService.pull(String(i._id)) });
}));

integrationsRoutes.post('/:id/import', validate({ params: idParams, body: z.object({
  csv: z.string().min(1).max(2_000_000),
  mode: z.enum(['snapshot', 'delta']).optional(),
  columns: z.object({ code: str(100), name: str(100), quantity: str(100), price: str(100), batchNumber: str(100), expirationDate: str(100) }).partial().strict().optional(),
}).strict() }), asyncHandler(async (req: Request, res: Response) => {
  const i = await loadOwned(String(req.params.id), req.auth!);
  if (i.type !== 'csv_import') throw AppError.conflict('L’import de fichier ne concerne que les connexions « Import de fichier »');
  if (i.status === 'paused') throw AppError.conflict('Cette connexion est en pause');
  const r = await integrationService.importCsv(String(i._id), req.body.csv, req.body.columns, req.body.mode);
  await audit({ action: 'integration.import', userId: req.auth!.id, entity: 'Integration', entityId: String(i._id), metadata: { received: r.received, applied: r.applied } });
  res.json({ data: r });
}));

integrationsRoutes.get('/:id/runs', validate({ params: idParams }), asyncHandler(async (req: Request, res: Response) => {
  await loadOwned(String(req.params.id), req.auth!);
  res.json({ data: await integrationService.runs(String(req.params.id)) });
}));

integrationsRoutes.get('/:id/unmatched', validate({ params: idParams }), asyncHandler(async (req: Request, res: Response) => {
  await loadOwned(String(req.params.id), req.auth!);
  res.json({ data: await IntegrationUnmatched.find({ integrationId: String(req.params.id), status: 'open' }).sort({ lastSeenAt: -1 }).limit(200).lean() });
}));

integrationsRoutes.post('/:id/unmatched/:code/map', validate({ params: codeParams, body: z.object({ medicineId: objectIdSchema }).strict() }), asyncHandler(async (req: Request, res: Response) => {
  await loadOwned(String(req.params.id), req.auth!);
  const r = await syncService.mapUnmatched(String(req.params.id), String(req.params.code), req.body.medicineId);
  await audit({ action: 'integration.map_product', userId: req.auth!.id, entity: 'Integration', entityId: String(req.params.id), metadata: { code: req.params.code, medicineId: req.body.medicineId } });
  res.json({ data: r });
}));

integrationsRoutes.post('/:id/unmatched/:code/ignore', validate({ params: codeParams }), asyncHandler(async (req: Request, res: Response) => {
  await loadOwned(String(req.params.id), req.auth!);
  await IntegrationUnmatched.updateOne({ integrationId: String(req.params.id), externalCode: String(req.params.code) }, { $set: { status: 'ignored' } });
  res.json({ data: { ignored: true } });
}));

/** Associations existantes (pour corriger une erreur d'association). */
integrationsRoutes.get('/:id/mappings', validate({ params: idParams }), asyncHandler(async (req: Request, res: Response) => {
  await loadOwned(String(req.params.id), req.auth!);
  res.json({ data: await ExternalProductMap.find({ integrationId: String(req.params.id) }).populate('medicineId', 'name dosage barcode').sort({ updatedAt: -1 }).limit(200).lean() });
}));

export { present };
