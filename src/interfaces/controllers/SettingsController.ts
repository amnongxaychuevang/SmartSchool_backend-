import settingsRepository from '../../infrastructure/repositories/SettingsRepository';
import auditLogRepository from '../../infrastructure/repositories/AuditLogRepository';

class SettingsController {
  async get(req, res, next) {
    try {
      const settings = await settingsRepository.getAll();
      res.json({ success: true, data: { settings } });
    } catch (error) {
      next(error);
    }
  }

  async save(req, res, next) {
    try {
      // Validated by settingsSaveSchema, e.g. { schoolInfo: { schoolNameEn, ... } }.
      const saved = await settingsRepository.upsertMany(req.body, req.user?.userId);
      // Which sections changed (not their values: some hold SMTP or bank details).
      auditLogRepository.log({
        userId: req.user?.userId,
        action: 'update',
        entityType: 'settings',
        detail: { keys: Object.keys(req.body) },
        ipAddress: req.ip,
      });
      res.json({ success: true, data: { settings: saved } });
    } catch (error) {
      next(error);
    }
  }
}

export default new SettingsController();
