// 最新消息（系統擴充功能）的網站部分：網址與首頁區塊
import Announcement from './Announcement.vue';
import Announcements from './Announcements.vue';
import HomeSection from './HomeSection.vue';
import meta from './meta.js';
import './style.css'; // 這個擴充功能自己的樣式

export default {
  ...meta,
  routes: [
    { path: meta.path, component: Announcements, meta: { contentType: 'announcementList' } },
    { path: `${meta.path}/:id`, component: Announcement, props: true, meta: { contentType: 'announcement' } },
  ],
  home: HomeSection,
  footer: null,
};
