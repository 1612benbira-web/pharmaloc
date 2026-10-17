import { DeliveryAgent } from '../../models/DeliveryAgent';
import { notify } from '../../services/notification.service';
import { haversineKm } from '../../utils/geo';

/** Rayon (km) autour de la pharmacie dans lequel les livreurs disponibles sont prévenus d'une nouvelle livraison. */
export const dispatchRadiusKm = () => Number(process.env.DISPATCH_RADIUS_KM ?? 20);

/**
 * Prévient les livreurs disponibles d'une livraison à prendre. Un livreur dont la position est connue
 * n'est prévenu que s'il est dans le rayon ; sans position connue, il est prévenu (on ne l'exclut pas à tort).
 */
export async function notifyAvailableCouriers(
  pharmacy: { name?: string; latitude?: number | null; longitude?: number | null } | null | undefined,
  orderId: string,
) {
  const agents = await DeliveryAgent.find({ isAvailable: true }).select('userId latitude longitude').lean();
  const radius = dispatchRadiusKm();
  let n = 0;
  for (const a of agents) {
    const known = a.latitude != null && a.longitude != null && pharmacy?.latitude != null && pharmacy?.longitude != null;
    if (known && haversineKm(a.latitude!, a.longitude!, pharmacy!.latitude!, pharmacy!.longitude!) > radius) continue;
    await notify.user(a.userId, { type: 'delivery.available', title: 'Nouvelle livraison disponible', message: `${pharmacy?.name ?? 'Une pharmacie'} a une commande à livrer.`, data: { orderId } });
    n++;
  }
  return n;
}
