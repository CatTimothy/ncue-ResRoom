// 擴充功能的 http 欄位（docs/extensions.md）：/artalk 底下轉給內建的 Artalk，並在網站執行期間管理它的程式
import { respond } from '../../http/respond.js';
import { createEmbeddedArtalk, PUBLIC_PREFIX } from './embedded.js';
import { createArtalkProxy } from './proxy.js';

export default {
  prefix: PUBLIC_PREFIX,
  /** services 為 false 時（例如測試）不啟動內建的 Artalk，/artalk 一律回應 503 */
  create({ db, dataDir, databaseUrl, siteUrl, allowedOrigins, services }) {
    if (!services) {
      return { handle: (req, res) => respond(res, 503, '這個網站沒有啟動內建的留言系統') };
    }
    const manager = createEmbeddedArtalk({ db, dataDir, databaseUrl, siteUrl });
    return {
      handle: createArtalkProxy({ manager, allowedOrigins }),
      refresh: () => manager.refresh(),
      stop: () => manager.stop(),
    };
  },
};
