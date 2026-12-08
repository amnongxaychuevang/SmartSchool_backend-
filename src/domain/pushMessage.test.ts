import { describe, it, expect } from 'vitest';
import { pushMessageFor } from './pushMessage';

const notice = { titleLo: 'ມາຮອດໂຮງຮຽນ', titleEn: 'Arrived', messageLo: 'ລູກມາຮອດ 07:30', messageEn: 'Checked in at 07:30' };

describe('pushMessageFor', () => {
  it('uses the recipient language, falling back to the other one', () => {
    expect(pushMessageFor('new-notification', notice, 'lo', 'parent')).toMatchObject({ title: 'ມາຮອດໂຮງຮຽນ', body: 'ລູກມາຮອດ 07:30', url: '/parent/notifications' });
    expect(pushMessageFor('new-notification', notice, 'en', 'parent')).toMatchObject({ title: 'Arrived', body: 'Checked in at 07:30' });
    expect(pushMessageFor('new-notification', { messageEn: 'Only English' }, 'lo', 'parent')).toMatchObject({ title: 'EduSmart', body: 'Only English' });
  });

  it('opens the notifications screen for parents and teachers, whatever the link', () => {
    expect(pushMessageFor('new-notification', { ...notice, link: '/parent/wallet' }, 'lo', 'parent')?.url).toBe('/parent/notifications');
    expect(pushMessageFor('new-notification', notice, 'lo', 'teacher')?.url).toBe('/teacher/notifications');
  });

  it('admin: opens the given page only when it is inside EduSmart', () => {
    expect(pushMessageFor('new-notification', { ...notice, link: '/admin/teacher-leaves' }, 'lo', 'admin')?.url).toBe('/admin/teacher-leaves');
    expect(pushMessageFor('new-notification', { ...notice, link: 'https://evil.example' }, 'lo', 'admin')?.url).toBe('/admin');
    expect(pushMessageFor('new-notification', { ...notice, link: '//evil.example' }, 'lo', 'admin')?.url).toBe('/admin');
  });

  it('skips a notice with no text, and events that are not pushed', () => {
    expect(pushMessageFor('new-notification', { titleEn: 'x' }, 'lo', 'parent')).toBeNull();
    expect(pushMessageFor('dashboard:update', notice, 'lo', 'admin')).toBeNull();
  });

  it('shortens long text', () => {
    const msg = pushMessageFor('new-notification', { messageEn: 'a'.repeat(500) }, 'en', null);
    expect(msg?.body.length).toBe(180);
    expect(msg?.url).toBe('/');
  });

  it('turns a chat message into sender + text, opening the chat of the portal', () => {
    const chat = { conversationId: 7, senderName: 'Noy', message: { content: 'ສະບາຍດີ', sender: { fullNameEn: 'Noy', fullNameLo: 'ນ້ອຍ' } } };
    expect(pushMessageFor('chat:notification', chat, 'lo', 'parent')).toEqual({ title: 'ນ້ອຍ', body: 'ສະບາຍດີ', url: '/parent/chat', tag: 'chat-7' });
    expect(pushMessageFor('chat:notification', { conversationId: 7, message: { content: '' } }, 'en', 'teacher')).toEqual({ title: 'New message', body: 'Sent you a message', url: '/teacher/chat', tag: 'chat-7' });
  });
});
