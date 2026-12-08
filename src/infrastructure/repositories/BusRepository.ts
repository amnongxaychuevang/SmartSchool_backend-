import { Prisma } from '@prisma/client';
import prisma from '../database/PrismaClient';
import { startOfSchoolDay, schoolDateValue, addDays } from '../../domain/schoolTime';
import dispatcher from '../notifications/NotificationDispatcher';

export class BusRepository {
  // ─── Vehicles ──────────────────────────────────────────
  async listVehicles() {
    return prisma.busVehicle.findMany({
      orderBy: { plateNumber: 'asc' },
      include: {
        _count: { select: { busStudents: true, routes: true } },
      },
    });
  }

  async createVehicle(data: {
    plateNumber: string;
    model?: string;
    capacity?: number;
    driverName: string;
    driverPhone: string;
    status?: string;
  }) {
    return prisma.busVehicle.create({
      data: {
        plateNumber: data.plateNumber,
        model: data.model,
        capacity: data.capacity ?? 15,
        driverName: data.driverName,
        driverPhone: data.driverPhone,
        status: data.status ?? 'active',
      },
    });
  }

  async updateVehicle(
    vehicleId: number,
    data: {
      plateNumber?: string;
      model?: string;
      capacity?: number;
      driverName?: string;
      driverPhone?: string;
      status?: string;
    }
  ) {
    return prisma.busVehicle.update({
      where: { vehicleId },
      data,
    });
  }

  async deleteVehicle(vehicleId: number) {
    return prisma.busVehicle.delete({
      where: { vehicleId },
    });
  }

  // ─── Routes ────────────────────────────────────────────
  async listRoutes() {
    return prisma.busRoute.findMany({
      orderBy: { routeId: 'asc' },
      include: {
        vehicle: true,
        _count: { select: { busStudents: true } },
      },
    });
  }

  async createRoute(data: {
    routeNameEn: string;
    routeNameLo: string;
    vehicleId?: number;
    description?: string;
    stops?: any;
    isActive?: boolean;
  }) {
    return prisma.busRoute.create({
      data: {
        routeNameEn: data.routeNameEn,
        routeNameLo: data.routeNameLo,
        vehicleId: data.vehicleId,
        description: data.description,
        stops: data.stops,
        isActive: data.isActive ?? true,
      },
      include: { vehicle: true },
    });
  }

  async updateRoute(
    routeId: number,
    data: {
      routeNameEn?: string;
      routeNameLo?: string;
      vehicleId?: number;
      description?: string;
      stops?: any;
      isActive?: boolean;
    }
  ) {
    return prisma.busRoute.update({
      where: { routeId },
      data,
      include: { vehicle: true },
    });
  }

  async deleteRoute(routeId: number) {
    return prisma.busRoute.delete({
      where: { routeId },
    });
  }

  // One student's bus assignment and recent rides, for the parent portal.
  async getStudentTransport(studentId: number) {
    const [assignment, logs] = await Promise.all([
      prisma.busStudent.findUnique({
        where: { studentId },
        include: {
          route: { include: { vehicle: true } },
          vehicle: true,
        },
      }),
      prisma.busLog.findMany({
        where: { studentId },
        orderBy: { logTime: 'desc' },
        take: 30,
        include: {
          vehicle: { select: { plateNumber: true } },
          route: { select: { routeNameEn: true, routeNameLo: true } },
        },
      }),
    ]);
    return { assignment, logs };
  }

  /** One page of a student's bus log (boarding / alighting), newest first. */
  async getStudentBusLogs(studentId: number, paging: { page: number; limit: number }, search?: string) {
    const where = {
      studentId,
      ...(search ? { OR: [
        { location: { contains: search } },
        { vehicle: { plateNumber: { contains: search } } },
        { route: { routeNameLo: { contains: search } } },
        { route: { routeNameEn: { contains: search } } },
      ] } : {}),
    };
    const [items, total] = await Promise.all([
      prisma.busLog.findMany({
        where,
        orderBy: [{ logTime: 'desc' }, { logId: 'desc' }],
        skip: (paging.page - 1) * paging.limit,
        take: paging.limit,
        include: {
          vehicle: { select: { plateNumber: true } },
          route: { select: { routeNameEn: true, routeNameLo: true } },
        },
      }),
      prisma.busLog.count({ where }),
    ]);
    return { items, total, ...paging };
  }

  // ─── Bus Students ──────────────────────────────────────
  async listBusStudents(routeId?: number) {
    const where: any = {};
    if (routeId) where.routeId = routeId;

    return prisma.busStudent.findMany({
      where,
      include: {
        student: {
          select: {
            studentId: true,
            studentCode: true,
            fullNameEn: true,
            fullNameLo: true,
            photoUrl: true,
            cards: { where: { status: 'active' }, select: { cardUid: true } },
            // The class the student is in now (not one they have left).
            classStudents: {
              where: { leftAt: null },
              select: { class: { select: { classId: true, classNameEn: true, classNameLo: true } } },
            },
          },
        },
        route: true,
        vehicle: true,
      },
    });
  }

  async assignStudent(data: {
    studentId: number;
    routeId: number;
    vehicleId?: number;
    pickupStop?: string;
    dropoffStop?: string;
  }) {
    return prisma.busStudent.upsert({
      where: { studentId: data.studentId },
      update: {
        routeId: data.routeId,
        vehicleId: data.vehicleId,
        pickupStop: data.pickupStop,
        dropoffStop: data.dropoffStop,
        isActive: true,
      },
      create: {
        studentId: data.studentId,
        routeId: data.routeId,
        vehicleId: data.vehicleId,
        pickupStop: data.pickupStop,
        dropoffStop: data.dropoffStop,
        isActive: true,
      },
      include: {
        student: true,
        route: true,
      },
    });
  }

  async removeStudent(studentId: number) {
    return prisma.busStudent.delete({
      where: { studentId },
    });
  }

  // ─── Smart Card Tap on Bus ─────────────────────────────
  async scanBusCard(params: {
    /** The tapped card, or studentId when the driver ticks a child who has no card. */
    cardUid?: string;
    studentId?: number;
    vehicleId?: number;
    logType?: 'board' | 'alight';
    direction?: 'to_school' | 'to_home';
    location?: string;
    scannedBy?: number;
  }) {
    const { cardUid, vehicleId, location, scannedBy } = params;
    const studentInclude = { busStudent: { include: { route: true, vehicle: true } } } as const;

    let card: { cardId: number } | null = null;
    let student;
    if (cardUid) {
      const found = await prisma.card.findUnique({ where: { cardUid }, include: { student: { include: studentInclude } } });
      if (!found) {
        throw Object.assign(new Error('Card not found'), { statusCode: 404 });
      }
      if (found.status !== 'active') {
        throw Object.assign(new Error(`Card is ${found.status}`), { statusCode: 409 });
      }
      card = found;
      student = found.student;
    } else {
      student = await prisma.student.findUnique({ where: { studentId: params.studentId }, include: studentInclude });
      if (!student) {
        throw Object.assign(new Error('Student not found'), { statusCode: 404 });
      }
    }

    // Only students registered for the bus may ride: otherwise parents would get
    // "boarded" alerts for a child the school never put on a route.
    const assignment = student.busStudent;
    if (!assignment || !assignment.isActive) {
      throw Object.assign(new Error('Student is not registered for the school bus'), { statusCode: 422 });
    }
    // The bus this student normally rides: their own vehicle, else their route's.
    const ownVehicleId = assignment.vehicleId ?? assignment.route?.vehicleId ?? null;
    const resolvedVehicleId = vehicleId || ownVehicleId || undefined;
    const resolvedRouteId = assignment.routeId;
    // Recorded, but flagged so the driver sees a rider who belongs to another bus.
    const offRoute = !!vehicleId && !!ownVehicleId && vehicleId !== ownVehicleId;

    // Determine direction and logType if not explicitly passed
    const now = new Date();
    const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());

    const lastLog = await prisma.busLog.findFirst({
      where: {
        studentId: student.studentId,
        logTime: { gte: todayStart },
      },
      orderBy: { logTime: 'desc' },
    });

    let logType = params.logType;
    if (!logType) {
      logType = (!lastLog || lastLog.logType === 'alight') ? 'board' : 'alight';
    }

    let direction = params.direction;
    if (!direction) {
      // Before 12:00 = to_school, after 12:00 = to_home
      direction = now.getHours() < 12 ? 'to_school' : 'to_home';
    }

    const busLog = await prisma.busLog.create({
      data: {
        studentId: student.studentId,
        cardId: card?.cardId ?? null,
        vehicleId: resolvedVehicleId,
        routeId: resolvedRouteId,
        logType,
        direction,
        // Without a reported place: the student's own stop on the home end of the trip
        // (boarding on the way to school, alighting on the way home); the school end has none.
        location: location
          || (direction === 'to_school' && logType === 'board' ? assignment.pickupStop : null)
          || (direction === 'to_home' && logType === 'alight' ? assignment.dropoffStop : null)
          || null,
        scannedBy,
      },
      include: {
        student: true,
        vehicle: true,
        route: true,
      },
    });

    // Notify parents in real time
    const vehicleInfo = busLog.vehicle ? ` (ລົດ ${busLog.vehicle.plateNumber})` : '';
    const vehicleInfoEn = busLog.vehicle ? ` (Bus ${busLog.vehicle.plateNumber})` : '';
    const timeStr = now.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });

    let msgEn = '';
    let msgLo = '';

    if (logType === 'board') {
      const dirTextEn = direction === 'to_school' ? 'heading to school' : 'heading home';
      const dirTextLo = direction === 'to_school' ? 'ກຳລັງເດີນທາງມາໂຮງຮຽນ' : 'ກຳລັງເດີນທາງກັບບ້ານ';
      msgEn = `School Bus Alert: ${student.fullNameEn} boarded the school bus${vehicleInfoEn} at ${timeStr}, ${dirTextEn}.`;
      msgLo = `ແຈ້ງເຕືອນລົດຮັບສົ່ງ: ນ້ອງ ${student.fullNameLo} ໄດ້ຂຶ້ນລົດຮັບສົ່ງ${vehicleInfo} ເວລາ ${timeStr}, ${dirTextLo}.`;
    } else {
      const dirTextEn = direction === 'to_school' ? 'arrived at school' : 'arrived at home/stop';
      const dirTextLo = direction === 'to_school' ? 'ຮອດໂຮງຮຽນແລ້ວ' : 'ຮອດຈຸດສົ່ງ/ບ້ານແລ້ວ';
      msgEn = `School Bus Alert: ${student.fullNameEn} alighted the school bus${vehicleInfoEn} at ${timeStr} (${dirTextEn}).`;
      msgLo = `ແຈ້ງເຕືອນລົດຮັບສົ່ງ: ນ້ອງ ${student.fullNameLo} ໄດ້ລົງລົດຮັບສົ່ງ${vehicleInfo} ເວລາ ${timeStr} (${dirTextLo}).`;
    }

    dispatcher.notifyParents(
      student.studentId,
      'transport',
      msgEn,
      msgLo
    ).catch((err) => console.error('[Bus] Parent notification error:', err));

    return { ...busLog, offRoute };
  }

  // ─── Logs & Live Manifest ──────────────────────────────
  /**
   * One row per trip: a student's boarding and alighting on one school day in one
   * direction, newest first. Dates are on the school's clock (UTC+7).
   */
  async listTrips(query: { date?: string; search?: string; page?: number; limit?: number }) {
    const page = Math.max(1, query.page || 1);
    const limit = Math.min(100, Math.max(1, query.limit || 20));
    const skip = (page - 1) * limit;

    const conds: Prisma.Sql[] = [Prisma.sql`1 = 1`];
    if (query.date && /^\d{4}-\d{2}-\d{2}$/.test(query.date)) {
      conds.push(Prisma.sql`DATE(DATE_ADD(l.log_time, INTERVAL 7 HOUR)) = ${query.date}`);
    }
    const search = query.search?.trim();
    if (search) {
      const like = `%${search}%`;
      conds.push(Prisma.sql`(s.full_name_lo LIKE ${like} OR s.full_name_en LIKE ${like} OR s.student_code LIKE ${like})`);
    }
    const where = Prisma.join(conds, ' AND ');

    const [groups, countRows] = await Promise.all([
      prisma.$queryRaw<{ studentId: number; tripDate: string; direction: string; boardTime: Date | null; alightTime: Date | null }[]>`
        SELECT l.student_id AS studentId,
               DATE_FORMAT(DATE_ADD(l.log_time, INTERVAL 7 HOUR), '%Y-%m-%d') AS tripDate,
               l.direction AS direction,
               MIN(CASE WHEN l.log_type = 'board' THEN l.log_time END) AS boardTime,
               MAX(CASE WHEN l.log_type = 'alight' THEN l.log_time END) AS alightTime,
               MAX(l.log_time) AS lastTime
        FROM bus_logs l JOIN students s ON s.student_id = l.student_id
        WHERE ${where}
        GROUP BY l.student_id, tripDate, l.direction
        ORDER BY lastTime DESC
        LIMIT ${limit} OFFSET ${skip}`,
      prisma.$queryRaw<{ total: bigint }[]>`
        SELECT COUNT(*) AS total FROM (
          SELECT 1 FROM bus_logs l JOIN students s ON s.student_id = l.student_id
          WHERE ${where}
          GROUP BY l.student_id, DATE(DATE_ADD(l.log_time, INTERVAL 7 HOUR)), l.direction
        ) t`,
    ]);
    const total = Number(countRows[0]?.total ?? 0);

    // The scans behind each trip, for the bus and the place of each tap.
    const times = groups.flatMap((g) => [g.boardTime, g.alightTime]).filter((t): t is Date => !!t);
    const [students, scans] = await Promise.all([
      prisma.student.findMany({
        where: { studentId: { in: [...new Set(groups.map((g) => Number(g.studentId)))] } },
        select: {
          studentId: true, studentCode: true, fullNameEn: true, fullNameLo: true, photoUrl: true,
          classStudents: { where: { leftAt: null }, select: { class: { select: { classNameEn: true, classNameLo: true } } } },
        },
      }),
      times.length
        ? prisma.busLog.findMany({
            where: { studentId: { in: groups.map((g) => Number(g.studentId)) }, logTime: { in: times } },
            select: { studentId: true, logTime: true, location: true, vehicle: { select: { plateNumber: true } }, route: { select: { routeNameEn: true, routeNameLo: true, stops: true } } },
          })
        : Promise.resolve([]),
    ]);
    const studentById = new Map(students.map((st) => [st.studentId, st]));
    const scanAt = (studentId: number, time: Date | null) =>
      time ? scans.find((sc) => sc.studentId === studentId && sc.logTime.getTime() === new Date(time).getTime()) ?? null : null;

    const trips = groups.map((g) => {
      const studentId = Number(g.studentId);
      const board = scanAt(studentId, g.boardTime);
      const alight = scanAt(studentId, g.alightTime);
      return {
        studentId,
        student: studentById.get(studentId) ?? null,
        date: g.tripDate,
        direction: g.direction,
        vehicle: (board ?? alight)?.vehicle ?? null,
        route: (board ?? alight)?.route ?? null,
        boardTime: g.boardTime,
        boardLocation: board?.location ?? null,
        alightTime: g.alightTime,
        alightLocation: alight?.location ?? null,
      };
    });

    return { trips, pagination: { total, page, limit, totalPages: Math.ceil(total / limit) } };
  }

  async listLogs(query: {
    vehicleId?: number;
    studentId?: number;
    date?: string;
    page?: number;
    limit?: number;
  }) {
    const page = Math.max(1, query.page || 1);
    const limit = Math.min(100, Math.max(1, query.limit || 30));
    const skip = (page - 1) * limit;

    const where: any = {};
    if (query.vehicleId) where.vehicleId = query.vehicleId;
    if (query.studentId) where.studentId = query.studentId;

    if (query.date) {
      // The school day in Vientiane time: a 6 a.m. pick-up belongs to that day, not the one before.
      const start = startOfSchoolDay(schoolDateValue(query.date));
      where.logTime = { gte: start, lt: addDays(start, 1) };
    }

    const [total, logs] = await Promise.all([
      prisma.busLog.count({ where }),
      prisma.busLog.findMany({
        where,
        skip,
        take: limit,
        orderBy: { logTime: 'desc' },
        include: {
          student: {
            select: {
              studentId: true,
              studentCode: true,
              fullNameEn: true,
              fullNameLo: true,
              photoUrl: true,
              classStudents: {
                select: { class: { select: { classNameEn: true, classNameLo: true } } },
              },
            },
          },
          vehicle: true,
          route: true,
        },
      }),
    ]);

    return {
      logs,
      pagination: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
      },
    };
  }

  async getLiveManifest(vehicleId?: number) {
    const today = new Date();
    const todayStart = new Date(today.getFullYear(), today.getMonth(), today.getDate());

    const busStudents = await prisma.busStudent.findMany({
      where: vehicleId ? { vehicleId } : {},
      include: {
        student: {
          select: {
            studentId: true,
            studentCode: true,
            fullNameEn: true,
            fullNameLo: true,
            photoUrl: true,
            cards: { where: { status: 'active' }, select: { cardUid: true } },
          },
        },
        route: true,
        vehicle: true,
      },
    });

    const studentIds = busStudents.map((b) => b.studentId);
    const todayLogs = await prisma.busLog.findMany({
      where: {
        studentId: { in: studentIds },
        logTime: { gte: todayStart },
      },
      orderBy: { logTime: 'asc' },
    });

    const manifest = busStudents.map((bs) => {
      const logs = todayLogs.filter((l) => l.studentId === bs.studentId);
      const lastLog = logs[logs.length - 1];
      const currentlyOnboard = lastLog?.logType === 'board';

      return {
        student: bs.student,
        route: bs.route,
        vehicle: bs.vehicle,
        pickupStop: bs.pickupStop,
        dropoffStop: bs.dropoffStop,
        todayLogs: logs,
        status: currentlyOnboard ? 'onboard' : (lastLog ? 'alighted' : 'not_boarded'),
        lastLog,
      };
    });

    return {
      totalAssigned: busStudents.length,
      currentlyOnboard: manifest.filter((m) => m.status === 'onboard').length,
      completedTrip: manifest.filter((m) => m.status === 'alighted').length,
      notBoarded: manifest.filter((m) => m.status === 'not_boarded').length,
      manifest,
    };
  }

  // ─── GPS Live Tracking ──────────────────────────────────
  async recordLocation(data: {
    vehicleId: number;
    routeId?: number;
    latitude: number;
    longitude: number;
    speed?: number;
    heading?: number;
  }) {
    const now = new Date();
    // 1. Update vehicle current position
    await prisma.busVehicle.update({
      where: { vehicleId: data.vehicleId },
      data: {
        currentLat: data.latitude,
        currentLng: data.longitude,
        speed: data.speed ?? null,
        heading: data.heading ?? null,
        lastGpsUpdate: now,
      },
    });

    // 2. Append to location history
    const location = await prisma.busLocation.create({
      data: {
        vehicleId: data.vehicleId,
        routeId: data.routeId ?? null,
        latitude: data.latitude,
        longitude: data.longitude,
        speed: data.speed ?? null,
        heading: data.heading ?? null,
        timestamp: now,
      },
      include: {
        vehicle: { select: { plateNumber: true, model: true, driverName: true, driverPhone: true } },
        route: { select: { routeId: true, routeNameEn: true, routeNameLo: true } },
      },
    });

    return location;
  }

  async getFleetLocations() {
    return prisma.busVehicle.findMany({
      where: { status: 'active' },
      select: {
        vehicleId: true,
        plateNumber: true,
        model: true,
        driverName: true,
        driverPhone: true,
        currentLat: true,
        currentLng: true,
        speed: true,
        heading: true,
        lastGpsUpdate: true,
        routes: {
          where: { isActive: true },
          select: { routeId: true, routeNameEn: true, routeNameLo: true, stops: true },
        },
      },
    });
  }

  async getRouteLocation(routeId: number) {
    const route = await prisma.busRoute.findUnique({
      where: { routeId },
      include: {
        vehicle: true,
      },
    });

    if (!route || !route.vehicle) return null;

    // Get last 20 location breadcrumbs
    const history = await prisma.busLocation.findMany({
      where: { vehicleId: route.vehicle.vehicleId },
      orderBy: { timestamp: 'desc' },
      take: 20,
    });

    return {
      route,
      vehicle: route.vehicle,
      currentLocation: route.vehicle.currentLat && route.vehicle.currentLng ? {
        latitude: route.vehicle.currentLat,
        longitude: route.vehicle.currentLng,
        speed: route.vehicle.speed,
        heading: route.vehicle.heading,
        lastGpsUpdate: route.vehicle.lastGpsUpdate,
      } : null,
      history: history.reverse(),
    };
  }

  async getLocationHistory(vehicleId: number, limit = 50) {
    return prisma.busLocation.findMany({
      where: { vehicleId },
      orderBy: { timestamp: 'desc' },
      take: limit,
    });
  }
}

export default new BusRepository();
