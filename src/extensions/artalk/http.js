// 擴充功能的 http 欄位（docs/extensions.md）：/artalk 底下轉給內建的 Artalk，並在網站執行期間管理它的程式
import { respond } from '../../http/respond.js';
import { extensionSettingsOf } from '../state.js';
import { createEmbeddedArtalk, PUBLIC_PREFIX } from './embedded.js';
import { createArtalkProxy } from './proxy.js';
import { ensureArtalkSite } from './sync.js';

export default {
  prefix: PUBLIC_PREFIX,
  /** services 為 false 時（例如測試）不啟動內建的 Artalk，/artalk 一律回應 503 */
  create({ db, dataDir, databaseUrl, siteUrl, allowedOrigins, services }) {
    // 設定的站點不存在時自動建立：內建的 Artalk 開始服務後、設定改變後（外部的 Artalk 也是）
    const ensureSite = async () => {
      try {
        const note = await ensureArtalkSite(db, await extensionSettingsOf(db, 'ARTALK'), { siteUrl });
        if (note) console.log(`[artalk] ${note}`);
      } catch (error) {
        console.warn(`[artalk] 留言系統的站點沒有建立：${error.message}`);
      }
    };
    if (!services) {
      return { handle: (req, res) => respond(res, 503, '這個網站沒有啟動內建的留言系統'), refresh: ensureSite };
    }
    const manager = createEmbeddedArtalk({ db, dataDir, databaseUrl, siteUrl, onReady: ensureSite });
    return {
      handle: createArtalkProxy({ manager, allowedOrigins }),
      refresh: async () => {
        await manager.refresh();
        await ensureSite();
      },
      stop: () => manager.stop(),
    };
  },
};
