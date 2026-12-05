// 網站設定裡可以調整的數值（定義在 web/src/shared/limits.js），每次使用時讀取，修改後立刻生效
import { normalizeLimits } from '../../web/src/shared/limits.js';

export { DEFAULT_LIMITS, LIMIT_KEYS, LIMITS, limitsError, normalizeLimits, rangeError } from '../../web/src/shared/limits.js';

export async function getLimits(db) {
  const row = await db.prepare('SELECT limits FROM site_config').get();
  return normalizeLimits(row?.limits);
}
