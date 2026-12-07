import announcementRepository, { visibleTo } from '../../infrastructure/repositories/AnnouncementRepository';

class AnnouncementController {
  async list(req, res, next) {
    try {
      const page = Math.max(1, parseInt(req.query.page) || 1);
      const limit = Math.min(100, Math.max(1, parseInt(req.query.limit) || 10));
      const search = typeof req.query.search === 'string' ? req.query.search : '';

      const result = await announcementRepository.findAll({ page, limit, search, visibleTo: await visibleTo(req.user) });
      res.json({ success: true, data: result.data, meta: result.meta });
    } catch (error) {
      next(error);
    }
  }

  async get(req, res, next) {
    try {
      const announcement = await announcementRepository.findById(req.params.id, await visibleTo(req.user));
      if (!announcement) {
        return res.status(404).json({ success: false, message: 'Announcement not found' });
      }
      res.json({ success: true, data: announcement });
    } catch (error) {
      next(error);
    }
  }

  async create(req, res, next) {
    try {
      const { titleEn, titleLo, contentEn, contentLo, targetAudience, classId, expiryDate } = req.body;
      const createdBy = req.user.userId; // Provided by AuthMiddleware

      const newAnnouncement = await announcementRepository.create({
        titleEn,
        titleLo,
        contentEn,
        contentLo,
        targetAudience: targetAudience || 'all',
        classId: targetAudience === 'class' ? Number(classId) : null,
        expiryDate: expiryDate ? new Date(expiryDate) : null,
        createdBy
      });

      res.status(201).json({ success: true, data: newAnnouncement });
    } catch (error) {
      next(error);
    }
  }

  async update(req, res, next) {
    try {
      const { titleEn, titleLo, contentEn, contentLo, targetAudience, classId, expiryDate } = req.body;
      if (targetAudience === 'class' && classId === undefined) {
        throw Object.assign(new Error('classId is required when targetAudience is "class"'), { statusCode: 400 });
      }
      const data: any = {};
      if (titleEn !== undefined) data.titleEn = titleEn;
      if (titleLo !== undefined) data.titleLo = titleLo;
      if (contentEn !== undefined) data.contentEn = contentEn;
      if (contentLo !== undefined) data.contentLo = contentLo;
      if (targetAudience !== undefined) {
        data.targetAudience = targetAudience;
        data.classId = targetAudience === 'class' ? Number(classId) : null;
      }
      if (expiryDate !== undefined) data.expiryDate = expiryDate ? new Date(expiryDate) : null;

      const updated = await announcementRepository.update(req.params.id, data);
      res.json({ success: true, data: updated });
    } catch (error) {
      next(error);
    }
  }

  async delete(req, res, next) {
    try {
      await announcementRepository.delete(req.params.id);
      res.json({ success: true, message: 'Announcement deleted successfully' });
    } catch (error) {
      next(error);
    }
  }
}

export default new AnnouncementController();
