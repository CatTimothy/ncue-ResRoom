// 留言系統（Artalk）每個帳號自己的徽章（artalk_badges 資料表）。設定後立刻套用到 Artalk，之後登入時也會再對齊一次（./sync.js）
import { fail } from '../../lib/errors.js';
import { withPermission } from '../../lib/guards.js';
import { extensionSettingsOf } from '../state.js';
import { applyBadge } from './sync.js';

export const badgesTypeDefs = /* GraphQL */ `
  "帳號在留言系統顯示的徽章；沒有列出的帳號用擴充功能設定的預設徽章"
  type ArtalkBadge {
    username: String!
    name: String!
    "#rrggbb"
    color: String!
  }

  extend type Query {
    "需要 MANAGE_USERS"
    artalkBadges: [ArtalkBadge!]!
  }

  extend type Mutation {
    "需要 MANAGE_USERS。name 是空字串時改回預設徽章。回傳套用到留言系統的說明（沒有時是空字串）"
    setArtalkBadge(username: String!, name: String!, color: String!): String!
  }
`;

export function createBadgesResolvers({ db }) {
  return {
    Query: withPermission('MANAGE_USERS', {
      artalkBadges: () => db.prepare('SELECT * FROM artalk_badges ORDER BY username').all(),
    }),

    Mutation: withPermission('MANAGE_USERS', {
      async setArtalkBadge(_, { username, name, color }) {
        const user = await db.prepare('SELECT * FROM users WHERE username = $1').get(username) ?? fail(`找不到帳號「${username}」`);
        if (name.trim()) {
          await db.prepare(`
            INSERT INTO artalk_badges (username, name, color) VALUES ($1, $2, $3)
            ON CONFLICT (username) DO UPDATE SET name = EXCLUDED.name, color = EXCLUDED.color
          `).run(username, name.trim(), color);
        } else {
          await db.prepare('DELETE FROM artalk_badges WHERE username = $1').run(username);
        }
        return applyBadge(db, await extensionSettingsOf(db, 'ARTALK'), user);
      },
    }),
  };
}
