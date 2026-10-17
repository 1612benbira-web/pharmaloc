import { isKnownPaymentProvider } from '../modules/payments/payment.service';
import { isKnownPayoutProvider } from '../modules/payments/payout.service';
import { logger } from '../utils/logger';

/**
 * Vérifie la configuration des paiements AU DÉMARRAGE.
 * - Un nom de fournisseur inconnu (faute de frappe) fait échouer le démarrage : sinon le mode DEMO serait
 *   utilisé en silence alors qu'on croit être en réel.
 * - Le mode DEMO en production est signalé très clairement (aucun argent réel ne circule).
 */
export function checkPaymentConfig() {
  const payment = process.env.PAYMENT_PROVIDER ?? 'demo';
  const payout = process.env.PAYOUT_PROVIDER ?? 'demo';
  if (!isKnownPaymentProvider(payment)) throw new Error(`PAYMENT_PROVIDER inconnu : « ${payment} » (fournisseurs enregistrés : voir payment.service.ts)`);
  if (!isKnownPayoutProvider(payout)) throw new Error(`PAYOUT_PROVIDER inconnu : « ${payout} » (fournisseurs enregistrés : voir payout.service.ts)`);
  if (process.env.NODE_ENV === 'production' && (payment === 'demo' || payout === 'demo')) {
    logger.warn('MODE DEMO DES PAIEMENTS ACTIF EN PRODUCTION : aucun argent réel ne circule (paiements et versements simulés).');
  }
  return { payment, payout };
}
