import chatRepository from '../../infrastructure/repositories/ChatRepository';
import notificationRepository from '../../infrastructure/repositories/NotificationRepository';
import roleRepository from '../../infrastructure/repositories/RoleRepository';

/**
 * Chat is between a teacher and a parent only. Every conversation action checks that the
 * signed-in user is one of its two members, so an id alone never opens someone else's chat.
 */
async function chatPortal(req: any): Promise<'teacher' | 'parent' | null> {
  const portal = (await roleRepository.accessFor(req.user?.role))?.portal;
  return portal === 'teacher' || portal === 'parent' ? portal : null;
}

const notFound = (res: any) => res.status(404).json({ success: false, message: 'Conversation not found' });

class ChatController {
  async listConversations(req: any, res: any, next: any) {
    try {
      const conversations = await chatRepository.listConversations(req.user.userId);
      res.json({ success: true, data: { conversations } });
    } catch (error) {
      next(error);
    }
  }

  // POST /chat/conversations { targetUserId, studentId? } — only with someone in the user's contacts.
  async getOrCreate(req: any, res: any, next: any) {
    try {
      const userId = req.user.userId;
      const targetUserId = Number(req.body?.targetUserId);
      const studentId = req.body?.studentId ? Number(req.body.studentId) : undefined;
      if (!Number.isInteger(targetUserId) || targetUserId <= 0) {
        return res.status(400).json({ success: false, message: 'targetUserId is required' });
      }
      const portal = await chatPortal(req);
      if (!portal) return res.status(403).json({ success: false, message: 'Chat is for teachers and parents' });

      const contacts = await chatRepository.getAvailableContacts(userId, portal);
      if (!contacts.some((c) => c.userId === targetUserId)) {
        return res.status(403).json({ success: false, message: 'You can only message the teachers or parents of your classes' });
      }

      const teacherId = portal === 'teacher' ? userId : targetUserId;
      const parentId = portal === 'teacher' ? targetUserId : userId;
      const conversation = await chatRepository.getOrCreateConversation(teacherId, parentId, studentId);
      res.status(201).json({ success: true, data: { conversation } });
    } catch (error) {
      next(error);
    }
  }

  async getMessages(req: any, res: any, next: any) {
    try {
      const id = Number(req.params.id);
      if (!(await chatRepository.findForMember(id, req.user.userId))) return notFound(res);
      const page = Math.max(1, Number(req.query.page) || 1);
      const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 50));
      res.json({ success: true, data: await chatRepository.getMessages(id, page, limit) });
    } catch (error) {
      next(error);
    }
  }

  async sendMessage(req: any, res: any, next: any) {
    try {
      const senderId = req.user.userId;
      const id = Number(req.params.id);
      const content = typeof req.body?.content === 'string' ? req.body.content.trim() : '';
      if (!content) return res.status(400).json({ success: false, message: 'Content is required' });
      if (content.length > 4000) return res.status(400).json({ success: false, message: 'Message is too long' });

      const conversation = await chatRepository.findForMember(id, senderId);
      if (!conversation) return notFound(res);

      // Attachments are files this server stored (uploads), never an arbitrary link.
      const attachmentUrl = typeof req.body?.attachmentUrl === 'string' && req.body.attachmentUrl.startsWith('/uploads/')
        ? req.body.attachmentUrl
        : undefined;
      const message = await chatRepository.sendMessage({ conversationId: id, senderId, content, attachmentUrl });

      const socketManager = req.app.get('socketManager');
      socketManager?.toRoom(`chat:${id}`, 'chat:new-message', message);

      const recipientUserId = conversation.teacherId === senderId ? conversation.parentId : conversation.teacherId;
      const senderEn = message.sender?.fullNameEn || 'New message';
      const senderLo = message.sender?.fullNameLo || senderEn;
      socketManager?.toUser(recipientUserId, 'chat:notification', { conversationId: id, message, senderName: senderEn });

      const preview = content.length > 80 ? `${content.slice(0, 80)}...` : content;
      await notificationRepository.create({
        recipientUserId,
        type: 'general',
        channel: 'app_push',
        titleEn: `New message from ${senderEn}`,
        titleLo: `ຂໍ້ຄວາມໃໝ່ຈາກ ${senderLo}`,
        messageEn: preview,
        messageLo: preview,
        link: conversation.teacherId === senderId ? '/parent/chat' : '/teacher/chat',
      }).catch(() => {});

      res.status(201).json({ success: true, data: { message } });
    } catch (error) {
      next(error);
    }
  }

  async markRead(req: any, res: any, next: any) {
    try {
      const userId = req.user.userId;
      const id = Number(req.params.id);
      if (!(await chatRepository.findForMember(id, userId))) return notFound(res);

      await chatRepository.markAsRead(id, userId);
      req.app.get('socketManager')?.toRoom(`chat:${id}`, 'chat:messages-read', { conversationId: id, readBy: userId });
      res.json({ success: true, message: 'Marked read' });
    } catch (error) {
      next(error);
    }
  }

  async getContacts(req: any, res: any, next: any) {
    try {
      const portal = await chatPortal(req);
      const contacts = portal ? await chatRepository.getAvailableContacts(req.user.userId, portal) : [];
      res.json({ success: true, data: { contacts } });
    } catch (error) {
      next(error);
    }
  }
}

export default new ChatController();
