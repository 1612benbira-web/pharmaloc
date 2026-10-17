import { describe, expect, it } from 'vitest';
import { Stock } from '../src/models/Stock';
import { StockMovement } from '../src/models/StockMovement';
import { Order } from '../src/models/Order';
import { Payment } from '../src/models/Payment';
import { Delivery } from '../src/models/Delivery';
import { DeliveryAssignment } from '../src/models/DeliveryAssignment';
import { AuditLog } from '../src/models/AuditLog';
import { orderCode } from '../src/modules/orders/orderCode';
import { addStock, api, auth, createUser, makeWorld } from './helpers/app';

const address = { street: 'Rue 10 x 15, Médina', neighborhood: 'Médina', city: 'Dakar', latitude: 14.68, longitude: -17.45 };

async function setup(medicine: 'para' | 'amox' = 'para', stockQty = 50) {
  const w = await makeWorld();
  const med = medicine === 'para' ? w.para : w.amox;
  const stockId = await addStock(w.pid(w.pharmacyA), w.pid(med), stockQty, { price: 500 });
  const place = (body: Record<string, unknown> = {}) =>
    api().post('/api/orders').set(auth(w.patient.token)).send({
      pharmacyId: w.pid(w.pharmacyA), deliveryType: 'delivery', paymentMethod: 'cash_on_delivery', address,
      items: [{ medicineId: w.pid(med), quantity: 5 }], ...body,
    });
  const act = (id: string, action: string, token: string, body: object = {}) => api().post(`/api/orders/${id}/${action}`).set(auth(token)).send(body);
  const dact = (id: string, action: string, token: string, body: object = {}) => api().post(`/api/deliveries/${id}/${action}`).set(auth(token)).send(body);
  await api().patch('/api/agents/me').set(auth(w.agent.token)).send({ isAvailable: true, latitude: 14.7, longitude: -17.4 });
  /** commande -> prête (ordonnance vérifiée si nécessaire) */
  const toReady = async (body: Record<string, unknown> = {}) => {
    const o = (await place(body)).body.data;
    await act(o._id, 'accept', w.pharmA.token);
    await act(o._id, 'prepare', w.pharmA.token);
    if (medicine === 'amox') await act(o._id, 'verify-prescription', w.pharmA.token);
    expect((await act(o._id, 'ready', w.pharmA.token)).status).toBe(200);
    return o as { _id: string; deliveryCode: string };
  };
  const accept = async (token = w.agent.token) => {
    const list = (await api().get('/api/deliveries/available').set(auth(token))).body.data;
    const res = await api().post('/api/delivery-assignments').set(auth(token)).send({ deliveryId: list[0]._id });
    expect(res.status).toBe(201);
    return String(list[0]._id);
  };
  return { w, stockId, place, act, dact, toReady, accept };
}

describe('ORDONNANCE - vérification obligatoire avant « prête »', () => {
  it('médicament sur ordonnance : « prête » refusé tant que le pharmacien n’a pas vérifié ; tracé ensuite', async () => {
    const { w, place, act } = await setup('amox', 20);
    const o = (await place()).body.data;
    expect(o.prescriptionRequired).toBe(true);
    await act(o._id, 'accept', w.pharmA.token);
    await act(o._id, 'prepare', w.pharmA.token);

    const blocked = await act(o._id, 'ready', w.pharmA.token);
    expect(blocked.status).toBe(409);
    expect(blocked.body.error.message).toContain('ordonnance');
    expect((await Order.findById(o._id).lean())!.status).toBe('preparing');

    // ni le patient, ni une autre pharmacie, ni un livreur ne peuvent attester
    expect((await act(o._id, 'verify-prescription', w.patient.token)).status).toBe(403);
    expect((await act(o._id, 'verify-prescription', w.pharmB.token)).status).toBe(403);
    expect((await act(o._id, 'verify-prescription', w.agent.token)).status).toBe(403);

    const ok = await act(o._id, 'verify-prescription', w.pharmA.token);
    expect(ok.status).toBe(200);
    expect(ok.body.data).toMatchObject({ prescriptionVerified: true, prescriptionVerifiedBy: w.pharmA.id });
    expect(await AuditLog.countDocuments({ action: 'order.prescription_verified', entityId: o._id })).toBe(1);
    expect((await act(o._id, 'ready', w.pharmA.token)).body.data.status).toBe('ready');
    // trop tard pour attester une commande déjà prête
    expect((await act(o._id, 'verify-prescription', w.pharmA.token)).status).toBe(409);
  });

  it('commande sans médicament sur ordonnance : pas de vérification demandée, « prête » possible directement', async () => {
    const { w, place, act } = await setup('para');
    const o = (await place()).body.data;
    expect(o.prescriptionRequired).toBe(false);
    expect((await act(o._id, 'verify-prescription', w.pharmA.token)).status).toBe(409);
    await act(o._id, 'accept', w.pharmA.token);
    await act(o._id, 'prepare', w.pharmA.token);
    expect((await act(o._id, 'ready', w.pharmA.token)).status).toBe(200);
  });
});

describe('CODE DE LIVRAISON - déverrouillage après 5 essais erronés', () => {
  it('le pharmacien de la commande déverrouille ; 3 déverrouillages maximum ; ni patient ni livreur', async () => {
    const { w, toReady, accept, dact, act } = await setup();
    const o = await toReady();
    const deliveryId = await accept();
    await dact(deliveryId, 'pickup', w.agent.token);
    await dact(deliveryId, 'start', w.agent.token);

    for (let i = 0; i < 5; i++) expect((await dact(deliveryId, 'complete', w.agent.token, { code: '000000' })).status).toBe(403);
    expect((await dact(deliveryId, 'complete', w.agent.token, { code: o.deliveryCode })).status).toBe(429); // verrouillé

    expect((await act(o._id, 'unlock-code', w.patient.token)).status).toBe(403);
    expect((await act(o._id, 'unlock-code', w.agent.token)).status).toBe(403);
    expect((await act(o._id, 'unlock-code', w.pharmB.token)).status).toBe(403);
    expect((await act(o._id, 'unlock-code', w.pharmA.token)).status).toBe(200);
    expect(await Order.findById(o._id).lean()).toMatchObject({ codeAttempts: 0, codeUnlocks: 1 });
    expect((await act(o._id, 'unlock-code', w.pharmA.token)).status).toBe(409); // pas verrouillé

    // 2e et 3e verrouillage/déverrouillage, puis refus
    for (let n = 2; n <= 3; n++) {
      await Order.updateOne({ _id: o._id }, { $set: { codeAttempts: 5 } });
      expect((await act(o._id, 'unlock-code', w.pharmA.token)).status).toBe(200);
    }
    await Order.updateOne({ _id: o._id }, { $set: { codeAttempts: 5 } });
    expect((await act(o._id, 'unlock-code', w.pharmA.token)).status).toBe(429);

    await Order.updateOne({ _id: o._id }, { $set: { codeAttempts: 0 } });
    const done = await dact(deliveryId, 'complete', w.agent.token, { code: orderCode(o._id) });
    expect(done.status).toBe(200);
    expect((await Order.findById(o._id).lean())!.status).toBe('delivered');
  });
});

describe('LIVRAISON - abandon par le livreur avant récupération', () => {
  it('la demande retourne dans la liste, un autre livreur la reprend ; impossible après la récupération', async () => {
    const { w, toReady, accept, dact } = await setup();
    const o = await toReady();
    const deliveryId = await accept();
    expect((await Order.findById(o._id).lean())!.status).toBe('assigned');

    const rel = await dact(deliveryId, 'release', w.agent.token);
    expect(rel.status).toBe(200);
    expect(await Order.findById(o._id).lean()).toMatchObject({ status: 'ready' });
    const d = await Delivery.findById(deliveryId).lean();
    expect(d!.status).toBe('searching');
    expect(d!.deliveryAgentId).toBeUndefined();
    expect(await DeliveryAssignment.countDocuments({ deliveryId, status: 'released' })).toBe(1);

    // l'ancien livreur ne la voit plus comme sienne ; un autre livreur la prend
    expect((await dact(deliveryId, 'pickup', w.agent.token)).status).toBe(403);
    const agent2 = await createUser('DELIVERY_AGENT', 'agent2@test.sn');
    await api().patch('/api/agents/me').set(auth(agent2.token)).send({ isAvailable: true });
    expect((await api().get('/api/deliveries/available').set(auth(agent2.token))).body.data).toHaveLength(1);
    await accept(agent2.token);
    expect((await Order.findById(o._id).lean())!.status).toBe('assigned');

    // après la récupération : plus d'abandon
    expect((await dact(deliveryId, 'pickup', agent2.token)).status).toBe(200);
    expect((await dact(deliveryId, 'release', agent2.token)).status).toBe(409);
  });
});

describe('LIVRAISON ÉCHOUÉE - annulation, remboursement, retour en stock', () => {
  it('motif obligatoire ; commande annulée, paiement remboursé ; le stock revient SEULEMENT à la confirmation du retour (une fois)', async () => {
    const { w, stockId, toReady, accept, dact, act } = await setup();
    const o = await toReady({ paymentMethod: 'mobile_money' });
    const deliveryId = await accept();
    expect((await dact(deliveryId, 'fail', w.agent.token, { reason: 'Client injoignable' })).status).toBe(409); // pas encore récupérée
    await dact(deliveryId, 'pickup', w.agent.token);
    await dact(deliveryId, 'start', w.agent.token);
    expect(await Stock.findById(stockId).lean()).toMatchObject({ quantity: 45, reservedQuantity: 0 }); // vendu à la récupération

    expect((await dact(deliveryId, 'fail', w.agent.token, {})).status).toBe(422);
    expect((await dact(deliveryId, 'fail', w.patient.token, { reason: 'Client injoignable' })).status).toBe(403);
    const fail = await dact(deliveryId, 'fail', w.agent.token, { reason: 'Client injoignable' });
    expect(fail.status).toBe(200);

    expect(await Order.findById(o._id).lean()).toMatchObject({ status: 'cancelled', cancelledBy: 'courier', returnStatus: 'pending', paymentStatus: 'refunded' });
    expect((await Payment.findOne({ orderId: o._id }).lean())!.status).toBe('refunded');
    expect((await Delivery.findById(deliveryId).lean())!.status).toBe('cancelled');
    expect(await DeliveryAssignment.countDocuments({ deliveryId, status: 'failed' })).toBe(1);
    expect((await Stock.findById(stockId).lean())!.quantity).toBe(45); // pas encore revenu

    // seul le pharmacien de la commande confirme le retour
    expect((await act(o._id, 'confirm-return', w.agent.token)).status).toBe(403);
    expect((await act(o._id, 'confirm-return', w.pharmB.token)).status).toBe(403);
    expect((await act(o._id, 'confirm-return', w.pharmA.token)).status).toBe(200);
    expect(await Stock.findById(stockId).lean()).toMatchObject({ quantity: 50, available: 50 });
    expect(await StockMovement.countDocuments({ orderId: o._id, type: 'return', quantity: 5 })).toBe(1);
    expect((await Order.findById(o._id).lean())!.returnStatus).toBe('restocked');

    // jamais deux fois
    expect((await act(o._id, 'confirm-return', w.pharmA.token)).status).toBe(409);
    expect((await Stock.findById(stockId).lean())!.quantity).toBe(50);
  });

  it('une commande annulée normalement n’a aucun retour en attente', async () => {
    const { w, place, act } = await setup();
    const o = (await place()).body.data;
    await act(o._id, 'cancel', w.patient.token);
    expect((await act(o._id, 'confirm-return', w.pharmA.token)).status).toBe(409);
  });
});
