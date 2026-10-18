import { createApp } from './app';
import { connectDb, disconnectDb } from './config/db';
import { env } from './config/env';
import { logger } from './utils/logger';
import { runMaintenance } from './jobs/maintenance';
import { checkPaymentConfig } from './config/paymentConfig';
import { deployedVersion } from './routes';

async function main() {
  checkPaymentConfig();
  await connectDb();
  const server = createApp().listen(env.PORT, () => logger.info(`PharmaLoc API démarrée sur le port ${env.PORT}`, { version: deployedVersion() }));

  // Entretien périodique (15 min) : lots expirés, alertes, réconciliation des règlements, reprise des versements bloqués, commandes orphelines
  const job = setInterval(() => void runMaintenance(), 15 * 60 * 1000);
  job.unref();

  const shutdown = async (signal: string) => {
    logger.info(`Arrêt (${signal})`);
    server.close(async () => {
      await disconnectDb();
      process.exit(0);
    });
  };
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
}

main().catch((err) => {
  logger.error('Démarrage impossible', { error: String(err?.message ?? err) });
  process.exit(1);
});
