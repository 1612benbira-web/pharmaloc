import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { AddressInfo } from 'node:net';
import { pathToFileURL } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { Integration } from '../src/models/Integration';
import { Medicine } from '../src/models/Medicine';
import { Stock } from '../src/models/Stock';
import { addStock, api, auth, makeWorld } from './helpers/app';

// l'agent est un programme autonome (.mjs, hors build du serveur) : import dynamique, sans typage
const load = async (f: string) => import(/* @vite-ignore */ pathToFileURL(join(__dirname, '../../agent/src', f)).href);

let server: Server;
let base: string;
beforeAll(async () => {
  server = createServer(createApp());
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise((r) => server.close(r)));

async function setup() {
  const w = await makeWorld();
  await Medicine.updateOne({ _id: w.para._id }, { $set: { barcode: '6150000000011' } });
  await Medicine.updateOne({ _id: w.amox._id }, { $set: { barcode: '6150000000028' } });
  const c = await api().post('/api/integrations').set(auth(w.pharmA.token)).send({ type: 'agent', name: 'Poste caisse' });
  const dir = await mkdtemp(join(tmpdir(), 'pl-agent-'));
  const cfg = (source: object, extra: object = {}) => ({ serverUrl: base, agentKey: c.body.data.secrets.agentKey as string, fullSyncEveryHours: 12, source, ...extra });
  const stockOf = (med: { _id: unknown }) => Stock.findOne({ pharmacyId: w.pharmacyA._id, medicineId: med._id }).lean();
  return { w, dir, cfg, id: c.body.data.integration.id as string, stockOf, statePath: join(dir, 'agent-state.json') };
}

describe('AGENT LOCAL - export CSV (cas C)', () => {
  it('première synchro complète ; ensuite seulement les changements ; état conservé localement', async () => {
    const { w, dir, cfg, stockOf, statePath } = await setup();
    const { runOnce } = await load('sync.mjs');
    const file = join(dir, 'stock.csv');
    await writeFile(file, 'Code barre;Désignation;Qté;Prix\n6150000000011;Doliprane;40;700\n6150000000028;Amox;15;2500\n');
    const c = cfg({ type: 'csv', path: file });

    const s1 = await runOnce(c, { statePath, retryDelaysMs: [] });
    expect(s1).toMatchObject({ read: 2, sent: 2, applied: 2, full: true });
    expect(await stockOf(w.para)).toMatchObject({ quantity: 40, unitPrice: 700 });

    const s2 = await runOnce(c, { statePath, retryDelaysMs: [] });
    expect(s2).toMatchObject({ read: 2, sent: 0, full: false }); // rien n'a changé : rien n'est envoyé

    await writeFile(file, 'Code barre;Désignation;Qté;Prix\n6150000000011;Doliprane;35;700\n6150000000028;Amox;15;2500\n');
    const s3 = await runOnce(c, { statePath, retryDelaysMs: [] });
    expect(s3).toMatchObject({ sent: 1, applied: 1, full: false }); // une seule ligne a changé
    expect((await stockOf(w.para))!.quantity).toBe(35);
    expect((await stockOf(w.amox))!.quantity).toBe(15);

    const state = JSON.parse(await readFile(statePath, 'utf8'));
    expect(Object.keys(state.hashes).sort()).toEqual(['6150000000011', '6150000000028']);
    expect(JSON.stringify(state)).not.toContain('pla_'); // la clé n'est jamais écrite dans l'état
  });

  it('envoi complet périodique : corrige une dérive, même sans changement du fichier', async () => {
    const { w, dir, cfg, stockOf, statePath } = await setup();
    const { runOnce } = await load('sync.mjs');
    const file = join(dir, 'stock.csv');
    await writeFile(file, 'Code;Quantite\n6150000000011;12\n');
    const c = cfg({ type: 'csv', path: file });
    await runOnce(c, { statePath, retryDelaysMs: [] });
    await addStock(w.pid(w.pharmacyA), w.pid(w.para), 30, { price: 700 }); // le pharmacien a saisi une réception à la main dans PharmaLoc : le stock diverge du logiciel
    expect((await runOnce(c, { statePath, retryDelaysMs: [] })).sent).toBe(0);
    const later = Date.now() + 13 * 3600 * 1000;
    expect(await runOnce(c, { statePath, retryDelaysMs: [], now: later })).toMatchObject({ full: true, sent: 1 });
    expect((await stockOf(w.para))!.quantity).toBe(12);
  });

  it('fichier en windows-1252 (accents), colonnes forcées, colonnes introuvables expliquées', async () => {
    const { w, dir, cfg, stockOf } = await setup();
    const { runOnce } = await load('sync.mjs');
    const file = join(dir, 'ansi.csv');
    await writeFile(file, Buffer.from('Réf;Libellé;Nb boîtes\n6150000000011;Paracétamol 1000mg;8\n', 'latin1'));
    await expect(runOnce(cfg({ type: 'csv', path: file, encoding: 'windows-1252' }), { retryDelaysMs: [] })).rejects.toThrow(/Colonne\(s\) introuvable\(s\).*quantity/);
    const s = await runOnce(cfg({ type: 'csv', path: file, encoding: 'windows-1252', columns: { quantity: 'Nb boîtes' } }), { retryDelaysMs: [] });
    expect(s).toMatchObject({ applied: 1 });
    expect((await stockOf(w.para))!.quantity).toBe(8);
  });
});

describe('AGENT LOCAL - base de données en lecture seule (cas B)', () => {
  it('requête SELECT sur la base du logiciel : stock synchronisé ; la base n’est jamais modifiée', async () => {
    const { w, dir, cfg, stockOf } = await setup();
    const { runOnce } = await load('sync.mjs');
    const dbFile = join(dir, 'pharmacie.db');
    const db = new DatabaseSync(dbFile);
    db.exec(`CREATE TABLE produits (cip TEXT, designation TEXT, stock INTEGER, prix INTEGER, peremption TEXT);
             INSERT INTO produits VALUES ('6150000000011','Doliprane',27,650,'2028-05-31'),('6150000000028','Amox',4,2300,NULL);`);
    db.close();
    const src = { type: 'sql', driver: 'sqlite', connection: { path: dbFile }, query: 'SELECT cip AS code, designation AS name, stock AS quantity, prix AS price, peremption AS expirationDate FROM produits' };
    const s = await runOnce(cfg(src), { retryDelaysMs: [] });
    expect(s).toMatchObject({ read: 2, applied: 2 });
    expect(await stockOf(w.para)).toMatchObject({ quantity: 27, unitPrice: 650 });
    expect((await stockOf(w.amox))!.quantity).toBe(4);
    const after = new DatabaseSync(dbFile, { readOnly: true });
    expect((after.prepare('SELECT COUNT(*) AS n FROM produits').get() as { n: number }).n).toBe(2);
    after.close();
  });

  it('refuse toute requête qui n’est pas une lecture simple', async () => {
    const { assertReadOnlySql } = await load('sources.mjs');
    expect(assertReadOnlySql('SELECT a FROM t;')).toBe('SELECT a FROM t');
    expect(assertReadOnlySql("WITH x AS (SELECT 1 AS quantity) SELECT REPLACE('a','a','b') FROM x")).toBeTruthy();
    for (const bad of ['DELETE FROM t', 'UPDATE t SET a=1', 'SELECT 1; DROP TABLE t', 'SELECT * INTO copie FROM t', 'EXEC sp_x', "SELECT 1 -- ; DROP", 'INSERT INTO t VALUES (1)', 'PRAGMA writable_schema=1', '']) {
      expect(() => assertReadOnlySql(bad), bad).toThrow();
    }
    const { dir, cfg } = await setup();
    const { runOnce } = await load('sync.mjs');
    await expect(runOnce(cfg({ type: 'sql', driver: 'sqlite', connection: { path: join(dir, 'x.db') }, query: 'DELETE FROM produits' }), { retryDelaysMs: [] })).rejects.toThrow(/SELECT/);
  });
});

describe('AGENT LOCAL - robustesse et sécurité', () => {
  it('serveur injoignable : reprises puis erreur claire, état inchangé (rien n’est perdu, repris au cycle suivant)', async () => {
    const { dir, cfg, statePath } = await setup();
    const { runOnce } = await load('sync.mjs');
    const file = join(dir, 's.csv');
    await writeFile(file, 'Code;Quantite\n6150000000011;5\n');
    let calls = 0;
    const down = async () => { calls++; throw new Error('ECONNREFUSED'); };
    await expect(runOnce(cfg({ type: 'csv', path: file }), { statePath, fetchImpl: down, retryDelaysMs: [0, 0] })).rejects.toThrow(/injoignable/);
    expect(calls).toBe(3);
    await expect(readFile(statePath, 'utf8')).rejects.toThrow(); // aucun état écrit
    expect(await runOnce(cfg({ type: 'csv', path: file }), { statePath, retryDelaysMs: [] })).toMatchObject({ sent: 1 }); // reprise
  });

  it('clé refusée / connexion en pause : erreur immédiate, sans reprises ; configuration invalide expliquée', async () => {
    const { w, dir, cfg, id } = await setup();
    const { runOnce, validateConfig, checkServer } = await load('sync.mjs');
    const file = join(dir, 's.csv');
    await writeFile(file, 'Code;Quantite\n6150000000011;5\n');
    const bad = { ...cfg({ type: 'csv', path: file }), agentKey: `pla_${id}_${'a'.repeat(43)}` };
    await expect(runOnce(bad, { retryDelaysMs: [0, 0, 0] })).rejects.toThrow(/refusé/);
    await expect(checkServer(bad)).rejects.toThrow(/Clé refusée/);
    await api().patch(`/api/integrations/${id}`).set(auth(w.pharmA.token)).send({ status: 'paused' });
    await expect(checkServer(cfg({ type: 'csv', path: file }))).rejects.toThrow(/pause/);
    expect(await Integration.countDocuments({ _id: id })).toBe(1);

    expect(validateConfig({ serverUrl: 'http://pharmaloc.example.sn', agentKey: 'x', source: { type: 'csv' } })).toEqual(expect.arrayContaining([expect.stringContaining('https'), expect.stringContaining('agentKey'), expect.stringContaining('source.path')]));
    expect(validateConfig({ serverUrl: 'http://localhost:4000', agentKey: `pla_${id}_${'a'.repeat(43)}`, source: { type: 'csv', path: 'x' } })).toEqual([]);
  });

  it('gros fichier : envoyé par lots de 500 en mode « delta » (jamais un faux « snapshot » partiel)', async () => {
    const { dir, cfg } = await setup();
    const { runOnce } = await load('sync.mjs');
    const file = join(dir, 'big.csv');
    await writeFile(file, 'Code;Quantite\n' + Array.from({ length: 1200 }, (_, i) => `P${i};1`).join('\n'));
    // faux serveur : on teste ici le DÉCOUPAGE de l'agent, pas la vitesse de la base (FerretDB est très lent sur les upserts en masse)
    const bodies: { mode: string; items: unknown[] }[] = [];
    const fake = async (_url: URL, init: RequestInit) => {
      const body = JSON.parse(init.body as string);
      bodies.push(body);
      return { ok: true, status: 200, json: async () => ({ data: { applied: 0, unchanged: 0, unmatched: body.items.length, stale: 0, errors: [] } }) } as Response;
    };
    const s = await runOnce(cfg({ type: 'csv', path: file }), { fetchImpl: fake as unknown as typeof fetch, retryDelaysMs: [] });
    expect(bodies.map((b) => [b.mode, b.items.length])).toEqual([['delta', 500], ['delta', 500], ['delta', 200]]);
    expect(s).toMatchObject({ read: 1200, sent: 1200, unmatched: 1200 });
  });
});
