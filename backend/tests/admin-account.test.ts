import { describe, expect, it } from 'vitest';
import { AuditLog } from '../src/models/AuditLog';
import { User } from '../src/models/User';
import { upsertAdmin } from '../src/services/adminAccount';
import { api, auth, makeWorld, PASSWORD } from './helpers/app';

const login = (email: string, password: string) => api().post('/api/auth/login').send({ email, password });

describe('ADMIN EN LIGNE DE COMMANDE - création et réinitialisation', () => {
  it('crée un admin qui peut se connecter et agir ; email normalisé ; opération tracée', async () => {
    const r = await upsertAdmin({ email: '  Nouveau.Admin@Test.SN ', password: 'Admin2026pass', firstName: 'Awa', lastName: 'Diop' });
    expect(r).toMatchObject({ created: true, email: 'nouveau.admin@test.sn' });
    const res = await login('nouveau.admin@test.sn', 'Admin2026pass');
    expect(res.status).toBe(200);
    expect(res.body.data.user).toMatchObject({ role: 'ADMIN', firstName: 'Awa' });
    expect((await api().get('/api/users').set(auth(res.body.data.accessToken))).status).toBe(200); // vraie capacité d'admin
    expect(await AuditLog.countDocuments({ action: 'admin.created_cli' })).toBe(1);
    expect(JSON.stringify(await AuditLog.find().lean())).not.toContain('Admin2026pass');
  });

  it('refuse un mot de passe faible ou un email invalide, sans rien créer', async () => {
    await expect(upsertAdmin({ email: 'a@test.sn', password: 'faible' })).rejects.toThrow();
    await expect(upsertAdmin({ email: 'a@test.sn', password: 'sanschiffres' })).rejects.toThrow();
    await expect(upsertAdmin({ email: 'pas-un-email', password: 'Admin2026pass' })).rejects.toThrow();
    expect(await User.countDocuments({ role: 'ADMIN' })).toBe(0);
  });

  it('admin existant : refusé sans --reset ; avec --reset le mot de passe change et les anciennes sessions meurent', async () => {
    const w = await makeWorld();
    await expect(upsertAdmin({ email: 'admin@test.sn', password: 'NouveauAdmin42' })).rejects.toThrow(/--reset/);
    expect((await login('admin@test.sn', PASSWORD)).status).toBe(200); // inchangé
    const r = await upsertAdmin({ email: 'admin@test.sn', password: 'NouveauAdmin42', resetExisting: true });
    expect(r.created).toBe(false);
    expect((await login('admin@test.sn', PASSWORD)).status).toBe(401);
    expect((await login('admin@test.sn', 'NouveauAdmin42')).status).toBe(200);
    expect((await api().get('/api/auth/me').set(auth(w.admin.token))).status).toBe(401); // ancienne session coupée
  });

  it('réactive un admin désactivé lors du reset', async () => {
    const w = await makeWorld();
    await User.updateOne({ _id: w.admin.id }, { $set: { isActive: false } });
    await upsertAdmin({ email: 'admin@test.sn', password: 'NouveauAdmin42', resetExisting: true });
    expect((await login('admin@test.sn', 'NouveauAdmin42')).status).toBe(200);
  });

  it('ne promeut JAMAIS un compte existant d’un autre rôle, même avec --reset', async () => {
    const w = await makeWorld();
    await expect(upsertAdmin({ email: 'patient@test.sn', password: 'NouveauAdmin42', resetExisting: true })).rejects.toThrow(/non administrateur/);
    expect((await User.findById(w.patient.id).lean())!.role).toBe('PATIENT');
    expect((await login('patient@test.sn', PASSWORD)).status).toBe(200); // mot de passe inchangé
  });
});
