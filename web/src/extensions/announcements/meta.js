/** 擴充功能的基本資料：伺服器（src/extensions）與網站共用，不能引用 .vue 等只有網站才能載入的檔案。欄位說明見 docs/extensions.md */
export default {
  key: 'ANNOUNCEMENTS',
  label: '最新消息',
  description: '發布公告，可預約發布時間，首頁顯示最新的幾則。',
  path: '/announcements',
  order: 10,
  system: true,
  permissions: { MANAGE_ANNOUNCEMENTS: '公告' },
  // RSS（/announcements/rss.xml）的內容在 src/extensions/announcements/static.js 的 feed
  settings: {
    homeAnnouncements: {
      group: '首頁',
      type: 'number',
      label: '首頁顯示的公告數',
      description: '',
      unit: '則',
      default: 5,
      min: 1,
      max: 20,
    },
    rss: {
      group: 'RSS',
      type: 'toggle',
      label: '提供 RSS',
      description: '訪客可以用 RSS 閱讀器訂閱最新消息，網址是 /announcements/rss.xml。',
      default: true,
    },
    rssLimit: {
      showWhen: { rss: true },
      type: 'number',
      label: 'RSS 的公告數量',
      description: '列出最新的幾則公告。',
      unit: '則',
      default: 20,
      min: 1,
      max: 100,
    },
    rssContent: {
      showWhen: { rss: true },
      type: 'select',
      label: 'RSS 的內容',
      description: '只提供摘要時，訂閱者要到網站看全文。',
      default: 'full',
      options: { full: '全文', summary: '摘要' },
    },
  },
};
