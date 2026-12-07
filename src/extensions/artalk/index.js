// 留言（Artalk）的伺服器部分。留言存在另外架設的 Artalk 伺服器，這裡沒有 GraphQL 欄位與資料表；帳號同步見 ./sync.js。
// 基本資料在 web/src/extensions/artalk/meta.js，說明見 docs/extensions.md
import meta from '../../../web/src/extensions/artalk/meta.js';
import staticSite from './static.js';
import { onAuthChange } from './sync.js';
import { badgesTypeDefs, createBadgesResolvers } from './badges.js';

export default {
  ...meta,
  typeDefs: [badgesTypeDefs],
  createResolvers: [createBadgesResolvers],
  passiveMutations: ['setArtalkBadge'],
  staticSite,
  onAuthChange,
};
