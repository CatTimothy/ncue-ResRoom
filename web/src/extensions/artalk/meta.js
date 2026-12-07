/** /comments 頁的標題；擴充功能本身叫「留言系統（Artalk）」 */
export const LATEST_TITLE = '最新留言';

/** Artalk 上的名稱：顯示名稱，沒有時用帳號。伺服器同步帳號（src/extensions/artalk/sync.js）與網站預填留言欄位共用 */
export const artalkName = (user) => user.displayName || user.username;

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
      description: '例如 https://artalk.example.edu.tw。還沒填寫時不顯示留言區。記得在 Artalk 的「信任的網域」（ATK_TRUSTED_DOMAINS）加上這個網站的網址。有設定 Email 的帳號登入網站時，會用同一組名稱、Email 與密碼同時登入 Artalk。',
      default: '',
      maxLength: 200,
    },
    // Artalk 管理員的帳號：伺服器用它登入 Artalk 取得管理員權杖，同步網站的帳號（src/extensions/artalk/sync.js）
    adminName: {
      type: 'text',
      label: 'Artalk 管理員名稱',
      description: '用來同步帳號的 Artalk 管理員：新增帳號時一起建立（有「網站設定」權限的是 Artalk 管理員）、改密碼、名稱與 Email 時一起改，登入時密碼對不上也會改成一樣。建議在 Artalk 另外建立一個專用的管理員。三項都留空時只同時登入，不同步帳號。',
      default: '',
      maxLength: 100,
    },
    adminEmail: { type: 'text', label: 'Artalk 管理員 Email', description: '', default: '', maxLength: 254 },
    adminPassword: {
      type: 'text',
      secret: true,
      label: 'Artalk 管理員密碼',
      description: '只存在伺服器，不會公開，也不會匯出。',
      default: '',
      maxLength: 200,
    },
    // 同步的帳號在留言旁顯示的徽章；留空時不更改 Artalk 上原本的徽章
    adminBadge: {
      type: 'text',
      label: '管理員的徽章文字',
      description: '有「網站設定」權限的帳號（Artalk 管理員）留言時，名稱旁顯示的文字，例如「資源教室」。留空表示不更改 Artalk 上原本的徽章。每個帳號也可以在下方「各帳號的徽章」另外設定。需要設定 Artalk 管理員的帳號，對方下次登入網站時套用。',
      default: '',
      maxLength: 20,
    },
    userBadge: {
      type: 'text',
      label: '其他帳號的徽章文字',
      description: '其他網站帳號留言時，名稱旁顯示的文字，例如「老師」。留空表示不更改。',
      default: '',
      maxLength: 20,
    },
    badgeColor: { type: 'text', format: 'color', label: '徽章顏色', description: '', default: '#0083ff', maxLength: 7 },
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
