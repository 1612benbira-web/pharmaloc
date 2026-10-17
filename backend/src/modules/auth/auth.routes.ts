import { Router } from 'express';
import { asyncHandler } from '../../utils/asyncHandler';
import { validate } from '../../middleware/validate';
import { authenticateAny } from '../../middleware/auth';
import { authLimiter, loginLimiter } from '../../middleware/rateLimit';
import { authController } from './auth.controller';
import { changePasswordSchema, deleteAccountSchema, forgotPasswordSchema, loginSchema, refreshSchema, registerCourierSchema, registerPharmacySchema, registerSchema, resetPasswordSchema } from './auth.validators';
import { authorize, authenticate } from '../../middleware/auth';

export const authRoutes = Router();

authRoutes.post('/register', authLimiter, validate({ body: registerSchema }), asyncHandler(authController.register));
authRoutes.post('/register/pharmacy', authLimiter, validate({ body: registerPharmacySchema }), asyncHandler(authController.registerPharmacy));
authRoutes.post('/register/courier', authLimiter, validate({ body: registerCourierSchema }), asyncHandler(authController.registerCourier));
authRoutes.post('/login', authLimiter, loginLimiter, validate({ body: loginSchema }), asyncHandler(authController.login));
authRoutes.post('/refresh', authLimiter, validate({ body: refreshSchema }), asyncHandler(authController.refresh));
authRoutes.post('/logout', authenticateAny, asyncHandler(authController.logout));
authRoutes.get('/me', authenticateAny, asyncHandler(authController.me));

// Mot de passe : changement (connecté), demande d'oubli (publique, réponse neutre), réinitialisation par jeton
authRoutes.post('/change-password', authLimiter, authenticate, validate({ body: changePasswordSchema }), asyncHandler(authController.changePassword));
authRoutes.post('/forgot-password', authLimiter, validate({ body: forgotPasswordSchema }), asyncHandler(authController.forgotPassword));
authRoutes.post('/reset-password', authLimiter, validate({ body: resetPasswordSchema }), asyncHandler(authController.resetPassword));
// Données personnelles : export et suppression (patients)
authRoutes.get('/me/export', authenticate, asyncHandler(authController.exportData));
authRoutes.delete('/me', authLimiter, authenticate, authorize('PATIENT'), validate({ body: deleteAccountSchema }), asyncHandler(authController.deleteAccount));
