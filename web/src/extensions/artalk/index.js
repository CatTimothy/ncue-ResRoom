// 留言（Artalk）的網站部分：最新留言頁，以及每頁內容下方的留言區。說明見 docs/extensions.md
import CommentSection from './CommentSection.vue';
import LatestComments from './LatestComments.vue';
import meta, { LATEST_TITLE } from './meta.js';
import { onAuthChange } from '../../lib/authEvents.js';
import { extensionSettings, isExtensionEnabled } from '../../lib/siteConfig.js';
import { handleAuthChange } from './session.js';
import './style.css'; // 這個擴充功能自己的樣式

// 登入網站時用同一組帳號密碼同時登入 Artalk，登出時一起登出
onAuthChange((event) => handleAuthChange(event, { settings: extensionSettings(meta.key), enabled: isExtensionEnabled(meta.key) }));

export default {
  ...meta,
  // 擴充功能叫「留言系統（Artalk）」，這一頁的標題是「最新留言」
  routes: [{ path: meta.path, component: LatestComments, meta: { title: LATEST_TITLE } }],
  home: null,
  // 每頁內容下方的元件；依路由的 meta.contentType 與設定決定要不要顯示
  footer: CommentSection,
};
