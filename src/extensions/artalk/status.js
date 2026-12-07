// 內建 Artalk 的狀態，顯示在擴充功能的設定視窗（web/src/extensions/artalk/EmbeddedStatus.vue）
import { withPermission } from '../../lib/guards.js';
import { existsSync } from 'node:fs';
import { embeddedArtalkOf } from './embedded.js';
import { ARTALK_VERSION } from './install.js';

export const statusTypeDefs = /* GraphQL */ `
  "內建 Artalk 的狀態"
  type ArtalkStatus {
    "stopped、installing、starting、running、failed、missing（沒有執行檔）、unsupported（這台電腦不支援）、disabled（網站沒有啟動背景程式）"
    status: String!
    message: String!
    version: String!
    "最後幾行輸出"
    log: [String!]!
    "IP 屬地資料庫檔案（ip2region.xdb）應該放的位置"
    ipRegionPath: String!
    "這個位置有沒有檔案"
    ipRegionReady: Boolean!
  }

  extend type Query {
    "需要 MANAGE_SITE_CONFIG"
    artalkStatus: ArtalkStatus!
  }

  extend type Mutation {
    "需要 MANAGE_SITE_CONFIG。重新啟動內建的 Artalk，回傳重新啟動後的狀態"
    restartArtalk: ArtalkStatus!
  }
`;

function statusOf(db) {
  const manager = embeddedArtalkOf(db);
  if (!manager) return { status: 'disabled', message: '這個網站沒有啟動內建的留言系統', version: ARTALK_VERSION, log: [], ipRegionPath: '', ipRegionReady: false };
  const { status, message, lines } = manager.status();
  const ipRegionPath = manager.ipRegionPath();
  return { status, message, version: ARTALK_VERSION, log: lines, ipRegionPath, ipRegionReady: existsSync(ipRegionPath) };
}

export function createStatusResolvers({ db }) {
  return {
    Query: withPermission('MANAGE_SITE_CONFIG', {
      artalkStatus: () => statusOf(db),
    }),
    Mutation: withPermission('MANAGE_SITE_CONFIG', {
      async restartArtalk() {
        const manager = embeddedArtalkOf(db);
        if (manager) await manager.restart();
        return statusOf(db);
      },
    }),
  };
}
