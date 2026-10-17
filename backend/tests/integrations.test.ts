import { beforeEach, describe, expect, it } from 'vitest';
import { Integration, IntegrationUnmatched, ExternalProductMap } from '../src/models/Integration';
import { Medicine } from '../src/models/Medicine';
import { Notification } from '../src/models/Notification';
import { Stock } from '../src/models/Stock';
import { StockMovement } from '../src/models/StockMovement';
import { StockBatch } from '../src/models/StockBatch';
import { deriveWebhookSecret, signWebhook } from '../src/modules/integrations/crypto';
import { notifySilentAgents, pullDueIntegrations, setJsonFetcher } from '../src/modules/integrations/integration.service';
import { csvToRaw, normalizeItems } from '../src/modules/integrations/mapping';
import { isPrivateIp, validateRemoteUrl } from '../src/modules/integrations/safeFetch';
import { parseCsv } from '../src/utils/csv';
import { addStock, api, auth, makeWorld } from './helpers/app';

const BC_PARA = '6150000000011';
const BC_AMOX = '6150000000028';

async function world() {
  const w = await makeWorld();
  await Medicine.updateOne({ _id: w.para._id }, { $set: { barcode: BC_PARA } });
  await Medicine.updateOne({ _id: w.amox._id }, { $set: { barcode: BC_AMOX } });
  const create = async (body: Record<string, unknown>, token = w.pharmA.token) => api().post('/api/integrations').set(auth(token)).send(body);
  const stockOf = async (med: { _id: unknown }) => Stock.findOne({ pharmacyId: w.pharmacyA._id, medicineId: med._id }).lean();
  return { w, create, stockOf };
}

describe('SYNCHRO - lecteur CSV et normalisation', () => {
  it('séparateur ; , ou tabulation, guillemets, BOM, alias français, lignes invalides signalées sans bloquer', () => {
    expect(parseCsv('\uFEFFa;b\r\n"x;1";"he said ""hi"""\r\n')).toEqual([['a', 'b'], ['x;1', 'he said "hi"']]);
    expect(parseCsv('a\tb\n1\t2')).toEqual([['a', 'b'], ['1', '2']]);
    const { raw, missing } = csvToRaw('Code barre;Désignation;Qté;Prix vente;N° lot;Péremption\n6150000000011;Doliprane;12;1 500;L1;03/2027\n;sans code;3;;;\n6150000000028;Amox;x;;;\n');
    expect(missing).toEqual([]);
    const { items, errors } = normalizeItems(raw);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ code: '6150000000011', quantity: 12, price: 1500, batchNumber: 'L1' });
    expect(items[0]!.expirationDate!.toISOString().slice(0, 10)).toBe('2027-03-31'); // mm/aaaa -> dernier jour du mois
    expect(errors.map((e) => e.message)).toEqual(['Code produit manquant ou trop long', 'Quantité invalide (entier entre 0 et 1 000 000 attendu)']);
    expect(csvToRaw('foo;bar\n1;2').missing).toEqual(['code', 'quantity']);
  });
});

describe('SYNCHRO - import de fichier (cas C sans installation)', () => {
  it('relie par code-barres, applique, ne touche à rien si identique, met à jour prix et quantités, journalise', async () => {
    const { w, create, stockOf } = await world();
    const c = await create({ type: 'csv_import', name: 'Export Winpharma' });
    expect(c.status).toBe(201);
    const id = c.body.data.integration.id;
    const imp = (csv: string, token = w.pharmA.token) => api().post(`/api/integrations/${id}/import`).set(auth(token)).send({ csv });

    const r1 = await imp(`Code;Designation;Quantite;Prix\n${BC_PARA};Doliprane;40;700\n${BC_AMOX};Amoxicilline;15;2500\n`);
    expect(r1.status).toBe(200);
    expect(r1.body.data).toMatchObject({ received: 2, applied: 2, unmatched: 0, errors: [] });
    expect(await stockOf(w.para)).toMatchObject({ quantity: 40, available: 40, unitPrice: 700 });
    expect(await stockOf(w.amox)).toMatchObject({ quantity: 15, unitPrice: 2500 });
    expect(await StockMovement.countDocuments({ type: 'adjustment', reference: `SYNC-${id}` })).toBe(2);

    // identique : rien ne bouge
    expect((await imp(`Code;Quantite;Prix\n${BC_PARA};40;700\n`)).body.data).toMatchObject({ applied: 0, unchanged: 1 });
    // hausse puis baisse
    await imp(`Code;Quantite\n${BC_PARA};55\n`);
    expect((await stockOf(w.para))!.quantity).toBe(55);
    await imp(`Code;Quantite\n${BC_PARA};20\n`);
    expect(await stockOf(w.para)).toMatchObject({ quantity: 20, available: 20 });
    const batches = await StockBatch.find({ stockId: (await stockOf(w.para))!._id }).lean();
    expect(batches.reduce((n, b) => n + b.quantity, 0)).toBe(20); // quantité = somme des lots
    expect((await api().get(`/api/integrations/${id}/runs`).set(auth(w.pharmA.token))).body.data.length).toBe(4);
    expect((await Integration.findById(id).lean())!.stats!.runs).toBe(4);
  });

  it('jamais en dessous des réservations en cours (avertissement), lot avec date fournie respecté', async () => {
    const { w, create, stockOf } = await world();
    const id = (await create({ type: 'csv_import', name: 'Export' })).body.data.integration.id;
    await addStock(w.pid(w.pharmacyA), w.pid(w.para), 10, { price: 500 });
    await Stock.updateOne({ pharmacyId: w.pharmacyA._id, medicineId: w.para._id }, { $set: { reservedQuantity: 4, available: 6 } });
    const r = await api().post(`/api/integrations/${id}/import`).set(auth(w.pharmA.token)).send({ csv: `Code;Quantite\n${BC_PARA};1\n` });
    expect(r.body.data.warnings[0]).toContain('réservées');
    expect(await stockOf(w.para)).toMatchObject({ quantity: 4, reservedQuantity: 4, available: 0 });

    const exp = '2030-06-30';
    await api().post(`/api/integrations/${id}/import`).set(auth(w.pharmA.token)).send({ csv: `Code;Quantite;Lot;Peremption\n${BC_PARA};9;LOT-9;${exp}\n` });
    const b = await StockBatch.findOne({ batchNumber: 'LOT-9' }).lean();
    expect(b).toMatchObject({ quantity: 5 });
    expect(b!.expirationDate.toISOString().slice(0, 10)).toBe(exp);
  });

  it('produit inconnu : mis de côté, puis associé (quantité appliquée) ou ignoré', async () => {
    const { w, create, stockOf } = await world();
    const id = (await create({ type: 'csv_import', name: 'Export' })).body.data.integration.id;
    const res = await api().post(`/api/integrations/${id}/import`).set(auth(w.pharmA.token)).send({ csv: `Code;Designation;Quantite\nZZ-1;Produit maison;7\nZZ-2;Autre;3\n` });
    expect(res.body.data).toMatchObject({ unmatched: 2, applied: 0 });
    const list = (await api().get(`/api/integrations/${id}/unmatched`).set(auth(w.pharmA.token))).body.data;
    expect(list.map((u: { externalCode: string }) => u.externalCode).sort()).toEqual(['ZZ-1', 'ZZ-2']);

    const map = await api().post(`/api/integrations/${id}/unmatched/ZZ-1/map`).set(auth(w.pharmA.token)).send({ medicineId: String(w.para._id) });
    expect(map.status).toBe(200);
    expect(await stockOf(w.para)).toMatchObject({ quantity: 7 });
    expect((await ExternalProductMap.findOne({ externalCode: 'ZZ-1' }).lean())!.source).toBe('manual');
    // la correspondance sert aux envois suivants
    await api().post(`/api/integrations/${id}/import`).set(auth(w.pharmA.token)).send({ csv: `Code;Quantite\nZZ-1;9\n` });
    expect((await stockOf(w.para))!.quantity).toBe(9);

    await api().post(`/api/integrations/${id}/unmatched/ZZ-2/ignore`).set(auth(w.pharmA.token));
    expect((await api().get(`/api/integrations/${id}/unmatched`).set(auth(w.pharmA.token))).body.data).toHaveLength(0);
    expect((await api().post(`/api/integrations/${id}/unmatched/ZZ-2/map`).set(auth(w.pharmA.token)).send({ medicineId: '0'.repeat(24) })).status).toBe(404);
  });

  it('erreurs de format signalées ; accès limité à sa pharmacie ; réservé aux pharmaciens/admin', async () => {
    const { w, create } = await world();
    const id = (await create({ type: 'csv_import', name: 'Export' })).body.data.integration.id;
    const imp = (token: string, csv: string) => api().post(`/api/integrations/${id}/import`).set(auth(token)).send({ csv });
    expect((await imp(w.pharmA.token, 'foo;bar\n1;2')).status).toBe(422);
    const r = await imp(w.pharmA.token, `Code;Quantite\n${BC_PARA};abc\n${BC_AMOX};5\n`);
    expect(r.body.data).toMatchObject({ applied: 1 });
    expect(r.body.data.errors[0]).toContain('Quantité invalide');
    expect((await imp(w.pharmB.token, `Code;Quantite\n${BC_PARA};1\n`)).status).toBe(404); // autre pharmacie : introuvable
    expect((await imp(w.patient.token, `Code;Quantite\n${BC_PARA};1\n`)).status).toBe(403);
    expect((await api().get('/api/integrations')).status).toBe(401);
    expect((await api().get('/api/integrations').set(auth(w.pharmB.token))).body.data).toHaveLength(0);
    expect((await api().get(`/api/integrations?pharmacyId=${w.pid(w.pharmacyA)}`).set(auth(w.admin.token))).body.data).toHaveLength(1);
    // un import de fichier n'est pas permis sur une autre sorte de connexion
    const wh = (await create({ type: 'webhook', name: 'wh' })).body.data.integration.id;
    expect((await api().post(`/api/integrations/${wh}/import`).set(auth(w.pharmA.token)).send({ csv: 'a' })).status).toBe(409);
  });
});

describe('SYNCHRO - webhooks signés (cas A)', () => {
  const send = (id: string, secret: string, body: object, opts: { ts?: number; sig?: string } = {}) => {
    const raw = JSON.stringify(body);
    const ts = String(opts.ts ?? Math.floor(Date.now() / 1000));
    return api().post(`/api/webhooks/integrations/${id}`).set('content-type', 'application/json').set('x-pharmaloc-timestamp', ts)
      .set('x-pharmaloc-signature', `sha256=${opts.sig ?? signWebhook(secret, ts, raw)}`).send(raw);
  };

  it('signature valide : appliqué ; mauvaise signature / horodatage périmé / intégration inconnue : même refus 401', async () => {
    const { w, create, stockOf } = await world();
    const c = await create({ type: 'webhook', name: 'Logiciel X' });
    const id = c.body.data.integration.id;
    const secret = c.body.data.secrets.webhookSecret;
    expect(secret).toBe(deriveWebhookSecret(id, 1));
    expect(JSON.stringify((await api().get('/api/integrations').set(auth(w.pharmA.token))).body)).not.toContain(secret); // jamais re-montré

    const body = { eventId: 'e1', mode: 'delta', items: [{ code: BC_PARA, quantity: 33, price: 900 }] };
    const ok = await send(id, secret, body);
    expect(ok.status).toBe(200);
    expect(ok.body.data).toMatchObject({ applied: 1 });
    expect(await stockOf(w.para)).toMatchObject({ quantity: 33, unitPrice: 900 });

    const bad = await send(id, secret, { ...body, eventId: 'e2' }, { sig: 'a'.repeat(64) });
    const old = await send(id, secret, { ...body, eventId: 'e3' }, { ts: Math.floor(Date.now() / 1000) - 3600 });
    const unknown = await send('0'.repeat(24), secret, body);
    for (const r of [bad, old, unknown]) { expect(r.status).toBe(401); expect(r.body.error.code).toBe('INVALID_SIGNATURE'); }
    expect(await api().post(`/api/webhooks/integrations/${id}`).send(body)).toMatchObject({ status: 401 }); // sans signature
    expect((await stockOf(w.para))!.quantity).toBe(33);
  });

  it('un même eventId n’est appliqué qu’une fois ; un événement en échec peut être renvoyé', async () => {
    const { w, create, stockOf } = await world();
    const c = await create({ type: 'webhook', name: 'X' });
    const id = c.body.data.integration.id;
    const secret = c.body.data.secrets.webhookSecret;
    const ev = { eventId: 'dup-1', items: [{ code: BC_PARA, quantity: 10 }] };
    expect((await send(id, secret, ev)).body.data.applied).toBe(1);
    await Stock.updateOne({ medicineId: w.para._id }, { $set: { quantity: 3, available: 3 } }); // état modifié entre-temps
    expect((await send(id, secret, ev)).body.data).toEqual({ duplicate: true });
    expect((await stockOf(w.para))!.quantity).toBe(3); // pas rejoué

    expect((await send(id, secret, { eventId: 'bad-1', items: [] })).status).toBe(422);
    expect((await send(id, secret, { eventId: 'bad-1', items: [{ code: BC_PARA, quantity: 8 }] })).body.data.applied).toBe(1); // même id, accepté car le précédent a échoué
    expect((await send(id, secret, { items: [{ code: BC_PARA, quantity: 1 }] })).status).toBe(422); // eventId requis
  });

  it('événements reçus dans le désordre : le plus ancien est ignoré', async () => {
    const { w, create, stockOf } = await world();
    const c = await create({ type: 'webhook', name: 'X' });
    const id = c.body.data.integration.id;
    const secret = c.body.data.secrets.webhookSecret;
    const t = (s: number) => new Date(Date.now() - s * 1000).toISOString();
    await send(id, secret, { eventId: 'n', occurredAt: t(10), items: [{ code: BC_PARA, quantity: 50 }] });
    const r = await send(id, secret, { eventId: 'o', occurredAt: t(60), items: [{ code: BC_PARA, quantity: 5 }] });
    expect(r.body.data).toMatchObject({ stale: 1, applied: 0 });
    expect((await stockOf(w.para))!.quantity).toBe(50);
  });

  it('format propriétaire via fieldMap ; pause ; rotation du secret (l’ancien cesse de fonctionner)', async () => {
    const { w, create, stockOf } = await world();
    const c = await create({ type: 'webhook', name: 'Vendor', fieldMap: { itemsPath: 'data.products', code: 'sku', name: 'label', quantity: 'stock.qty', price: 'pv' } });
    const id = c.body.data.integration.id;
    const secret = c.body.data.secrets.webhookSecret;
    const vendor = { eventId: 'v1', data: { products: [{ sku: BC_AMOX, label: 'Amox', stock: { qty: '12' }, pv: '2 300' }] } };
    expect((await send(id, secret, vendor)).body.data.applied).toBe(1);
    expect(await stockOf(w.amox)).toMatchObject({ quantity: 12 });

    await api().patch(`/api/integrations/${id}`).set(auth(w.pharmA.token)).send({ status: 'paused' });
    expect((await send(id, secret, { ...vendor, eventId: 'v2' })).status).toBe(409);
    await api().patch(`/api/integrations/${id}`).set(auth(w.pharmA.token)).send({ status: 'active' });

    const rot = await api().post(`/api/integrations/${id}/rotate`).set(auth(w.pharmA.token));
    const fresh = rot.body.data.secrets.webhookSecret;
    expect(fresh).not.toBe(secret);
    expect((await send(id, secret, { ...vendor, eventId: 'v3' })).status).toBe(401);
    expect((await send(id, fresh, { ...vendor, eventId: 'v4' })).status).toBe(200);
  });

  it('snapshot : liste vide refusée ; produits absents mis à 0 SEULEMENT si zeroMissing', async () => {
    const { w, create, stockOf } = await world();
    const a = await create({ type: 'webhook', name: 'A' });
    const b = await create({ type: 'webhook', name: 'B', zeroMissing: true });
    for (const [c, tag] of [[a, 'a'], [b, 'b']] as const) {
      const id = c.body.data.integration.id, secret = c.body.data.secrets.webhookSecret;
      await send(id, secret, { eventId: `${tag}0`, occurredAt: new Date(Date.now() - 20000).toISOString(), items: [{ code: BC_PARA, quantity: 10 }, { code: BC_AMOX, quantity: 10 }] });
    }
    const A = a.body.data, B = b.body.data;
    expect((await send(A.integration.id, A.secrets.webhookSecret, { eventId: 'a1', mode: 'snapshot', items: [] })).status).toBe(422);
    await send(A.integration.id, A.secrets.webhookSecret, { eventId: 'a2', mode: 'snapshot', items: [{ code: BC_PARA, quantity: 10 }] });
    expect((await stockOf(w.amox))!.quantity).toBe(10); // sans zeroMissing : intact
    await send(B.integration.id, B.secrets.webhookSecret, { eventId: 'b2', mode: 'snapshot', items: [{ code: BC_PARA, quantity: 10 }] });
    expect((await stockOf(w.amox))!.quantity).toBe(0); // avec zeroMissing : retiré
    expect((await stockOf(w.para))!.quantity).toBe(10);
  });
});

describe('SYNCHRO - agent local (cas B et C)', () => {
  const agentCall = (key: string, path: string, body?: object) => (body ? api().post(`/api/agent/v1${path}`).set('authorization', `Bearer ${key}`).send(body) : api().get(`/api/agent/v1${path}`).set('authorization', `Bearer ${key}`));

  it('clé affichée une seule fois (seul le hachage est conservé) ; envoi appliqué ; mauvaise clé 401 ; pause 403 ; rotation', async () => {
    const { w, create, stockOf } = await world();
    const c = await create({ type: 'agent', name: 'Poste caisse' });
    const id = c.body.data.integration.id;
    const key = c.body.data.secrets.agentKey as string;
    expect(key).toMatch(/^pla_[0-9a-f]{24}_/);
    const stored = await Integration.findById(id).select('+agentKeyHash').lean();
    expect(JSON.stringify(stored)).not.toContain(key.split('_')[2]!);
    expect(JSON.stringify((await api().get('/api/integrations').set(auth(w.pharmA.token))).body)).not.toContain(key.split('_')[2]!);

    expect((await agentCall(key, '/status')).body.data).toMatchObject({ name: 'Poste caisse', status: 'active' });
    expect((await Integration.findById(id).lean())!.lastSeenAt).toBeTruthy();
    const r = await agentCall(key, '/stock', { mode: 'delta', items: [{ code: BC_PARA, quantity: 21 }] });
    expect(r.body.data).toMatchObject({ applied: 1 });
    expect((await stockOf(w.para))!.quantity).toBe(21);

    expect((await agentCall(key.slice(0, -3) + 'abc', '/status')).status).toBe(401);
    expect((await agentCall('pla_' + '0'.repeat(24) + '_' + 'a'.repeat(43), '/status')).status).toBe(401);
    expect((await api().get('/api/agent/v1/status')).status).toBe(401);
    const bearerJwt = await api().get('/api/agent/v1/status').set(auth(w.pharmA.token));
    expect(bearerJwt.status).toBe(401); // un JWT d'utilisateur n'ouvre pas l'agent

    await api().patch(`/api/integrations/${id}`).set(auth(w.pharmA.token)).send({ status: 'paused' });
    expect((await agentCall(key, '/status')).status).toBe(403);
    await api().patch(`/api/integrations/${id}`).set(auth(w.pharmA.token)).send({ status: 'active' });

    const rot = (await api().post(`/api/integrations/${id}/rotate`).set(auth(w.pharmA.token))).body.data.secrets.agentKey;
    expect((await agentCall(key, '/status')).status).toBe(401);
    expect((await agentCall(rot, '/status')).status).toBe(200);
  });

  it('agent silencieux depuis 24 h : la pharmacie est prévenue UNE fois', async () => {
    const { w, create } = await world();
    const id = (await create({ type: 'agent', name: 'Poste' })).body.data.integration.id;
    await Integration.updateOne({ _id: id }, { $set: { lastSeenAt: new Date(Date.now() - 25 * 3600 * 1000) } });
    expect(await notifySilentAgents()).toBe(1);
    expect(await notifySilentAgents()).toBe(0);
    expect(await Notification.countDocuments({ type: 'integration.silent' })).toBeGreaterThan(0);
    void w;
  });
});

describe('SYNCHRO - API distante du logiciel (cas A, relève périodique)', () => {
  const cfg = { baseUrl: 'https://api.logiciel.example/v1', path: '/stock', authType: 'bearer', pollMinutes: 15, mode: 'snapshot' };

  it('identifiants chiffrés (jamais renvoyés), en-tête d’authentification posé, données appliquées', async () => {
    const { w, create, stockOf } = await world();
    const c = await create({ type: 'api_pull', name: 'API', config: cfg, credentials: { token: 'SECRET-TOKEN-123' }, fieldMap: { itemsPath: 'products', code: 'ean', quantity: 'qty', price: 'price' } });
    expect(c.status).toBe(201);
    const id = c.body.data.integration.id;
    expect(JSON.stringify(c.body)).not.toContain('SECRET-TOKEN-123');
    const raw = await Integration.findById(id).select('+credentialsEnc').lean();
    expect(raw!.credentialsEnc).toBeTruthy();
    expect(JSON.stringify(raw)).not.toContain('SECRET-TOKEN-123');

    let seen: { url: string; headers?: Record<string, string> } | undefined;
    setJsonFetcher(async (url, opts) => { seen = { url: url.href, headers: opts?.headers }; return { products: [{ ean: BC_PARA, qty: 17, price: 650 }, { ean: 'UNKNOWN', qty: 2, price: 100 }] }; });
    const r = await api().post(`/api/integrations/${id}/sync`).set(auth(w.pharmA.token));
    expect(r.status).toBe(200);
    expect(r.body.data).toMatchObject({ applied: 1, unmatched: 1 });
    expect(seen).toEqual({ url: 'https://api.logiciel.example/v1/stock', headers: { authorization: 'Bearer SECRET-TOKEN-123' } });
    expect(await stockOf(w.para)).toMatchObject({ quantity: 17, unitPrice: 650 });
  });

  it('adresses dangereuses refusées (SSRF) ; chemin qui sort de l’adresse refusé', async () => {
    const { w, create } = await world();
    for (const baseUrl of ['http://api.example.com', 'https://localhost/x', 'https://127.0.0.1/', 'https://10.0.0.5/', 'https://169.254.169.254/latest', 'https://user:pw@api.example.com', 'https://[::1]/', 'https://serveur.local/', 'pas une url']) {
      const r = await create({ type: 'api_pull', name: 'X', config: { ...cfg, baseUrl, authType: 'none' } });
      expect(r.status, baseUrl).toBe(422);
    }
    for (const ip of ['10.1.2.3', '172.16.0.1', '172.31.255.1', '192.168.1.1', '127.0.0.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '::1', 'fd00::1', 'fe80::1', '::ffff:10.0.0.1', 'pas-une-ip']) expect(isPrivateIp(ip), ip).toBe(true);
    for (const ip of ['8.8.8.8', '41.82.0.1', '172.32.0.1', '2606:4700::1111']) expect(isPrivateIp(ip), ip).toBe(false);
    expect(() => validateRemoteUrl('https://api.example.com/x')).not.toThrow();

    // URL absolue glissée dans « path » : refusée, aucun appel sortant
    const abs = (await create({ type: 'api_pull', name: 'Y', config: { ...cfg, authType: 'none', path: 'https://evil.example/steal' } })).body.data.integration.id;
    const urls: string[] = [];
    setJsonFetcher(async (u) => { urls.push(u.href); return {}; });
    const r = await api().post(`/api/integrations/${abs}/sync`).set(auth(w.pharmA.token));
    expect(r.status).toBe(400);
    expect(urls).toHaveLength(0);
    // « //hôte/chemin » : les / initiaux sont retirés, on reste sur l'adresse du logiciel
    const rel = (await create({ type: 'api_pull', name: 'Z', config: { ...cfg, authType: 'none', path: '//evil.example/steal' } })).body.data.integration.id;
    await api().post(`/api/integrations/${rel}/sync`).set(auth(w.pharmA.token));
    expect(urls).toEqual(['https://api.logiciel.example/v1/evil.example/steal']);
  });

  it('5 échecs de suite : connexion en erreur + pharmacie prévenue ; un succès la réactive', async () => {
    const { w, create } = await world();
    const id = (await create({ type: 'api_pull', name: 'API', config: { ...cfg, authType: 'none' }, fieldMap: { itemsPath: 'products', code: 'ean', quantity: 'qty' } })).body.data.integration.id;
    setJsonFetcher(async () => { throw new Error('Délai dépassé'); });
    for (let i = 0; i < 5; i++) expect((await api().post(`/api/integrations/${id}/sync`).set(auth(w.pharmA.token))).status).toBe(400);
    expect(await Integration.findById(id).lean()).toMatchObject({ status: 'error', consecutiveFailures: 5, lastError: 'Délai dépassé' });
    expect(await Notification.countDocuments({ type: 'integration.error' })).toBeGreaterThan(0);
    expect((await pullDueIntegrations()).ok).toBe(0); // en erreur : plus relevée automatiquement
    setJsonFetcher(async () => ({ products: [{ ean: BC_PARA, qty: 3 }] }));
    expect((await api().post(`/api/integrations/${id}/sync`).set(auth(w.pharmA.token))).status).toBe(200);
    expect(await Integration.findById(id).lean()).toMatchObject({ status: 'active', consecutiveFailures: 0 });
  });

  it('relève automatique : seulement les connexions échues', async () => {
    const { create } = await world();
    const id = (await create({ type: 'api_pull', name: 'API', config: { ...cfg, authType: 'none' }, fieldMap: { itemsPath: 'products', code: 'ean', quantity: 'qty' } })).body.data.integration.id;
    let calls = 0;
    setJsonFetcher(async () => { calls++; return { products: [{ ean: BC_PARA, qty: 1 }] }; });
    expect(await pullDueIntegrations()).toEqual({ ok: 1, failed: 0 });
    expect(await pullDueIntegrations()).toEqual({ ok: 0, failed: 0 }); // pas encore échue
    await Integration.updateOne({ _id: id }, { $set: { lastSyncAt: new Date(Date.now() - 20 * 60 * 1000) } });
    expect((await pullDueIntegrations()).ok).toBe(1);
    expect(calls).toBe(2);
  });

  it('API protégée refusée si le serveur n’a pas de clé de chiffrement ; identifiants requis selon le mode', async () => {
    const { create } = await world();
    expect((await create({ type: 'api_pull', name: 'X', config: cfg })).status).toBe(422); // jeton manquant
    expect((await create({ type: 'api_pull', name: 'X', config: { ...cfg, authType: 'basic' }, credentials: { username: 'u' } })).status).toBe(422);
    expect((await create({ type: 'api_pull', name: 'X', config: { ...cfg, authType: 'header' }, credentials: { token: 't' } })).status).toBe(422); // nom d'en-tête manquant
    expect((await create({ type: 'api_pull', name: 'X', config: { ...cfg, authType: 'none' } })).status).toBe(201);
  });
});

describe('SYNCHRO - gestion', () => {
  beforeEach(() => setJsonFetcher(async () => ({})));

  it('limite de connexions, suppression complète, journal d’audit', async () => {
    const { w, create } = await world();
    for (let i = 0; i < 5; i++) expect((await create({ type: 'csv_import', name: `c${i}` })).status).toBe(201);
    expect((await create({ type: 'csv_import', name: 'de trop' })).status).toBe(409);
    const id = (await api().get('/api/integrations').set(auth(w.pharmA.token))).body.data[0].id;
    await api().post(`/api/integrations/${id}/import`).set(auth(w.pharmA.token)).send({ csv: `Code;Quantite\nZZ;1\n` });
    expect((await IntegrationUnmatched.countDocuments({ integrationId: id }))).toBe(1);
    expect((await api().delete(`/api/integrations/${id}`).set(auth(w.pharmB.token))).status).toBe(404);
    expect((await api().delete(`/api/integrations/${id}`).set(auth(w.pharmA.token))).status).toBe(200);
    expect(await Integration.countDocuments({ _id: id })).toBe(0);
    expect(await IntegrationUnmatched.countDocuments({ integrationId: id })).toBe(0);
    expect((await api().post('/api/integrations').set(auth(w.pharmA.token)).send({ type: 'agent', name: 'x', hack: 1 })).status).toBe(422);
  });
});
