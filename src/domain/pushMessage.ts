/**
 * What a phone shows for a real-time event when EduSmart is closed (Web Push).
 * The same events drive the in-app bell over the socket; this turns one of them into
 * a short title, body and the page to open, in the recipient's language.
 */
export interface PushMessage {
  title: string;
  body: string;
  /** A page inside EduSmart (always starts with "/"). */
  url: string;
  /** Same tag = the newer notification replaces the older one (e.g. one per chat). */
  tag?: string;
}

export type PushPortal = 'admin' | 'teacher' | 'parent';
export type PushLang = 'lo' | 'en';

/** Socket events that also go to the user's phones. */
export const PUSH_EVENTS = ['new-notification', 'chat:notification'] as const;

const BODY_MAX = 180;

const pick = (lang: PushLang, lo: unknown, en: unknown): string => {
  const first = lang === 'lo' ? lo : en;
  const second = lang === 'lo' ? en : lo;
  for (const v of [first, second]) if (typeof v === 'string' && v.trim()) return v.trim();
  return '';
};

const shorten = (text: string) => (text.length > BODY_MAX ? `${text.slice(0, BODY_MAX - 1).trimEnd()}…` : text);

/** Only links inside EduSmart; anything else opens the portal's home. */
const safeLink = (link: unknown): string | null =>
  typeof link === 'string' && link.startsWith('/') && !link.startsWith('//') ? link : null;

const home = (portal: PushPortal | null) => (portal ? `/${portal}` : '/');

/** Parents and teachers have a notifications screen: tapping a notice opens it there. */
const noticeTarget = (portal: PushPortal | null, link: unknown) =>
  (portal === 'parent' || portal === 'teacher' ? `/${portal}/notifications` : safeLink(link) ?? home(portal));

export function pushMessageFor(
  event: string,
  payload: any,
  lang: PushLang,
  portal: PushPortal | null,
): PushMessage | null {
  if (!payload || typeof payload !== 'object') return null;

  if (event === 'new-notification') {
    const body = pick(lang, payload.messageLo, payload.messageEn);
    if (!body) return null;
    return {
      title: pick(lang, payload.titleLo, payload.titleEn) || 'EduSmart',
      body: shorten(body),
      url: noticeTarget(portal, payload.link),
      ...(payload.notificationId ? { tag: `n-${payload.notificationId}` } : {}),
    };
  }

  if (event === 'chat:notification') {
    const sender = payload.message?.sender;
    const name = pick(lang, sender?.fullNameLo, sender?.fullNameEn) || (typeof payload.senderName === 'string' ? payload.senderName : '');
    const content = typeof payload.message?.content === 'string' ? payload.message.content.trim() : '';
    return {
      title: name || (lang === 'lo' ? 'ຂໍ້ຄວາມໃໝ່' : 'New message'),
      body: shorten(content || (lang === 'lo' ? 'ສົ່ງຂໍ້ຄວາມຫາທ່ານ' : 'Sent you a message')),
      url: portal === 'teacher' || portal === 'parent' ? `/${portal}/chat` : home(portal),
      ...(payload.conversationId ? { tag: `chat-${payload.conversationId}` } : {}),
    };
  }

  return null;
}
