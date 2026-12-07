// 留言（Artalk）的網站部分：最新留言頁，以及每頁內容下方的留言區。說明見 docs/extensions.md
import SettingsPanel from './SettingsPanel.vue';
import CommentSection from './CommentSection.vue';
import LatestComments from './LatestComments.vue';
import meta, { LATEST_TITLE } from './meta.js';
import { onAuthChange } from '../../lib/authEvents.js';
import { isExtensionEnabled } from '../../lib/siteConfig.js';
import { handleAuthChange } from './session.js';
import './style.css'; // 這個擴充功能自己的樣式

// 登入網站時存下伺服器取得的 Artalk 權杖，登出時一起登出；帳號的同步在伺服器（src/extensions/artalk/sync.js）
onAuthChange((event) => handleAuthChange(event, { enabled: isExtensionEnabled(meta.key) }));

export default {
  ...meta,
  // 擴充功能叫「留言系統（Artalk）」，這一頁的標題是「最新留言」
  routes: [{ path: meta.path, component: LatestComments, meta: { title: LATEST_TITLE } }],
  home: null,
  // 每頁內容下方的元件；依路由的 meta.contentType 與設定決定要不要顯示
  footer: CommentSection,
  // 擴充功能設定視窗裡、一般設定下方的元件：內建 Artalk 的狀態與各帳號的徽章
  settingsPanel: SettingsPanel,
};
