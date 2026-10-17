import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import { corsOrigins, isProd } from './config/env';
import { apiLimiter } from './middleware/rateLimit';
import { errorHandler, notFound } from './middleware/errorHandler';
import { apiRouter } from './routes';
import { webhookRoutes, agentRoutes } from './modules/integrations/inbound.routes';
import { inboundLimiter } from './middleware/rateLimit';
import { registerEventHandlers } from './events/handlers';

export function createApp() {
  registerEventHandlers();
  const app = express();

  app.disable('x-powered-by');
  // Derrière le proxy Datacloud : nécessaire pour que le rate limiting voie la vraie IP
  if (isProd) app.set('trust proxy', 1);

  app.use(helmet());
  app.use(
    cors({
      origin: (origin, cb) => {
        // Autorise les requêtes sans Origin (curl, health checks) et les origines listées
        if (!origin || corsOrigins.includes(origin)) return cb(null, true);
        cb(null, false);
      },
      methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE'],
      allowedHeaders: ['Content-Type', 'Authorization'],
    }),
  );
  // Intégrations : envois de stock volumineux (jusqu'à 20 000 produits) ; le webhook a besoin du corps BRUT pour vérifier la signature
  const keepRaw = (req: express.Request, _res: express.Response, buf: Buffer) => { (req as express.Request & { rawBody?: Buffer }).rawBody = buf; };
  app.use('/api/webhooks/integrations', express.json({ limit: '4mb', verify: keepRaw }), inboundLimiter, webhookRoutes);
  app.use('/api/agent/v1', express.json({ limit: '4mb' }), inboundLimiter, agentRoutes);
  app.use('/api/integrations', express.json({ limit: '4mb' }));
  app.use(express.json({ limit: '100kb' }));
  app.use('/api', apiLimiter, apiRouter);

  app.use(notFound);
  app.use(errorHandler);
  return app;
}
