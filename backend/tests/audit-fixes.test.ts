import { describe, expect, it } from 'vitest';
import bcrypt from 'bcryptjs';
import { env } from '../src/config/env';
import { DUMMY_HASH } from '../src/modules/auth/auth.service';
import { addStock, api, auth, makeWorld } from './helpers/app';

const address = { street: 'Rue 10 x 15, Médina', neighborhood: 'Médina', city: 'Dakar', latitude: 14.68, longitude: -17.45 };

describe('AUDIT - catalogue de médicaments commun : réservé à l’admin', () => {
  it('un pharmacien ne peut ni créer ni modifier un médicament (403) ; l’admin le peut', async () => {
    const w = await makeWorld();
    const body = { name: 'Doliprane', dosage: '500 mg' };
    expect((await api().post('/api/medicines').set(auth(w.pharmA.token)).send(body)).status).toBe(403);
    // le cas dangereux : décocher « ordonnance requise » pour toutes les pharmacies
    const patch = await api().patch(`/api/medicines/${w.pid(w.amox)}`).set(auth(w.pharmA.token)).send({ prescriptionRequired: false });
    expect(patch.status).toBe(403);
    expect((await api().get(`/api/medicines/${w.pid(w.amox)}`)).body.data.prescriptionRequired).toBe(true);

    expect((await api().post('/api/medicines').set(auth(w.admin.token)).send(body)).status).toBe(201);
    expect((await api().patch(`/api/medicines/${w.pid(w.amox)}`).set(auth(w.admin.token)).send({ description: 'Antibiotique' })).status).toBe(200);
    expect((await api().post('/api/medicines').send(body)).status).toBe(401);
  });
});

describe('AUDIT - demandes de livraison visibles avant acceptation : vue minimale', () => {
  it('aucune adresse précise, coordonnée ni nom de médicament avant acceptation ; le détail arrive après', async () => {
    const w = await makeWorld();
    await addStock(w.pid(w.pharmacyA), w.pid(w.para), 50, { price: 500 });
    const o = (await api().post('/api/orders').set(auth(w.patient.token)).send({
      pharmacyId: w.pid(w.pharmacyA), deliveryType: 'delivery', paymentMethod: 'cash_on_delivery', address,
      items: [{ medicineId: w.pid(w.para), quantity: 2 }],
    })).body.data;
    for (const a of ['accept', 'prepare', 'ready']) await api().post(`/api/orders/${o._id}/${a}`).set(auth(w.pharmA.token));
    await api().patch('/api/agents/me').set(auth(w.agent.token)).send({ isAvailable: true });

    const list = (await api().get('/api/deliveries/available').set(auth(w.agent.token))).body.data;
    expect(list).toHaveLength(1);
    const raw = JSON.stringify(list[0]);
    expect(list[0]).toMatchObject({ itemCount: 1, deliveryArea: 'Médina, Dakar', pharmacy: { name: 'Pharmacie A' } });
    expect(typeof list[0].deliveryFee).toBe('number');
    for (const leak of ['Paracétamol', 'Rue 10', '14.68', '-17.45', 'deliveryLocation', 'addressSnapshot', 'patientPhone', 'patientLatitude', 'items"']) {
      expect(raw, `fuite : ${leak}`).not.toContain(leak);
    }

    // après acceptation, le livreur assigné voit le détail nécessaire à la course
    expect((await api().post('/api/delivery-assignments').set(auth(w.agent.token)).send({ deliveryId: list[0]._id })).status).toBe(201);
    const mine = (await api().get('/api/deliveries/mine').set(auth(w.agent.token))).body.data[0];
    expect(mine.deliveryLocation).toMatchObject({ latitude: 14.68, longitude: -17.45 });
    expect(mine.order.items[0].name).toContain('Paracétamol');
  });
});

describe('AUDIT - connexion : hash factice au même coût que les vrais hashes', () => {
  it('un email inconnu coûte autant de calcul qu’un email connu (pas d’énumération par le temps de réponse)', () => {
    expect(bcrypt.getRounds(DUMMY_HASH)).toBe(env.BCRYPT_ROUNDS);
  });
});
