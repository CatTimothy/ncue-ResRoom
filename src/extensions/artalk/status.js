// 內建 Artalk 的狀態，顯示在擴充功能的設定視窗（web/src/extensions/artalk/EmbeddedStatus.vue）
import { withPermission } from '../../lib/guards.js';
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
  if (!manager) return { status: 'disabled', message: '這個網站沒有啟動內建的留言系統', version: ARTALK_VERSION, log: [] };
  const { status, message, lines } = manager.status();
  return { status, message, version: ARTALK_VERSION, log: lines };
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
