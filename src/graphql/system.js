// 整個網站的重新啟動（網站設定的「系統」）。Node 的程式不能自己重新啟動，要靠外面的程式：
// 有 UPDATE_RESTART 時執行它（例如 systemctl restart resroom），RESTART_ON_EXIT=1 時結束程式讓 systemd 等重新啟動。
// 兩者都沒有設定時不能重新啟動，以免網站停下來就不再啟動。實作在 src/server.js
import { fail } from '../lib/errors.js';
import { withPermission } from '../lib/guards.js';

export const systemTypeDefs = /* GraphQL */ `
  "整個網站能不能從網站設定重新啟動"
  type SiteRestart {
    available: Boolean!
    "command（執行 UPDATE_RESTART）、exit（結束程式，由 systemd 等重新啟動）或 none"
    method: String!
  }

  extend type Query {
    "需要 MANAGE_SITE_CONFIG"
    siteRestart: SiteRestart!
  }

  extend type Mutation {
    "需要 MANAGE_SITE_CONFIG。回應後才開始重新啟動，網站會中斷幾秒"
    restartSite: Boolean!
  }
`;

const RESTART_DELAY_MS = 500; // 先讓回應送出去

/** restart 是 { method, run() }；沒有設定重新啟動的方式時是 null */
export function createSystemResolvers({ restart }) {
  const info = () => ({ available: Boolean(restart), method: restart?.method ?? 'none' });
  return {
    Query: withPermission('MANAGE_SITE_CONFIG', { siteRestart: info }),
    Mutation: withPermission('MANAGE_SITE_CONFIG', {
      restartSite(_, __, context) {
        if (!restart) fail('這個網站沒有設定重新啟動的方式，請在 .env 設定 UPDATE_RESTART 或 RESTART_ON_EXIT=1');
        console.log(`網站由 ${context.user.username} 重新啟動`);
        setTimeout(() => restart.run(), RESTART_DELAY_MS).unref?.();
        return true;
      },
    }),
  };
}
