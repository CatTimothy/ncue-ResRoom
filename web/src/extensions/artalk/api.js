// 留言系統（Artalk）的請求：每個帳號自己的徽章（src/extensions/artalk/badges.js）
import { query } from '../../lib/api.js';

export const fetchArtalkBadges = () => query('{ artalkBadges { username name color } }');

/** name 是空字串時改回預設徽章；回傳套用到留言系統的說明 */
export const setArtalkBadge = (username, name, color) => query(
  'mutation ($username: String!, $name: String!, $color: String!) { setArtalkBadge(username: $username, name: $name, color: $color) }',
  { username, name, color },
);

/** 內建 Artalk 的狀態（src/extensions/artalk/status.js） */
export const fetchArtalkStatus = () => query('{ artalkStatus { status message version log ipRegionPath ipRegionReady } }');

/** 重新啟動內建的 Artalk，回傳重新啟動後的狀態 */
export const restartArtalk = () => query('mutation { restartArtalk { status message version log ipRegionPath ipRegionReady } }');
