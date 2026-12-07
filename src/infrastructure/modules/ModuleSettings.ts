import settingsRepository from '../repositories/SettingsRepository';
import { effectiveModules, moduleForApiPath, type ModuleKey, type ModuleSettings } from '../../domain/modules';

// Every API request asks whether its module is on, so the setting is kept in
// memory for a short while. Saving the setting clears it at once.
const TTL_MS = 30_000;
let cached: { value: ModuleSettings; at: number } | null = null;

export async function getModules(): Promise<ModuleSettings> {
  if (cached && Date.now() - cached.at < TTL_MS) return cached.value;
  const value = effectiveModules(await settingsRepository.get('modules'));
  cached = { value, at: Date.now() };
  return value;
}

export function clearModulesCache() {
  cached = null;
}

export async function isModuleOn(key: ModuleKey): Promise<boolean> {
  return (await getModules())[key];
}

/** Express middleware for the /api router: a request to a module that is off is refused. */
export async function moduleGuard(req, res, next) {
  try {
    const key = moduleForApiPath(req.path);
    if (!key || (await isModuleOn(key))) return next();
    res.status(403).json({ success: false, code: 'MODULE_DISABLED', module: key, message: 'This feature is turned off for the school' });
  } catch (err) {
    next(err);
  }
}
