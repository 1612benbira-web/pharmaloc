import { Order } from '../models/Order';
import { Payout } from '../models/Payout';
import { Stock } from '../models/Stock';
import { stockService } from '../modules/stock/stock.service';
import { alertService } from '../modules/stock/alert.service';
import { settlementService } from '../modules/settlements/settlement.service';
import { paymentService } from '../modules/payments/payment.service';
import { logger } from '../utils/logger';
import { notifySilentAgents, pullDueIntegrations, purgeIntegrationLogs } from '../modules/integrations/integration.service';

/**
 * Versements restés « processing » (processus interrompu entre la prise en charge et la réponse du fournisseur) :
 * remis en attente pour être repris. Sans danger de double versement : la référence du versement est
 * idempotente (commande + bénéficiaire) et la prise en charge est atomique.
 */
export async function recoverStuckPayouts(olderThanMs = 10 * 60 * 1000) {
  const r = await Payout.updateMany(
    { status: 'processing', updatedAt: { $lt: new Date(Date.now() - olderThanMs) } },
    { $set: { status: 'pending', failureReason: 'Repris après une interruption' } },
  );
  return r.modifiedCount;
}

/** Commandes créées mais jamais finalisées (arrêt du processus entre la création et la réservation du stock). */
export async function cancelOrphanOrders(olderThanMs = 30 * 60 * 1000) {
  const orphans = await Order.find({ status: 'pending', stockReserved: false, createdAt: { $lt: new Date(Date.now() - olderThanMs) } }).select('_id').lean();
  let n = 0;
  for (const o of orphans) {
    const done = await Order.findOneAndUpdate(
      { _id: o._id, status: 'pending', stockReserved: false },
      { $set: { status: 'cancelled', cancelledBy: 'system', cancelReason: 'Commande non finalisée' }, $push: { statusHistory: { status: 'cancelled', at: new Date(), by: 'system' } } },
    );
    if (done) { await paymentService.refundPayment(String(o._id)); n++; }
  }
  return n;
}

let running = false;
/**
 * Tâche d'entretien périodique (toutes les 15 min). Chaque étape est isolée : l'échec de l'une n'empêche pas les autres.
 * NB : en cas de plusieurs instances de l'API, chaque instance l'exécute ; toutes les opérations sont idempotentes.
 */
export async function runMaintenance() {
  if (running) return { skipped: true as const };
  running = true;
  const out: Record<string, unknown> = {};
  const step = async (name: string, fn: () => Promise<unknown>) => {
    try { out[name] = await fn(); } catch (err) { out[name] = 'error'; logger.error(`Entretien : étape « ${name} » en échec`, { error: String(err) }); }
  };
  try {
    await step('expiredLots', () => stockService.sweepExpired());
    await step('alerts', async () => { for (const s of await Stock.find().select('_id').lean()) await alertService.refresh(String(s._id)); });
    await step('reconcile', () => settlementService.reconcile());
    await step('stuckPayouts', () => recoverStuckPayouts());
    await step('retryPayouts', () => settlementService.retryFor({ pendingOnly: true }));
    await step('orphanOrders', () => cancelOrphanOrders());
    await step('integrationPulls', () => pullDueIntegrations());
    await step('silentAgents', () => notifySilentAgents());
    await step('purgeLogs', () => purgeIntegrationLogs());
  } finally {
    running = false;
  }
  return out;
}
