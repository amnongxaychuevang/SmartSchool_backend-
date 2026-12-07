/**
 * Optional modules a school can turn off (Settings → Modules). The core of the
 * system (students, teachers, parents, attendance, classes, fees, announcements,
 * settings, reports) is always on.
 *
 * A module that is off: its API answers 403 MODULE_DISABLED, its menus and
 * pages are hidden in every portal, and its permissions leave the role table.
 * Turning it back on brings everything back; no data is deleted.
 *
 * Keep in step with frontend/app/domain/modules.ts.
 */
export const MODULE_KEYS = ['wallet', 'shops', 'payroll', 'transport', 'library', 'behavior', 'assignments', 'summer', 'atRisk'] as const;

export type ModuleKey = (typeof MODULE_KEYS)[number];
export type ModuleSettings = Record<ModuleKey, boolean>;

interface ModuleDef {
  /** API paths (below /api) that belong to the module. ":id" matches one path segment. */
  api: string[];
  /** Another module this one cannot work without. */
  requires?: ModuleKey;
}

export const MODULES: Record<ModuleKey, ModuleDef> = {
  // Student wallets: top-ups, balances, spending limits.
  wallet: {
    api: [
      '/topup-requests', '/wallets', '/wallet-transactions', '/spending-limits', '/reports/wallet', '/receipts/topup',
      '/uploads/slip', '/parents/me/payment-info',
      '/parents/me/children/:id/wallet', '/parents/me/children/:id/spending-limits',
    ],
  },
  // School shops: sales are paid from the student wallet, so shops need wallets.
  shops: {
    api: ['/pos', '/shops', '/shop-payouts', '/wallet/card', '/wallet/process', '/reports/shop-sales'],
    requires: 'wallet',
  },
  payroll: { api: ['/payroll'] },
  transport: { api: ['/bus', '/parents/me/children/:id/transport'] },
  library: { api: ['/library', '/parents/me/children/:id/library'] },
  behavior: { api: ['/behavior', '/parents/me/children/:id/behavior'] },
  assignments: { api: ['/assignments', '/parents/me/children/:id/assignments'] },
  summer: { api: ['/summer'] },
  atRisk: { api: ['/analytics/at-risk'] },
};

export const DEFAULT_MODULES: ModuleSettings = Object.fromEntries(MODULE_KEYS.map((k) => [k, true])) as ModuleSettings;

/**
 * The modules in effect: a missing key counts as on (older settings, new modules),
 * and a module whose required module is off is off too.
 */
export function effectiveModules(saved: unknown): ModuleSettings {
  const stored = (saved && typeof saved === 'object' ? saved : {}) as Partial<Record<string, unknown>>;
  const on = Object.fromEntries(MODULE_KEYS.map((k) => [k, stored[k] !== false])) as ModuleSettings;
  for (const k of MODULE_KEYS) {
    const req = MODULES[k].requires;
    if (req && !on[req]) on[k] = false;
  }
  return on;
}

const toPattern = (path: string) => new RegExp(`^${path.replace(/:id/g, '[^/]+')}(/|$)`);
const PATTERNS = MODULE_KEYS.flatMap((key) => MODULES[key].api.map((p) => ({ key, re: toPattern(p) })));

/** The module an API path (below /api) belongs to, or null for the always-on core. */
export function moduleForApiPath(path: string): ModuleKey | null {
  return PATTERNS.find((p) => p.re.test(path))?.key ?? null;
}
