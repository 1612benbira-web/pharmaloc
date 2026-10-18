import { describe, expect, it } from 'vitest';
import { Types } from 'mongoose';
import { AuditLog } from '../src/models/AuditLog';
import { User } from '../src/models/User';
import { api, auth, makeWorld } from './helpers/app';

const wait = () => new Promise((r) => setTimeout(r, 8)); // les horodatages comparés doivent différer
const forgot = (email: string) => api().post('/api/auth/forgot-password').send({ email });
const list = (token: string) => api().get('/api/users/reset-requests').set(auth(token));

describe('ADMIN - liste des demandes « mot de passe oublié »', () => {
  it('une demande réelle apparaît (nom, email, rôle, date) ; compte inconnu, désactivé ou jamais demandé : absent ; accès réservé aux admins', async () => {
    const w = await makeWorld();
    expect((await list(w.admin.token)).body.data).toEqual([]);

    await forgot('patient@test.sn');
    await forgot('inconnu@test.sn');
    const rows = (await list(w.admin.token)).body.data;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: w.patient.id, email: 'patient@test.sn', role: 'PATIENT' });
    expect(rows[0].requestedAt).toBeTruthy();
    expect(JSON.stringify(rows)).not.toMatch(/passwordHash|resetToken|tokenVersion/);

    for (const t of [w.patient.token, w.pharmA.token, w.agent.token]) expect((await list(t)).status).toBe(403);
    expect((await api().get('/api/users/reset-requests')).status).toBe(401);

    await User.updateOne({ _id: w.patient.id }, { $set: { isActive: false } });
    expect((await list(w.admin.token)).body.data).toEqual([]); // compte désactivé : on ne propose pas de lien
  });

  it('plusieurs demandes d’une même personne : une seule ligne ; deux personnes : la plus récente d’abord', async () => {
    const w = await makeWorld();
    await forgot('patient@test.sn');
    await forgot('patient@test.sn');
    await wait();
    await forgot('pharma-a@test.sn');
    const rows = (await list(w.admin.token)).body.data;
    expect(rows.map((r: { email: string }) => r.email)).toEqual(['pharma-a@test.sn', 'patient@test.sn']);
  });

  it('la demande disparaît quand le lien est généré, et revient si la personne refait une demande ensuite', async () => {
    const w = await makeWorld();
    await forgot('patient@test.sn');
    await wait();
    expect((await api().post(`/api/users/${w.patient.id}/reset-token`).set(auth(w.admin.token))).status).toBe(200);
    expect((await list(w.admin.token)).body.data).toEqual([]); // traitée
    await wait();
    await forgot('patient@test.sn');
    expect((await list(w.admin.token)).body.data).toHaveLength(1); // nouvelle demande, après le lien
  });

  it('elle disparaît aussi quand la personne réinitialise ou change son mot de passe elle-même', async () => {
    const w = await makeWorld();
    await forgot('patient@test.sn');
    await wait();
    const { token } = (await api().post(`/api/users/${w.patient.id}/reset-token`).set(auth(w.admin.token))).body.data;
    await wait();
    await forgot('patient@test.sn'); // redemande avant d'utiliser le lien
    await wait();
    expect((await list(w.admin.token)).body.data).toHaveLength(1);
    expect((await api().post('/api/auth/reset-password').send({ token, newPassword: 'NouveauPass42' })).status).toBe(200);
    expect((await list(w.admin.token)).body.data).toEqual([]);

    // changement de mot de passe par la personne elle-même, après sa demande
    await wait();
    await forgot('pharma-a@test.sn');
    await wait();
    expect((await list(w.admin.token)).body.data).toHaveLength(1);
    const login = await api().post('/api/auth/login').send({ email: 'pharma-a@test.sn', password: 'Secret123' });
    expect(login.status).toBe(200);
    expect((await api().post('/api/auth/change-password').set(auth(login.body.data.accessToken)).send({ currentPassword: 'Secret123', newPassword: 'AutrePass2026' })).status).toBe(200);
    expect((await list(w.admin.token)).body.data).toEqual([]);
  });

  it('une demande de plus de 7 jours n’est plus proposée', async () => {
    const w = await makeWorld();
    await forgot('patient@test.sn');
    const old = new Date(Date.now() - 8 * 86400 * 1000);
    await AuditLog.collection.updateMany({ action: 'auth.forgot_password', userId: new Types.ObjectId(w.patient.id) }, { $set: { createdAt: old } });
    expect((await list(w.admin.token)).body.data).toEqual([]);
  });
});
