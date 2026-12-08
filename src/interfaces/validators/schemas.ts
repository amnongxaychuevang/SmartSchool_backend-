import { z } from "zod";
import { GRADE_MAX, GRADE_MIN } from "../../domain/gradeScale";
import { BLOOD_TYPES } from "../../domain/bloodTypes";
import { ALL_PERMISSIONS } from "../../domain/permissions";
import { LAO_PHONE_PATTERN, normalizeLaoPhone } from "../../domain/phone";
import { ATTENDANCE_SCAN_LIMITS } from "../../domain/attendanceScan";
import { MODULE_KEYS } from "../../domain/modules";

// ─── Auth ───────────────────────────────────────────────
export const loginSchema = z.object({
  phoneOrEmail: z.string().min(1, "Phone number or email is required"),
  password: z.string().min(1, "Password is required"),
  // Omitted by older clients: treated as "remember me" (the previous behaviour).
  rememberMe: z.boolean().optional(),
});

export const refreshTokenSchema = z.object({
  refreshToken: z.string().min(1, "Refresh token is required"),
});
export const logoutSchema = z.object({
  refreshToken: z.string().min(1).optional(),
});

// ─── Attendance — hit by gate hardware, keep this permissive/simple ───
export const attendanceScanSchema = z.object({
  cardUid: z.string().min(1, "Card UID is required"),
  gateLocation: z.string().max(50).optional(),
});

export const MANUAL_ENTRY_REASONS = ['forgot_card', 'lost_card', 'scanner_down', 'other'] as const;
export const manualEntrySchema = z.object({
  studentId: z.coerce.number().int().positive(),
  reason: z.enum(MANUAL_ENTRY_REASONS),
  note: z.string().trim().max(200).optional(),
  gateLocation: z.string().trim().max(50).optional(),
}).refine((v) => v.reason !== 'other' || !!v.note, { message: 'Please describe the reason', path: ['note'] });
export const manualEntryStudentQuerySchema = z.object({
  search: z.string().trim().max(100).optional(),
});

export const attendanceTodayQuerySchema = z.object({
  gate: z.string().trim().max(50).optional(),
  manual: z.enum(['1', 'true']).optional(),
  page: z.coerce.number().int().min(1).max(1000).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});

// One page of a list (newest first): page from 1, up to 100 rows.
export const pageQuerySchema = z.object({
  page: z.coerce.number().int().min(1).max(1000).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
  // Free-text filter, for lists that offer one.
  search: z.string().trim().max(100).optional(),
});

// A parent's attendance page: one child (studentId) or all their children, optional month, paging.
export const childAttendanceQuerySchema = z.object({
  studentId: z.coerce.number().int().positive().optional(),
  status: z.enum(['present', 'late', 'absent', 'excused']).optional(),
  month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Expected YYYY-MM").optional(),
  page: z.coerce.number().int().min(1).max(1000).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Expected YYYY-MM-DD");
export const attendanceReportQuerySchema = z.object({
  range: z.enum(["today", "7d", "30d"]).optional(),
});
export const publicHolidayImportSchema = z.object({
  year: z.coerce.number().int().min(2020).max(2100),
});
export const punctualityReportQuerySchema = z.object({
  month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Expected YYYY-MM"),
  classId: z.coerce.number().int().positive().optional(),
});
export const absenceNotifySchema = z.object({
  studentId: z.coerce.number().int().positive(),
  date: isoDate,
});
export const dailyAttendanceQuerySchema = z.object({
  classId: z.coerce.number().int().positive(),
  date: isoDate,
});
// ─── Shop payouts (the school paying each shop its card takings) ───
export const shopPayoutCreateSchema = z.object({
  shopId: z.coerce.number().int().positive(),
  date: isoDate,
  amount: z.coerce.number().positive().max(1_000_000_000),
  method: z.enum(['cash', 'bank_transfer']),
  referenceNo: z.string().trim().max(80).nullable().optional(),
  note: z.string().trim().max(255).nullable().optional(),
});
export const shopPayoutDayQuerySchema = z.object({ date: isoDate.optional() });
export const shopPayoutLedgerQuerySchema = z.object({
  from: isoDate,
  to: isoDate,
  shopId: z.coerce.number().int().positive().optional(),
  status: z.enum(['all', 'waiting', 'paid']).default('waiting'),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
}).refine((v) => v.from <= v.to && (Date.parse(v.to) - Date.parse(v.from)) / 86_400_000 <= 366, { message: 'Choose up to a year', path: ['to'] });
export const posTodaySalesQuerySchema = z.object({
  shopId: z.coerce.number().int().positive().optional(),
  before: z.coerce.number().int().positive().optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});

export const shopStatementQuerySchema = z.object({
  from: isoDate,
  to: isoDate,
  shopId: z.coerce.number().int().positive().optional(),
  search: z.string().trim().max(100).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(15),
}).refine((v) => v.from <= v.to && (Date.parse(v.to) - Date.parse(v.from)) / 86_400_000 <= 366, { message: 'Choose up to a year', path: ['to'] });

export const dismissalListQuerySchema = z.object({
  from: isoDate,
  to: isoDate,
  classId: z.coerce.number().int().positive().optional(),
});
export const dismissalSaveSchema = z.object({
  classId: z.coerce.number().int().positive(),
  date: isoDate,
  dismissedAt: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Expected HH:MM"),
  reason: z.string().trim().min(1).max(255),
});
export const dailyAttendanceSaveSchema = z.object({
  classId: z.coerce.number().int().positive(),
  date: isoDate,
  records: z
    .array(
      z.object({
        studentId: z.coerce.number().int().positive(),
        status: z.enum(["present", "absent", "late", "excused"]),
        note: z.string().max(255).optional(),
      }),
    )
    .min(1),
});

// Period (per-lesson) attendance: a teacher's day, and one lesson's register.
export const periodDayQuerySchema = z.object({ date: isoDate });
// Admin report: lesson records over a range of days (at most ~2 months).
export const lessonReportQuerySchema = z.object({
  from: isoDate,
  to: isoDate,
  classId: z.coerce.number().int().positive().optional(),
  status: z.enum(["present", "absent", "late", "excused"]).optional(),
  skipped: z.enum(["1", "true"]).optional(),
  page: z.coerce.number().int().min(1).max(1000).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
}).refine((q) => q.from <= q.to && (Date.parse(q.to) - Date.parse(q.from)) / 86_400_000 <= 62, { message: "Choose a range of up to 2 months" });
export const periodAttendanceSaveSchema = z.object({
  date: isoDate,
  records: z
    .array(
      z.object({
        studentId: z.coerce.number().int().positive(),
        status: z.enum(["present", "absent", "late", "excused"]),
        note: z.string().max(255).optional(),
      }),
    )
    .min(1)
    .max(200),
});

// ─── Wallet purchase — the money-moving endpoint, validate strictly ───
// Purchases are identified by the scanned card, never by a student id, so the
// server can refuse lost or expired cards.
export const walletProcessSchema = z.object({
  cardUid: z.string().trim().min(1).max(50),
  // A typed-in amount, or the cart (priced on the server from the shop's products).
  amount: z.coerce.number().positive("Amount must be greater than 0").optional(),
  items: z.array(z.object({
    productId: z.coerce.number().int().positive(),
    quantity: z.coerce.number().int().min(1).max(99),
  })).min(1).max(30).optional(),
  shopId: z.coerce.number().int().positive(),
}).refine((v) => !!v.amount !== !!v.items, { message: 'Send an amount or the items, not both', path: ['amount'] });

const shopProductBase = {
  shopId: z.coerce.number().int().positive().optional(), // staff only; a seller's own shop is used
  nameLo: z.string().trim().min(1).max(100),
  nameEn: z.string().trim().max(100).nullable().optional(),
  categoryId: z.coerce.number().int().positive().nullable().optional(), // one of the shop's own categories
  price: z.coerce.number().positive().max(10_000_000),
  isAvailable: z.boolean().optional(),
  sortOrder: z.coerce.number().int().min(0).max(9999).optional(),
};
export const shopProductCreateSchema = z.object(shopProductBase);
export const shopProductUpdateSchema = z.object(shopProductBase).partial();
export const shopCategoryCreateSchema = z.object({
  shopId: z.coerce.number().int().positive().optional(),
  nameLo: z.string().trim().min(1).max(60),
  nameEn: z.string().trim().max(60).nullable().optional(),
  sortOrder: z.coerce.number().int().min(0).max(9999).optional(),
});
export const shopCategoryUpdateSchema = shopCategoryCreateSchema.partial();


export const walletTopUpSchema = z.object({
  amount: z.coerce.number().positive("Amount must be greater than 0"),
  descriptionEn: z.string().max(255).optional(),
  descriptionLo: z.string().max(255).optional(),
});

export const walletStatusUpdateSchema = z.object({
  status: z.enum(["active", "frozen"]),
});

// ─── Top-up requests ────────────────────────────────────
export const topUpCreateSchema = z.object({
  studentId: z.coerce.number().int().positive(),
  amount: z.coerce.number().positive("Amount must be greater than 0"),
  // Parents pay in only two ways: a bank transfer (with slip) or cash at the office.
  method: z.enum(["cash", "mobile_banking"]),
  // Only a path returned by POST /uploads/slip: anything else (an outside URL,
  // "javascript:...") would be rendered as a link on the approval screen.
  slipUrl: z
    .string()
    .regex(/^\/uploads\/slips\/[0-9a-f-]{36}\.webp$/, "Invalid slip")
    .optional(),
}).refine((d) => d.method !== "mobile_banking" || d.slipUrl, {
  message: "A transfer slip is required for mobile banking",
  path: ["slipUrl"],
});

export const topUpRejectSchema = z.object({
  rejectReason: z.string().max(1000).optional(),
});

// ─── Students ───────────────────────────────────────────
const studentBase = {
  fullNameEn: z.string().min(1).max(150),
  fullNameLo: z.string().min(1).max(150),
  dateOfBirth: z.coerce.date().optional(),
  gender: z.enum(["male", "female", "other"]).optional(),
  nationalityEn: z.string().max(50).optional(),
  nationalityLo: z.string().max(50).optional(),
  village: z.string().max(100).optional(),
  unit: z.string().max(50).nullable().optional(),
  provinceId: z.coerce.number().int().positive().nullable().optional(),
  districtId: z.coerce.number().int().positive().nullable().optional(),
  address: z.string().max(100).optional(),
  ethnicityId: z.coerce.number().int().positive().nullable().optional(),
  birthPlace: z.string().max(150).optional(),
  previousSchool: z.string().max(150).optional(),
  bloodType: z.enum(BLOOD_TYPES).optional(),
  medicalNotes: z.string().optional(),
  status: z.enum(["active", "inactive", "graduated", "transferred"]).optional(),
  notes: z.string().optional(),
  // Current-year class (null = remove from class) and parent links, saved with the student.
  classId: z.coerce.number().int().positive().nullable().optional(),
  parents: z
    .array(
      z.object({
        parentUserId: z.coerce.number().int().positive(),
        relationship: z
          .enum([
            "father",
            "mother",
            "guardian",
            "grandparent",
            "sibling",
            "uncle_aunt",
            "other",
          ])
          .optional(),
        isPrimaryContact: z.boolean().optional(),
      }),
    )
    .optional(),
  feeStructureId: z.coerce.number().int().positive().optional(),
};
// studentCode is generated by the server and never changes (it is printed on
// cards and used in reports); a new student always starts as "active".
const { status: _status, ...studentCreateFields } = studentBase;
export const studentCreateSchema = z.object(studentCreateFields);
export const studentUpdateSchema = z.object(studentBase).partial();

// ─── Users (admin-managed accounts) ────────────────────
// Login is by phone number or email, so an account needs at least one of them.
const hasLoginIdentifier = (u: {
  email?: string;
  phoneNumber?: string | null;
}) => Boolean(u.email || u.phoneNumber?.trim());

// Any typing of a Lao mobile number is stored as "+856 20 XXXX XXXX" (login relies on it).
// Empty clears the number.
const toLaoPhone = (v: unknown) => {
  if (typeof v !== "string") return v;
  const trimmed = v.trim();
  if (!trimmed) return null;
  return normalizeLaoPhone(trimmed) ?? trimmed;
};
const LAO_PHONE_ERROR = "The phone number must be +856 20 followed by 8 digits";
const laoPhone = z
  .preprocess(
    toLaoPhone,
    z.string().regex(LAO_PHONE_PATTERN, LAO_PHONE_ERROR).nullable(),
  )
  .optional();
// Same, but it can't be left out or emptied.
const requiredLaoPhone = z.preprocess(
  toLaoPhone,
  z
    .string({ message: "A phone number is required" })
    .regex(LAO_PHONE_PATTERN, LAO_PHONE_ERROR),
);
const loginIdentifierError = {
  message: "A phone number or an email is required",
  path: ["phoneNumber"],
};

const userBase = {
  fullNameEn: z.string().min(1).max(150),
  fullNameLo: z.string().min(1).max(150),
  email: z.email().max(150).optional(),
  phoneNumber: laoPhone,
  roleId: z.coerce.number().int().positive(),
  langPref: z.enum(["en", "lo"]).optional(),
  avatarUrl: z.string().max(255).optional(),
  isActive: z.boolean().optional(),
  password: z.string().min(6).optional(),
};
// A new account always gets its own password — no shared default.
export const userCreateSchema = z
  .object({ ...userBase, password: z.string().min(6).max(100) })
  .refine(hasLoginIdentifier, loginIdentifierError);
export const userUpdateSchema = z.object(userBase).partial();


// ─── Own password ───────────────────────────────────────
export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1).max(100),
  newPassword: z.string().min(6).max(100),
});
// A signed-in user edits their own details; send only what changes. Phone/email are login
// names: changing either needs currentPassword (checked in UpdateMyProfileUseCase).
export const updateMyProfileSchema = z.object({
  fullNameLo: z.string().trim().min(1).max(150).optional(),
  fullNameEn: z.string().trim().min(1).max(150).optional(),
  phoneNumber: laoPhone,
  email: z.preprocess((v) => (typeof v === "string" && !v.trim() ? null : typeof v === "string" ? v.trim().toLowerCase() : v), z.email().max(150).nullable()).optional(),
  currentPassword: z.string().min(1).max(100).optional(),
  // The personal part of the teacher/parent record (work and bank details stay with the office).
  gender: z.enum(["male", "female", "other"]).nullable().optional(),
  occupation: z.string().trim().max(150).nullable().optional(),
  emergencyContact: laoPhone,
  provinceId: z.coerce.number().int().positive().nullable().optional(),
  districtId: z.coerce.number().int().positive().nullable().optional(),
  village: z.string().trim().max(100).nullable().optional(),
  unit: z.string().trim().max(50).nullable().optional(),
  address: z.string().trim().max(255).nullable().optional(),
});
export const forgotPasswordSchema = z.object({
  identifier: z.string().trim().min(3).max(150),
});
export const resetPasswordSchema = z.object({
  identifier: z.string().trim().min(3).max(150),
  code: z.string().regex(/^\d{6}$/, "The code has 6 digits"),
  newPassword: z.string().min(6).max(100),
});

// Opens a login for an existing teacher record (their phone/email is the login name).
export const teacherAccountSchema = z.object({
  teacherId: z.coerce.number().int().positive(),
  roleId: z.coerce.number().int().positive(),
  password: z.string().min(6).max(100),
});

// ─── Teachers ───────────────────────────────────────────
// "" / null clear an optional value instead of failing (z.coerce.date() would turn null into 1970).
const emptyToNull = (v: unknown) => (v === "" || v === null ? null : v);

// employeeCode is generated by the server (TCH-0001…); a new teacher always starts active.
const teacherBase = {
  fullNameEn: z.string().min(1).max(150),
  fullNameLo: z.string().min(1).max(150),
  email: z.email().max(150).optional(),
  phoneNumber: laoPhone,
  gender: z
    .preprocess(emptyToNull, z.enum(["male", "female", "other"]).nullable())
    .optional(),
  specialization: z.string().max(100).optional(),
  qualification: z.string().max(150).optional(),
  hireDate: z.preprocess(emptyToNull, z.coerce.date().nullable()).optional(),
  salary: z
    .preprocess(emptyToNull, z.coerce.number().nonnegative().nullable())
    .optional(),
  // Salary transfer details. The account number is stored as digits only ("0101 2000-1234" → "010120001234").
  bankName: z.string().max(100).optional(),
  bankAccountName: z.string().max(150).optional(),
  bankAccountNumber: z
    .preprocess(
      (v) => (typeof v === "string" ? v.replace(/[\s-]/g, "") : v),
      z.union([
        z.literal(""),
        z
          .string()
          .regex(/^\d{6,30}$/, "The account number must be 6–30 digits"),
      ]),
    )
    .optional(),
  provinceId: z.coerce.number().int().positive().nullable().optional(),
  districtId: z.coerce.number().int().positive().nullable().optional(),
  village: z.string().max(100).optional(),
  unit: z.string().max(50).nullable().optional(),
  address: z.string().max(100).optional(),
  notes: z.string().optional(),
};
// A teacher record has no login: the account (password + role) is opened later
// from the Users page. Phone or email is still required — it becomes the login name.
export const teacherCreateSchema = z
  .object(teacherBase)
  .refine(hasLoginIdentifier, loginIdentifierError);
export const teacherUpdateSchema = z
  .object({ ...teacherBase, isActive: z.boolean() })
  .partial();

// ─── Parents (admin CRUD) ───────────────────────────────
// The phone is the parent's main contact (and login name; many have no email), so it's
// required and can't be cleared. No password here: how parent logins are opened is decided
// separately — a new parent has no login until then.
const parentBase = {
  fullNameEn: z.string().min(1).max(150),
  fullNameLo: z.string().min(1).max(150),
  phoneNumber: requiredLaoPhone,
  isActive: z.boolean().optional(),
  occupation: z.string().max(150).optional(),
  provinceId: z.coerce.number().int().positive().nullable().optional(),
  districtId: z.coerce.number().int().positive().nullable().optional(),
  village: z.string().max(100).optional(),
  unit: z.string().max(50).nullable().optional(),
  address: z.string().max(100).optional(),
  emergencyContact: laoPhone,
  nationalId: z.string().max(30).optional(),
};
export const parentCreateSchema = z.object(parentBase);
export const parentUpdateSchema = z.object(parentBase).partial();

// ─── Classes ────────────────────────────────────────────
// "2026-2027": two consecutive years.
const academicYear = z
  .string()
  .regex(/^\d{4}-\d{4}$/, "The academic year must look like 2026-2027")
  .refine(
    (y) => Number(y.slice(5)) === Number(y.slice(0, 4)) + 1,
    "The academic year must be two consecutive years",
  );

// ─── School calendar ────────────────────────────────────
const calendarDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Expected YYYY-MM-DD");
export const calendarQuerySchema = z.object({ from: calendarDate, to: calendarDate });
export const schoolEventSchema = z.object({
  titleEn: z.string().trim().min(1).max(150),
  titleLo: z.string().trim().min(1).max(150),
  descriptionEn: z.string().max(2000).nullable().optional(),
  descriptionLo: z.string().max(2000).nullable().optional(),
  type: z.enum(["holiday", "exam", "activity", "meeting", "other"]),
  startDate: calendarDate,
  endDate: calendarDate,
  schoolClosed: z.boolean(),
});

// ─── Year-end promotion ─────────────────────────────────
export const promotionPreviewSchema = z.object({ fromYear: academicYear, toYear: academicYear });
export const promotionApplySchema = z.object({
  fromYear: academicYear,
  toYear: academicYear,
  moves: z
    .array(
      z.discriminatedUnion("action", [
        z.object({ studentId: z.number().int().positive(), action: z.literal("move"), toClassId: z.number().int().positive() }),
        z.object({ studentId: z.number().int().positive(), action: z.literal("graduate") }),
        z.object({ studentId: z.number().int().positive(), action: z.literal("transfer") }),
      ]),
    )
    .min(1)
    .max(5000),
});

const classBase = {
  classNameEn: z.string().trim().min(1).max(50),
  classNameLo: z.string().trim().min(1).max(50),
  gradeLevelEn: z.string().max(20).optional(),
  gradeLevelLo: z.string().max(20).optional(),
  // null / "" removes the homeroom teacher.
  homeroomTeacherId: z
    .preprocess(emptyToNull, z.coerce.number().int().positive().nullable())
    .optional(),
  academicYear,
};
export const classCreateSchema = z.object(classBase);
export const classUpdateSchema = z.object(classBase).partial();

// ─── Subjects ───────────────────────────────────────────
const subjectBase = {
  subjectNameEn: z.string().min(1).max(100),
  subjectNameLo: z.string().min(1).max(100),
  subjectCode: z.string().max(20).optional(),
  descriptionEn: z.string().optional(),
  descriptionLo: z.string().optional(),
  credits: z.coerce.number().positive().optional(),
  isActive: z.boolean().optional(),
};
export const subjectCreateSchema = z.object(subjectBase);
export const subjectUpdateSchema = z.object(subjectBase).partial();

// ─── Grades ─────────────────────────────────────────────
// Scores are out of 10 (GRADE_MIN–GRADE_MAX); a full mark other than 10 is refused.
const gradeScore = z.coerce.number().min(GRADE_MIN).max(GRADE_MAX);
const gradeFullMark = z.coerce.number().refine((v) => v === GRADE_MAX, { message: `Full mark must be ${GRADE_MAX}` });
const gradeBase = {
  gradeTypeId: z.coerce.number().int().positive().optional(),
  score: gradeScore.optional(),
  maxScore: gradeFullMark.optional(),
  gradeMonth: z
    .string()
    .regex(/^\d{4}-\d{2}$/, "Expected YYYY-MM")
    .optional(),
  remarks: z.string().optional(),
  isPublished: z.boolean().optional(),
};
export const gradeCreateSchema = z
  .object({
    studentId: z.coerce.number().int().positive(),
    // Either the ClassSubject directly, or class + subject (resolved in termId / the active term).
    classSubjectId: z.coerce.number().int().positive().optional(),
    classId: z.coerce.number().int().positive().optional(),
    subjectId: z.coerce.number().int().positive().optional(),
    termId: z.coerce.number().int().positive().optional(),
    teacherId: z.coerce.number().int().positive().optional(), // admins only; teachers are always themselves
    ...gradeBase,
  })
  .refine(
    (g) =>
      g.classSubjectId !== undefined ||
      (g.classId !== undefined && g.subjectId !== undefined),
    {
      message: "Provide classSubjectId, or classId and subjectId",
      path: ["classSubjectId"],
    },
  );

// ─── Timetable slots ────────────────────────────────────
const clockTime = z
  .string()
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Expected HH:MM");
export const scheduleSchema = z.object({
  classSubjectId: z.coerce.number().int().positive(),
  dayOfWeek: z.coerce.number().int().min(0).max(6), // 0 = Sunday
  startTime: clockTime,
  endTime: clockTime,
  roomNumber: z.string().max(50).nullable().optional(),
});

// ─── Class subjects (subject taught to a class in a term) ───
export const classSubjectCreateSchema = z.object({
  classId: z.coerce.number().int().positive(),
  subjectId: z.coerce.number().int().positive(),
  termId: z.coerce.number().int().positive().optional(), // defaults to the active term
  teacherId: z.coerce.number().int().positive().nullable().optional(),
});
export const classSubjectUpdateSchema = z.object({
  teacherId: z.coerce.number().int().positive().nullable(),
});
export const gradeUpdateSchema = z.object(gradeBase).partial();

// A grade sheet = one class subject + grade type + month (both optional).
const gradeSheetKey = {
  classSubjectId: z.coerce.number().int().positive(),
  gradeTypeId: z.coerce.number().int().positive().nullable().optional(),
  gradeMonth: z.string().regex(/^\d{4}-\d{2}$/, 'Expected YYYY-MM').nullable().optional(),
};
export const gradeSheetQuerySchema = z.object(gradeSheetKey);
export const gradeSheetSaveSchema = z.object({
  ...gradeSheetKey,
  maxScore: gradeFullMark.default(GRADE_MAX),
  isPublished: z.boolean(),
  entries: z.array(z.object({
    studentId: z.coerce.number().int().positive(),
    score: gradeScore,
    remarks: z.string().trim().max(500).nullable().optional(),
  })).min(1).max(500),
});

// ─── Cards ──────────────────────────────────────────────
export const cardCreateSchema = z.object({
  cardUid: z.string().min(1).max(50),
  studentId: z.coerce.number().int().positive(),
  expiredDate: z.coerce.date().optional(),
  notes: z.string().max(255).optional(),
});
export const walletRefundSchema = z.object({
  reason: z.string().trim().min(3).max(150),
});
export const cardUpdateSchema = z.object({
  status: z.enum(["active", "lost", "deactivated"]).optional(),
  expiredDate: z.coerce.date().optional(),
  notes: z.string().max(255).optional(),
});

// ─── Shops ──────────────────────────────────────────────
const shopBase = {
  shopNameEn: z.string().min(1).max(100),
  shopNameLo: z.string().min(1).max(100),
  locationEn: z.string().max(100).optional(),
  locationLo: z.string().max(100).optional(),
  descriptionEn: z.string().optional(),
  descriptionLo: z.string().optional(),
  vendorName: z.string().max(150).optional(),
  vendorPhone: z.string().max(50).optional(),
  rentalBillingType: z.enum(['none', 'annual', 'monthly', 'installment']).optional(),
  rentalAmount: z.coerce.number().nonnegative().optional(),
  rentalNotes: z.string().optional(),
  isActive: z.boolean().optional(),
  // The tenant who sells at this shop: none, or a shopkeeper account made on the Users page.
  seller: z.discriminatedUnion('mode', [
    z.object({ mode: z.literal('none') }),
    z.object({ mode: z.literal('existing'), userId: z.coerce.number().int().positive() }),
  ]).optional(),
};
export const shopCreateSchema = z.object(shopBase);
export const shopUpdateSchema = z.object(shopBase).partial();
export const shopSellerOptionsQuerySchema = z.object({
  shopId: z.coerce.number().int().positive().optional(),
});

export const shopRentalPaymentCreateSchema = z.object({
  academicYear: z.string().min(1).max(20),
  periodLabel: z.string().min(1).max(100),
  dueDate: z.coerce.date(),
  amount: z.coerce.number().positive(),
  notes: z.string().optional(),
});

export const recordShopRentalPaymentSchema = z.object({
  amount: z.coerce.number().positive(),
  paymentMethod: z.enum(['cash', 'bank_transfer']),
  paidAt: z.coerce.date().optional(),
  notes: z.string().optional(),
});

// ─── Expenses ───────────────────────────────────────────
export const expenseCategoryCreateSchema = z.object({
  nameEn: z.string().max(100).optional(),
  nameLo: z.string().max(100).optional(),
  icon: z.string().max(50).optional(),
  description: z.string().max(255).optional(),
  isActive: z.boolean().optional(),
}).refine(d => !!(d.nameEn || d.nameLo), { message: 'Category name is required' });
export const expenseCategoryUpdateSchema = z.object({
  nameEn: z.string().max(100).optional(),
  nameLo: z.string().max(100).optional(),
  icon: z.string().max(50).optional(),
  description: z.string().max(255).optional(),
  isActive: z.boolean().optional(),
});

export const expenseCreateSchema = z.object({
  categoryId: z.coerce.number().int().positive(),
  academicYear: z.string().min(1).max(20),
  title: z.string().min(1).max(200),
  description: z.string().optional(),
  amount: z.coerce.number().positive(),
  expenseDate: z.coerce.date(),
  paymentMethod: z.enum(['cash', 'bank_transfer']).default('cash'),
  paidTo: z.string().max(150).optional(),
  referenceNo: z.string().max(100).optional(),
});
export const expenseUpdateSchema = expenseCreateSchema.partial();

// ─── Notifications ──────────────────────────────────────
// A browser's push subscription (PushSubscription.toJSON()); the endpoint is the push service's https URL.
export const pushSubscribeSchema = z.object({
  endpoint: z.string().url().startsWith('https://').max(512),
  keys: z.object({
    p256dh: z.string().min(1).max(255),
    auth: z.string().min(1).max(255),
  }),
});

export const pushUnsubscribeSchema = z.object({
  endpoint: z.string().min(1).max(512),
});

export const notificationCreateSchema = z.object({
  recipientUserId: z.coerce.number().int().positive(),
  studentId: z.coerce.number().int().positive().optional(),
  type: z.enum([
    "check_in",
    "check_out",
    "absence",
    "grade",
    "transaction",
    "general",
  ]),
  // app_push is not implemented by NotificationDispatcher yet.
  channel: z.enum(["whatsapp", "email"]),
  messageEn: z.string().min(1),
  messageLo: z.string().min(1),
});

// ─── Spending limits (used by both the admin route and the parent-portal route) ───
// null clears a limit ("no limit"). It must stay null: z.coerce.number() would turn
// it into 0, which the purchase check treats as "nothing may be spent".
const optionalMoney = z
  .union([z.null(), z.coerce.number().nonnegative()])
  .optional();
export const spendingLimitUpsertSchema = z.object({
  dailyMax: optionalMoney,
  weeklyMax: optionalMoney,
  perTransactionMax: optionalMoney,
  alertThreshold: optionalMoney,
  blockedShops: z.array(z.coerce.number().int().positive()).optional(),
  notes: z.string().max(255).optional(),
});

// ─── Leave requests ─────────────────────────────────────
export const leaveRequestCreateSchema = z.object({
  startDate: z.coerce.date(),
  endDate: z.coerce.date(),
  reason: z.string().optional(),
  // Only a file this server stored through /uploads/leave-document.
  documentUrl: z.string().max(255).regex(/^\/uploads\/leave-docs\/[\w-]+\.webp$/).optional().or(z.literal('')),
});
export const leaveRequestStatusUpdateSchema = z.object({
  status: z.enum(["approved", "rejected"]),
});

// ─── Announcements ──────────────────────────────────────
const announcementBase = {
  titleEn: z.string().min(1).max(255),
  titleLo: z.string().min(1).max(255),
  contentEn: z.string().min(1),
  contentLo: z.string().min(1),
  targetAudience: z.enum(["all", "teachers", "parents", "class"]).optional(),
  classId: z.coerce.number().int().positive().optional(),
  expiryDate: z.coerce.date().optional(),
};
export const announcementCreateSchema = z
  .object(announcementBase)
  .refine((a) => a.targetAudience !== "class" || a.classId !== undefined, {
    message: 'classId is required when targetAudience is "class"',
    path: ["classId"],
  });
export const announcementUpdateSchema = z.object(announcementBase).partial();

// ─── Academic terms ─────────────────────────────────────
const academicTermBase = {
  academicYear: z.string().min(1).max(9),
  termNameEn: z.string().min(1).max(50),
  termNameLo: z.string().min(1).max(50),
  startDate: z.coerce.date(),
  endDate: z.coerce.date(),
  status: z.enum(["active", "upcoming", "completed"]).optional(),
};
export const academicTermCreateSchema = z.object(academicTermBase);
export const academicTermUpdateSchema = z.object(academicTermBase).partial();

// ─── Settings — free-form key/value pairs, so only the shape is checked ───
// Only known setting groups are accepted, each with a fixed shape.
// (Academic years and terms are managed as AcademicTerm records, not settings.)
export const settingsSaveSchema = z
  .object({
    schoolInfo: z
      .object({
        schoolNameEn: z.string().min(1).max(150),
        schoolNameLo: z.string().min(1).max(150),
        contactEmail: z.union([z.email().max(150), z.literal("")]).optional(),
        contactPhone: z.string().max(30).optional(),
        addressEn: z.string().max(255).optional(),
        addressLo: z.string().max(255).optional(),
      })
      .optional(),
    whatsapp: z
      .object({
        phoneNumberId: z.string().min(1).max(50),
        accessToken: z.string().min(1).max(500),
      })
      .optional(),
    email: z
      .object({
        host: z.string().min(1).max(255),
        port: z.coerce.number().int().min(1).max(65535).optional(),
        secure: z.boolean().optional(),
        user: z.string().min(1).max(255),
        pass: z.string().min(1).max(255),
        from: z.string().min(1).max(255),
      })
      .optional(),
    notificationChannel: z
      .object({
        default: z.enum(["whatsapp", "email"]),
      })
      .optional(),
    feeReminders: z
      .object({
        enabled: z.boolean(),
        daysBefore: z.number().int().min(0).max(60),
        repeatEveryDays: z.number().int().min(1).max(60),
        maxOverdue: z.number().int().min(0).max(12),
        sendTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Expected HH:MM"),
      })
      .optional(),
    // Low wallet balance alert for parents who set no threshold of their own; null = off.
    lowBalanceAlert: z
      .object({ defaultThreshold: z.number().int().min(0).max(100_000_000).nullable() })
      .optional(),
    autoAbsence: z
      .object({
        enabled: z.boolean(),
        cutoffTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Expected HH:MM"),
        schoolDays: z.array(z.number().int().min(0).max(6)).max(7),
        notifyParents: z.boolean(),
      })
      .optional(),
    // Tell everyone the school day before a day off (HolidayReminderJob).
    holidayReminder: z
      .object({
        enabled: z.boolean(),
        sendTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Expected HH:MM"),
      })
      .optional(),
    // Gate scans: repeat-scan window and minimum stay after a check-in (see domain/attendanceScan).
    attendanceScan: z
      .object({
        duplicateSeconds: z.number().int().min(ATTENDANCE_SCAN_LIMITS.duplicateSeconds.min).max(ATTENDANCE_SCAN_LIMITS.duplicateSeconds.max),
        minStayMinutes: z.number().int().min(ATTENDANCE_SCAN_LIMITS.minStayMinutes.min).max(ATTENDANCE_SCAN_LIMITS.minStayMinutes.max),
        schoolStart: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Expected HH:MM"),
        schoolEnd: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Expected HH:MM"),
        lunchBreak: z.boolean(),
        lunchStart: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Expected HH:MM"),
        lunchEnd: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Expected HH:MM"),
      })
      .refine((v) => v.schoolStart < v.schoolEnd, { message: "School end must be after school start", path: ["schoolEnd"] })
      .refine((v) => !v.lunchBreak || (v.schoolStart < v.lunchStart && v.lunchStart < v.lunchEnd && v.lunchEnd < v.schoolEnd), {
        message: "Lunch break must fall inside the school day", path: ["lunchEnd"],
      })
      .optional(),
    // Optional modules on/off (see domain/modules). Only known modules; a missing one stays on.
    modules: z
      .object(Object.fromEntries(MODULE_KEYS.map((k) => [k, z.boolean()])) as Record<(typeof MODULE_KEYS)[number], z.ZodBoolean>)
      .partial()
      .strict()
      .optional(),
    // The school account parents transfer top-ups to (shown in the parent portal).
    paymentInfo: z
      .object({
        bankName: z.string().trim().min(1).max(100),
        accountName: z.string().trim().min(1).max(150),
        accountNumber: z.string().trim().min(1).max(50),
        qrUrl: z.string().regex(/^\/uploads\/payment\/[0-9a-f-]{36}\.webp$/).optional(),
        note: z.string().trim().max(255).optional(),
      })
      .optional(),
  })
  .strict();

// ─── Roles & permissions ────────────────────────────────
const permissionList = z.array(
  z.enum(ALL_PERMISSIONS as [string, ...string[]]),
);
// The role code is generated by the server from nameEn.
export const roleCreateSchema = z.object({
  nameEn: z.string().min(1).max(100),
  nameLo: z.string().min(1).max(100),
  permissions: permissionList.default([]),
});
export const roleUpdateSchema = z.object({
  nameEn: z.string().min(1).max(100).optional(),
  nameLo: z.string().min(1).max(100).optional(),
  permissions: permissionList.optional(),
});

// ─── Fees ───────────────────────────────────────────────
const feeTypeBase = {
  nameEn: z.string().min(1).max(100),
  nameLo: z.string().min(1).max(100),
  descriptionEn: z.string().optional(),
  descriptionLo: z.string().optional(),
  isActive: z.boolean().optional(),
};
export const feeTypeCreateSchema = z.object(feeTypeBase);
export const feeTypeUpdateSchema = z.object(feeTypeBase).partial();

const academicYearString = z
  .string()
  .regex(/^d{4}-d{4}$/, "Expected e.g. 2026-2027");
const kip = z.coerce.number().int("Whole kip only").positive();
export const feeStructureCreateSchema = z.object({
  feeTypeId: z.coerce.number().int().positive(),
  academicYear: academicYearString,
  termId: z.coerce.number().int().positive().nullable().optional(),
  classId: z.coerce.number().int().positive().nullable().optional(),
  amount: kip,
  dueDate: z.coerce.date(),
  notes: z.string().max(255).optional(),
});
export const feeStructureUpdateSchema = feeStructureCreateSchema.partial();

export const invoiceUpdateSchema = z.object({
  discount: z.coerce.number().int().nonnegative().optional(),
  dueDate: z.coerce.date().optional(),
  notes: z.string().max(255).optional(),
});
export const invoiceVoidSchema = z.object({
  reason: z.string().min(1).max(255),
});
export const feePaymentSchema = z
  .object({
    amount: kip,
    method: z.enum(["cash", "bank_transfer"]),
    referenceNo: z.string().max(100).optional(),
    notes: z.string().max(255).optional(),
    paidAt: z.coerce.date().optional(),
  })
  .refine((p) => p.method !== "bank_transfer" || !!p.referenceNo, {
    message: "A bank transfer needs its reference number",
    path: ["referenceNo"],
  });

// ─── 14. Behavior ─────────────────────────────────────────
export const behaviorCategorySchema = z.object({
  nameEn: z.string().min(1).max(100),
  nameLo: z.string().min(1).max(100),
  type: z.enum(['merit', 'demerit']),
  defaultPoints: z.coerce.number().int().positive().optional(),
  severity: z.enum(['low', 'medium', 'high']).optional(),
});

export const behaviorRecordCreateSchema = z.object({
  studentId: z.coerce.number().int().positive(),
  categoryId: z.coerce.number().int().positive().optional(),
  type: z.enum(['merit', 'demerit']),
  titleEn: z.string().min(1).max(150),
  titleLo: z.string().min(1).max(150),
  description: z.string().optional(),
  points: z.coerce.number().int().positive().optional(),
  incidentDate: z.string().optional(),
  actionTaken: z.string().max(255).optional(),
  notifyParent: z.boolean().optional(),
});

export const behaviorRecordUpdateSchema = behaviorRecordCreateSchema
  .omit({ studentId: true, notifyParent: true })
  .extend({ categoryId: z.coerce.number().int().positive().nullable().optional() })
  .partial();

// ─── Teacher leave ────────────────────────────────────────
export const teacherLeaveCreateSchema = z.object({
  leaveType: z.enum(['sick', 'personal', 'annual', 'maternity', 'other']),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  reason: z.string().max(2000).nullable().optional(),
  // Only a file this server stored through /uploads/leave-document.
  documentUrl: z.string().max(255).regex(/^\/uploads\/leave-docs\/[\w-]+\.webp$/).optional().or(z.literal('')),
});

export const teacherLeaveDecisionSchema = z.object({
  status: z.enum(['approved', 'rejected']),
  note: z.string().max(255).nullable().optional(),
  // On approval: let these classes out early on every school day of the leave (no substitute).
  dismiss: z.object({
    classIds: z.array(z.coerce.number().int().positive()).min(1).max(30),
    dismissedAt: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Expected HH:MM"),
    notifyParents: z.boolean().default(true),
  }).optional(),
});

// ─── Homework / Assignments ───────────────────────────────
export const assignmentCreateSchema = z.object({
  classId: z.coerce.number().int().positive(),
  subjectId: z.coerce.number().int().positive().nullable().optional(),
  title: z.string().trim().min(1).max(200),
  description: z.string().max(5000).nullable().optional(),
  dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
});

export const assignmentUpdateSchema = assignmentCreateSchema.partial();

// ─── 15. Bus Transportation ───────────────────────────────
export const busVehicleSchema = z.object({
  plateNumber: z.string().min(1).max(30),
  model: z.string().max(100).optional(),
  capacity: z.coerce.number().int().positive().optional(),
  driverName: z.string().min(1).max(100),
  driverPhone: z.string().min(1).max(50),
  status: z.enum(['active', 'maintenance', 'inactive']).optional(),
});

export const busRouteSchema = z.object({
  routeNameEn: z.string().min(1).max(100),
  routeNameLo: z.string().min(1).max(100),
  vehicleId: z.coerce.number().int().positive().nullable().optional(),
  description: z.string().optional(),
  // Ordered stops of the route; each student's pickup / drop-off is one of these.
  stops: z.array(z.object({
    nameLo: z.string().trim().min(1).max(150),
    nameEn: z.string().trim().max(150).optional().default(''),
    time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).optional().or(z.literal('')),
    // Where the stop is, pinned on the map in the route form; drawn on the live maps.
    lat: z.number().min(-90).max(90).nullable().optional(),
    lng: z.number().min(-180).max(180).nullable().optional(),
  })).max(50).optional(),
  isActive: z.boolean().optional(),
});

export const busStudentAssignSchema = z.object({
  studentId: z.coerce.number().int().positive(),
  routeId: z.coerce.number().int().positive(),
  vehicleId: z.coerce.number().int().positive().optional(),
  pickupStop: z.string().max(150).optional(),
  dropoffStop: z.string().max(150).optional(),
});

export const busScanSchema = z.object({
  cardUid: z.string().min(1).optional(),
  // A child without a card is ticked by the driver from the route list.
  studentId: z.coerce.number().int().positive().optional(),
  vehicleId: z.coerce.number().int().positive().optional(),
  logType: z.enum(['board', 'alight']).optional(),
  direction: z.enum(['to_school', 'to_home']).optional(),
  location: z.string().max(150).optional(),
}).refine((b) => !!b.cardUid !== !!b.studentId, { message: 'Give either cardUid or studentId' });

// ─── 16. Library ──────────────────────────────────────────
export const bookCategorySchema = z.object({
  nameEn: z.string().min(1).max(100),
  nameLo: z.string().min(1).max(100),
});

export const bookCreateSchema = z.object({
  isbn: z.string().max(50).optional(),
  titleEn: z.string().min(1).max(200),
  titleLo: z.string().min(1).max(200),
  author: z.string().min(1).max(150),
  publisher: z.string().max(150).optional(),
  publishYear: z.coerce.number().int().optional(),
  categoryId: z.coerce.number().int().positive().nullable().optional(),
  shelfLocation: z.string().max(100).optional(),
  totalCopies: z.coerce.number().int().positive().optional(),
  coverUrl: z.string().max(255).optional(),
});

export const bookUpdateSchema = bookCreateSchema.partial();

export const bookBorrowSchema = z.object({
  // One of the two identifies the borrower; the other may be sent empty (null / '').
  cardUid: z.string().trim().max(64).optional(),
  studentId: z.coerce.number().int().positive().nullable().optional(),
  bookId: z.coerce.number().int().positive(),
  days: z.coerce.number().int().positive().optional(),
  notes: z.string().max(255).optional(),
});

// ─── 18. At-Risk Interventions ────────────────────────────
export const riskInterventionSchema = z.object({
  studentId: z.coerce.number().int().positive(),
  assessmentId: z.coerce.number().int().positive().optional(),
  title: z.string().min(1).max(150),
  description: z.string().min(1),
  status: z.enum(['pending', 'in_progress', 'resolved']).optional(),
  notes: z.string().optional(),
});

// ─── 19. Payroll ──────────────────────────────────────────
export const generatePayrollSchema = z.object({
  periodMonth: z.string().regex(/^\d{4}-\d{2}$/, 'Must be in YYYY-MM format (e.g. 2026-10)'),
  notes: z.string().optional(),
});

export const updatePayrollItemSchema = z.object({
  baseSalary: z.coerce.number().nonnegative().optional(),
  teachingAllowance: z.coerce.number().nonnegative().optional(),
  attendanceBonus: z.coerce.number().nonnegative().optional(),
  otherAllowance: z.coerce.number().nonnegative().optional(),
  absenceDeduction: z.coerce.number().nonnegative().optional(),
  taxDeduction: z.coerce.number().nonnegative().optional(),
  otherDeduction: z.coerce.number().nonnegative().optional(),
  bankName: z.string().max(100).optional(),
  bankAccountName: z.string().max(150).optional(),
  bankAccountNumber: z.string().max(50).optional(),
  notes: z.string().optional(),
});

export const updatePayrollPeriodStatusSchema = z.object({
  status: z.enum(['draft', 'approved', 'paid']),
});

// ─── 21. Summer Extra Classes ─────────────────────────────
export const summerCourseCreateSchema = z.object({
  academicYear: z.string().min(1).max(9),
  subjectNameEn: z.string().trim().min(1).max(100),
  subjectNameLo: z.string().trim().min(1).max(100),
  gradeLevel: z.string().max(50).nullable().optional(),
  monthlyFee: z.coerce.number().positive(),
  teacherName: z.string().max(100).nullable().optional(),
  roomNumber: z.string().max(50).nullable().optional(),
  timeSlot: z.string().max(100).nullable().optional(),
  description: z.string().nullable().optional(),
  isActive: z.boolean().optional(),
});

export const summerCourseUpdateSchema = summerCourseCreateSchema.partial();

export const summerRegisterSchema = z.object({
  fullNameEn: z.string().trim().min(1).max(150),
  fullNameLo: z.string().trim().min(1).max(150),
  gender: z.enum(['male', 'female', 'other']).optional(),
  dateOfBirth: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  parentName: z.string().trim().min(1).max(150),
  phoneNumber: z.string().trim().min(1).max(30),
  academicYear: z.string().min(1).max(9),
  monthsEnrolled: z.array(z.coerce.number().int().min(1).max(3)).min(1),
  courseIds: z.array(z.coerce.number().int().positive()).min(1),
  paymentMethod: z.enum(['cash', 'bank_transfer']).default('cash'),
  paidAmount: z.coerce.number().nonnegative().optional(),
  notes: z.string().nullable().optional(),
});


