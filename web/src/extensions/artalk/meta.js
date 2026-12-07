/** /comments 頁的標題；擴充功能本身叫「留言系統（Artalk）」 */
export const LATEST_TITLE = '最新留言';

/** 擴充功能的基本資料：伺服器與網站共用，只能是純資料。欄位說明見 docs/extensions.md */
export default {
  key: 'ARTALK',
  label: '留言系統（Artalk）',
  description: '在頁面、公告與相簿底下顯示 Artalk 留言區，並列出全站最新留言。留言的管理在 Artalk 的後台。',
  path: '/comments',
  menuLabel: LATEST_TITLE,
  order: 40,
  system: false,
  // 留言的審核、刪除在 Artalk 自己的後台，這裡不需要權限
  permissions: {},
  settings: {
    server: {
      type: 'text',
      format: 'url',
      label: 'Artalk 伺服器網址',
      description: '例如 https://artalk.example.edu.tw。還沒填寫時不顯示留言區。記得在 Artalk 的「信任的網域」（ATK_TRUSTED_DOMAINS）加上這個網站的網址。有設定 Email 的帳號登入網站時，會用同一組名稱、Email 與密碼同時登入 Artalk；要成為 Artalk 管理員，Artalk 的 ATK_ADMIN_USERS 要填入相同的資料。',
      default: '',
      maxLength: 200,
    },
    site: {
      type: 'text',
      label: 'Artalk 站點名稱',
      description: 'Artalk 後台裡這個網站的名稱；留空時使用 Artalk 的預設站點。',
      default: '',
      maxLength: 100,
    },
    // 哪些頁面顯示留言區，對應路由的 meta.contentType（web/src/router.js 與各擴充功能的 index.js）
    onPage: { type: 'toggle', label: '自訂頁面', description: '', default: true },
    onAnnouncement: { type: 'toggle', label: '單則公告', description: '', default: true },
    onAlbum: { type: 'toggle', label: '單本相簿', description: '', default: true },
    onAnnouncementList: { type: 'toggle', label: '最新消息列表', description: '', default: false },
    onAlbumList: { type: 'toggle', label: '活動剪影（所有相簿）', description: '', default: false },
    onDocuments: { type: 'toggle', label: '文件下載', description: '', default: false },
    onHome: { type: 'toggle', label: '首頁', description: '', default: false },
    latestCount: { type: 'number', label: '留言系統頁顯示的最新留言則數', description: '', unit: '則', default: 20, min: 5, max: 100 },
  },
};
