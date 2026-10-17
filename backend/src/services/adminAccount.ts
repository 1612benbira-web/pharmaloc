import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { env } from '../config/env';
import { User } from '../models/User';
import { AppError } from '../utils/AppError';
import { passwordSchema } from '../modules/auth/auth.validators';
import { audit } from './audit.service';

export interface AdminInput {
  email: string;
  password: string;
  firstName?: string;
  lastName?: string;
  /** Autorise la réinitialisation du mot de passe d'un ADMIN existant (jamais la promotion d'un autre rôle). */
  resetExisting?: boolean;
}

/**
 * Création d'un compte administrateur, ou réinitialisation du mot de passe d'un admin existant, sans passer par l'API.
 * Prévu pour la ligne de commande (`npm run admin`), c'est-à-dire pour quelqu'un qui a déjà accès à la base.
 * Garde-fous : même règle de mot de passe que l'API ; un compte existant d'un AUTRE rôle n'est jamais promu ;
 * toutes les sessions de l'admin réinitialisé sont coupées ; l'opération est tracée.
 */
export async function upsertAdmin(input: AdminInput) {
  const email = z.string().email('Email invalide').max(254).parse(input.email.trim().toLowerCase());
  const parsed = passwordSchema.safeParse(input.password);
  if (!parsed.success) throw AppError.validation([{ path: 'password', message: parsed.error.issues[0]?.message ?? 'Mot de passe invalide' }]);
  const passwordHash = await bcrypt.hash(parsed.data, env.BCRYPT_ROUNDS);

  const existing = await User.findOne({ email });
  if (existing) {
    if (existing.role !== 'ADMIN') throw AppError.conflict('Cet email appartient déjà à un compte non administrateur : utilisez un autre email (un compte existant n’est jamais promu).');
    if (!input.resetExisting) throw AppError.conflict('Un administrateur existe déjà avec cet email : ajoutez --reset pour changer son mot de passe.');
    await User.updateOne(
      { _id: existing._id },
      { $set: { passwordHash, isActive: true, approvalStatus: 'approved' }, $unset: { resetTokenHash: 1, resetTokenExpires: 1 }, $inc: { tokenVersion: 1 } },
    );
    await audit({ action: 'admin.password_reset_cli', userId: String(existing._id), entity: 'User', entityId: String(existing._id) });
    return { created: false as const, id: String(existing._id), email };
  }

  const user = await User.create({ email, passwordHash, firstName: input.firstName?.trim() || 'Admin', lastName: input.lastName?.trim() || 'PharmaLoc', role: 'ADMIN' });
  await audit({ action: 'admin.created_cli', userId: String(user._id), entity: 'User', entityId: String(user._id) });
  return { created: true as const, id: String(user._id), email };
}
