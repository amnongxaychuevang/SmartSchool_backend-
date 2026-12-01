import { describe, expect, it } from 'vitest';
import { dailySales, owedFor } from './shopSales';

// Vientiane is UTC+7: 2026-12-01 23:30 local = 16:30Z; 2026-12-02 00:30 local = 17:30Z.
const at = (iso: string) => new Date(iso);

describe('dailySales', () => {
  it('sums net sales per shop and school day, refunds excluded', () => {
    const days = dailySales([
      { shopId: 1, createdAt: at('2026-12-01T02:00:00Z'), amount: 15000, refunded: false },
      { shopId: 1, createdAt: at('2026-12-01T05:00:00Z'), amount: 5000, refunded: false },
      { shopId: 1, createdAt: at('2026-12-01T06:00:00Z'), amount: 8000, refunded: true },
      { shopId: 2, createdAt: at('2026-12-01T03:00:00Z'), amount: 3000, refunded: false },
    ]);
    expect(days).toEqual([
      { shopId: 1, date: '2026-12-01', saleCount: 2, netAmount: 20000, refundedCount: 1, refundedAmount: 8000 },
      { shopId: 2, date: '2026-12-01', saleCount: 1, netAmount: 3000, refundedCount: 0, refundedAmount: 0 },
    ]);
  });

  it('uses the Vientiane day, not UTC', () => {
    const days = dailySales([
      { shopId: 1, createdAt: at('2026-12-01T16:30:00Z'), amount: 1000, refunded: false },
      { shopId: 1, createdAt: at('2026-12-01T17:30:00Z'), amount: 2000, refunded: false },
    ]);
    expect(days.map((d) => [d.date, d.netAmount])).toEqual([['2026-12-02', 2000], ['2026-12-01', 1000]]);
  });

  it('works out what is still owed', () => {
    expect(owedFor(20000, null)).toBe(20000);
    expect(owedFor(20000, 20000)).toBe(0);
    expect(owedFor(12000, 20000)).toBe(-8000); // refunded after the payout
  });
});
