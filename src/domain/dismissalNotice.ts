import { longDate, nextDay } from './holidays';

/** Every day from `from` to `to` (YYYY-MM-DD, inclusive), at most `max` days. */
export function daysBetween(from: string, to: string, max = 62): string[] {
  const days: string[] = [];
  for (let d = from; d <= to && days.length < max; d = nextDay(d)) days.push(d);
  return days;
}

/** "Mon 2 Mar 2026" or "Mon 2 Mar – Wed 4 Mar 2026" style, for one or more days (sorted). */
function datesText(days: string[], lang: 'lo' | 'en'): string {
  if (days.length <= 3) return days.map((d) => longDate(d, lang)).join(', ');
  return `${longDate(days[0], lang)} – ${longDate(days[days.length - 1], lang)} (${days.length} ${lang === 'lo' ? 'ມື້ຮຽນ' : 'school days'})`;
}

/**
 * The parent notice for a class let out early. The reason a teacher is away
 * (sick, personal...) is not shared: parents only learn when to collect their child.
 */
export function dismissalNoticeText(input: { classLo: string; classEn: string; days: string[]; dismissedAt: string; reason?: string | null }) {
  const reasonLo = input.reason ? ` (${input.reason})` : '';
  const reasonEn = input.reason ? ` (${input.reason})` : '';
  return {
    titleLo: `ເລີກຮຽນກ່ອນເວລາ: ${input.classLo}`,
    titleEn: `Early dismissal: ${input.classEn}`,
    messageLo: `ຫ້ອງ ${input.classLo} ຈະເລີກຮຽນເວລາ ${input.dismissedAt} ໃນ ${datesText(input.days, 'lo')}${reasonLo}. ກະລຸນາມາຮັບລູກຕາມເວລານີ້.`,
    messageEn: `Class ${input.classEn} will finish at ${input.dismissedAt} on ${datesText(input.days, 'en')}${reasonEn}. Please collect your child at this time.`,
  };
}
