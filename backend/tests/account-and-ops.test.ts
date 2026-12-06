import { describe, expect, it, vi } from 'vitest';
import express from 'express';
import { Types } from 'mongoose';
import request from 'supertest';
import { Address } from '../src/models/Address';
import { AuditLog } from '../src/models/AuditLog';
import { Notification } from '../src/models/Notification';
import { Order } from '../src/models/Order';
import { Payout } from '../src/models/Payout';
import { Settlement } from '../src/models/Settlement';
import { Stock } from '../src/models/Stock';
import { StockMovement } from '../src/models/StockMovement';
import { User } from '../src/models/User';
import { cancelOrphanOrders, recoverStuckPayouts, releaseOrderReservations, runMaintenance } from '../src/jobs/maintenance';
import { checkPaymentConfig } from '../src/config/paymentConfig';
import { makeLoginLimiter } from '../src/middleware/rateLimit';
import { demoProvider } from '../src/modules/payments/payment.service';
import { stockService } from '../src/modules/stock/stock.service';
import { addStock, api, auth, createUser, daysFromNow, makeWorld, PASSWORD } from './helpers/app';

const address = { street: 'Rue 10 x 15, Médina', neighborhood: 'Médina', city: 'Dakar', latitude: 14.68, longitude: -17.45 };
const NEW_PASSWORD = 'NouveauPass42';
const login = (email: string, password: string) => api().post('/api/auth/login').send({ email, password });

describe('MOT DE PASSE - changement par la personne connectée', () => {
  it('mot de passe actuel exigé, nouveau différent ; les autres sessions sont coupées, une session neuve est renvoyée', async () => {
    const w = await makeWorld();
    const wrong = await api().post('/api/auth/change-password').set(auth(w.patient.token)).send({ currentPassword: 'Mauvais123', newPassword: NEW_PASSWORD });
    expect(wrong.status).toBe(422);
    expect((await api().post('/api/auth/change-password').set(auth(w.patient.token)).send({ currentPassword: PASSWORD, newPassword: PASSWORD })).status).toBe(422);
    expect((await api().post('/api/auth/change-password').set(auth(w.patient.token)).send({ currentPassword: PASSWORD, newPassword: 'faible' })).status).toBe(422);
    expect((await api().post('/api/auth/change-password').send({ currentPassword: PASSWORD, newPassword: NEW_PASSWORD })).status).toBe(401);

    const ok = await api().post('/api/auth/change-password').set(auth(w.patient.token)).send({ currentPassword: PASSWORD, newPassword: NEW_PASSWORD });
    expect(ok.status).toBe(200);
    expect(ok.body.data.accessToken).toBeTruthy();
    expect(JSON.stringify(ok.body)).not.toContain('passwordHash');
    expect((await api().get('/api/auth/me').set(auth(w.patient.token))).status).toBe(401); // ancienne session coupée
    expect((await api().get('/api/auth/me').set(auth(ok.body.data.accessToken))).status).toBe(200);
    expect((await login('patient@test.sn', PASSWORD)).status).toBe(401);
    expect((await login('patient@test.sn', NEW_PASSWORD)).status).toBe(200);
    expect(await AuditLog.countDocuments({ action: 'auth.password_changed' })).toBe(1);
  });
});

describe('MOT DE PASSE - oubli et réinitialisation par lien à usage unique', () => {
  it('réponse neutre ; l’admin est prévenu une seule fois ; lien à usage unique de 1 h ; sessions coupées', async () => {
    const w = await makeWorld();
    const known = await api().post('/api/auth/forgot-password').send({ email: 'patient@test.sn' });
    const unknown = await api().post('/api/auth/forgot-password').send({ email: 'inconnu@test.sn' });
    expect(known.status).toBe(202);
    expect(unknown.status).toBe(202);
    expect(known.body).toEqual(unknown.body); // aucune énumération par cette route
    await api().post('/api/auth/forgot-password').send({ email: 'patient@test.sn' });
    expect(await Notification.countDocuments({ userId: w.admin.id, type: 'auth.reset_requested' })).toBe(1);

    // seul un admin génère un lien
    expect((await api().post(`/api/users/${w.patient.id}/reset-token`).set(auth(w.patient.token))).status).toBe(403);
    expect((await api().post(`/api/users/${w.patient.id}/reset-token`)).status).toBe(401);
    const issued = await api().post(`/api/users/${w.patient.id}/reset-token`).set(auth(w.admin.token));
    expect(issued.status).toBe(200);
    const { token } = issued.body.data;
    expect(issued.body.data.path).toContain(token);
    // le jeton n'est jamais stocké en clair ni journalisé
    const stored = await User.findById(w.patient.id).select('+resetTokenHash').lean();
    expect(stored!.resetTokenHash).toBeTruthy();
    expect(stored!.resetTokenHash).not.toBe(token);
    expect(JSON.stringify(await AuditLog.find({ action: 'user.reset_token_issued' }).lean())).not.toContain(token);
    expect((await api().get('/api/auth/me').set(auth(w.patient.token))).body.data.resetTokenHash).toBeUndefined();

    expect((await api().post('/api/auth/reset-password').send({ token, newPassword: 'faible' })).status).toBe(422);
    expect((await api().post('/api/auth/reset-password').send({ token: 'x'.repeat(43), newPassword: NEW_PASSWORD })).status).toBe(400);
    expect((await api().post('/api/auth/reset-password').send({ token, newPassword: NEW_PASSWORD })).status).toBe(200);
    expect((await api().post('/api/auth/reset-password').send({ token, newPassword: 'AutrePass123' })).status).toBe(400); // usage unique
    expect((await login('patient@test.sn', NEW_PASSWORD)).status).toBe(200);
    expect((await login('patient@test.sn', PASSWORD)).status).toBe(401);
    expect((await api().get('/api/auth/me').set(auth(w.patient.token))).status).toBe(401);
  });

  it('un lien expiré est refusé', async () => {
    const w = await makeWorld();
    const { token } = (await api().post(`/api/users/${w.patient.id}/reset-token`).set(auth(w.admin.token))).body.data;
    await User.updateOne({ _id: w.patient.id }, { $set: { resetTokenExpires: new Date(Date.now() - 1000) } });
    expect((await api().post('/api/auth/reset-password').send({ token, newPassword: NEW_PASSWORD })).status).toBe(400);
    expect((await login('patient@test.sn', PASSWORD)).status).toBe(200);
  });
});

describe('DONNÉES PERSONNELLES - export et suppression du compte patient', () => {
  it('export : tout ce qui concerne la personne, jamais le hash du mot de passe', async () => {
    const w = await makeWorld();
    await Address.create({ userId: w.patient.id, street: 'Rue 1', city: 'Dakar' });
    const res = await api().get('/api/auth/me/export').set(auth(w.patient.token));
    expect(res.status).toBe(200);
    expect(res.body.data.user.email).toBe('patient@test.sn');
    expect(res.body.data.addresses).toHaveLength(1);
    expect(JSON.stringify(res.body)).not.toContain('passwordHash');
    expect((await api().get('/api/auth/me/export')).status).toBe(401);
  });

  it('suppression : mot de passe exigé, refusée si commande en cours, puis identité effacée et adresse précise retirée des commandes', async () => {
    const w = await makeWorld();
    await addStock(w.pid(w.pharmacyA), w.pid(w.para), 20, { price: 500 });
    await Address.create({ userId: w.patient.id, street: 'Rue 1', city: 'Dakar' });
    const o = (await api().post('/api/orders').set(auth(w.patient.token)).send({
      pharmacyId: w.pid(w.pharmacyA), deliveryType: 'delivery', paymentMethod: 'cash_on_delivery', address, items: [{ medicineId: w.pid(w.para), quantity: 1 }],
    })).body.data;
    const del = (password: string, token = w.patient.token) => api().delete('/api/auth/me').set(auth(token)).send({ password });

    expect((await del('Mauvais123')).status).toBe(422);
    expect((await del(PASSWORD)).status).toBe(409); // commande en cours
    expect((await del(PASSWORD, w.pharmA.token)).status).toBe(403); // réservé aux patients
    await api().post(`/api/orders/${o._id}/cancel`).set(auth(w.patient.token)).send({});
    expect((await del(PASSWORD)).status).toBe(200);

    const u = await User.findById(w.patient.id).lean();
    expect(u).toMatchObject({ isActive: false, firstName: 'Compte', lastName: 'supprimé' });
    expect(u!.email).toContain('deleted-');
    expect(u!.phone).toBeUndefined();
    expect(await Address.countDocuments({ userId: w.patient.id })).toBe(0);
    const kept = await Order.findById(o._id).lean();
    expect(kept).toBeTruthy(); // conservée (comptabilité)
    expect(JSON.stringify(kept!.addressSnapshot)).not.toContain('Rue 10');
    expect((await login('patient@test.sn', PASSWORD)).status).toBe(401);
  });
});

describe('PAIEMENTS - remboursement jamais silencieux, configuration contrôlée', () => {
  it('remboursement refusé par le prestataire : la commande n’est pas marquée remboursée et l’admin est alerté', async () => {
    const w = await makeWorld();
    await addStock(w.pid(w.pharmacyA), w.pid(w.para), 20, { price: 500 });
    const o = (await api().post('/api/orders').set(auth(w.patient.token)).send({
      pharmacyId: w.pid(w.pharmacyA), deliveryType: 'delivery', paymentMethod: 'mobile_money', address, items: [{ medicineId: w.pid(w.para), quantity: 1 }],
    })).body.data;
    const spy = vi.spyOn(demoProvider, 'refund').mockResolvedValue(false);
    try {
      expect((await api().post(`/api/orders/${o._id}/cancel`).set(auth(w.patient.token)).send({})).status).toBe(200);
    } finally { spy.mockRestore(); }
    expect((await Order.findById(o._id).lean())!.paymentStatus).toBe('paid');
    expect(await Notification.countDocuments({ userId: w.admin.id, type: 'payment.refund_failed' })).toBe(1);
  });

  it('un fournisseur inconnu (faute de frappe) empêche le démarrage ; demo accepté', () => {
    const prev = { p: process.env.PAYMENT_PROVIDER, o: process.env.PAYOUT_PROVIDER };
    try {
      process.env.PAYMENT_PROVIDER = 'wavee';
      expect(() => checkPaymentConfig()).toThrow(/PAYMENT_PROVIDER inconnu/);
      process.env.PAYMENT_PROVIDER = 'demo';
      process.env.PAYOUT_PROVIDER = 'orangee';
      expect(() => checkPaymentConfig()).toThrow(/PAYOUT_PROVIDER inconnu/);
      process.env.PAYOUT_PROVIDER = 'demo';
      expect(checkPaymentConfig()).toEqual({ payment: 'demo', payout: 'demo' });
    } finally {
      prev.p === undefined ? delete process.env.PAYMENT_PROVIDER : (process.env.PAYMENT_PROVIDER = prev.p);
      prev.o === undefined ? delete process.env.PAYOUT_PROVIDER : (process.env.PAYOUT_PROVIDER = prev.o);
    }
  });

  it('changer son compte de réception est tracé (sans le numéro) et le titulaire est prévenu', async () => {
    const w = await makeWorld();
    const res = await api().patch('/api/agents/me').set(auth(w.agent.token)).send({ payoutOperator: 'wave', payoutPhone: '771234567' });
    expect(res.status).toBe(200);
    const log = await AuditLog.findOne({ action: 'agent.payout_account_changed' }).lean();
    expect(log).toBeTruthy();
    expect(JSON.stringify(log)).not.toContain('771234567');
    expect(await Notification.countDocuments({ userId: w.agent.id, type: 'account.payout_changed' })).toBe(1);
  });
});

describe('ENTRETIEN - reprise des versements bloqués, commandes orphelines', () => {
  const old = new Date(Date.now() - 60 * 60 * 1000);

  it('un versement resté « processing » est remis en attente ; un récent n’est pas touché', async () => {
    const w = await makeWorld();
    const base = { settlementId: w.admin.id, recipientType: 'PHARMACY', recipientId: w.pid(w.pharmacyA), amount: 1000, status: 'processing' };
    const stuck = await Payout.create({ ...base, orderId: w.patient.id });
    const fresh = await Payout.create({ ...base, orderId: w.agent.id });
    await Payout.updateOne({ _id: stuck._id }, { $set: { updatedAt: old } }, { timestamps: false });
    expect(await recoverStuckPayouts()).toBe(1);
    expect((await Payout.findById(stuck._id).lean())!.status).toBe('pending');
    expect((await Payout.findById(fresh._id).lean())!.status).toBe('processing');
  });

  it('une commande jamais finalisée (stock non réservé, plus de 30 min) est annulée ; les autres sont intactes', async () => {
    const w = await makeWorld();
    const stockId = await addStock(w.pid(w.pharmacyA), w.pid(w.para), 50, { price: 500 });
    const place = async () => (await api().post('/api/orders').set(auth(w.patient.token)).send({
      pharmacyId: w.pid(w.pharmacyA), deliveryType: 'delivery', paymentMethod: 'cash_on_delivery', address, items: [{ medicineId: w.pid(w.para), quantity: 1 }],
    })).body.data._id as string;
    const orphan = await place();
    const healthy = await place();
    const recent = await place();
    // createdAt est immuable côté Mongoose : on antidate via le driver
    await Order.collection.updateOne({ _id: new Types.ObjectId(orphan) }, { $set: { stockReserved: false, createdAt: old } });
    await Order.collection.updateOne({ _id: new Types.ObjectId(healthy) }, { $set: { createdAt: old } }); // ancienne mais réservée : intacte
    await Order.updateOne({ _id: recent }, { $set: { stockReserved: false } }, { timestamps: false }); // non réservée mais récente : intacte
    expect(await cancelOrphanOrders()).toBe(1);
    expect(await Order.findById(orphan).lean()).toMatchObject({ status: 'cancelled', cancelledBy: 'system' });
    expect((await Order.findById(healthy).lean())!.status).toBe('pending');
    expect((await Order.findById(recent).lean())!.status).toBe('pending');
    // l'unité réservée par la commande orpheline est rendue ; restent les 2 commandes actives
    expect((await Stock.findById(stockId).lean())!).toMatchObject({ available: 48, reservedQuantity: 2 });
  });

  it('commande orpheline à moitié réservée : les lignes déjà réservées sont libérées (pas de stock bloqué), une seule fois', async () => {
    const w = await makeWorld();
    const paraStock = await addStock(w.pid(w.pharmacyA), w.pid(w.para), 50, { price: 500 });
    const amoxStock = await addStock(w.pid(w.pharmacyA), w.pid(w.amox), 20, { price: 900 });
    const res = await api().post('/api/orders').set(auth(w.patient.token)).send({
      pharmacyId: w.pid(w.pharmacyA), deliveryType: 'delivery', paymentMethod: 'cash_on_delivery', address,
      items: [{ medicineId: w.pid(w.para), quantity: 4 }, { medicineId: w.pid(w.amox), quantity: 3 }],
    });
    expect(res.status).toBe(201);
    const orderId = res.body.data._id as string;
    // Simule un arrêt du processus après la 1re ligne : la 2e n'a jamais été réservée, et stockReserved n'a pas été écrit
    await stockService.release(String(amoxStock), 3, { orderId, reference: `ORDER-${orderId}` });
    await Order.collection.updateOne({ _id: new Types.ObjectId(orderId) }, { $set: { stockReserved: false, createdAt: new Date(Date.now() - 60 * 60 * 1000) } });
    expect((await Stock.findById(paraStock).lean())!).toMatchObject({ available: 46, reservedQuantity: 4 });

    expect(await cancelOrphanOrders()).toBe(1);
    expect((await Order.findById(orderId).lean())!.status).toBe('cancelled');
    expect((await Stock.findById(paraStock).lean())!).toMatchObject({ quantity: 50, available: 50, reservedQuantity: 0 });
    expect((await Stock.findById(amoxStock).lean())!).toMatchObject({ quantity: 20, available: 20, reservedQuantity: 0 });
    // la libération est tracée comme toute annulation
    const moves = await StockMovement.find({ orderId: new Types.ObjectId(orderId), stockId: paraStock }).sort({ createdAt: 1 }).lean();
    expect(moves.map((m) => [m.type, m.reservedDelta])).toEqual([['reservation', 4], ['cancellation', -4]]);
    // idempotent : un second passage ne fait rien
    expect(await cancelOrphanOrders()).toBe(0);
    expect(await releaseOrderReservations(orderId)).toBe(0);
    expect((await Stock.findById(paraStock).lean())!.reservedQuantity).toBe(0);
  });

  it('runMaintenance exécute toutes les étapes sans erreur et ne se chevauche pas', async () => {
    await makeWorld();
    const [a, b] = await Promise.all([runMaintenance(), runMaintenance()]);
    const results = [a, b];
    expect(results.some((r) => 'skipped' in r)).toBe(true);
    const done = results.find((r) => !('skipped' in r)) as Record<string, unknown>;
    expect(Object.keys(done)).toEqual(['expiredLots', 'alerts', 'reconcile', 'stuckPayouts', 'retryPayouts', 'orphanOrders', 'integrationPulls', 'silentAgents', 'purgeLogs']);
    expect(Object.values(done)).not.toContain('error');
    void Settlement;
  });
});

describe('STOCK - l’annulation d’une réception conserve l’historique', () => {
  it('mouvement d’origine conservé + mouvement compensatoire négatif ; quantités rétablies', async () => {
    const w = await makeWorld();
    const r = await stockService.receive({ pharmacyId: w.pid(w.pharmacyA), medicineId: w.pid(w.para), quantity: 10, batchNumber: 'L1', expirationDate: daysFromNow(200) });
    await stockService.rollbackReceive(r, 10);
    expect(await Stock.findById(r.stockId).lean()).toMatchObject({ quantity: 0, available: 0 });
    const mv = await StockMovement.find({ stockId: r.stockId }).sort({ createdAt: 1 }).lean();
    expect(mv.map((m) => [m.type, m.quantity])).toEqual([['delivery_received', 10], ['adjustment', -10]]);
  });
});

describe('PHARMACIES - données publiques', () => {
  it('le numéro d’agrément n’est visible que de l’admin et du propriétaire', async () => {
    const w = await makeWorld();
    await User.updateOne({ _id: w.pharmA.id }, { $set: { pharmacyId: w.pharmacyA._id } });
    await w.pharmacyA.updateOne({ $set: { licenseNumber: 'AGR-777', isValidated: true } });
    const id = w.pid(w.pharmacyA);
    expect(JSON.stringify((await api().get('/api/pharmacies')).body)).not.toContain('AGR-777');
    expect(JSON.stringify((await api().get(`/api/pharmacies/${id}`)).body)).not.toContain('AGR-777');
    expect(JSON.stringify((await api().get(`/api/pharmacies/${id}`).set(auth(w.patient.token))).body)).not.toContain('AGR-777');
    expect(JSON.stringify((await api().get(`/api/pharmacies/${id}`).set(auth(w.admin.token))).body)).toContain('AGR-777');
    expect(JSON.stringify((await api().get(`/api/pharmacies/${id}`).set(auth(w.pharmA.token))).body)).toContain('AGR-777');
  });
});

describe('LIVREURS - prévenus selon la distance', () => {
  it('un livreur très éloigné n’est pas dérangé ; proche ou sans position connue : prévenu', async () => {
    const w = await makeWorld();
    await addStock(w.pid(w.pharmacyA), w.pid(w.para), 20, { price: 500 });
    const near = w.agent; // Dakar
    const far = await createUser('DELIVERY_AGENT', 'far@test.sn'); // Saint-Louis ~ 260 km
    const unknown = await createUser('DELIVERY_AGENT', 'unknown@test.sn');
    await api().patch('/api/agents/me').set(auth(near.token)).send({ isAvailable: true, latitude: 14.7, longitude: -17.4 });
    await api().patch('/api/agents/me').set(auth(far.token)).send({ isAvailable: true, latitude: 16.03, longitude: -16.5 });
    await api().patch('/api/agents/me').set(auth(unknown.token)).send({ isAvailable: true });
    const o = (await api().post('/api/orders').set(auth(w.patient.token)).send({
      pharmacyId: w.pid(w.pharmacyA), deliveryType: 'delivery', paymentMethod: 'cash_on_delivery', address, items: [{ medicineId: w.pid(w.para), quantity: 1 }],
    })).body.data;
    for (const a of ['accept', 'prepare', 'ready']) await api().post(`/api/orders/${o._id}/${a}`).set(auth(w.pharmA.token));
    const count = (id: string) => Notification.countDocuments({ userId: id, type: 'delivery.available' });
    expect(await count(near.id)).toBe(1);
    expect(await count(unknown.id)).toBe(1);
    expect(await count(far.id)).toBe(0);
  });
});

describe('CONNEXION - limite par couple IP + email', () => {
  it('bloque l’essai répété d’UN compte sans bloquer un autre compte derrière la même IP', async () => {
    const app = express();
    app.use(express.json());
    app.post('/login', makeLoginLimiter(3), (_req, res) => res.json({ ok: true }));
    const post = (email: string) => request(app).post('/login').send({ email });
    for (let i = 0; i < 3; i++) expect((await post('a@test.sn')).status).toBe(200);
    expect((await post('a@test.sn')).status).toBe(429);
    expect((await post('A@test.sn')).status).toBe(429); // casse ignorée
    expect((await post('b@test.sn')).status).toBe(200);
  });
});
