import { schoolDateString } from './schoolTime';

/** A card sale as the daily totals need it. */
export interface SaleRow {
  shopId: number;
  createdAt: Date;
  amount: number;
  refunded: boolean;
}

export interface DaySales {
  shopId: number;
  date: string; // YYYY-MM-DD, school (Vientiane) day
  saleCount: number;
  netAmount: number; // what the school owes the shop for that day
  refundedCount: number;
  refundedAmount: number;
}

/**
 * Net takings per shop and school day. A refunded sale was given back to the
 * student, so it is not owed to the shop (whenever the refund happened).
 */
export function dailySales(rows: SaleRow[]): DaySales[] {
  const map = new Map<string, DaySales>();
  for (const r of rows) {
    const date = schoolDateString(r.createdAt);
    const key = `${r.shopId}|${date}`;
    const day = map.get(key) ?? { shopId: r.shopId, date, saleCount: 0, netAmount: 0, refundedCount: 0, refundedAmount: 0 };
    if (r.refunded) {
      day.refundedCount += 1;
      day.refundedAmount += r.amount;
    } else {
      day.saleCount += 1;
      day.netAmount += r.amount;
    }
    map.set(key, day);
  }
  return [...map.values()].sort((a, b) => (a.date === b.date ? a.shopId - b.shopId : a.date < b.date ? 1 : -1));
}

/** Still to pay for a day (negative when a refund came after the payout). */
export const owedFor = (netAmount: number, paid: number | null | undefined) => netAmount - (paid ?? 0);
