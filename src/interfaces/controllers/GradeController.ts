import CreateGradeUseCase from '../../application/use-cases/grades/CreateGradeUseCase';
import UpdateGradeUseCase from '../../application/use-cases/grades/UpdateGradeUseCase';
import DeleteGradeUseCase from '../../application/use-cases/grades/DeleteGradeUseCase';
import gradeRepository from '../../infrastructure/repositories/GradeRepository';
import auditLogRepository from '../../infrastructure/repositories/AuditLogRepository';
import { gradeSheetQuerySchema } from '../validators/schemas';

// A teacher may only work on the class subjects they teach.
const assertTeaches = (user, teacherId: number | null) => {
  if (user?.role === 'teacher' && teacherId !== user.userId) {
    throw Object.assign(new Error('You do not teach this subject to this class'), { statusCode: 403 });
  }
};

const createGradeUseCase = new CreateGradeUseCase(gradeRepository);
const updateGradeUseCase = new UpdateGradeUseCase(gradeRepository);
const deleteGradeUseCase = new DeleteGradeUseCase(gradeRepository);

class GradeController {
  async list(req, res, next) {
    try {
      const { studentId, subjectId, classId, termId, gradeMonth, search, page = 1, limit = 30 } = req.query;
      const result = await gradeRepository.findMany({
        studentId, subjectId, classId, termId, gradeMonth, search,
        page: parseInt(page),
        limit: parseInt(limit),
      });
      res.json({ success: true, data: result });
    } catch (error) {
      next(error);
    }
  }

  /** GET /grades/sheet?classSubjectId=&gradeTypeId=&gradeMonth= : roster + grades already entered. */
  async sheet(req, res, next) {
    try {
      // Validated by gradeSheetQuerySchema; Express 5 leaves req.query as strings.
      const q = gradeSheetQuerySchema.parse(req.query);
      const sheet = await gradeRepository.findSheet({ classSubjectId: q.classSubjectId, gradeTypeId: q.gradeTypeId ?? null, gradeMonth: q.gradeMonth ?? null });
      if (!sheet) throw Object.assign(new Error('Class subject not found'), { statusCode: 404 });
      assertTeaches(req.user, sheet.classSubject.teacherId);
      res.json({ success: true, data: { students: sheet.students, grades: sheet.grades } });
    } catch (error) {
      next(error);
    }
  }

  /** PUT /grades/sheet : save a whole sheet; updates existing grades instead of adding rows. */
  async saveSheet(req, res, next) {
    try {
      const { classSubjectId, gradeTypeId = null, gradeMonth = null, maxScore, isPublished, entries } = req.body;
      const sheet = await gradeRepository.findSheet({ classSubjectId, gradeTypeId, gradeMonth });
      if (!sheet) throw Object.assign(new Error('Class subject not found'), { statusCode: 404 });
      assertTeaches(req.user, sheet.classSubject.teacherId);

      const inClass = new Set(sheet.students.map((s) => s.studentId));
      if (entries.some((e) => !inClass.has(e.studentId))) {
        throw Object.assign(new Error('A student on this sheet is not in the class'), { statusCode: 400 });
      }
      if (entries.some((e) => e.score > maxScore)) {
        throw Object.assign(new Error('A score is higher than the maximum score'), { statusCode: 400 });
      }
      // The grading teacher must be a Teacher (DB constraint): the logged-in teacher,
      // or for admins the class subject's assigned teacher.
      const teacherId = req.user?.role === 'teacher' ? req.user.userId : sheet.classSubject.teacherId;
      if (!teacherId) throw Object.assign(new Error('Assign a teacher to this class subject first'), { statusCode: 400 });

      const result = await gradeRepository.saveSheet({ classSubjectId, gradeTypeId, gradeMonth, maxScore, isPublished, teacherId, entries });
      auditLogRepository.log({
        userId: req.user.userId, action: 'update', entityType: 'grade_sheet', entityId: classSubjectId,
        detail: { gradeTypeId, gradeMonth, isPublished, ...result },
        ipAddress: req.ip,
      });
      res.json({ success: true, data: result });
    } catch (error) {
      next(error);
    }
  }

  async listGradeTypes(req, res, next) {
    try {
      const gradeTypes = await gradeRepository.findGradeTypes();
      res.json({ success: true, data: { gradeTypes } });
    } catch (error) {
      next(error);
    }
  }

  async create(req, res, next) {
    try {
      const grade = await createGradeUseCase.execute(req.body, req.user);
      res.status(201).json({ success: true, data: { grade } });
    } catch (error) {
      next(error);
    }
  }

  async update(req, res, next) {
    try {
      const { id } = req.params;
      // A teacher may only change grades they recorded.
      if (req.user?.role === 'teacher') {
        const existing = await gradeRepository.findById(id);
        if (!existing) throw Object.assign(new Error('Grade not found'), { statusCode: 404 });
        if (existing.teacherId !== req.user.userId) {
          throw Object.assign(new Error('You can only edit grades you recorded'), { statusCode: 403 });
        }
      }
      const grade = await updateGradeUseCase.execute(id, req.body);
      res.json({ success: true, data: { grade } });
    } catch (error) {
      next(error);
    }
  }

  async delete(req, res, next) {
    try {
      const { id } = req.params;
      // A teacher may only delete grades they recorded.
      if (req.user?.role === 'teacher') {
        const existing = await gradeRepository.findById(id);
        if (!existing) throw Object.assign(new Error('Grade not found'), { statusCode: 404 });
        if (existing.teacherId !== req.user.userId) {
          throw Object.assign(new Error('You can only delete grades you recorded'), { statusCode: 403 });
        }
      }
      await deleteGradeUseCase.execute(id);
      res.json({ success: true });
    } catch (error) {
      next(error);
    }
  }
}

export default new GradeController();
