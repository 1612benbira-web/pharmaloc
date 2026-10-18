import { describe, it, expect } from 'vitest';
import { api } from './helpers/app';

describe('observabilité & erreurs', () => {
  it('GET /api/health répond ok', async () => {
    const res = await api().get('/api/health');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ status: 'ok', service: 'pharmaloc' });
    expect(typeof res.body.version).toBe('string');
  });
  it('envoie les en-têtes de sécurité et masque x-powered-by', async () => {
    const res = await api().get('/api/health');
    expect(res.headers['x-powered-by']).toBeUndefined();
    expect(res.headers['x-content-type-options']).toBe('nosniff');
  });
  it('404 JSON pour une route inconnue', async () => {
    const res = await api().get('/api/inconnue');
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
  });
  it('400 pour un JSON malformé', async () => {
    const res = await api().post('/api/auth/login').set('Content-Type', 'application/json').send('{oups');
    expect(res.status).toBe(400);
  });

  it('GET /api/health indique le commit déployé (7 caractères) quand la plateforme le fournit', async () => {
    const prev = process.env.RENDER_GIT_COMMIT;
    try {
      process.env.RENDER_GIT_COMMIT = '5030aafa4db56d079294ff8a96905667f57c573a';
      expect((await api().get('/api/health')).body.version).toBe('5030aaf');
      delete process.env.RENDER_GIT_COMMIT;
      expect((await api().get('/api/health')).body.version).toBe('inconnue');
    } finally {
      if (prev !== undefined) process.env.RENDER_GIT_COMMIT = prev;
    }
  });
});
