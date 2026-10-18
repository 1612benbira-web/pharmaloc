import bcrypt from 'bcryptjs';
import { createHash, randomBytes } from 'node:crypto';
import { env } from '../../config/env';
import { AppError } from '../../utils/AppError';
import { User } from '../../models/User';
import { Order } from '../../models/Order';
import { Address } from '../../models/Address';
import { Notification } from '../../models/Notification';
import { Review } from '../../models/Review';
import { AuditLog } from '../../models/AuditLog';
import { audit } from '../../services/audit.service';
import { notify } from '../../services/notification.service';
import { userRepository } from '../users/user.repository';
import { session } from './auth.service';

export const RESET_TOKEN_TTL_MS = 60 * 60 * 1000;
const sha256 = (v: string) => createHash('sha256').update(v).digest('hex');

/**
 * Comptes : changement de mot de passe, réinitialisation, export et suppression des données personnelles.
 * Réinitialisation SANS e-mail (aucun prestataire d'envoi à ce stade) : la personne signale sa demande, un
 * administrateur vérifie son identité puis génère un lien à usage unique (1 h) qu'il lui transmet.
 */
export const accountService = {
  async changePassword(userId: string, currentPassword: string, newPassword: string) {
    const user = await userRepository.findByIdWithSecrets(userId);
    if (!user || !user.isActive) throw AppError.unauthorized('Session invalide');
    if (!(await bcrypt.compare(currentPassword, user.passwordHash))) {
      throw AppError.validation([{ path: 'currentPassword', message: 'Mot de passe actuel incorrect' }]);
    }
    if (currentPassword === newPassword) throw AppError.validation([{ path: 'newPassword', message: 'Choisissez un mot de passe différent de l’actuel' }]);
    const passwordHash = await bcrypt.hash(newPassword, env.BCRYPT_ROUNDS);
    // tokenVersion + 1 : toutes les AUTRES sessions meurent ; on renvoie une session fraîche à l'appelant
    await User.updateOne({ _id: user._id }, { $set: { passwordHash }, $unset: { resetTokenHash: 1, resetTokenExpires: 1 }, $inc: { tokenVersion: 1 } });
    const fresh = await userRepository.findByIdWithSecrets(userId);
    return session(fresh!);
  },

  /** Réponse identique que l'email existe ou non (pas d'énumération). Prévient les admins, au plus une fois par heure et par compte. */
  async requestReset(email: string, req?: Parameters<typeof audit>[0]['req']) {
    const user = await userRepository.findByEmailWithSecrets(email);
    if (user && user.isActive) {
      const since = new Date(Date.now() - 60 * 60 * 1000);
      const recent = await Notification.exists({ type: 'auth.reset_requested', 'data.userId': String(user._id), createdAt: { $gt: since } });
      if (!recent) {
        await notify.admins({ type: 'auth.reset_requested', title: 'Mot de passe oublié', message: `${user.firstName} ${user.lastName} (${user.email}) demande une réinitialisation. Vérifiez son identité avant de générer le lien.`, data: { userId: String(user._id) } });
      }
      await audit({ action: 'auth.forgot_password', userId: String(user._id), entity: 'User', entityId: String(user._id), req });
    }
  },

  /**
   * Demandes « mot de passe oublié » encore à traiter (7 derniers jours), une ligne par personne.
   * Source : le journal d'audit (écrit pour tout compte actif qui fait une demande). Une demande est TRAITÉE dès qu'un
   * lien a été généré pour la personne, ou qu'elle a changé / réinitialisé son mot de passe APRÈS sa dernière demande.
   */
  async listResetRequests() {
    const since = new Date(Date.now() - 7 * 86400 * 1000);
    const reqs = await AuditLog.find({ action: 'auth.forgot_password', createdAt: { $gte: since }, userId: { $exists: true } }).sort({ createdAt: -1 }).limit(300).lean();
    const latest = new Map<string, Date>();
    for (const r of reqs) { const k = String(r.userId); if (!latest.has(k)) latest.set(k, r.createdAt as Date); }
    if (!latest.size) return [];
    const ids = [...latest.keys()];
    const settled = await AuditLog.find({
      createdAt: { $gte: since },
      $or: [{ action: 'user.reset_token_issued', entityId: { $in: ids } }, { action: { $in: ['auth.password_reset', 'auth.password_changed'] }, userId: { $in: ids } }],
    }).select('action userId entityId createdAt').lean();
    const settledAt = new Map<string, Date>();
    for (const s of settled) {
      const k = s.action === 'user.reset_token_issued' ? String(s.entityId) : String(s.userId);
      const t = s.createdAt as Date;
      if (!settledAt.has(k) || t > settledAt.get(k)!) settledAt.set(k, t);
    }
    const open = ids.filter((id) => { const d = settledAt.get(id); return !d || d < latest.get(id)!; });
    const users = await User.find({ _id: { $in: open }, isActive: true }).select('firstName lastName email role').lean();
    return users
      .map((u) => ({ id: String(u._id), firstName: u.firstName, lastName: u.lastName, email: u.email, role: u.role, requestedAt: latest.get(String(u._id))! }))
      .sort((a, b) => b.requestedAt.getTime() - a.requestedAt.getTime());
  },

  /** Admin : jeton à usage unique (1 h). Le jeton n'est jamais journalisé ni stocké en clair. */
  async issueResetToken(userId: string) {
    const target = await User.findById(userId).select('_id isActive');
    if (!target) throw AppError.notFound('Utilisateur introuvable');
    const token = randomBytes(32).toString('base64url');
    const expiresAt = new Date(Date.now() + RESET_TOKEN_TTL_MS);
    await User.updateOne({ _id: target._id }, { $set: { resetTokenHash: sha256(token), resetTokenExpires: expiresAt } });
    return { token, expiresAt, path: `/reinitialiser?token=${token}` };
  },

  async resetPassword(token: string, newPassword: string) {
    const hash = sha256(token);
    const valid = await User.exists({ resetTokenHash: hash, resetTokenExpires: { $gt: new Date() } });
    if (!valid) throw AppError.badRequest('Lien invalide ou expiré : demandez-en un nouveau à un administrateur');
    const passwordHash = await bcrypt.hash(newPassword, env.BCRYPT_ROUNDS);
    // atomique : le jeton ne peut servir qu'une fois, même en cas de requêtes simultanées
    const r = await User.updateOne(
      { _id: valid._id, resetTokenHash: hash, resetTokenExpires: { $gt: new Date() } },
      { $set: { passwordHash }, $unset: { resetTokenHash: 1, resetTokenExpires: 1 }, $inc: { tokenVersion: 1 } },
    );
    if (r.modifiedCount !== 1) throw AppError.badRequest('Lien invalide ou expiré : demandez-en un nouveau à un administrateur');
    await audit({ action: 'auth.password_reset', userId: String(valid._id), entity: 'User', entityId: String(valid._id) });
    return { ok: true };
  },

  /** Export des données personnelles de l'utilisateur connecté (droit d'accès). */
  async exportData(userId: string) {
    const user = await User.findById(userId);
    if (!user) throw AppError.notFound('Utilisateur introuvable');
    const [addresses, orders, notifications, reviews] = await Promise.all([
      Address.find({ userId: user._id }).select('-__v').lean(),
      Order.find({ userId: user._id }).select('-__v -codeAttempts -codeUnlocks').sort({ createdAt: -1 }).limit(500).lean(),
      Notification.find({ userId: user._id }).select('-__v').sort({ createdAt: -1 }).limit(500).lean(),
      Review.find({ userId: user._id }).select('-__v').lean(),
    ]);
    return { exportedAt: new Date(), user: user.toJSON(), addresses, orders, notifications, reviews };
  },

  /**
   * Suppression d'un compte PATIENT : identité effacée (anonymisation), adresses et notifications supprimées.
   * Les commandes sont conservées (obligations comptables des pharmacies) mais sans adresse précise.
   * Refusée tant qu'une commande est en cours.
   */
  async deleteAccount(userId: string, password: string) {
    const user = await userRepository.findByIdWithSecrets(userId);
    if (!user || user.role !== 'PATIENT') throw AppError.forbidden('Seuls les comptes patients peuvent être supprimés en libre-service');
    if (!(await bcrypt.compare(password, user.passwordHash))) throw AppError.validation([{ path: 'password', message: 'Mot de passe incorrect' }]);
    const active = await Order.countDocuments({ userId: user._id, status: { $nin: ['delivered', 'cancelled'] } });
    if (active > 0) throw AppError.conflict('Vous avez une commande en cours : attendez qu’elle soit terminée ou annulée.');
    const id = String(user._id);
    await User.updateOne({ _id: user._id }, {
      $set: { firstName: 'Compte', lastName: 'supprimé', email: `deleted-${id}@deleted.invalid`, isActive: false, passwordHash: await bcrypt.hash(randomBytes(24).toString('hex'), 4) },
      $unset: { phone: 1, resetTokenHash: 1, resetTokenExpires: 1 },
      $inc: { tokenVersion: 1 },
    });
    await Address.deleteMany({ userId: user._id });
    await Notification.deleteMany({ userId: user._id });
    for (const o of await Order.find({ userId: user._id }).select('addressSnapshot').lean()) {
      const snap = (o.addressSnapshot ?? {}) as { neighborhood?: string; city?: string };
      await Order.updateOne({ _id: o._id }, { $set: { addressSnapshot: { neighborhood: snap.neighborhood, city: snap.city } } });
    }
    await audit({ action: 'auth.account_deleted', userId: id, entity: 'User', entityId: id });
    return { deleted: true };
  },
};
