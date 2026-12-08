import { Server } from 'socket.io';
import jwt from 'jsonwebtoken';
import prisma from '../database/PrismaClient';
import roleRepository from '../repositories/RoleRepository';
import DashboardEvents from './DashboardEvents';
import webPushService from '../notifications/WebPushService';
import type { Permission } from '../../domain/permissions';

let activeSocketManager: SocketManager | null = null;

export const getSocketManager = (): SocketManager | null => activeSocketManager;

interface SocketUser {
  userId: number;
  role: string;
  portal: string | null;
  permissions: string[];
}

/** Room holding every signed-in admin-portal socket whose role has this permission. */
export const permissionRoom = (permission: Permission) => `perm:${permission}`;

/** Same origin rule as the REST API (main.ts): CORS_ORIGIN list; all in dev; none in production without it. */
function allowedOrigins(): string[] | boolean {
  if (process.env.CORS_ORIGIN) return process.env.CORS_ORIGIN.split(',').map((o) => o.trim());
  return process.env.NODE_ENV !== 'production';
}

/**
 * Real-time events. Every connection must carry a valid access token
 * (handshake `auth.token`); events carry student names, photos, GPS and chat,
 * so nothing is sent to anonymous sockets.
 *
 * Rooms:
 *   user:<id>          joined automatically: that user's notifications
 *   perm:<permission>  joined automatically by admin-portal staff holding it
 *   bus:<routeId>      on request, for transport staff or parents of a rider
 *   chat:<id>          on request, for the conversation's teacher or parent
 */
class SocketManager {
  io: any;
  dashboardEvents: DashboardEvents;

  constructor(server: any) {
    this.io = new Server(server, {
      cors: { origin: allowedOrigins(), methods: ['GET', 'POST'] },
    });

    this.dashboardEvents = new DashboardEvents(this);
    activeSocketManager = this;
    this.init();
  }

  init() {
    this.io.use(async (socket: any, next: (err?: Error) => void) => {
      try {
        const token = socket.handshake?.auth?.token;
        if (typeof token !== 'string' || !token) return next(new Error('unauthorized'));
        const decoded = jwt.verify(token, process.env.JWT_SECRET as string, { algorithms: ['HS256'] }) as { userId?: number; role?: string };
        if (!decoded?.userId || !decoded.role) return next(new Error('unauthorized'));
        const access = await roleRepository.accessFor(decoded.role);
        const user: SocketUser = {
          userId: Number(decoded.userId),
          role: decoded.role,
          portal: access?.portal ?? null,
          permissions: access?.portal === 'admin' ? access.permissions : [],
        };
        socket.data.user = user;
        next();
      } catch {
        next(new Error('unauthorized'));
      }
    });

    this.io.on('connection', (socket: any) => {
      const user: SocketUser = socket.data.user;
      socket.join(`user:${user.userId}`);
      for (const permission of user.permissions) socket.join(`perm:${permission}`);

      // Kept for older clients: the own room is already joined, other users' rooms are refused.
      socket.on('join:user', () => {});

      socket.on('join:bus', async (routeId: number | string) => {
        const id = Number(routeId);
        if (Number.isInteger(id) && id > 0 && (await this.canWatchRoute(user, id))) socket.join(`bus:${id}`);
      });
      socket.on('leave:bus', (routeId: number | string) => {
        socket.leave(`bus:${Number(routeId)}`);
      });

      socket.on('join:chat', async (conversationId: number | string) => {
        const id = Number(conversationId);
        if (Number.isInteger(id) && id > 0 && (await this.isChatMember(user, id))) socket.join(`chat:${id}`);
      });
      socket.on('leave:chat', (conversationId: number | string) => {
        socket.leave(`chat:${Number(conversationId)}`);
      });

      // Typing indicator: only inside a conversation this socket joined, and always as itself.
      socket.on('chat:typing', (data: { conversationId: number; userName?: string; isTyping: boolean }) => {
        const room = `chat:${Number(data?.conversationId)}`;
        if (!socket.rooms.has(room)) return;
        socket.to(room).emit('chat:user-typing', {
          conversationId: Number(data.conversationId),
          userId: user.userId,
          userName: typeof data.userName === 'string' ? data.userName.slice(0, 100) : '',
          isTyping: data.isTyping === true,
        });
      });
    });

    this.dashboardEvents.setupPeriodicUpdates();
  }

  private async canWatchRoute(user: SocketUser, routeId: number): Promise<boolean> {
    if (user.permissions.includes('transport.view') || user.permissions.includes('transport.manage')) return true;
    if (user.portal !== 'parent') return false;
    const rider = await prisma.busStudent.findFirst({
      where: { routeId, student: { parentStudents: { some: { parentUserId: user.userId } } } },
      select: { studentId: true },
    });
    return !!rider;
  }

  private async isChatMember(user: SocketUser, conversationId: number): Promise<boolean> {
    const conversation = await prisma.chatConversation.findFirst({
      where: { conversationId, OR: [{ teacherId: user.userId }, { parentId: user.userId }] },
      select: { conversationId: true },
    });
    return !!conversation;
  }

  /** Sends to staff holding any of these permissions (each socket receives it once). */
  toPermission(permissions: Permission | Permission[], event: string, payload: any) {
    const list = Array.isArray(permissions) ? permissions : [permissions];
    this.io.to(list.map(permissionRoom)).emit(event, payload);
  }

  /** Sends to every connected user (all sockets are signed in): school-wide notices only. */
  toAll(event: string, payload: any) {
    this.io.emit(event, payload);
    // Notices also reach phones where EduSmart is closed (Web Push; notice and chat events only).
    if (webPushService.isPushEvent(event)) void webPushService.notifyAll(event, payload);
  }

  /** Sends to one room (bus:<routeId>, chat:<id>, ...). */
  toRoom(room: string, event: string, payload: any) {
    this.io.to(room).emit(event, payload);
  }

  /** Sends to every socket of one user (in-app notifications). */
  toUser(userId: number | string, event: string, payload: any) {
    this.io.to(`user:${userId}`).emit(event, payload);
    const id = Number(userId);
    if (webPushService.isPushEvent(event) && Number.isInteger(id)) void webPushService.notifyUsers([id], event, payload);
  }
}

export default SocketManager;
