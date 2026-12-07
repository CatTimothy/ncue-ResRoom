/** /comments 頁的標題；擴充功能本身叫「留言系統（Artalk）」 */
export const LATEST_TITLE = '最新留言';

/** 內建 Artalk 的站點名稱：固定不變，網站標題改了留言也不會分到另一個站點 */
export const EMBEDDED_SITE = '本站';

/** 擴充功能設定 → Artalk 的站點名稱：有填寫時用填寫的，內建時預設 EMBEDDED_SITE，外部時用 Artalk 的預設站點（undefined） */
export const artalkSiteName = (settings) => settings.site || (settings.mode === 'embedded' ? EMBEDDED_SITE : undefined);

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
  // 依 group 分區顯示；showWhen 的項目只在條件符合時顯示（例如外部伺服器的欄位只在執行方式是外部時）
  settings: {
    // 內建：由本網站下載並執行 Artalk（src/extensions/artalk/embedded.js），經 /artalk 提供；外部：連到另外架設的 Artalk
    mode: {
      group: '伺服器',
      type: 'select',
      label: '執行方式',
      description: '內建時由本網站下載並執行 Artalk，留言存在網站的資料庫，帳號自動同步，不用另外架設。已經另外架設 Artalk 時選外部。',
      options: { embedded: '內建（由本網站執行）', external: '外部的 Artalk 伺服器' },
      default: 'embedded',
    },
    port: {
      showWhen: { mode: 'embedded' },
      type: 'number',
      label: '連接埠',
      description: '只在這台主機內部使用（127.0.0.1），和其他程式衝突時再改。',
      default: 23366,
      min: 1024,
      max: 65535,
    },
    server: {
      showWhen: { mode: 'external' },
      type: 'text',
      format: 'url',
      label: '伺服器網址',
      description: '例如 https://artalk.example.edu.tw。還沒填寫時不顯示留言區。記得在 Artalk 的「信任的網域」（ATK_TRUSTED_DOMAINS）加上這個網站的網址。有設定 Email 的帳號登入網站時，會用同一組名稱、Email 與密碼同時登入 Artalk。',
      default: '',
      maxLength: 200,
    },
    // Artalk 管理員的帳號：伺服器用它登入 Artalk 取得管理員權杖，同步網站的帳號（src/extensions/artalk/sync.js）
    adminName: {
      showWhen: { mode: 'external' },
      type: 'text',
      label: '管理員名稱',
      description: '用來同步帳號的 Artalk 管理員：新增帳號時一起建立（有「網站設定」權限的是 Artalk 管理員）、改密碼、名稱與 Email 時一起改，登入時密碼對不上也會改成一樣。建議在 Artalk 另外建立一個專用的管理員。三項都留空時只同時登入，不同步帳號。',
      default: '',
      maxLength: 100,
    },
    adminEmail: { showWhen: { mode: 'external' }, type: 'text', label: '管理員 Email', description: '', default: '', maxLength: 254 },
    adminPassword: {
      showWhen: { mode: 'external' },
      type: 'text',
      secret: true,
      label: '管理員密碼',
      description: '只存在伺服器，不會公開，也不會匯出。',
      default: '',
      maxLength: 200,
    },
    site: {
      type: 'text',
      label: '站點名稱',
      description: 'Artalk 後台裡這個網站的名稱，不存在時自動建立；留空時，內建的用「本站」，外部的用 Artalk 的預設站點。內建時也是 Artalk 的預設站點，修改後會重新啟動 Artalk。留言屬於站點，改名後原本站點的留言不會出現，需要時請到 Artalk 後台把舊站點改名。',
      default: '',
      maxLength: 100,
    },
    captcha: {
      showWhen: { mode: 'embedded' },
      type: 'toggle',
      label: '留言驗證碼',
      description: '短時間內留言太多次時要輸入圖片驗證碼，可以擋掉一些垃圾留言。修改後會重新啟動 Artalk。',
      default: false,
    },
    requestLog: {
      showWhen: { mode: 'embedded' },
      type: 'toggle',
      label: '記錄每個請求（除錯模式）',
      description: 'Artalk 平常只記錄警告與錯誤，成功的請求（包括留言）不會出現在紀錄裡。開啟後每個請求都會記錄時間、狀態與訪客 IP，寫到網站的紀錄（journalctl）與網站資料夾的 artalk/artalk.log；也會記錄資料庫查詢，紀錄會很多，查完問題請關閉。修改後會重新啟動 Artalk。',
      default: false,
    },
    // IP 屬地：資料庫檔案要自己下載，放在 DATA_DIR/artalk/ip2region.xdb（src/extensions/artalk/embedded.js 的 ipRegionFile）
    ipRegion: {
      showWhen: { mode: 'embedded' },
      type: 'toggle',
      label: '顯示 IP 屬地',
      description: '在留言旁顯示留言者的 IP 屬地。需要先下載 ip2region.xdb（https://github.com/lionsoul2014/ip2region/raw/master/data/ip2region.xdb），放在網站資料夾（DATA_DIR）的 artalk/ip2region.xdb，或在下方指定檔案，狀態區會顯示有沒有找到。修改後會重新啟動 Artalk。',
      default: false,
    },
    ipRegionFile: {
      showWhen: { mode: 'embedded', ipRegion: true },
      type: 'text',
      label: 'IP 屬地資料庫檔案',
      description: '留空時是網站資料夾（DATA_DIR）的 artalk/ip2region.xdb。只寫檔名或相對路徑時從 DATA_DIR/artalk 算起，也可以寫完整路徑。修改後會重新啟動 Artalk。',
      default: '',
      maxLength: 500,
    },
    ipRegionPrecision: {
      showWhen: { mode: 'embedded', ipRegion: true },
      type: 'select',
      label: 'IP 屬地的精確度',
      description: '',
      options: { country: '國家或地區', province: '省', city: '城市' },
      default: 'province',
    },
    // 哪些頁面顯示留言區，對應路由的 meta.contentType（web/src/router.js 與各擴充功能的 index.js）
    onPage: { group: '顯示留言區的頁面', type: 'toggle', label: '自訂頁面', description: '', default: true },
    onAnnouncement: { type: 'toggle', label: '單則公告', description: '', default: true },
    onAlbum: { type: 'toggle', label: '單本相簿', description: '', default: true },
    onAnnouncementList: { type: 'toggle', label: '最新消息列表', description: '', default: false },
    onAlbumList: { type: 'toggle', label: '活動剪影（所有相簿）', description: '', default: false },
    onDocuments: { type: 'toggle', label: '文件下載', description: '', default: false },
    onHome: { type: 'toggle', label: '首頁', description: '', default: false },
    latestCount: { group: '最新留言頁', type: 'number', label: '顯示的留言則數', description: '', unit: '則', default: 20, min: 5, max: 100 },
    // 同步的帳號在留言旁顯示的徽章；留空時不更改 Artalk 上原本的徽章。各帳號自己的徽章在設定視窗下方（BadgeSettings.vue）
    adminBadge: {
      group: '徽章',
      type: 'text',
      label: '管理員的徽章文字',
      description: '有「網站設定」權限的帳號（Artalk 管理員）留言時，名稱旁顯示的文字，例如「資源教室」。留空表示不更改 Artalk 上原本的徽章。每個帳號也可以在下方「各帳號的徽章」另外設定，對方下次登入網站時套用。',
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
  },
};
