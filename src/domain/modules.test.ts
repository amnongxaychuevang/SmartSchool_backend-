import { describe, it, expect } from 'vitest';
import { effectiveModules, moduleForApiPath, DEFAULT_MODULES } from './modules';

describe('effectiveModules', () => {
  it('turns every module on when nothing is saved', () => {
    expect(effectiveModules(null)).toEqual(DEFAULT_MODULES);
    expect(effectiveModules({})).toEqual(DEFAULT_MODULES);
  });

  it('keeps a module off only when it is saved as false', () => {
    const m = effectiveModules({ transport: false, library: true });
    expect(m.transport).toBe(false);
    expect(m.library).toBe(true);
    expect(m.behavior).toBe(true);
  });

  it('turns shops off with wallets, since sales are paid from the wallet', () => {
    const m = effectiveModules({ wallet: false, shops: true });
    expect(m.wallet).toBe(false);
    expect(m.shops).toBe(false);
  });
});

describe('moduleForApiPath', () => {
  it.each([
    ['/bus/vehicles', 'transport'],
    ['/bus/students/12', 'transport'],
    ['/library/books', 'library'],
    ['/parents/me/children/7/transport', 'transport'],
    ['/parents/me/children/7/wallet', 'wallet'],
    ['/parents/me/children/7/spending-limits', 'wallet'],
    ['/wallets/3', 'wallet'],
    ['/wallet/process', 'shops'],
    ['/wallet/card/ABC123', 'shops'],
    ['/pos/products', 'shops'],
    ['/shops/rentals', 'shops'],
    ['/reports/shop-sales', 'shops'],
    ['/reports/wallet/summary', 'wallet'],
    ['/payroll/my-payslips', 'payroll'],
    ['/analytics/at-risk', 'atRisk'],
  ])('%s belongs to %s', (path, key) => {
    expect(moduleForApiPath(path)).toBe(key);
  });

  it.each([
    '/students', '/attendance/scan', '/parents/me/children', '/parents/me/children/7/attendance',
    '/reports/cashflow', '/reports/fees', '/settings', '/modules', '/auth/me', '/busy',
  ])('%s is core', (path) => {
    expect(moduleForApiPath(path)).toBeNull();
  });
});
