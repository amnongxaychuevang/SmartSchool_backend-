import LoginUseCase from '../../application/use-cases/auth/LoginUseCase';
import GetMeUseCase from '../../application/use-cases/auth/GetMeUseCase';
import RefreshTokenUseCase from '../../application/use-cases/auth/RefreshTokenUseCase';
import UserRepository from '../../infrastructure/repositories/UserRepository';
import refreshTokenRepository from '../../infrastructure/repositories/RefreshTokenRepository';
import auditLogRepository from '../../infrastructure/repositories/AuditLogRepository';
import roleRepository from '../../infrastructure/repositories/RoleRepository';
import ChangePasswordUseCase from '../../application/use-cases/auth/ChangePasswordUseCase';
import UpdateMyProfileUseCase from '../../application/use-cases/auth/UpdateMyProfileUseCase';
import PasswordResetUseCase from '../../application/use-cases/auth/PasswordResetUseCase';
import passwordResetRepository from '../../infrastructure/repositories/PasswordResetRepository';
import whatsAppService from '../../infrastructure/notifications/WhatsAppService';
import emailService from '../../infrastructure/notifications/EmailService';
import { savePhoto, removePhoto } from '../../infrastructure/storage/PhotoStorage';
import myProfileRepository from '../../infrastructure/repositories/MyProfileRepository';

// The client needs to know which portal the user belongs to and what they may do
// there (to route them and to show only the menus they can use). The server still
// checks every request; this is for the UI only.
async function withAccess<T extends { role: string }>(user: T) {
  const access = await roleRepository.accessFor(user.role);
  return {
    ...user,
    portal: access?.portal ?? null,
    permissions: access?.permissions ?? [],
    roleNameEn: access?.roleNameEn ?? user.role,
    roleNameLo: access?.roleNameLo ?? user.role,
  };
}

// Dependency wiring — only happens here, controllers are thin
const userRepository = new UserRepository();
const loginUseCase = new LoginUseCase(userRepository, refreshTokenRepository);
const getMeUseCase = new GetMeUseCase(userRepository);
const refreshTokenUseCase = new RefreshTokenUseCase(userRepository, refreshTokenRepository);
const changePasswordUseCase = new ChangePasswordUseCase(userRepository);
const updateMyProfileUseCase = new UpdateMyProfileUseCase(userRepository);
// On a dev machine the reset flow works without WhatsApp/email: the code is
// echoed to the server console instead (never in production).
const devEcho = process.env.NODE_ENV !== 'production';
const passwordResetUseCase = new PasswordResetUseCase(userRepository, passwordResetRepository, refreshTokenRepository, {
  isAvailable: async (channel) =>
    devEcho || (channel === 'email' ? emailService.isConfigured() : whatsAppService.isConfigured()),
  whatsApp: (phone, text) => whatsAppService.sendTextMessage(phone, text),
  email: async (to, subject, text) => {
    const result = await emailService.sendMail({ to, subject, text });
    if (!result.success && devEcho) console.warn('[Email] Not sent (dev):', text);
    return result;
  },
});

class AuthController {
  async login(req, res, next) {
    const { phoneOrEmail, password, rememberMe } = req.body;
    try {
      const result = await loginUseCase.execute(phoneOrEmail, password, req.headers['user-agent'], rememberMe !== false);

      auditLogRepository.log({
        userId: result.user.userId,
        action: 'login',
        entityType: 'user',
        entityId: result.user.userId,
        ipAddress: req.ip,
      });

      res.json({ success: true, data: { ...result, user: await withAccess(result.user) } });
    } catch (error) {
      if (error.message === 'Invalid credentials' || error.message === 'Account is inactive') {
        auditLogRepository.log({
          userId: null,
          action: 'login_failed',
          entityType: 'user',
          detail: { attemptedIdentifier: phoneOrEmail, reason: error.message },
          ipAddress: req.ip,
        });
        return res.status(401).json({ success: false, message: error.message });
      }
      if (error.message === 'Phone/Email and password are required') {
        return res.status(400).json({ success: false, message: error.message });
      }
      next(error);
    }
  }

  async me(req, res, next) {
    try {
      // req.user is set by AuthMiddleware.verifyToken
      const user = await getMeUseCase.execute(req.user.userId);
      res.json({ success: true, data: { user: await withAccess(user) } });
    } catch (error) {
      // GetMeUseCase throws 'User not found' — surface as 404
      if (error.message === 'User not found') {
        return res.status(404).json({ success: false, message: error.message });
      }
      next(error);
    }
  }

  /**
   * Exchanges a refresh token (issued at login) for a new short-lived access
   * token. No user JWT is required here — the refresh token itself is the
   * credential, which is why it's validated against its DB-stored hash.
   */
  async refresh(req, res, next) {
    try {
      const { refreshToken } = req.body;
      const result = await refreshTokenUseCase.execute(refreshToken, req.headers['user-agent']);
      res.json({ success: true, data: { ...result, user: await withAccess(result.user) } });
    } catch (error) {
      if (error.message === 'Invalid or expired refresh token' || error.message === 'Account is inactive') {
        return res.status(401).json({ success: false, message: error.message });
      }
      next(error);
    }
  }

  // POST /auth/change-password — the signed-in user sets a new password.
  /** The signed-in user replaces their own profile photo (parent/teacher app → Profile). */
  async uploadMyPhoto(req, res, next) {
    let saved: string | null = null;
    try {
      if (!req.file) return res.status(400).json({ success: false, message: 'No file uploaded' });
      const before = await userRepository.findById(req.user.userId);
      if (!before) return res.status(404).json({ success: false, message: 'User not found' });
      saved = await savePhoto(req.file.buffer, 'avatars');
      await userRepository.update(req.user.userId, { avatarUrl: saved });
      await removePhoto(before.avatarUrl);
      auditLogRepository.log({ userId: req.user.userId, action: 'update', entityType: 'user_avatar', entityId: req.user.userId, ipAddress: req.ip });
      const user = await getMeUseCase.execute(req.user.userId);
      res.json({ success: true, data: { user: await withAccess(user) } });
    } catch (error) {
      await removePhoto(saved); // don't leave an orphan file if the DB update failed
      next(error);
    }
  }

  /** GET /auth/me/details — the school's record of the signed-in teacher or parent (read-only). */
  async myDetails(req, res, next) {
    try {
      const portal = (await roleRepository.accessFor(req.user.role))?.portal;
      const details = portal === 'teacher'
        ? await myProfileRepository.teacherDetails(req.user.userId)
        : portal === 'parent'
          ? await myProfileRepository.parentDetails(req.user.userId)
          : null;
      res.json({ success: true, data: { portal: portal ?? null, details } });
    } catch (error) {
      next(error);
    }
  }

  /** The signed-in user edits their own names, phone and email (parent/teacher app → Profile). */
  async updateMe(req, res, next) {
    try {
      const { fullNameLo, fullNameEn, phoneNumber, email, currentPassword, ...record } = req.body;
      // The login details first (it checks the password); then the personal part of the record.
      await updateMyProfileUseCase.execute(req.user.userId, { fullNameLo, fullNameEn, phoneNumber, email, currentPassword });
      const portal = (await roleRepository.accessFor(req.user.role))?.portal;
      if (portal === 'teacher' || portal === 'parent') await myProfileRepository.updateOwnRecord(req.user.userId, portal, record);
      auditLogRepository.log({ userId: req.user.userId, action: 'update', entityType: 'user_profile', entityId: req.user.userId, ipAddress: req.ip });
      const user = await getMeUseCase.execute(req.user.userId);
      res.json({ success: true, data: { user: await withAccess(user) } });
    } catch (error) {
      if (error.statusCode) return res.status(error.statusCode).json({ success: false, message: error.message });
      next(error);
    }
  }

  /** The signed-in user removes their own profile photo. */
  async deleteMyPhoto(req, res, next) {
    try {
      const before = await userRepository.findById(req.user.userId);
      if (!before) return res.status(404).json({ success: false, message: 'User not found' });
      await userRepository.update(req.user.userId, { avatarUrl: null });
      await removePhoto(before.avatarUrl);
      auditLogRepository.log({ userId: req.user.userId, action: 'delete', entityType: 'user_avatar', entityId: req.user.userId, ipAddress: req.ip });
      const user = await getMeUseCase.execute(req.user.userId);
      res.json({ success: true, data: { user: await withAccess(user) } });
    } catch (error) {
      next(error);
    }
  }

  async changePassword(req, res, next) {
    try {
      const { currentPassword, newPassword } = req.body;
      await changePasswordUseCase.execute(req.user.userId, currentPassword, newPassword);
      auditLogRepository.log({
        userId: req.user.userId,
        action: 'update',
        entityType: 'user_password',
        entityId: req.user.userId,
        ipAddress: req.ip,
      });
      res.json({ success: true });
    } catch (error) {
      next(error);
    }
  }

  // POST /auth/forgot-password — sends a reset code; same answer whether or not the account exists.
  async forgotPassword(req, res, next) {
    try {
      await passwordResetUseCase.request(req.body.identifier);
      res.json({ success: true });
    } catch (error) {
      next(error);
    }
  }

  // POST /auth/reset-password — code + new password; signs the account out everywhere.
  async resetPassword(req, res, next) {
    try {
      const { identifier, code, newPassword } = req.body;
      const { userId } = await passwordResetUseCase.confirm(identifier, code, newPassword);
      auditLogRepository.log({
        userId,
        action: 'update',
        entityType: 'user_password',
        entityId: userId,
        detail: { via: 'reset_code' },
        ipAddress: req.ip,
      });
      res.json({ success: true });
    } catch (error) {
      next(error);
    }
  }

  async logout(req, res, next) {
    try {
      const { refreshToken } = req.body || {};
      if (refreshToken) {
        await refreshTokenRepository.revokeByRawToken(refreshToken);
      }
      if (req.user) {
        auditLogRepository.log({
          userId: req.user.userId,
          action: 'logout',
          entityType: 'user',
          entityId: req.user.userId,
          ipAddress: req.ip,
        });
      }
      res.json({ success: true });
    } catch (error) {
      next(error);
    }
  }
}

export default new AuthController();
