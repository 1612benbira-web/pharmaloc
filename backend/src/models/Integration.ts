import { Schema, model } from 'mongoose';

export const INTEGRATION_TYPES = ['webhook', 'api_pull', 'agent', 'csv_import'] as const;
export type IntegrationType = (typeof INTEGRATION_TYPES)[number];

/**
 * Connexion entre une pharmacie et son logiciel de gestion. Lecture seule : PharmaLoc REÇOIT des quantités,
 * il n'écrit jamais dans le logiciel de la pharmacie.
 *  - webhook    : le logiciel pousse des événements signés (cas A)
 *  - api_pull   : PharmaLoc interroge périodiquement l'API du logiciel (cas A)
 *  - agent      : petit programme installé chez la pharmacie, lit sa base ou un export (cas B / C)
 *  - csv_import : import manuel d'un fichier depuis le navigateur (cas C, sans installation)
 */
const integrationSchema = new Schema(
  {
    pharmacyId: { type: Schema.Types.ObjectId, ref: 'Pharmacy', required: true, index: true },
    type: { type: String, enum: INTEGRATION_TYPES, required: true },
    name: { type: String, required: true, trim: true, maxlength: 80 },
    status: { type: String, enum: ['active', 'paused', 'error'], default: 'active' },
    // snapshot absent => produit non touché, sauf si zeroMissing (liste COMPLÈTE garantie par le logiciel)
    zeroMissing: { type: Boolean, default: false },
    // correspondance des champs d'un format propriétaire vers le format PharmaLoc
    fieldMap: { type: Schema.Types.Mixed },
    // api_pull : { baseUrl, path, authType, authHeaderName, pollMinutes, mode }
    config: { type: Schema.Types.Mixed },
    // identifiants de l'API tierce, CHIFFRÉS (AES-256-GCM) ; jamais renvoyés par l'API
    credentialsEnc: { type: String, select: false },
    // webhook : le secret est DÉRIVÉ (id + version) ; la rotation incrémente la version
    secretVersion: { type: Number, default: 1 },
    // agent : seul le hachage de la clé est stocké
    agentKeyHash: { type: String, select: false },
    agentKeyPrefix: { type: String },
    lastSyncAt: { type: Date },
    lastSeenAt: { type: Date },
    staleNotifiedAt: { type: Date },
    lastStatus: { type: String, enum: ['ok', 'error'] },
    lastError: { type: String, maxlength: 300 },
    consecutiveFailures: { type: Number, default: 0 },
    stats: {
      runs: { type: Number, default: 0 },
      received: { type: Number, default: 0 },
      applied: { type: Number, default: 0 },
    },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true },
);
export const Integration = model('Integration', integrationSchema);

/** Événements webhook déjà traités (idempotence) ; purgés au bout de 30 jours par la tâche d'entretien (pas d'index TTL : portable). */
const eventSchema = new Schema({
  integrationId: { type: Schema.Types.ObjectId, required: true },
  eventId: { type: String, required: true },
  createdAt: { type: Date, default: Date.now, index: true },
});
eventSchema.index({ integrationId: 1, eventId: 1 }, { unique: true });
export const IntegrationEvent = model('IntegrationEvent', eventSchema);

/** Correspondance code du logiciel -> médicament PharmaLoc (automatique par code-barres, ou choisie par le pharmacien). */
const mapSchema = new Schema(
  {
    integrationId: { type: Schema.Types.ObjectId, required: true },
    externalCode: { type: String, required: true },
    medicineId: { type: Schema.Types.ObjectId, ref: 'Medicine', required: true },
    source: { type: String, enum: ['auto', 'manual'], default: 'auto' },
    lastEventAt: { type: Date },
    lastQuantity: { type: Number },
  },
  { timestamps: true },
);
mapSchema.index({ integrationId: 1, externalCode: 1 }, { unique: true });
export const ExternalProductMap = model('ExternalProductMap', mapSchema);

/** Produits du logiciel que PharmaLoc ne sait pas relier à son catalogue : le pharmacien les associe ou les ignore. */
const unmatchedSchema = new Schema(
  {
    integrationId: { type: Schema.Types.ObjectId, required: true },
    externalCode: { type: String, required: true },
    name: { type: String },
    quantity: { type: Number },
    price: { type: Number },
    batchNumber: { type: String },
    expirationDate: { type: Date },
    status: { type: String, enum: ['open', 'ignored'], default: 'open' },
    seenCount: { type: Number, default: 0 },
    lastSeenAt: { type: Date },
  },
  { timestamps: true },
);
unmatchedSchema.index({ integrationId: 1, externalCode: 1 }, { unique: true });
export const IntegrationUnmatched = model('IntegrationUnmatched', unmatchedSchema);

/** Journal des synchronisations (30 jours, purgé par la tâche d'entretien). */
const runSchema = new Schema({
  integrationId: { type: Schema.Types.ObjectId, required: true, index: true },
  source: { type: String, required: true },
  mode: { type: String },
  received: { type: Number, default: 0 },
  applied: { type: Number, default: 0 },
  unchanged: { type: Number, default: 0 },
  unmatched: { type: Number, default: 0 },
  stale: { type: Number, default: 0 },
  errorCount: { type: Number, default: 0 },
  sampleErrors: { type: [String], default: [] },
  warnings: { type: [String], default: [] },
  error: { type: String },
  durationMs: { type: Number },
  createdAt: { type: Date, default: Date.now },
});
runSchema.index({ integrationId: 1, createdAt: -1 });
export const IntegrationRun = model('IntegrationRun', runSchema);

/** Verrou court par pharmacie : une seule synchronisation à la fois (évite les doubles applications). */
const lockSchema = new Schema({ _id: { type: Schema.Types.ObjectId }, expiresAt: { type: Date, required: true } });
export const IntegrationLock = model('IntegrationLock', lockSchema);
